# Failure-injection test matrix

The Phase 1 failure tests exercise dependency loss without requiring a running production stack. They are bounded and must not mutate a developer's persistent database or Qdrant volume.

| Dependency | Test coverage | Injected failure | Expected behavior |
|---|---|---|---|
| PostgreSQL | `internal/store/repository_failure_test.go` | Repository points at an unavailable loopback port | `Repository.Ready` returns an error before resource work proceeds |
| Qdrant | `internal/provision/qdrant_test.go` | Health endpoint is unavailable or returns retryable failures | Health returns an error after the configured bounded attempts |
| Agent process | `internal/agent/runner_test.go` | Handler sleeps beyond timeout or exits with an exception | Runner returns typed `timeout` or `crash` errors and preserves captured output |

Run the deterministic unit and failure tests with:

```bash
go test ./internal/store ./internal/provision ./internal/agent -count=1
```

The PostgreSQL repository integration test additionally uses disposable Testcontainers PostgreSQL when Docker is available. It is intentionally separate from the unavailable-endpoint test so CI without Docker still validates the failure path. The Qdrant tests use `httptest` servers and a loopback port, and agent tests use temporary source directories; no test depends on an external service being healthy.
