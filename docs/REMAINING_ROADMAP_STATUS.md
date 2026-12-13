# Remaining roadmap tasks

Updated after E083. The remaining inventory is E084–E088: 5 unchecked items.

## M4 — CLI and developer experience

- [x] **E045** — Add `--output json` for scripting. _(todo.md:130)_
- [x] **E046** — Add clear errors and non-zero exit codes. _(todo.md:131)_
- [x] **E047** — Add local context selection and API endpoint configuration. _(todo.md:132)_
- [x] **E048** — Add shell completion later, after command shapes stabilize. _(todo.md:133)_

## M5 — Security baseline

- [x] **E049** — Add project-scoped authorization; authenticated organization membership lookup and resource policy checks are implemented. _(todo.md:138)_
- [x] **E050** — Add API key lifecycle with hashed one-time-display bearer credentials and revocation. _(todo.md:139)_
- [x] **E051** — Add input size limits and bounded per-client rate limits. _(todo.md:140)_
- [x] **E052** — Keep PostgreSQL, Qdrant, and internal runtimes private by default. _(todo.md:141)_
- [x] **E053** — Redact secrets, prompts, signed URLs, and request bodies from logs. _(todo.md:142)_
- [x] **E054** — Add metadata-only audit events for authentication and resource mutations; sensitive payloads are excluded. _(todo.md:143)_
- [x] **E055** — Add default-deny egress policy abstraction with HTTPS host allowlists and private-IP blocking. _(todo.md:144)_
- [x] **E056** — Define the production sandbox boundary and retain trusted local execution as the only current mode. _(todo.md:145)_
- [x] **E057** — Add image signing, SBOM generation, and image scanning workflows. _(todo.md:146)_
- [x] **E058** — Run a cross-project and cross-organization authorization test suite. _(todo.md:147)_

## M6 — Observability and operations

- [x] **E059** — Add metrics for API requests, latency, errors, and readiness. The API exposes Prometheus text metrics for request totals, latency buckets, error totals, and dependency readiness at `/metrics`. _(todo.md:151)_
- [x] **E060** — Add resource reconciliation metrics. Database-instance provisioning exposes reconciliation attempt totals and duration histograms labeled by resource, operation, and outcome. _(todo.md:152)_
- [x] **E061** — Add outbox backlog and publish-failure metrics. The publisher records due backlog, successful publishes, and failed publish attempts and exposes them in Prometheus text format. _(todo.md:153)_
- [x] **E062** — Add Qdrant health and query metrics. The adapter records health checks, health failures, vector queries, query failures, and bounded latency histograms, surfaced through the API metrics endpoint when Qdrant is configured. _(todo.md:154)_
- [x] **E063** — Add agent invocation, timeout, crash, and dependency metrics. Trusted agent invocations now expose totals, bounded outcome-kind counters, and duration histograms, including timeout and crash outcomes. _(todo.md:155)_
- [x] **E064** — Add trace/request correlation. The API preserves or generates `X-Request-ID` and `X-Trace-ID`, propagates both through request context, and emits both in structured access logs. _(todo.md:156)_
- [x] **E065** — Add backup and restore runbooks. Added `docs/OPERATIONS_BACKUP_RESTORE.md` covering PostgreSQL dumps, Qdrant snapshots, migration and image rollback boundaries, validation, retention, and data-loss warnings. _(todo.md:157)_
- [x] **E066** — Add failure-injection tests for PostgreSQL, Qdrant, and agent processes. Added deterministic unavailable-PostgreSQL and unavailable-Qdrant tests plus the existing bounded agent timeout/crash tests, documented in `docs/FAILURE_INJECTION_TESTING.md`. _(todo.md:158)_
- [x] **E067** — Add operational dashboards after metric names stabilize. Added the versioned Grafana dashboard at `Monitoring-and-Logging/dashboards/archon-overview.json` for API, reconciliation, outbox, and Qdrant signals. _(todo.md:159)_

## M7 — Kubernetes and production expansion

- [ ] **E068** — Define CRD projection from the core v1 resource model. _(todo.md:165)_
- [ ] **E069** — Implement controller/reconciler interfaces shared with local mode. _(todo.md:166)_
- [ ] **E070** — Implement transactional outbox publisher to NATS JetStream. _(todo.md:167)_
- [ ] **E071** — Add Qdrant Kubernetes deployment/operator integration. _(todo.md:168)_
- [ ] **E072** — Add resource requests, limits, security contexts, and NetworkPolicies. _(todo.md:169)_
- [ ] **E073** — Add liveness/readiness/startup probes. _(todo.md:170)_
- [ ] **E074** — Add Secrets/ConfigMaps and external dependency configuration. _(todo.md:171)_
- [ ] **E075** — Add PodDisruptionBudgets and migration Jobs. _(todo.md:172)_
- [ ] **E076** — Add backup/restore controllers. _(todo.md:173)_
- [ ] **E077** — Add gVisor runtime integration. _(todo.md:174)_
- [ ] **E078** — Add HA installation documentation and tested Helm releases. _(todo.md:175)_

## M8 — Later platform capabilities

- [x] **E079** — Object storage and signed URLs. Added a backend-neutral HMAC-SHA256 signer with bounded TTLs, method binding, safe object paths, constant-time verification, focused tests, and `docs/OBJECT_STORAGE.md`; provider adapters remain a later integration boundary. _(todo.md:179)_
- [x] **E080** — Model gateway and token accounting. Added a provider-neutral gateway, deterministic fallback token estimation, and bounded in-memory usage ledger with quota enforcement; durable billing remains an integration boundary. _(todo.md:180)_
- [x] **E081** — Knowledge/RAG pipelines. Added deterministic document chunking and bounded in-memory lexical retrieval as a dependency-free local pipeline boundary; embedding and durable vector adapters remain replaceable. _(todo.md:181)_
- [x] **E082** — Tracing and evaluation suites. Added in-process trace/span recording and deterministic evaluation cases with per-case results and pass-rate summaries; exporters remain integration boundaries. _(todo.md:182)_
- [x] **E083** — Guardrails and human approvals. Added ordered guardrail decisions and scoped, expiring, single-use approval tokens; durable audit and identity workflows remain integration boundaries. _(todo.md:183)_
- [ ] **E084** — MCP server hosting. _(todo.md:184)_
- [ ] **E085** — Budgets and quotas. _(todo.md:185)_
- [ ] **E086** — Additional vector engines. _(todo.md:186)_
- [ ] **E087** — Multi-cluster data planes. _(todo.md:187)_
- [ ] **E088** — SSO/SCIM, BYOK, compliance exports, and air-gapped bundles. _(todo.md:188)_
