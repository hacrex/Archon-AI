# Archon AI — Product Launch TODO

This is the step-by-step launch checklist for the active Node.js control plane (`server.js` + `control-plane-web/`). Work through each step in order so every capability moves cleanly from **Local Preview** to **Launch Ready**.

---

## Completed Baseline (Current Preview)

- [x] Express 5 REST API (`/v1/*`) + health endpoints (`/healthz`, `/livez`, `/readyz`, `/v1/version`).
- [x] Session bearer authentication, API keys (create/revoke), and organization member/role management (`owner`, `admin`, `operator`, `developer`, `viewer`).
- [x] `Project` CRUD with optimistic concurrency (`ETag` / `If-Match`) and idempotency keys.
- [x] `DatabaseInstance` CRUD + in-memory Vector/Document Record Explorer (`#/databases`).
- [x] `StorageBucket` + Object upload/preview/delete + HMAC-SHA256 signed `GET` URLs (`#/storage`).
- [x] `AgentFunction` CRUD + simulated local preview invocation (`#/functions`).
- [x] `ModelEndpoint` registry + deterministic local token accounting preview (`#/models`).
- [x] Resource allocations, operations timeline, audit log + JSON export, cluster check UI, and organization settings.

---

## Step 1 — Durable Persistence & Secrets Vault

Goal: Eliminate data loss on server restart and manage project credentials safely.

- [x] **1.1 Persistent Control-Plane Store**: Replace in-memory `Map`/`Array` stores in `server.js` with durable SQLite persistence (`lib/db.js`, WAL mode) for users, sessions, API keys, projects, databases, buckets, functions, models, allocations, operations, and audit logs.
- [x] **1.2 Project Secrets Vault**: Add AES-256-GCM encrypted-at-rest secrets CRUD (`/v1/projects/:name/secrets`) and UI (`#/secrets`) so LLM API keys and tool tokens are stored encrypted, write-only, and redacted from logs/audit events.
- [x] **1.3 Persistent Signing Key**: Support `ARCHON_STORAGE_SIGNING_SECRET` and `ARCHON_VAULT_KEY` via environment variables (with local preview fallback and status indicators in Settings and Vault).
- [x] **1.4 First-Run Bootstrap Mode**: Gate seeded `demo` account behind `ARCHON_DEMO_MODE`, support `ARCHON_ADMIN_PASSWORD`, and provide a first-run owner claim setup (`POST /v1/auth/bootstrap`) when no users exist.

---

## Step 2 — Self-Service Onboarding & Security Hardening

Goal: Make authentication, authorization, and multi-project access safe for real users.

- [x] **2.1 User Registration & Account Flows**: Add `POST /v1/auth/register`, password change/reset flows, and an onboarding wizard for creating the user's first organization and project (plus optional OAuth/OIDC).
- [x] **2.2 Project-Scoped Authorization (RBAC)**: Enforce project/organization membership checks on every `/v1/projects/:name/*` handler so users cannot read or mutate projects outside their scope (verify with IDOR tests).
- [x] **2.3 Rate Limiting & Abuse Protection**: Add per-IP and per-account rate limiting on `/v1/auth/login`, `/v1/auth/register`, and mutating `/v1/*` endpoints.
- [x] **2.4 Privileged Action Guards**: Require confirmation + audit reason on destructive actions (project/database/bucket deletion) and add active session listing/revocation in account settings.

---

## Step 3 — Live Data-Plane Adapters

Goal: Connect control-plane resources to real engines, storage, model servers, and isolated runtimes.

- [x] **3.1 Live Vector Database Adapter**: Connect `DatabaseInstance` provisioning and `#/databases` record upsert/search/delete to real Qdrant (`ARCHON_QDRANT_URL`) and `pgvector` instances with health polling and `Ready`/`Degraded`/`Failed` status transitions.
- [x] **3.2 Durable Object Storage + Signed PUT**: Back `StorageBucket` and object bytes with S3/MinIO/SeaweedFS (or configurable filesystem volume for single-node self-hosting) and implement verified `PUT /objects/:project/:bucket` uploads for signed upload URLs.
- [x] **3.3 Live Model Gateway Proxy**: Route `/v1/projects/:name/models/:alias/test` and an OpenAI-compatible `/v1/chat/completions` gateway endpoint to real Ollama, vLLM, and OpenAI/Anthropic endpoints using Vault secrets, recording actual provider token counts and latency.
- [x] **3.4 Real Agent Function Runner**: Execute `AgentFunction`s in isolated worker processes/containers (with explicit timeout, CPU/memory limits, allowlisted env/secrets, captured logs, and gVisor/microVM support before claiming sandboxed isolation).

---

## Step 4 — Remaining AI Platform Modules

Goal: Complete the AI backend pillars in the product roadmap.

- [x] **4.1 Knowledge / RAG Pipelines**: Add document ingestion, chunking, embedding job tracking, and semantic retrieval endpoints + UI (`#/knowledge`) linking Storage Buckets -> Models -> Vector Databases.
- [x] **4.2 Tools & MCP Server Hosting**: Add `Tool` and `MCPServer` CRUD, connection health checks, allowlisted egress policies, and binding controls for `AgentFunction`s (`#/tools`).
- [x] **4.3 Guardrails & Human Approvals**: Add configurable input/output guardrail rules and an approval queue UI/API for sensitive tool calls.
- [x] **4.4 Tracing & Evaluations**: Add trace/span ingestion per agent & model request plus prompt/dataset evaluation runs (`#/traces`).

---

## Step 5 — Observability, Testing & Launch Packaging

Goal: Verify reliability, security, and deployment artifacts before public release.

- [ ] **5.1 Prometheus Metrics & Diagnostics**: Implement `/metrics` (HTTP latency/errors, database/model/function counts, token usage) and a sanitized support diagnostics export bundle.
- [ ] **5.2 OpenAPI Spec & Copy-Paste SDK Snippets**: Publish `/v1/openapi.json` covering all live routes and add JS/Python/curl usage snippets in Databases, Storage, Functions, and Models views.
- [ ] **5.3 Automated Test Suite**: Add automated API integration tests, RBAC/IDOR security tests, and headless browser E2E tests covering login, CRUD, signed URLs, and destructive flows.
- [ ] **5.4 Docker, Compose, Helm & CI Alignment**: Update `deploy/Dockerfile`, `deploy/docker-compose.yml`, `deploy/helm/archon-ai/`, and `.github/workflows/ci.yml` to build, test, and run the Node.js control plane cleanly.
- [ ] **5.5 Launch Truth Audit**: Reconcile `docs/CAPABILITY_STATUS.md`, `PRODUCT_CONTROL_PLANE_TODO.md`, and `marketing-web/` so every capability status (`Available`, `Preview`, `Planned`) matches shipped behavior.
