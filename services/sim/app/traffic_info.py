"""Read-only explanation of the same demand inputs that produce a session's trips.

No requests to String or official websites occur on this path. Source refresh
is a separate manual task and the app remains usable with an empty source cache.
"""
from datetime import timedelta
from hashlib import sha256
import json
from pathlib import Path

from . import demand
from .contracts import TrafficEvidence, TrafficProfileInfo

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / 'data/traffic/string_sources/evidence.json'
FILES = {
    'turnpike14': ('data/traffic/demand_profiles.json', 'data/traffic/observed_counts.csv',
                   'data/traffic/peak_flows.csv', 'tools/traffic/schedule.py'),
    'fdr_lower_manhattan': ('data/traffic/fdr_lower_manhattan/demand_profiles.json',
                          'data/traffic/fdr_lower_manhattan/od_daily.csv', 'tools/traffic/fdr/schedule.py',
                          'tools/traffic/schedule.py'),
    'fifth_avenue': ('data/traffic/fifth_avenue/trips.json', 'data/traffic/fifth_avenue/vehicle-counts.csv',
                     'data/traffic/fifth_avenue/bus-service.json', 'tools/traffic/fifth/schedule.py'),
}
COUNTS = 'https://data.cityofnewyork.us/Transportation/Automated-Traffic-Volume-Counts/7ym2-wayt/data'
# Read by hand from the city's open data and kept in vehicle-counts.csv. See SOURCES.md there.
FIFTH_COUNTS = [
    dict(id='atr-27347-35846', value=1097., direction='Southbound', segment='Fifth Avenue, East 52nd to East 51st Street',
         evidenceNote='Tuesday, December 12, 2017, 5 to 6 p.m., all motor vehicles. The median of five weekdays, '
                      '1,056 to 1,251. Sets how many vehicles the model sends in from the north.'),
    dict(id='atr-27335-127616', value=626., direction='Westbound', segment='East 49th Street, between Lexington Avenue and the alley',
         evidenceNote='Thursday, November 30, 2017, 5 to 6 p.m., all motor vehicles. Outside this map. The model '
                      'assumes 49th and 51st Streets carry about as much at Fifth.'),
]
FIFTH_ASSUMPTIONS = [
    'Only one hour is modeled, a fall Tuesday from 5 to 6 p.m. Every other hour is shown as zero because nothing is '
    'known about it here, not because the street is empty. The same goes for the weekend chart.',
    'The chart counts cars and buses asking to enter, not those that got in. People on foot and bikes are not in it.',
    'The 4:45 to 5 p.m. warm-up repeats a quarter of that hour to fill the street. It is left out of the chart.',
    'Cars follow historic city counts from December 2017, less the scheduled buses. They are not a count of 2026 traffic.',
    'No count exists for 49th, 50th and 51st Streets at Fifth. Their traffic comes from counts near Lexington Avenue, '
    'and the share of cars that turn is assumed.',
    'Buses follow the MTA timetable for Tuesday, October 20, 2026. Each stop takes an assumed 20 seconds.',
    'Both layouts get exactly the same trips. Nobody changes route, time or mode because of the street or an incident.',
]


