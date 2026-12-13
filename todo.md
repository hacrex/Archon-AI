# Archon AI Implementation TODO

**Goal:** Ship a reliable Phase 1 local vertical slice before expanding into Kubernetes, multiple engines, or enterprise features.

**Definition of done for Phase 1:** A developer can start Archon locally, create a Project, create a Qdrant DatabaseInstance, deploy the example Python agent, invoke it, inspect status/logs, and tear everything down without Kubernetes.

## 0. Repository and engineering foundation

- [x] Correct the Go module path and internal imports.
- [x] Add Apache-2.0 license.
- [x] Add core v1 resource schema document.
- [x] Add PostgreSQL migrations for Projects, DatabaseInstances, and outbox events.
- [x] Add Phase 1 local execution specification.
- [x] Add baseline security, threat-modeling, monitoring, and incident-response guidance.
- [x] Document the enthusiast/student self-hosting profile: 8 GB RAM, 2 CPU cores, 1 GB graphics memory, and single-node K3s practice guidance.
- [x] Add a prerequisite-aware K3s installation script for the student profile.
- [x] Add a local resource monitoring daemon with JSON status, health, and Prometheus metrics endpoints.
- [x] Add GitHub Actions CI.
  - [x] `go test ./...`
  - [x] `go vet ./...`
  - [x] `make fmt-check`
  - [x] Helm lint/template validation
  - [x] Python package checks
  - [x] YAML and JSON schema validation
- [x] Add a migration runner and `schema_migrations` table.
- [x] Add dependency pinning and vulnerability scanning.
- [x] Add a `NOTICE`/third-party attribution process.

## 1. Core v1 API contract

- [x] Expand Go API types to match `docs/core-v1-resource-schema.md`.
  - [x] Common metadata: UID, generation, labels, annotations.
  - [x] Common status: phase, conditions, observed generation, message.
  - [x] Project spec and quota types.
  - [x] DatabaseInstance storage, backup, and network types.
- [x] Add strict JSON decoding and unknown-field rejection.
- [x] Add validation for names, environments, engines, plans, quantities, replicas, and shards.
- [x] Define typed API errors with stable codes and field paths.
- [x] Add request IDs and structured JSON logging.
- [x] Add HTTP server timeouts and graceful shutdown.
- [x] Add `/livez` and dependency-aware `/readyz`.
- [x] Implement Project endpoints:
  - [x] `POST /v1/projects`
  - [x] `GET /v1/projects` with pagination (`limit`/`cursor`) and filtering (`phase`/`name`)
  - [x] `GET /v1/projects/{project}`
  - [x] `PATCH /v1/projects/{project}`
  - [x] `DELETE /v1/projects/{project}`
- [x] Implement DatabaseInstance endpoints:
  - [x] `POST /v1/projects/{project}/databases`
  - [x] `GET /v1/projects/{project}/databases/{name}`
  - [x] `LIST /v1/projects/{project}/databases`
  - [x] `PATCH /v1/projects/{project}/databases/{name}`
  - [x] `DELETE /v1/projects/{project}/databases/{name}`
- [x] Support idempotency keys for mutating requests.
- [x] Add API unit tests.
- [x] Add API handler and routing tests.
- [x] Add PostgreSQL repository integration tests using testcontainers-go.

## 2. PostgreSQL control plane

- [x] Add a database package with bounded connection pooling.
- [x] Implement Project repository methods.
- [x] Implement DatabaseInstance repository methods.
- [x] Enforce parent/child ownership and soft-deletion rules.
- [x] Persist spec snapshots and status transitions.
- [x] Increment generation on desired-state changes.
- [x] Add optimistic concurrency/resource-version checks.
- [x] Implement transactional outbox writes for every resource mutation.
- [x] Add outbox publisher interface with retry/backoff behavior.
- [x] Add database integration tests using disposable PostgreSQL.
- [x] Document migration and rollback procedures.

## 3. Local development runtime

- [x] Update Compose with pinned versions and health checks.
- [x] Add a local PostgreSQL readiness check.
- [x] Add a local Qdrant readiness check.
- [x] Implement `archon dev` startup orchestration.
  - [x] Create `.archon/` with mode `0700`.
  - [x] Start required Compose services.
  - [x] Apply migrations.
  - [x] Start the API.
  - [x] Poll `/livez` and `/readyz` with a bounded timeout.
  - [x] Write PID and context metadata.
- [x] Implement `archon dev down` cleanup behavior.
- [x] Ensure startup failure cleans up child processes.
- [x] Keep local services loopback-only by default.
- [x] Add an end-to-end smoke test for startup and teardown.

## 4. Qdrant DatabaseInstance adapter

- [x] Define the engine adapter interface.
- [x] Implement the Qdrant health client.
- [x] Implement deterministic project/resource namespace derivation.
- [x] Create the local collection/namespace during provisioning.
- [x] Make collection creation idempotent through Qdrant PUT semantics.
- [x] Record `Pending`, `Ready`, `Degraded`, and `Failed` conditions.
- [x] Add bounded retries and exponential backoff.
- [x] Add query/upsert/delete binding operations.
- [x] Add Qdrant adapter conformance tests.
- [x] Keep unsupported engines rejected in Phase 1 with typed errors.

