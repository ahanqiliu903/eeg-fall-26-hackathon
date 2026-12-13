from copy import deepcopy
from io import BytesIO
import json
from urllib.error import HTTPError

import pytest

from . import cache, refresh


def sources():
    return deepcopy(cache.load_cache())


def source_body(key):
    receipt = next(r for r in sources()['retrievals'] if r['id'] == key)
    if key == 'njta_exit14':
        return '**Table 7-4\n' + receipt['excerpt'] + '\n**Table 7-5'
    return '[' + receipt['excerpt'] + ']'


def test_cached_receipts_match_active_calibration_inputs():
    evidence = sources()
    assert [r['provider'] for r in evidence['retrievals']] == ['string', 'string']
    observations = [o for r in evidence['retrievals'] for o in r['observations']]
    assert [(o['value'], o['quality']) for o in observations] == [(3761,'observed'), (3238,'estimated'), (3733,'observed')]
    assert {o['roadId'] for o in observations} == {'turnpike14','fdr_lower_manhattan'}
    assert all(len(r['excerpt']) < 1000 for r in evidence['retrievals'])


@pytest.mark.parametrize('key', cache.URLS)
def test_normalization_preserves_source_semantics(key):
    result = cache.normalize(key, source_body(key), '2026-12-13T02:00:00+00:00')
    assert result['transport'] == 'http-api'
    assert result['responseSha256'] == cache.digest(source_body(key))
    assert result['observations'] == next(r for r in sources()['retrievals'] if r['id']==key)['observations']


@pytest.mark.parametrize('malformed', [None, [], {'version':1}, {'version':1,'retrievals':[None]},
    {'version':1,'retrievals':['a']}, {'version':1,'retrievals':[{}]}])
def test_malformed_cache_has_safe_validation_failure(tmp_path, malformed):
    path = tmp_path / 'cache.json'
    path.write_text(json.dumps(malformed))
    with pytest.raises(ValueError):
        cache.load_cache(path)
    assert cache.load_cache(tmp_path/'missing.json') is None


@pytest.mark.parametrize('field,value', [('provider','other'),('sourceUrl','http://127.0.0.1'),
    ('retrievedAt',None),('retrievedAt','2026-12-12T08:00:00'),('observations',[None]),
    ('responseSha256','bad'),('excerptSha256','0'*64),('excerpt',123)])
def test_invalid_receipt_is_rejected(tmp_path, field, value):
    payload=sources()
    payload['retrievals'][0][field]=value
    path=tmp_path/'cache.json'
    path.write_text(json.dumps(payload))
    with pytest.raises(ValueError):
        cache.load_cache(path)


def test_rehashed_unrelated_excerpt_is_rejected(tmp_path):
    payload=sources()
    record=payload['retrievals'][0]
    record['excerpt']='This unrelated page contains no traffic data.'
    record['excerptSha256']=cache.digest(record['excerpt'])
    path=tmp_path/'cache.json'
    path.write_text(json.dumps(payload))
    with pytest.raises(ValueError): cache.load_cache(path)


def test_changed_source_never_overwrites_current_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(refresh,'sleep',lambda _:None)
    path=tmp_path/'cache.json'
    path.write_text('unchanged')
    def changed(url,key):
        source=next(k for k,v in cache.URLS.items() if v==url)
        return source_body(source).replace('3,761','3,762')
    with pytest.raises(ValueError):
        refresh.refresh(path,'secret-test',changed)
    assert path.read_text() == 'unchanged'


def test_manual_refresh_is_atomic_and_does_not_persist_credentials(tmp_path, monkeypatch):
    monkeypatch.setattr(refresh,'sleep',lambda _:None)
    path=tmp_path/'cache.json'
    calls=[]
    def retrieve(url,key):
        calls.append((url,key))
        source=next(k for k,v in cache.URLS.items() if v==url)
        return source_body(source)
    refresh.refresh(path,'secret-test',retrieve)
    assert len(calls)==2
    assert cache.load_cache(path)
    assert 'secret-test' not in path.read_text()
    assert 'headers' not in path.read_text()


def test_fetch_uses_verified_endpoint_and_disables_challenges():
    class Reply(BytesIO):
        status=200
        headers={'x-status-code':'200'}
    def opener(request,timeout):
        assert request.full_url == 'https://request.usestring.ai/v1/fetch'
        assert request.get_method() == 'POST'
        assert timeout==45
        assert request.get_header('Authorization') == 'Bearer secret-test'
        assert json.loads(request.data)=={'url':cache.URLS['nyc_fdr_pike'],'format':'markdown','solveCaptcha':False}
        return Reply(b'[]')
    assert refresh.fetch(cache.URLS['nyc_fdr_pike'],'secret-test',opener)=='[]'
    with pytest.raises(ValueError): refresh.fetch('http://localhost','secret-test',opener)
    with pytest.raises(ValueError): refresh.fetch(cache.URLS['nyc_fdr_pike'],None,opener)


def test_access_or_balance_failure_is_sanitized_and_not_retried():
    calls=[]
    def opener(request,timeout):
        calls.append(request)
        raise HTTPError(request.full_url,402,'secret-test',{},None)
    with pytest.raises(RuntimeError,match='HTTP 402') as failure:
        refresh.fetch(cache.URLS['nyc_fdr_pike'],'secret-test',opener)
    assert 'secret-test' not in str(failure.value)
    assert len(calls)==1


@pytest.mark.parametrize('body', ['{}','[null]','["unexpected"]','null','not JSON'])
def test_changed_json_layout_fails_with_validation_error(body):
    with pytest.raises(ValueError):
        cache.normalize('nyc_fdr_pike',body,'2026-12-13T02:00:00+00:00')