def fingerprint(scenario):
    provider = demand.quality(scenario.profile)
    if provider == 'synthetic':
        inputs = {'code': sha256(Path(demand.__file__).read_bytes()).hexdigest(),
                  'entries': [p.model_dump() for p in scenario.scene.portals if p.kind == 'entry'],
                  'lanes': [(l.id, l.widthM) for l in scenario.scene.lanes]}
    else:
        inputs = {name: sha256((ROOT / name).read_bytes()).hexdigest() for name in FILES[scenario.profile]}
    return sha256(json.dumps({'profile': scenario.profile, 'provider': provider, 'inputs': inputs},
                            sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def _profiles(scenario):
    if scenario.profile == 'fifth_avenue':
        from .street import MEASURED_SEC, load_trips, motor_trips
        trips, start, _ = load_trips()
        hour = (start + timedelta(seconds=MEASURED_SEC)).hour
        known = sum(r.departSec >= MEASURED_SEC for r in motor_trips(trips))
        return [known if h == hour else 0 for h in range(24)], [0] * 24
    if demand.quality(scenario.profile) == 'synthetic':
        lanes = sum(len(p.laneIds) * demand.FEEDER_FACTOR.get(p.id, 1)
                    for p in scenario.scene.portals if p.kind == 'entry')
        return [[h * lanes for h in hours] for hours in (demand.WEEKDAY, demand.WEEKEND)]
    if scenario.profile == 'turnpike14':
        from tools.traffic import schedule
    else:
        from tools.traffic.fdr import schedule
    model = schedule.load_model()
    return [[sum(n for _, n, _ in schedule.hourly(model, day, hour)) for hour in range(24)]
            for day in ('weekday', 'weekend')]


def _evidence(road_id):
    # The refresh tool validates receipts and source excerpts before writing them.
    # An invalid/missing cache leaves a visible data gap and cannot stop traffic.
    try:
        from tools.traffic.string_sources.cache import load_cache
        cache = load_cache(CACHE)
    except (ImportError, FileNotFoundError, ValueError, OSError):
        return []
    if not cache:
        return []
    evidence = []
    for receipt in cache['retrievals']:
        for i, observation in enumerate(receipt['observations']):
            if observation['roadId'] != road_id:
                continue
            role = {
                'historical_comparison': 'Historical comparison; the balanced estimate is labeled separately.',
                'calibration_target': 'Used as an NB-HCE segment calibration target.',
                'hourly_shape_input': 'Used to derive the hourly profile shape.',
            }.get(observation.get('calibrationRole'), '')
            note = ' '.join([observation.get('evidenceNote', ''), observation.get('period', ''), role])
            evidence.append(TrafficEvidence(
                id=f"{receipt['id']}-{i}", sourceName=receipt.get('sourceName', 'Official traffic study'),
                sourceUrl=receipt['sourceUrl'], sourceYear=observation['sourceYear'],
                retrievedAt=receipt['retrievedAt'], retrievedWith='string',
                metric=observation['metric'], value=observation['value'], units=observation['units'],
                quality=observation['quality'], direction=observation.get('direction'),
                segment=observation.get('segment'), evidenceNote=note.strip(),
            ))
    return evidence[:2]


def _fifth_info(scenario, weekday, weekend, before):
    evidence = [TrafficEvidence(sourceName='NYC DOT Automated Traffic Volume Counts', sourceUrl=COUNTS, sourceYear=2017,
                                retrievedAt='2026-12-13T00:00:00-05:00', retrievedWith=None, quality='observed',
                                metric='hourly_count', units='vehicles per hour', **count) for count in FIFTH_COUNTS]
    return TrafficProfileInfo(
        roadId=scenario.id, roadName=scenario.manifest.displayName, profileId=scenario.profile,
        basis='illustrative', metricLabel='Requested cars and buses',
        scope='Fifth Avenue from the north and 49th, 50th and 51st Streets, in their one-way directions. Vehicles per hour.',
        weekdayHourlyVehPerHour=weekday, weekendHourlyVehPerHour=weekend, assumptions=FIFTH_ASSUMPTIONS,
        evidence=evidence, retrievedAt=evidence[0].retrievedAt, modelFingerprint=before,
    )


def build_info(scenario):
    before = fingerprint(scenario)
    weekday, weekend = _profiles(scenario)
    if fingerprint(scenario) != before:
        raise ValueError('Demand inputs changed while reading the profile')
    if scenario.profile == 'fifth_avenue':
        return _fifth_info(scenario, weekday, weekend, before)
    synthetic = demand.quality(scenario.profile) == 'synthetic'
    evidence = _evidence(scenario.id)
    assumptions = [
        'The chart sums requested entries at every portal, including through and bridge traffic where present.',
        'A published count describes its named segment and period. It is not a measurement of all map entries.',
        'Trips can wait outside the map when capacity is unavailable. Requested demand is not served throughput.',
        'Weekday/weekend profiles are typical shapes. Changing the simulation date does not change the study year.',
        'Road edits and incidents change routing and capacity; both comparison runs keep the original driver schedule.',
    ]
    if synthetic:
        assumptions.append('The synthetic provider uses illustrative arrival rates; published counts are context only.')
    elif scenario.profile == 'turnpike14':
        assumptions.extend([
            'The NB-HCE peak targets use the 2021 balanced/base ratio. The 2019 toll count is historical context.',
            'I-95 through demand and the off-peak/weekend shapes are illustrative; mainline I-95 was not calibrated.',
        ])
    else:
        assumptions.extend([
            'FDR station counts shape the hourly profiles, combined with estimated OD totals and bridge traffic.',
            'Some weekend bridge profiles and route splits are illustrative. This is not a live traffic feed.',
        ])
    if not evidence:
        assumptions.append('Verified String source evidence is unavailable. The versioned demand model still works.')
    return TrafficProfileInfo(
        roadId=scenario.id, roadName=scenario.manifest.displayName, profileId=scenario.profile,
        basis='illustrative' if synthetic else 'calibrated', metricLabel='Requested network entries',
        scope='All entry portals in this map, all modeled directions and vehicle classes; vehicles per hour.',
        weekdayHourlyVehPerHour=weekday, weekendHourlyVehPerHour=weekend,
        assumptions=assumptions, evidence=evidence,
        retrievedAt=max((e.retrievedAt for e in evidence), default=None), modelFingerprint=before,
    )
