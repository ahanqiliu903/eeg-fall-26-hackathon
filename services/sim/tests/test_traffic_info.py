"""Panel values describe the actual generator, independent of the rendering clock."""
from datetime import datetime
from pathlib import Path

import pytest

from app import demand, traffic_info
from app.scenarios import load_scenarios

ROADS = Path(__file__).resolve().parents[3] / 'data/roads'


@pytest.mark.parametrize('road_id', ['turnpike14', 'fdr_lower_manhattan'])
@pytest.mark.parametrize(('date', 'day'), [('2026-12-14', 'weekday'), ('2026-12-12', 'weekend')])
def test_profile_equals_actual_frozen_hour_requests(monkeypatch, road_id, date, day):
    monkeypatch.setenv('INTERSTATE_DEMAND', 'traffic')
    scenario = load_scenarios(ROADS)[road_id]
    info = traffic_info.build_info(scenario)
    values = getattr(info, day + 'HourlyVehPerHour')
    for hour in (7, 13):
        instant = datetime.fromisoformat(date + f'T{hour:02}:00:00-05:00')
        releases = demand.freeze(scenario.scene, instant, 3600, 42, scenario.profile)
        assert values[hour] == len(releases)
    assert info.basis == 'calibrated'
    assert len(info.modelFingerprint) == 64
    assert all(e.retrievedWith == 'string' for e in info.evidence)


def test_synthetic_profile_expected_rate_is_labeled(monkeypatch):
    monkeypatch.setenv('INTERSTATE_DEMAND', 'synthetic')
    scenario = load_scenarios(ROADS)['turnpike14']
    info = traffic_info.build_info(scenario)
    weighted = sum(len(p.laneIds) * demand.FEEDER_FACTOR.get(p.id, 1)
                   for p in scenario.scene.portals if p.kind == 'entry')
    assert info.weekdayHourlyVehPerHour[7] == weighted * demand.WEEKDAY[7]
    assert info.basis == 'illustrative'
    assert any('context only' in a for a in info.assumptions)


@pytest.mark.parametrize('contents', [None, '{}', '{bad json', '{"version":1,"retrievals":[null]}'])
def test_missing_or_malformed_cache_does_not_stop_model(tmp_path, monkeypatch, contents):
    monkeypatch.setenv('INTERSTATE_DEMAND', 'traffic')
    path = tmp_path / 'evidence.json'
    if contents is not None:
        path.write_text(contents)
    monkeypatch.setattr(traffic_info, 'CACHE', path)
    scenario = load_scenarios(ROADS)['turnpike14']
    info = traffic_info.build_info(scenario)
    assert info.weekdayHourlyVehPerHour[7] > 0
    assert info.evidence == [] and info.retrievedAt is None
    assert any('unavailable' in a for a in info.assumptions)
