# Cached traffic evidence

`evidence.json` contains two successful public-source retrievals through String
Web Access and three observations checked against the active model inputs.
Each receipt includes the source URL, retrieval timestamp, citation, a short
excerpt, content checksums and the connected-tool transport label. No response
headers, cookies, API keys or full documents are retained.

The initial retrievals were checked on December 12, 2026 in New York
(`2026-12-13T01:59:10Z`). Source years remain 2019 and 2021 for NJTA and
2014 for the selected NYC DOT hour. The newer retrieval timestamp does not
make the measurements current traffic.

[Manual refresh and validation](../../../tools/traffic/string_sources/README.md)
operate outside the interactive application. Refresh requires a server-side
String key. Reading this cache needs no key or network access.

Sources are the [NJTA traffic analysis](https://www.njta.gov/document/nbhce-final-environmental-assessment-appendix-b-traffic/)
and [NYC DOT historical counts](https://data.cityofnewyork.us/Transportation/Traffic-Volume-Counts-Historical-/btm5-ppia).
The FDR receipt keeps the exact finite public API query used to read the
station. These source statistics are inputs and comparisons for a modeled
simulation, not a live feed or a forecast.
