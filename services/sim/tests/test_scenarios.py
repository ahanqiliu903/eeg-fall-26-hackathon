"""Several roads behind one API, with the fake engine from test_api."""
from datetime import datetime
import os
from pathlib import Path
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

from app import demand, sessions
from app.main import ROADS, create_app
from app.scenarios import load_scenarios
from test_api import ORIGIN, ClockEngine, start, write_scenario

TURNPIKE, FDR = "turnpike14", "fdr_lower_manhattan"


@pytest.fixture
def roads(tmp_path, monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN["origin"])
    monkeypatch.setenv("INTERSTATE_DEMAND", "synthetic")
    root = write_scenario(tmp_path / "data/roads", TURNPIKE)
    write_scenario(root / "fdr", FDR)
    (root / "source").mkdir()  # Folders without a manifest are not roads.
    (root / "source/road_scene.json").write_text("not a scene")
    return root


def test_each_session_gets_its_own_road(roads, monkeypatch):
    built, planned = [], []

    def engine(scene, network, *args):
        built.append((scene.version, network))
        return ClockEngine(scene, network, *args)

    def freeze(scene, start, duration, seed, profile):
        planned.append((scene.version, profile))
        return ()

    monkeypatch.setattr(sessions, "Engine", engine)
    monkeypatch.setattr(demand, "freeze", freeze)
    with TestClient(create_app(roads)) as client:
        listed = client.get("/api/scenes").json()
        assert [s["id"] for s in listed] == [TURNPIKE, FDR]
        for s in listed:
            assert s["name"] == s["id"] + " road" and s["quality"] == "synthetic"
            assert client.get(f"/api/scenes/{s['id']}").json()["version"] == s["version"]
        unknown = dict(sceneId="source", startTimeISO="2026-12-12T00:00:00-05:00", seed=1, speedTarget=0)
        assert client.post("/api/sessions", json=unknown).status_code == 404
        assert client.get("/api/scenes/source").status_code == 404
        # More switches than MAX_ENGINES allows at once. Each must free its engines.
        monkeypatch.setattr(client.app.state.sessions.starts, "limit", 100)
        order = [TURNPIKE, FDR] * 3
        for key in order:
            info = start(client, sceneId=key, compare=True)
            assert (info["sceneId"], info["sceneVersion"]) == (key, key + "-v1")
            assert client.delete(f"/api/sessions/{info['scenarioId']}").status_code == 204
            assert client.app.state.sessions.used == 0
        folders = {TURNPIKE: roads.resolve(), FDR: roads.resolve() / "fdr"}
        assert built == [(k + "-v1", folders[k] / "net.xml") for k in order for _ in range(2)]
        assert planned == [(k + "-v1", k) for k in order]


def test_both_roads_run_side_by_side(roads, monkeypatch):
    monkeypatch.setattr(sessions, "Engine", ClockEngine)
    monkeypatch.setattr(demand, "DEFAULT_DURATION_SEC", 60)
    with TestClient(create_app(roads)) as client:
        ids = [start(client, sceneId=k)["scenarioId"] for k in (TURNPIKE, FDR)]
        assert client.app.state.sessions.used == 2
        assert client.delete(f"/api/sessions/{ids[0]}").status_code == 204
        assert client.get(f"/api/sessions/{ids[1]}/metrics").status_code == 200
        assert client.delete(f"/api/sessions/{ids[1]}").status_code == 204


@pytest.mark.parametrize("changes", [
    {"network": "../net.xml"}, {"roadScene": "/etc/hosts"}, {"network": "missing.net.xml"},
    {"provenance": "../../../outside.json"}, {"provenance": "/etc/hosts"}, {"provenance": "gone.json"},
    {"demandProfileId": "os"}, {"id": "Bad/Id"}, {"id": TURNPIKE}, {"extra": 1},
])
def test_bad_manifest_stops_startup(roads, changes):
    (roads.parent.parent / "outside.json").write_text("{}")
    write_scenario(roads / "fdr", FDR, **changes)
    with pytest.raises((RuntimeError, ValueError)), TestClient(create_app(roads)):
        pass


def test_symlink_cannot_leave_data(roads, tmp_path):
    (tmp_path / "secret.xml").write_text("<net/>")
    (roads / "fdr/link.xml").symlink_to(tmp_path / "secret.xml")
    write_scenario(roads / "fdr", FDR, network="link.xml")
    with pytest.raises(RuntimeError, match="outside"):
        load_scenarios(roads)


def test_missing_default_road_stops_startup(roads):
    (roads / "scenario.json").unlink()
    with pytest.raises(RuntimeError, match="scenario.json"):
        load_scenarios(roads)


def test_unknown_profile_is_never_scheduled(roads):
    scene = load_scenarios(roads)[TURNPIKE].scene
    with pytest.raises(ValueError, match="profile"):
        demand.freeze(scene, datetime(2026, 12, 14, 8, tzinfo=demand.NY), 60, 1, "tools.traffic.schedule")


def test_shipped_turnpike_is_first():
    scenario = next(iter(load_scenarios(ROADS).values()))
    assert (scenario.id, scenario.manifest.displayName) == (TURNPIKE, "NJ Turnpike / Exit 14 — EWR")


def test_profiles_load_without_the_repository_root_on_the_path(tmp_path):
    """The plain `uvicorn` command starts with only services/sim on the path."""
    sim = Path(__file__).resolve().parents[1]
    code = (f"import sys; sys.path.insert(0, {str(sim)!r}); from app import demand; "
            "[demand.check_profile(name) for name in demand.PROFILES]")
    env = {k: v for k, v in os.environ.items() if k not in {"PYTHONPATH", "INTERSTATE_DEMAND"}}
    subprocess.run([sys.executable, "-c", code], cwd=tmp_path, env=env, check=True)