## 5. Python agent runtime

- [x] Finalize the agent manifest schema.
- [x] Validate runtime, entrypoint, resources, triggers, and bindings.
- [x] Implement local trusted-subprocess execution.
  - [x] Temporary working directory.
  - [x] Environment-variable allowlist.
  - [x] Configurable timeout.
  - [x] Captured stdout/stderr.
  - [x] Request ID propagation.
  - [x] Explicit trusted-code-only warning.
- [x] Implement Python SDK request context.
- [x] Implement vector binding client against managed Qdrant.
- [x] Implement OpenAI-compatible model client.
- [x] Implement streaming response handling.
- [x] Add agent crash, timeout, and malformed-response handling.
- [x] Add SDK tests and an example invocation test.
- [x] Do not claim sandbox isolation until gVisor or microVM execution exists.

## 6. CLI and developer experience

- [x] Replace command stubs with a command framework.
- [x] Implement `archon init`.
- [x] Implement `archon project create/get/delete`.
- [x] Implement `archon db create/get/list/delete`.
- [x] Implement `archon agent deploy/invoke/logs`.
- [x] Implement `archon dev` and `archon dev down`.
- [x] Add `--output json` for scripting.
- [x] Add clear errors and non-zero exit codes.
- [x] Add local context selection and API endpoint configuration.
- [x] Add shell completion later, after command shapes stabilize.

## 7. Security baseline before public use

- [x] Add authentication to the API; login/logout, bearer middleware, password/session primitives, and migrations are implemented.
- [x] Add project-scoped authorization; authenticated organization membership lookup and resource policy checks are implemented.
- [x] Add API key lifecycle with hashed one-time-display bearer credentials and revocation.
- [x] Add input size limits and bounded per-client rate limits.
- [x] Keep PostgreSQL, Qdrant, and internal runtimes private by default.
- [x] Redact secrets, prompts, signed URLs, and request bodies from logs.
- [x] Add metadata-only audit events for authentication and resource mutations; sensitive payloads are excluded.
- [x] Add default-deny egress policy abstraction with HTTPS host allowlists and private-IP blocking.
- [x] Define the production sandbox boundary and retain trusted local execution as the only current mode.
- [x] Add image signing, SBOM generation, and image scanning workflows.
- [x] Run a cross-project and cross-organization authorization test suite.

## 8. Observability and operations

- [x] Add metrics for API requests, latency, errors, and readiness.
- [x] Add resource reconciliation metrics.
- [x] Add outbox backlog and publish-failure metrics.
- [x] Add Qdrant health and query metrics.
- [x] Add agent invocation, timeout, crash, and dependency metrics.
- [x] Add trace/request correlation.
- [x] Add backup and restore runbooks.
- [x] Add failure-injection tests for PostgreSQL, Qdrant, and agent processes.
- [x] Add operational dashboards after metric names stabilize.

## 9. Kubernetes and production expansion

Start only after the Phase 1 local definition of done is met.

- [ ] Define CRD projection from the core v1 resource model.
- [ ] Implement controller/reconciler interfaces shared with local mode.
- [ ] Implement transactional outbox publisher to NATS JetStream.
- [ ] Add Qdrant Kubernetes deployment/operator integration.
- [ ] Add resource requests, limits, security contexts, and NetworkPolicies.
- [ ] Add liveness/readiness/startup probes.
- [ ] Add Secrets/ConfigMaps and external dependency configuration.
- [ ] Add PodDisruptionBudgets and migration Jobs.
- [ ] Add backup/restore controllers.
- [ ] Add gVisor runtime integration.
- [ ] Add HA installation documentation and tested Helm releases.

## 10. Later platform capabilities

- [x] Object storage and signed URLs. Added a backend-neutral HMAC-SHA256 signer with bounded TTLs, method binding, safe object paths, constant-time verification, and focused tests/documentation; provider adapters remain a later integration boundary.
- [x] Model gateway and token accounting. Added a provider-neutral gateway, deterministic fallback token estimation, and bounded in-memory usage ledger with quota enforcement; durable billing remains an integration boundary.
- [x] Knowledge/RAG pipelines. Added deterministic document chunking and bounded in-memory lexical retrieval as a dependency-free local pipeline boundary; embedding and durable vector adapters remain replaceable.
- [x] Tracing and evaluation suites. Added in-process trace/span recording and deterministic evaluation cases with per-case results and pass-rate summaries; exporters remain integration boundaries.
- [x] Guardrails and human approvals. Added ordered guardrail decisions and scoped, expiring, single-use approval tokens; durable audit and identity workflows remain integration boundaries.
- [ ] MCP server hosting.
- [ ] Budgets and quotas.
- [ ] Additional vector engines.
- [ ] Multi-cluster data planes.
- [ ] SSO/SCIM, BYOK, compliance exports, and air-gapped bundles.

## Current next action

Implement the next unchecked items in Sections 1–3:

1. ~~Add `GET /v1/projects` with pagination and filtering.~~ Done (cursor pagination via `limit`/`cursor`, filters via `phase`/`name`, covered by unit tests).
2. Implement `archon dev` and `archon dev down`.
3. Implement the Qdrant adapter and reconciliation loop.
4. Connect the dashboard to real API data.
