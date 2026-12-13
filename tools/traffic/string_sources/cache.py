"""Normalize two fixed public sources and verify them against the active inputs."""
from datetime import datetime
from hashlib import sha256
import csv
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / 'data/traffic/string_sources/evidence.json'
URLS = {
    'njta_exit14': 'https://www.njta.gov/document/nbhce-final-environmental-assessment-appendix-b-traffic/',
    'nyc_fdr_pike': 'https://data.cityofnewyork.us/resource/btm5-ppia.json?%24where=segmentid%3D%27240867%27%20AND%20direction%3D%27NB%27&%24limit=50000',
}
NAMES = {'njta_exit14': 'NJTA NB-HCE Traffic Analysis, Table 7-4',
         'nyc_fdr_pike': 'NYC DOT Traffic Volume Counts, Historical'}
CITATIONS = {'njta_exit14': 'Table 7-4, report p. 47, PDF p. 61; NB-HCE between Interchanges 14 and 14A',
             'nyc_fdr_pike': 'Socrata dataset btm5-ppia, segment 240867, NB, 2014-10-07, _7_00_8_00am'}
HASH = re.compile(r'^[a-f0-9]{64}$')


def digest(text):
    return sha256(text.encode()).hexdigest()


def observation(key, road, year, metric, value, direction, segment, quality, period, role, note):
    return dict(id=key, roadId=road, sourceYear=year, metric=metric, value=value,
                units='veh/hour', direction=direction, segment=segment, quality=quality,
                period=period, calibrationRole=role, evidenceNote=note)


def _normalize(key, body, retrieved_at, transport):
    if key not in URLS or not isinstance(body, str) or len(body.encode()) > 2_000_000:
        raise ValueError('Unknown or oversized evidence source')
    if transport not in {'http-api', 'connected-tool'}:
        raise ValueError('Unknown String transport')
    if datetime.fromisoformat(retrieved_at).utcoffset() is None:
        raise ValueError('Retrieval timestamp requires UTC offset')
    if key == 'njta_exit14':
        heading = '**Table 7-4'
        at = body.find(heading)
        end = body.find('**Table 7-5', at + len(heading))
        if at < 0 or end < 0:
            raise ValueError('Table 7-4 missing; review updated source layout')
        table = body[at:end]
        # The PDF extractor places the EB 2021 column after the rest of the table.
        # Require that value and the 2019 EB value; preserve both as independently
        # typed evidence, without treating the adjusted 2021 base as observed.
        row = re.search(r'\|7:00 AM\|Avg\.\|([\d,]+)\|1\.16\|2,917\|2,600\|', table)
        if not row or not re.search(r'\n3,238\s*\n', table):
            raise ValueError('Traffic table changed; review before replacing model inputs')
        observed = int(row.group(1).replace(',', ''))
        if observed != 3761:
            raise ValueError('Published count differs from calibrated input')
        excerpt = row.group(0) + '\n[Column extracted separately]\n3,238'
        segment = 'I-78 NB-HCE, Interchanges 14–14A'
        items = [
            observation('njta_2019_eb_am', 'turnpike14', 2019, 'peak_hour_volume', observed,
                'EB', segment, 'observed', 'Typical Tue–Thu 07:00–08:00', 'historical_comparison',
                'Average 2019 toll-derived count; not a December 2026 observation.'),
            observation('njta_2021_eb_am_balanced', 'turnpike14', 2021, 'peak_hour_volume', 3238,
                'EB', segment, 'estimated', 'Weekday 07:00–08:00', 'calibration_target',
                'Balanced field-network estimate used by the existing calibration, not a raw count.'),
        ]
    else:
        try:
            records = json.loads(body)
        except json.JSONDecodeError as exc:
            raise ValueError('Expected public traffic JSON') from exc
        records = [r for r in records if r.get('segmentid') == '240867' and r.get('direction') == 'NB'
                   and r.get('date') == '2014-10-07T00:00:00.000']
        if len(records) != 1:
            raise ValueError('Historical station/date missing or ambiguous')
        record = records[0]
        value = int(record['_7_00_8_00am'])
        if value != 3733:
            raise ValueError('Historical count changed; review active profile first')
        selected = {field: record[field] for field in
                    ('segmentid','roadway_name','from','to','direction','date','_7_00_8_00am')}
        excerpt = json.dumps(selected, ensure_ascii=False, sort_keys=True)
        items = [observation('fdr_2014_nb_pike_07', 'fdr_lower_manhattan', 2014, 'hourly_count', value,
            'NB', 'FDR Drive, Pike Slip to Rutgers Slip', 'observed',
            '2014-10-07 07:00–08:00 America/New_York', 'hourly_shape_input',
            'One historical hour in the multi-day observations used to derive the current hourly shape.')]
    receipt = dict(id=key, provider='string', transport=transport, sourceName=NAMES[key], sourceUrl=URLS[key],
                   retrievedAt=retrieved_at, responseSha256=digest(body), excerptSha256=digest(excerpt),
                   excerpt=excerpt, citation=CITATIONS[key], observations=items)
    verify_receipt(receipt)
    return receipt


