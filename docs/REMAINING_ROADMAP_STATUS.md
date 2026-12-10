# Remaining roadmap tasks

Updated after E026. The remaining inventory is E027–E088: 62 unchecked items.

## M3 — Trusted local agent runtime

- [ ] **E027** — Environment-variable allowlist.
- [ ] **E028** — Configurable timeout.
- [ ] **E029** — Captured stdout/stderr.
- [ ] **E030** — Request ID propagation.
- [ ] **E031** — Explicit trusted-code-only warning.
- [ ] **E032** — Implement Python SDK request context.
- [ ] **E033** — Implement vector binding client against managed Qdrant.
- [ ] **E034** — Implement OpenAI-compatible model client.
- [ ] **E035** — Implement streaming response handling.
- [ ] **E036** — Add agent crash, timeout, and malformed-response handling.
- [ ] **E037** — Add SDK tests and an example invocation test.
- [ ] **E038** — Do not claim sandbox isolation until gVisor or microVM execution exists.

## M4 — CLI and developer experience

- [ ] **E039** — Replace command stubs with a command framework.
- [ ] **E040** — Implement `archon init`.
- [ ] **E041** — Implement `archon project create/get/delete`.
- [ ] **E042** — Implement `archon db create/get/list/delete`.
- [ ] **E043** — Implement `archon agent deploy/invoke/logs`.
- [ ] **E044** — Implement `archon dev` and `archon dev down`.
- [ ] **E045** — Add `--output json` for scripting.
- [ ] **E046** — Add clear errors and non-zero exit codes.
- [ ] **E047** — Add local context selection and API endpoint configuration.
- [ ] **E048** — Add shell completion after command shapes stabilize.

## M5 — Security baseline

- [ ] **E049** — Add project-scoped authorization; authenticated organization membership lookup is implemented, resource policy checks remain.
- [ ] **E050** — Add API key/service-account lifecycle.
- [ ] **E051** — Add input size limits and rate limits.
- [ ] **E052** — Keep PostgreSQL, Qdrant, and internal runtimes private.
- [ ] **E053** — Redact secrets, prompts, signed URLs, and request bodies from logs.
- [ ] **E054** — Add audit events for authentication, resource mutations, bindings, and secret access.
- [ ] **E055** — Add egress policy abstraction.
- [ ] **E056** — Define the production sandbox boundary.
- [ ] **E057** — Add image signing, SBOM generation, and image scanning.
- [ ] **E058** — Run a cross-project authorization test suite.

## M6 — Observability and operations

- [ ] **E059** — Add metrics for API requests, latency, errors, and readiness.
- [ ] **E060** — Add resource reconciliation metrics.
- [ ] **E061** — Add outbox backlog and publish-failure metrics.
- [ ] **E062** — Add Qdrant health and query metrics.
- [ ] **E063** — Add agent invocation, timeout, crash, and dependency metrics.
- [ ] **E064** — Add trace/request correlation.
- [ ] **E065** — Add backup and restore runbooks.
- [ ] **E066** — Add failure-injection tests for PostgreSQL, Qdrant, and agent processes.
- [ ] **E067** — Add operational dashboards after metric names stabilize.

## M7 — Kubernetes and production expansion

- [ ] **E068** — Define CRD projection from the core v1 resource model.
- [ ] **E069** — Implement controller/reconciler interfaces shared with local mode.
- [ ] **E070** — Implement transactional outbox publisher to NATS JetStream.
- [ ] **E071** — Add Qdrant Kubernetes deployment/operator integration.
- [ ] **E072** — Add resource requests, limits, security contexts, and NetworkPolicies.
- [ ] **E073** — Add liveness/readiness/startup probes.
- [ ] **E074** — Add Secrets/ConfigMaps and external dependency configuration.
- [ ] **E075** — Add PodDisruptionBudgets and migration Jobs.
- [ ] **E076** — Add backup/restore controllers.
- [ ] **E077** — Add gVisor runtime integration.
- [ ] **E078** — Add HA installation documentation and tested Helm releases.

## M8 — Later platform capabilities

- [ ] **E079** — Object storage and signed URLs.
- [ ] **E080** — Model gateway and token accounting.
- [ ] **E081** — Knowledge/RAG pipelines.
- [ ] **E082** — Tracing and evaluation suites.
- [ ] **E083** — Guardrails and human approvals.
- [ ] **E084** — MCP server hosting.
- [ ] **E085** — Budgets and quotas.
- [ ] **E086** — Additional vector engines.
- [ ] **E087** — Multi-cluster data planes.
- [ ] **E088** — SSO/SCIM, BYOK, compliance exports, and air-gapped bundles.
