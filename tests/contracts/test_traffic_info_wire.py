import json
from pathlib import Path
import pytest
from app.contracts import TrafficProfileInfo

PROFILES = json.loads((Path(__file__).resolve().parents[2] / 'packages/contracts/fixtures/traffic-info.json').read_text())


@pytest.mark.parametrize('profile', PROFILES)
def test_cached_profile_wire_round_trip(profile):
    assert TrafficProfileInfo.model_validate_json(json.dumps(profile)).model_dump(mode='json') == profile
