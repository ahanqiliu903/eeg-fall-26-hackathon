import json

import pytest
from fastapi.testclient import TestClient

from app.contracts import RunReport, TestDefinition as TrafficTest
from app.main import ROADS, create_app
from test_advance import compiled, wait_for
from test_api import command, start

EXPERIMENTS = ROADS.parent / "experiments"


@pytest.mark.parametrize("folder,winning,tempting", [
    ("exit14-westbound", "exit14-westbound/design.json", None),
    ("exit14-northbound", "exit14/designs/northbound-bypass.json", "exit14/designs/widen-extension.json"),
])
def test_table_objective_rewards_a_different_edit(folder, winning, tempting, tmp_path, monkeypatch):
    monkeypatch.setenv("INTERSTATE_BUNDLE_CACHE", str(tmp_path / "bundles"))
    monkeypatch.setenv("INTERSTATE_DEMAND", "traffic")
    test = TrafficTest.model_validate_json((EXPERIMENTS / folder / "test.json").read_bytes())
    winner = json.loads((EXPERIMENTS / winning).read_text())
    alternative = json.loads((EXPERIMENTS / tempting).read_text()) if tempting else {
        **winner,
        "revisionId": "shared-westbound-lane",
        "edits": [{
            "type": "setConnection", "action": "add",
            "from": {"roadId": "hce_wb_in", "laneIndex": 0},
            "to": {"roadId": "hxt", "laneIndex": 1},
        }],
    }

    with TestClient(create_app()) as client:
        assert test.model_dump(mode="json") in client.get("/api/tests").json()

        def run(design, compare=False):
            bundle = compiled(client, design)
            info = start(client, testId=test.id, bundleId=bundle["bundleId"], speedTarget=0, compare=compare)
            key = info["scenarioId"]
            assert command(client, key, "ADVANCE_TO", {"simSec": test.cutoffSec}).status_code == 200
            wait_for(client, key, test.cutoffSec)
            ids = (key, info["baselineId"]) if compare else (key,)
            reports = [RunReport.model_validate(client.get(f"/api/sessions/{report_id}/report").json())
                       for report_id in ids]
            assert client.delete(f"/api/sessions/{key}").status_code == 204
            return reports

        edited, original = run(winner, compare=True)
        [tradeoff] = run(alternative)

    assert all(r.test == test and r.status == "complete" for r in (original, edited, tradeoff))
    assert original.scheduleHash == edited.scheduleHash == tradeoff.scheduleHash
    assert all(result.state == "met" for result in edited.objectiveResults)
    assert any(result.state == "missed" for result in original.objectiveResults)
    assert any(result.state == "missed" for result in tradeoff.objectiveResults)
    assert edited.totals.unreachable == 0
