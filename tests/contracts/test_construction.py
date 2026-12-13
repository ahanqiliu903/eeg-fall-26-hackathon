import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app import contracts as c

FIXTURES = Path(__file__).resolve().parents[2] / "packages/contracts/fixtures"


def fixture(name):
    return json.loads((FIXTURES / f"{name}.json").read_text())


@pytest.mark.parametrize("name", ["design-unchanged", "design-ramp"])
def test_design_round_trip(name):
    design = fixture(name)
    assert c.DesignRevision.model_validate(design).model_dump(mode="json") == design


def test_invalid_road_reference():
    roads = ["n_e", "hce_eb_out"]
    assert c.validate_design_references(c.DesignRevision.model_validate(fixture("design-ramp")), roads) == []
    invalid = c.DesignRevision.model_validate(fixture("design-invalid-reference"))
    assert [d.model_dump(mode="json") for d in c.validate_design_references(invalid, roads)] == [{
        "code": "UNKNOWN_ROAD", "severity": "error", "revisionId": invalid.revisionId,
        "roadId": "missing-carriageway", "message": 'Edit 3: road "missing-carriageway" is unavailable.',
    }]


def test_report_accounting():
    report = fixture("run-report")
    assert c.RunReport.model_validate(report).model_dump(mode="json") == report
    with pytest.raises(ValidationError, match="do not reconcile"):
        c.MovementCounts.model_validate(dict(report["movements"][0], waiting=3))


def test_alert_accepts_original_fields():
    alert = fixture("run-report")["alerts"][0]
    for field in ("title", "detail", "count", "trend", "tail", "movements"):
        del alert[field]
    assert c.TrafficAlert.model_validate(alert).model_dump(mode="json") == alert


def test_session_extensions():
    session = fixture("session")
    report = fixture("run-report")
    bundle = report["bundle"]["bundleId"]
    request = dict(session["request"], bundleId=bundle, referenceBundleId=bundle, testId=report["test"]["id"])
    info = dict(session["info"], bundleId=bundle, referenceBundleId=bundle, referenceSceneVersion="reference")
    advance = dict(session["command"], type="ADVANCE_TO", payload={"simSec": 240})
    frame = dict(fixture("frames")[0], movements=report["movements"], alerts=report["alerts"],
                 objectiveProgress=report["objectiveResults"])
    for schema, document in [(c.SessionRequest, request), (c.SessionInfo, info),
                             (c.SimulationCommand, advance), (c.SimulationSnapshot, frame)]:
        assert schema.model_validate(document).model_dump(mode="json") == document
