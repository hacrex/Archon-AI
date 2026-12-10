# Remaining roadmap tasks

Updated after E040. The remaining inventory is E041–E088: 48 unchecked items.

## M4 — CLI and developer experience

- [ ] **E041** — Implement `archon project create/get/delete`. _(todo.md:126)_
- [ ] **E042** — Implement `archon db create/get/list/delete`. _(todo.md:127)_
- [ ] **E043** — Implement `archon agent deploy/invoke/logs`. _(todo.md:128)_
- [ ] **E044** — Implement `archon dev` and `archon dev down`. _(todo.md:129)_
- [ ] **E045** — Add `--output json` for scripting. _(todo.md:130)_
- [ ] **E046** — Add clear errors and non-zero exit codes. _(todo.md:131)_
- [ ] **E047** — Add local context selection and API endpoint configuration. _(todo.md:132)_
- [ ] **E048** — Add shell completion later, after command shapes stabilize. _(todo.md:133)_

## M5 — Security baseline

- [ ] **E049** — Add project-scoped authorization; authenticated organization membership lookup is implemented, resource policy checks remain. _(todo.md:138)_
- [ ] **E050** — Add API key/service-account lifecycle. _(todo.md:139)_
- [ ] **E051** — Add input size limits and rate limits. _(todo.md:140)_
- [ ] **E052** — Keep PostgreSQL, Qdrant, and internal runtimes private. _(todo.md:141)_
- [ ] **E053** — Redact secrets, prompts, signed URLs, and request bodies from logs. _(todo.md:142)_
- [ ] **E054** — Add audit events for authentication, resource mutations, bindings, and secret access. _(todo.md:143)_
- [ ] **E055** — Add egress policy abstraction. _(todo.md:144)_
- [ ] **E056** — Define the production sandbox boundary. _(todo.md:145)_
- [ ] **E057** — Add image signing, SBOM generation, and image scanning. _(todo.md:146)_
- [ ] **E058** — Run a cross-project authorization test suite. _(todo.md:147)_

## M6 — Observability and operations

- [ ] **E059** — Add metrics for API requests, latency, errors, and readiness. _(todo.md:151)_
- [ ] **E060** — Add resource reconciliation metrics. _(todo.md:152)_
- [ ] **E061** — Add outbox backlog and publish-failure metrics. _(todo.md:153)_
- [ ] **E062** — Add Qdrant health and query metrics. _(todo.md:154)_
- [ ] **E063** — Add agent invocation, timeout, crash, and dependency metrics. _(todo.md:155)_
- [ ] **E064** — Add trace/request correlation. _(todo.md:156)_
- [ ] **E065** — Add backup and restore runbooks. _(todo.md:157)_
- [ ] **E066** — Add failure-injection tests for PostgreSQL, Qdrant, and agent processes. _(todo.md:158)_
- [ ] **E067** — Add operational dashboards after metric names stabilize. _(todo.md:159)_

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

- [ ] **E079** — Object storage and signed URLs. _(todo.md:179)_
- [ ] **E080** — Model gateway and token accounting. _(todo.md:180)_
- [ ] **E081** — Knowledge/RAG pipelines. _(todo.md:181)_
- [ ] **E082** — Tracing and evaluation suites. _(todo.md:182)_
- [ ] **E083** — Guardrails and human approvals. _(todo.md:183)_
- [ ] **E084** — MCP server hosting. _(todo.md:184)_
- [ ] **E085** — Budgets and quotas. _(todo.md:185)_
- [ ] **E086** — Additional vector engines. _(todo.md:186)_
- [ ] **E087** — Multi-cluster data planes. _(todo.md:187)_
- [ ] **E088** — SSO/SCIM, BYOK, compliance exports, and air-gapped bundles. _(todo.md:188)_
