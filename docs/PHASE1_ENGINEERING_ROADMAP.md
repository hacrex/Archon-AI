# Phase 1 engineering roadmap

## Goal

Ship the first end-to-end local product slice:

```text
archon dev
  → create Project
  → create Qdrant DatabaseInstance
  → deploy the example Python agent
  → invoke it
  → inspect status and logs
  → tear everything down
```

The slice is local-only. Kubernetes, hosted multi-tenancy, additional vector engines, and enterprise capabilities remain outside this completion plan.

## Delivery rules

1. Work in dependency order. Do not start agent deployment before the API, local runtime, Qdrant bindings, and SDK contract are stable.
2. Each item must include tests or a documented reason that a test is not practical.
3. Keep the public preview labels accurate. A feature stays Planned until its executable path and tests exist.
4. Keep commits small enough to revert. Run `go test ./...`, `go vet ./...`, `make fmt-check`, `make test-sdk`, and frontend syntax checks after each milestone.
5. A milestone is complete only when its gate passes on a clean checkout.

## Milestones and order

### M0 — Repository safety and API mutation semantics

**Purpose:** make changes repeatable before adding runtime behavior.

Order:

1. Dependency verification, Dependabot coverage, and vulnerability scanning.
2. Third-party attribution process.
3. Idempotency keys for supported mutations.
4. Optimistic concurrency/resource versions.
5. Disposable-PostgreSQL integration coverage.
6. Migration and rollback runbook.

**Gate:** CI verifies dependencies and known vulnerabilities; repeated mutations are safe; stale writes are rejected; database tests run against disposable PostgreSQL; operators have migration rollback instructions.

### M1 — Reliable local lifecycle

**Purpose:** make the local stack start and stop predictably.

Order:

1. Pin Compose images and complete health checks.
2. Add local Qdrant readiness checks.
3. Finish `archon dev` state directory, service startup, API startup, readiness polling, and metadata.
4. Finish `archon dev down`, failure cleanup, and loopback-only defaults.
5. Add startup/teardown smoke coverage.

**Gate:** from a clean workspace, `archon dev` reaches ready state, writes private state, cleans up on failure, and `archon dev down` removes services and state without deleting volumes unless explicitly requested.

### M2 — Qdrant data-plane binding

**Purpose:** make a DatabaseInstance useful rather than only provisioned.

Order:

1. Add bounded retries and exponential backoff to the adapter.
2. Add query, upsert, and delete binding operations.
3. Add adapter conformance tests.

**Gate:** a provisioned local collection accepts writes, returns queries, deletes points, recovers from transient Qdrant failures, and passes the adapter contract tests.

### M3 — Trusted local agent runtime

**Purpose:** run the example agent locally with an explicit non-sandbox boundary.

Order:

1. Finalize the agent manifest schema.
2. Validate runtime, entrypoint, resources, triggers, and bindings.
3. Implement trusted subprocess execution with a temporary directory, environment allowlist, timeout, output capture, request ID propagation, and warning text.
4. Add SDK request context and connect vector/model bindings.
5. Add streaming model responses.
6. Add crash, timeout, and malformed-response handling.
7. Add SDK and example invocation tests.

**Gate:** the example agent can be deployed and invoked locally, returns a structured result, handles configured model streams as structured buffered results, and records failed runs without claiming sandbox isolation.

### M4 — CLI golden path

**Purpose:** expose the vertical slice through one predictable developer interface.

Order:

1. Replace command stubs with a small command framework.
2. Implement `archon init`.
3. Implement project create/get/delete.
4. Implement database create/get/list/delete.
5. Implement agent deploy/invoke/logs.
6. Consolidate `archon dev` and `archon dev down` under the command framework.
7. Add JSON output, endpoint/context selection, clear errors, and stable exit codes.
8. Add shell completion only after command shapes stabilize.

**Gate:** a new checkout can follow the documented CLI sequence without direct database or Docker commands.

### M5 — Security baseline for the local slice

**Purpose:** close the security gaps exposed by the golden path.

Order:

1. Complete project-scoped authorization and cross-project tests.
2. Add API key/service-account lifecycle.
3. Add request size limits and rate limits.
4. Keep databases, Qdrant, and runtimes private.
5. Redact secrets, prompts, signed URLs, and request bodies.
6. Add audit events for authentication, resource mutations, bindings, and secret access.
7. Add egress policy abstraction and define the production sandbox boundary.
8. Add image signing, SBOM generation, and image scanning.

**Gate:** authorization tests prevent cross-project access; sensitive values do not appear in logs; local dependencies are loopback/private; the preview contract states the trusted-code boundary.

### M6 — Observability and failure operations

