"""Load every playable road from its scenario.json manifest. See README for the format."""

from dataclasses import dataclass
from pathlib import Path
from typing import Annotated

from pydantic import Field

from . import demand
from .contracts import Id, RoadScene, Wire

MAX_MANIFEST_BYTES = 16_384
MAX_SCENE_BYTES = 64_000_000
FileName = Annotated[str, Field(pattern=r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$", max_length=128)]


class Manifest(Wire):
    id: Annotated[str, Field(pattern=r"^[a-z0-9_]+$", max_length=64)]
    displayName: Id
    region: Id
    roadScene: FileName
    network: FileName
    demandProfileId: Id
    provenance: Annotated[str, Field(min_length=1, max_length=256)]


@dataclass(frozen=True)
class Scenario:
    manifest: Manifest
    scene: RoadScene
    network: Path

    @property
    def id(self) -> str:
        return self.manifest.id

    @property
    def profile(self) -> str:
        return self.manifest.demandProfileId


def _file(folder: Path, name: str, data: Path) -> Path:
    path = (folder / name).resolve()
    if not path.is_relative_to(data):
        raise RuntimeError(f"{folder.name}: {name} is outside the data directory")
    if not path.is_file() or not path.stat().st_size:
        raise RuntimeError(f"{folder.name}: missing {name}")
    return path


def _load(folder: Path, data: Path) -> Scenario:
    path = _file(folder, "scenario.json", data)
    if path.stat().st_size > MAX_MANIFEST_BYTES:
        raise RuntimeError(f"{folder.name}: manifest too large")
    manifest = Manifest.model_validate_json(path.read_bytes())
    _file(folder, manifest.provenance, data)
    network = _file(folder, manifest.network, data)
    road = _file(folder, manifest.roadScene, data)
    if road.stat().st_size > MAX_SCENE_BYTES:
        raise RuntimeError(f"{folder.name}: road scene too large")
    scene = RoadScene.model_validate_json(road.read_bytes())
    demand.check_profile(manifest.demandProfileId)
    demand.legal_destinations(scene)  # Every entry must reach an exit.
    return Scenario(manifest, scene, network)


def load_scenarios(roads: Path) -> dict[str, Scenario]:
    """The manifest in `roads` comes first, then subdirectories by name."""
    data = roads.parent.resolve()
    folders = [roads, *sorted(p.parent for p in roads.glob("*/scenario.json"))]
    result = {}
    for folder in folders:
        scenario = _load(folder, data)
        if scenario.id in result:
            raise RuntimeError(f"Duplicate scenario {scenario.id}")
        result[scenario.id] = scenario
    return result