def _verify_receipt(receipt):
    if not isinstance(receipt, dict) or set(receipt) != {'id','provider','transport','sourceName','sourceUrl','retrievedAt','responseSha256','excerptSha256','excerpt','citation','observations'}:
        raise ValueError('Invalid source receipt fields')
    key = receipt.get('id')
    if (key not in URLS or receipt.get('provider') != 'string' or
        receipt.get('transport') not in {'http-api','connected-tool'} or
        receipt.get('sourceUrl') != URLS[key] or receipt.get('sourceName') != NAMES[key] or
        receipt.get('citation') != CITATIONS[key] or
        not HASH.fullmatch(receipt.get('responseSha256', '')) or
        not isinstance(receipt.get('excerpt'), str) or len(receipt['excerpt']) > 4096 or
        receipt.get('excerptSha256') != digest(receipt['excerpt']) or
        datetime.fromisoformat(receipt.get('retrievedAt', '')).utcoffset() is None):
        raise ValueError('Invalid source receipt')
    observations = receipt.get('observations')
    if not isinstance(observations, list) or not 1 <= len(observations) <= 2:
        raise ValueError('Invalid evidence observations')
    if key == 'njta_exit14':
        if ('|7:00 AM|Avg.|3,761|1.16|2,917|2,600|' not in receipt['excerpt'] or
                not re.search(r'\n3,238(?:\s|$)', receipt['excerpt'])):
            raise ValueError('Evidence excerpt does not bind the normalized values')
        with (ROOT / 'data/traffic/observed_counts.csv').open() as f:
            counts = {(r['source_id'], r['direction'], int(r['year']), int(r['hour_local'])): int(r['veh_per_hour'])
                      for r in csv.DictReader(f)}
        expected = [('njta_2019_eb_am', 'toll', 2019, 'observed', 'historical_comparison'),
                    ('njta_2021_eb_am_balanced', 'balanced', 2021, 'estimated', 'calibration_target')]
        if len(observations) != 2:
            raise ValueError('Missing NJTA comparison or target')
        for item, (oid, series, year, quality, role) in zip(observations, expected):
            if (item.get('id'), item.get('roadId'), item.get('sourceYear'), item.get('metric'),
                item.get('units'), item.get('direction'), item.get('quality'), item.get('calibrationRole'),
                item.get('value')) != (oid, 'turnpike14', year, 'peak_hour_volume', 'veh/hour', 'EB',
                quality, role, counts[series, 'EB', year, 7]):
                raise ValueError('Cached NJTA evidence differs from active input')
    else:
        excerpt = json.loads(receipt['excerpt'])
        if excerpt != {'segmentid':'240867','roadway_name':'FDR Drive','from':'Pike Slip','to':'Rutgers Slip',
                       'direction':'NB','date':'2014-10-07T00:00:00.000','_7_00_8_00am':'3733'}:
            raise ValueError('Evidence excerpt does not bind the normalized value')
        with (ROOT / 'data/traffic/fdr_lower_manhattan/matched_observations.csv').open() as f:
            matches = [r for r in csv.DictReader(f) if r['station'] == 'fdr_nb_pike' and
                       r['date'] == '2014-10-07' and r['hour_local'] == '7']
        item = observations[0]
        if (len(observations) != 1 or len(matches) != 1 or
            (item.get('id'),item.get('roadId'),item.get('sourceYear'),item.get('metric'),item.get('units'),
             item.get('direction'),item.get('quality'),item.get('calibrationRole'),item.get('value')) !=
            ('fdr_2014_nb_pike_07','fdr_lower_manhattan',2014,'hourly_count','veh/hour','NB','observed',
             'hourly_shape_input',int(matches[0]['vehicles']))):
            raise ValueError('Cached FDR evidence differs from active input')
    for item in observations:
        if (type(item.get('value')) not in (int,float) or not item['value'] >= 0 or
            not all(isinstance(item.get(k), str) and 0 < len(item[k]) <= 2048
                    for k in ('segment','period','evidenceNote'))):
            raise ValueError('Invalid evidence annotation')
    return receipt


def verify_receipt(receipt):
    try:
        return _verify_receipt(receipt)
    except (KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError('Malformed evidence receipt') from exc


def _load_cache(path):
    path = Path(path)
    if not path.exists():
        return None
    if path.stat().st_size > 64_000:
        raise ValueError('Evidence cache too large')
    cache = json.loads(path.read_text())
    if not isinstance(cache, dict) or set(cache) != {'version','retrievals'} or cache['version'] != 1:
        raise ValueError('Unknown evidence cache')
    receipts = cache['retrievals']
    if not isinstance(receipts, list) or len(receipts) > 2 or len({r['id'] for r in receipts}) != len(receipts):
        raise ValueError('Invalid evidence receipt list')
    for receipt in receipts:
        verify_receipt(receipt)
    return cache


def load_cache(path=CACHE):
    try:
        return _load_cache(path)
    except (KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError('Malformed evidence cache') from exc


def normalize(key, body, retrieved_at, transport='http-api'):
    try:
        return _normalize(key, body, retrieved_at, transport)
    except (KeyError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError('Malformed source content; review before replacing the cache') from exc