**Purpose:** make the slice diagnosable.

Order:

1. Add API request, latency, error, and readiness metrics.
2. Add resource reconciliation metrics.
3. Add outbox backlog and publish-failure metrics.
4. Add Qdrant health and query metrics.
5. Add agent invocation, timeout, crash, and dependency metrics.
6. Complete trace/request correlation.
7. Add backup/restore runbooks.
8. Add PostgreSQL, Qdrant, and agent failure-injection tests.
9. Add operational dashboards after metric names stabilize.

**Gate:** a failed dependency or agent run produces a request-correlated diagnosis and a documented recovery action.

### M7 — Production expansion after the local gate

These items start only after M0–M6 and the Phase 1 definition of done pass:

- CRD projection and shared controller/reconciler interfaces.
- NATS JetStream outbox publishing.
- Kubernetes Qdrant integration.
- Resource limits, security contexts, NetworkPolicies, and probes.
- Secrets/ConfigMaps, disruption budgets, migration Jobs, and backup controllers.
- gVisor integration and tested HA Helm releases.

### M8 — Later platform capabilities

These remain explicitly out of the first end-to-end slice: object storage, model gateway, knowledge/RAG pipelines, tracing/evals, guardrails, approvals, MCP hosting, budgets, additional engines, multi-cluster, SSO/SCIM, BYOK, compliance exports, and air-gapped bundles.

## Work-item inventory

The following inventory is generated from the unchecked checkboxes in `todo.md`. IDs are stable for this roadmap; the source TODO remains the execution checklist.

