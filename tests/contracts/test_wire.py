import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app import contracts as c

fixtures = Path(__file__).resolve().parents[2] / "packages/contracts/fixtures"
session = json.loads((fixtures / "session.json").read_text())
frames = json.loads((fixtures / "frames.json").read_text())


@pytest.mark.parametrize(("schema", "value"), [
    (c.RoadScene, json.loads((fixtures / "scene.json").read_text())),
    (c.SceneSummary, session["summary"]), (c.SessionRequest, session["request"]),
    (c.SessionInfo, session["info"]), (c.TripRelease, session["release"]),
    (c.SimulationCommand, session["command"]), (c.CommandAck, session["ack"]),
    (c.ExperimentDefinition, session["experiment"]),
    *((c.SimulationSnapshot, f) for f in frames),
])
def test_wire_round_trip(schema, value):
    assert schema.model_validate_json(json.dumps(value)).model_dump(mode="json") == value


@pytest.mark.parametrize(("kind", "payload"), [
    ("SET_SPEED", {"speedTarget": 121}), ("HARD_BRAKE", {"durationSec": 31, "vehicleId": "t"}),
    ("CLEAR", {"laneId": "x"}), ("TRUCK_ROLLOVER", {"durationSec": 60}),
    ("FALLEN_TREE", {"laneId": "a", "durationSec": -1}),
])
def test_reject_malformed_command(kind, payload):
    with pytest.raises(ValidationError):
        c.SimulationCommand.model_validate(dict(session["command"], type=kind, payload=payload))


def test_aircraft_must_be_fictional():
    event = session["experiment"]["changes"][0]
    with pytest.raises(ValidationError):
        c.SimulationEvent.model_validate(dict(event, type="AIRCRAFT_OBSTRUCTION", fictional=False))


@pytest.mark.parametrize('speed', [0, 1, 2, 37, 119, 120])
def test_slider_rates(speed):
    command = dict(session['command'], type='SET_SPEED', payload={'speedTarget': speed})
    assert c.SimulationCommand.model_validate(command).payload.speedTarget == speed


@pytest.mark.parametrize('speed', [-1, 121, 30.5, True])
def test_reject_invalid_slider_rates(speed):
    with pytest.raises(ValidationError):
        c.SimulationCommand.model_validate(dict(session['command'], type='SET_SPEED', payload={'speedTarget': speed}))
