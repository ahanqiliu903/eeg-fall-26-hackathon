"""Manual source refresh. Network retrieval never runs in the interactive service."""
import argparse
from datetime import UTC, datetime
import json
import os
from pathlib import Path
import tempfile
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from .cache import CACHE, URLS, normalize

ENDPOINT = 'https://request.usestring.ai/v1/fetch'
MAX_BODY = 2_000_000


def fetch(source_url, key, opener=urlopen):
    if source_url not in URLS.values():
        raise ValueError('Only the two configured public traffic sources may be retrieved')
    if not key or '\r' in key or '\n' in key:
        raise ValueError('Set STRING_API_KEY in the server environment')
    payload = json.dumps({'url':source_url,'format':'markdown','solveCaptcha':False}).encode()
    request = Request(ENDPOINT, data=payload, headers={'Content-Type':'application/json',
                     'Authorization':'Bearer '+key}, method='POST')
    # No automatic retries or alternate access settings on refusal, rate limits,
    # balance failures or challenges. A later manual refresh can be tried.
    try:
        with opener(request, timeout=45) as response:
            upstream = int(response.headers.get('x-status-code', response.status))
            if upstream != 200:
                raise RuntimeError(f'Official source returned HTTP {upstream}; cache unchanged')
            raw = response.read(MAX_BODY + 1)
    except HTTPError as exc:
        raise RuntimeError(f'String returned HTTP {exc.code}; cache unchanged') from None
    except (URLError, TimeoutError):
        raise RuntimeError('String request unavailable; cache unchanged') from None
    if len(raw) > MAX_BODY:
        raise RuntimeError('Source response exceeds size limit; cache unchanged')
    text = raw.decode('utf-8')
    if any(token in text.lower() for token in ('access denied', 'verify you are human', 'captcha required')):
        raise RuntimeError('Source refused access; cache unchanged')
    return text


def refresh(output=CACHE, key=None, retriever=fetch):
    key = key or os.getenv('STRING_API_KEY')
    if not key:
        raise ValueError('Set STRING_API_KEY in the server environment')
    receipts = []
    for index,(name,url) in enumerate(URLS.items()):
        if index:
            sleep(1)  # Manual refresh uses two bounded requests, never a clock loop.
        body = retriever(url, key)
        receipts.append(normalize(name, body, datetime.now(UTC).isoformat()))
    cache = dict(version=1, retrievals=receipts)
    path = Path(output)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', dir=path.parent, encoding='utf-8', delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(cache, stream, ensure_ascii=False, indent=2)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
    temporary.replace(path)
    return cache


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=CACHE)
    args=parser.parse_args()
    try:
        cache=refresh(args.output)
    except (ValueError, RuntimeError) as exc:
        parser.exit(1, str(exc)+'\n')
    print(f"Cached {sum(len(r['observations']) for r in cache['retrievals'])} verified observations from String.")


if __name__ == '__main__':
    main()
