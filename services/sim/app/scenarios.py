"""Load every playable road from its scenario.json manifest. See README for the format.

A manifest with a `proposal` and a `window` describes two layouts of one street. See docs/fifth/LIVE.md.
"""

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Self

from pydantic import Field, model_validator

from . import demand
from .contracts import CompiledBundleReference, Id, LayoutId, RoadScene, SceneWindow, Wire

MAX_MANIFEST_BYTES = 16_384
MAX_SCENE_BYTES = 64_000_000
NAME = r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$"
FileName = Annotated[str, Field(pattern=NAME, max_length=128)]


class Proposal(Wire):
    roadScene: FileName
    network: FileName


class Manifest(Wire):
    id: Annotated[str, Field(pattern=r"^[a-z0-9_]+$", max_length=64)]
    displayName: Id
    region: Id
    roadScene: FileName
    network: FileName
    demandProfileId: Id
    provenance: Annotated[str, Field(min_length=1, max_length=256)]
    proposal: Proposal | None = None
    window: SceneWindow | None = None

    @model_validator(mode="after")
    def complete_street(self) -> Self:
        if (self.proposal is None) != (self.window is None):
            raise ValueError("A proposal and a window go together")
        if self.window and self.window.openSec >= self.window.durationSec:
            raise ValueError("The window closes before it opens")
        return self


@dataclass(frozen=True, kw_only=True)
class Bundle:
    """One compiled network with its matching scene, and the demand profile it is tested under."""
    id: str
    scene: RoadScene
    network: Path
    profile: str
    reference: CompiledBundleReference | None = None
    layout: LayoutId | None = None


@dataclass(frozen=True, kw_only=True)
class Scenario(Bundle):
    """A bundle shipped with the game. Its scene decides which trips are requested,
    so unlike a redesign it must have a route for all of them."""
    manifest: Manifest
    proposal: Bundle | None = None

    @property
    def window(self) -> SceneWindow | None:
        return self.manifest.window

    @property
    def layouts(self) -> dict[LayoutId, Bundle]:
        return {"existing": self, "proposal": self.proposal} if self.proposal else {}


def _file(folder: Path, name: str, data: Path) -> Path:
    path = (folder / name).resolve()
    if not path.is_relative_to(data):
        raise RuntimeError(f"{folder.name}: {name} is outside the data directory")
    if not path.is_file() or not path.stat().st_size:
        raise RuntimeError(f"{folder.name}: missing {name}")
    return path


def _scene(folder: Path, name: str, data: Path) -> RoadScene:
    path = _file(folder, name, data)
    if path.stat().st_size > MAX_SCENE_BYTES:
        raise RuntimeError(f"{folder.name}: road scene too large")
    return RoadScene.model_validate_json(path.read_bytes())


def load_bundle(folder: Path, profile: str = "turnpike14") -> Bundle:
    """Load a compiled redesign, named by its folder. Its files may not be links out of it.

    Unlike a scenario it may disconnect portals. `profile` is the base scenario's.
    Raises RuntimeError or ValueError when the folder is not a complete bundle.
    """
    if not re.fullmatch(NAME, folder.name):
        raise RuntimeError("Invalid bundle name")
    data = folder.parent.resolve() / folder.name
    scene = _scene(folder, "scene.json", data)
    report = _file(folder, "report.json", data)
    if report.stat().st_size > MAX_SCENE_BYTES:
        raise RuntimeError(f"{folder.name}: report too large")
    reference = CompiledBundleReference.model_validate_json(report.read_bytes())
    if (reference.bundleId, reference.sceneVersion) != (folder.name, scene.version):
        raise RuntimeError(f"{folder.name}: report describes another bundle")
    return Bundle(id=folder.name, scene=scene, network=_file(folder, "network.net.xml", data),
                  profile=profile, reference=reference)


def _load(folder: Path, data: Path) -> Scenario:
    path = _file(folder, "scenario.json", data)
    if path.stat().st_size > MAX_MANIFEST_BYTES:
        raise RuntimeError(f"{folder.name}: manifest too large")
    manifest = Manifest.model_validate_json(path.read_bytes())
    _file(folder, manifest.provenance, data)
    network = _file(folder, manifest.network, data)
    scene = _scene(folder, manifest.roadScene, data)
    demand.check_profile(manifest.demandProfileId)
    demand.legal_destinations(scene)  # Every entry must reach an exit.
    proposal = None
    if manifest.proposal:
        other = _scene(folder, manifest.proposal.roadScene, data)
        demand.legal_destinations(other)
        if other.version == scene.version:
            raise RuntimeError(f"{folder.name}: both layouts have the same version")
        proposal = Bundle(id=manifest.id, scene=other, network=_file(folder, manifest.proposal.network, data),
                          profile=manifest.demandProfileId, layout="proposal")
    return Scenario(id=manifest.id, scene=scene, network=network, profile=manifest.demandProfileId,
                    manifest=manifest, proposal=proposal, layout="existing" if proposal else None)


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