- [x] **E001** — Add dependency pinning and vulnerability scanning. _(todo.md:26)_
- [x] **E002** — Add a `NOTICE`/third-party attribution process. _(todo.md:27)_
- [x] **E003** — Support idempotency keys for mutating requests. _(todo.md:54)_
- [x] **E004** — Add optimistic concurrency/resource-version checks. _(todo.md:67)_
- [x] **E005** — Add outbox publisher interface with retry/backoff behavior. _(todo.md:69)_
- [x] **E006** — Add database integration tests using disposable PostgreSQL. _(todo.md:70)_
- [x] **E007** — Document migration and rollback procedures. _(todo.md:71)_
- [x] **E008** — Update Compose with pinned versions and health checks. _(todo.md:75)_
- [x] **E009** — Add a local Qdrant readiness check. _(todo.md:77)_
- [x] **E010** — Implement `archon dev` startup orchestration. _(todo.md:78)_
- [x] **E011** — Create `.archon/` with mode `0700`. _(todo.md:79)_
- [x] **E012** — Start required Compose services. _(todo.md:80)_
- [x] **E013** — Start the API. _(todo.md:82)_
- [x] **E014** — Poll `/livez` and `/readyz` with a bounded timeout. _(todo.md:83)_
- [x] **E015** — Write PID and context metadata. _(todo.md:84)_
- [x] **E016** — Implement `archon dev down` cleanup behavior. _(todo.md:85)_
- [x] **E017** — Ensure startup failure cleans up child processes. _(todo.md:86)_
- [x] **E018** — Keep local services loopback-only by default. _(todo.md:87)_
- [x] **E019** — Add an end-to-end smoke test for startup and teardown. _(todo.md:88)_
- [x] **E020** — Add bounded retries and exponential backoff. _(todo.md:98)_
- [x] **E021** — Add query/upsert/delete binding operations. _(todo.md:99)_
- [x] **E022** — Add Qdrant adapter conformance tests. _(todo.md:100)_
- [x] **E023** — Finalize the agent manifest schema. _(todo.md:105)_
- [x] **E024** — Validate runtime, entrypoint, resources, triggers, and bindings. _(todo.md:106)_
- [x] **E025** — Implement local trusted-subprocess execution. _(todo.md:107)_
- [x] **E026** — Temporary working directory. _(todo.md:108)_
- [x] **E027** — Environment-variable allowlist. _(todo.md:109)_
- [x] **E028** — Configurable timeout. _(todo.md:110)_
- [x] **E029** — Captured stdout/stderr. _(todo.md:111)_
- [x] **E030** — Request ID propagation. _(todo.md:112)_
- [x] **E031** — Explicit trusted-code-only warning. _(todo.md:113)_
- [x] **E032** — Implement Python SDK request context. _(todo.md:114)_
- [x] **E033** — Implement vector binding client against managed Qdrant. _(todo.md:115)_
- [x] **E034** — Implement OpenAI-compatible model client. _(todo.md:116)_
- [x] **E035** — Implement streaming response handling. _(todo.md:117)_
- [x] **E036** — Add agent crash, timeout, and malformed-response handling. _(todo.md:118)_
- [x] **E037** — Add SDK tests and an example invocation test. _(todo.md:119)_
- [x] **E038** — Do not claim sandbox isolation until gVisor or microVM execution exists. _(todo.md:120)_
- [x] **E039** — Replace command stubs with a command framework. _(todo.md:124)_
- [x] **E040** — Implement `archon init`. _(todo.md:125)_
- [x] **E041** — Implement `archon project create/get/delete`. _(todo.md:126)_
- [x] **E042** — Implement `archon db create/get/list/delete`. _(todo.md:127)_
- [x] **E043** — Implement `archon agent deploy/invoke/logs`. _(todo.md:128)_
- [x] **E044** — Implement `archon dev` and `archon dev down`. _(todo.md:129)_
- [x] **E045** — Add `--output json` for scripting. _(todo.md:130)_
- [x] **E046** — Add clear errors and non-zero exit codes. _(todo.md:131)_
- [x] **E047** — Add local context selection and API endpoint configuration. _(todo.md:132)_
- [x] **E048** — Add shell completion later, after command shapes stabilize. _(todo.md:133)_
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
- [x] **E059** — Add metrics for API requests, latency, errors, and readiness. The API exposes Prometheus text metrics for request totals, latency buckets, error totals, and dependency readiness at `/metrics`. _(todo.md:151)_
- [x] **E060** — Add resource reconciliation metrics. Database-instance provisioning exposes reconciliation attempt totals and duration histograms labeled by resource, operation, and outcome. _(todo.md:152)_
- [x] **E061** — Add outbox backlog and publish-failure metrics. The publisher records due backlog, successful publishes, and failed publish attempts and exposes them in Prometheus text format. _(todo.md:153)_
- [x] **E062** — Add Qdrant health and query metrics. The adapter records health checks, health failures, vector queries, query failures, and bounded latency histograms, surfaced through the API metrics endpoint when Qdrant is configured. _(todo.md:154)_
- [x] **E063** — Add agent invocation, timeout, crash, and dependency metrics. Trusted agent invocations now expose totals, bounded outcome-kind counters, and duration histograms, including timeout and crash outcomes. _(todo.md:155)_
- [x] **E064** — Add trace/request correlation. The API preserves or generates `X-Request-ID` and `X-Trace-ID`, propagates both through request context, and emits both in structured access logs. _(todo.md:156)_
- [x] **E065** — Add backup and restore runbooks. Added `docs/OPERATIONS_BACKUP_RESTORE.md` covering PostgreSQL dumps, Qdrant snapshots, migration and image rollback boundaries, validation, retention, and data-loss warnings. _(todo.md:157)_
- [x] **E066** — Add failure-injection tests for PostgreSQL, Qdrant, and agent processes. Added deterministic unavailable-PostgreSQL and unavailable-Qdrant tests plus the existing bounded agent timeout/crash tests, documented in `docs/FAILURE_INJECTION_TESTING.md`. _(todo.md:158)_
- [x] **E067** — Add operational dashboards after metric names stabilize. Added the versioned Grafana dashboard at `Monitoring-and-Logging/dashboards/archon-overview.json` for API, reconciliation, outbox, and Qdrant signals. _(todo.md:159)_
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
- [x] **E079** — Object storage and signed URLs. Added a backend-neutral HMAC-SHA256 signed-URL primitive with method binding, bounded expiry, safe bucket/key validation, constant-time verification, tests, and adapter-boundary documentation. _(todo.md:179)_
- [x] **E080** — Model gateway and token accounting. Added a provider-neutral gateway, deterministic fallback token estimation, and bounded in-memory usage ledger with quota enforcement. _(todo.md:180)_
- [x] **E081** — Knowledge/RAG pipelines. Added deterministic document chunking and bounded in-memory lexical retrieval as a dependency-free local pipeline boundary. _(todo.md:181)_
- [x] **E082** — Tracing and evaluation suites. Added in-process trace/span recording and deterministic evaluation cases with per-case results and pass-rate summaries. _(todo.md:182)_
- [x] **E083** — Guardrails and human approvals. Added ordered guardrail decisions and scoped, expiring, single-use approval tokens. _(todo.md:183)_
- [ ] **E084** — MCP server hosting. _(todo.md:184)_
- [ ] **E085** — Budgets and quotas. _(todo.md:185)_
- [ ] **E086** — Additional vector engines. _(todo.md:186)_
- [ ] **E087** — Multi-cluster data planes. _(todo.md:187)_
- [ ] **E088** — SSO/SCIM, BYOK, compliance exports, and air-gapped bundles. _(todo.md:188)_
