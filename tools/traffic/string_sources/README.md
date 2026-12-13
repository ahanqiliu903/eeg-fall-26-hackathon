# Traffic source retrieval

The cached observations in `data/traffic/string_sources/evidence.json` were
retrieved through String's connected Web Access fetch tool. They are read by
the service without a network call. There are two fixed public sources and
three normalized observations.

- NJTA Table 7-4 gives 3,761 vehicles/hour as the 2019 eastbound AM toll-derived
  average. It also gives the balanced 2021 eastbound AM estimate of 3,238,
  which is the current calibration target. The adjusted 2021 base is a different
  series and is not relabeled as an observed count.
- NYC DOT's historical dataset gives 3,733 northbound vehicles during
  07:00–08:00 on October 7, 2014 at FDR Drive between Pike Slip and Rutgers
  Slip. This row belongs to the multi-day observations used for the existing
  hourly shape. It is a single historical input, not the complete profile.

## Manual refresh

Install the locked Python environment first. Configure `STRING_API_KEY` only
in the server process environment, then run from the repository root.

```sh
.venv/bin/python -m tools.traffic.string_sources.refresh
```

The command uses the documented endpoint
`https://request.usestring.ai/v1/fetch` with Bearer authentication. It sends
`format: markdown` and `solveCaptcha: false`. It makes at most two sequential
requests, with a one-second gap, a 45-second timeout per request and a 2 MB
response limit. There are no automatic retries on access, balance, rate-limit
or challenge failures. A failure leaves the existing cache intact. Do not pass
a key in an argument, paste one into chat, or put one in a `VITE_*` variable.

String documents a keyless mode, but that mode does not accept the
`solveCaptcha` field. The refresh command requires a server-side key so it can
explicitly disable challenge solving. The interactive application needs no
key and continues using the checked-in cache if String is unavailable.

The HTTP request shape follows [Fetch overview](https://docs.usestring.ai/fetch/overview),
[authentication](https://docs.usestring.ai/get-started/authentication) and
[response formats](https://docs.usestring.ai/fetch/response-formats), reviewed
December 12, 2026. The initial receipts were fetched with the connected tool.
The HTTP client is covered by offline tests and has not been exercised with a
server key in this implementation session.

## Validation and provenance

`normalize` extracts only the configured table or station/date. It refuses a
changed layout or count and requires review before updating model inputs.
`load_cache` compares the normalized values with the active calibration CSVs,
checks the short excerpt and its SHA-256, and validates source metadata.
Malformed caches raise `ValueError`; a missing cache returns `None`. The
service can show an honest unavailable state without changing simulated demand.

The response SHA-256 identifies the text that String returned. The excerpt
SHA-256 checks the retained evidence fragment. These are integrity checks,
not cryptographic signatures or independent proof of provider identity. The
provider and transport fields record how the checked-in producer retrieved the
source. Runtime clients never receive original response headers or cookies.
Full reports, account identifiers and credentials are not stored in the cache.

Refresh does not rewrite calibration CSVs, OD schedules or hourly profiles.
Values that disagree with the active model cause a validation error. Review
those differences and regenerate the calibrated model separately if warranted.

```sh
.venv/bin/pytest -q tools/traffic/string_sources
```
