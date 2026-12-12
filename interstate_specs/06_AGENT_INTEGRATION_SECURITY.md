# Agent F — Integration, Deployment, Testing & Security

**Read `00_MASTER_SPEC.md` first. Own:** `infra/**`, `tests/integration/**`, `.github/**`. **Root project config and shared contracts are orchestrator-owned**; propose patches via a PR/comment, don't simultaneously edit same files. **Recommended:** fast strong Codex or Claude Sonnet class; stronger model for security review.

## Mission
Ensure agents can merge safely and finished product can be opened by a judge; preserve data honesty and no exposed secrets.

## Tasks
1. Create `infra/docker-compose.yml` for `sim` backend and `web` dev, with health checks and stable local ports. SUMO binaries pinned to a tested image/version; avoid compiling from scratch during demo setup.
2. Orchestrator configures Netlify SPA with env `VITE_API_BASE_URL` **only for public backend URL**. Production SUMO runs on a persistent Docker/WebSocket host; backend-specific provider secrets stay server-side.
3. Browser E2E: home > start Exit 14 > see vehicles > change time > select/close lane > spawn rollover > X-Ray > clear > compare > verify metrics. If a feature isn't ready, hide/disable honestly, no fake pass.
4. Synthetic network test in CI verifies lane restrictions and deterministic baseline. Integration test checks WS snapshot connection/reconnect, stale state, origin restrictions and resource cleanup.
5. Set `.gitignore` to ignore `.env*` except `.env.example`, `*.pem`, `*service-account*.json`, local credentials, uploads, session exports with PII, raw HTTP cookies. Review bundle for secret strings.
6. Provider adapters must have timeout/retry/backoff, finite rate limits; only allow trusted official data-source URLs. No arbitrary URL proxy endpoints.
7. CORS allowlist (no `*` with credentials), WS origin and session checks; random session IDs and TTL; payload/complexity rate caps, no raw Python executed from API; protect the server from unbounded SUMO processes and large vehicle counts.
8. Create minimal threat model (`infra/SECURITY.md`) and clean install/readme recommendations; confirm demo works with no API keys using baked datasets.
9. Add benchmark for simulation 60x and renderer FPS, report if below target. No silent speed lies.

## Handoffs
Use integration PRs when all contracts stable. Any version mismatch or missing lane mapping goes to coordinator. Ensure users can run product without personal data or precise geolocation.
