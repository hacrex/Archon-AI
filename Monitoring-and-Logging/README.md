# Monitoring and Logging

## Required signals

- API request count, latency, status code, request ID, and authenticated project.
- PostgreSQL connection/transaction failures and migration version.
- Resource transitions by kind, phase, generation, and reason.
- Outbox backlog, publish attempts, oldest unpublished event, and last error.
- Qdrant readiness, reconciliation retries, collection creation failures, and query latency.
- Agent invocation count, duration, timeout, exit code, and model/vector dependency errors.

## Operational dashboard

`dashboards/archon-overview.json` is a Grafana dashboard provisioned against a Prometheus datasource. Import it into Grafana and select the Prometheus datasource when prompted, or provision it through Grafana's dashboard provisioning mechanism. It uses only the stabilized E059–E062 metrics and refreshes every 15 seconds:

- API request rate, p95 latency, error rate, and readiness.
- Resource reconciliation rate.
- Outbox backlog and publish failures.
- Qdrant health/query failures, query rate, and p95 query latency.

The dashboard intentionally does not include agent panels until the E063 invocation metrics are implemented. It also does not parse logs or use unbounded labels. The API `/metrics` endpoint is the scrape target for API and configured Qdrant metrics; the outbox publisher's `Metrics.WritePrometheus` output should be included by the process that runs the publisher.

## Logging rules

Use structured JSON logs. Never log API keys, secret values, prompt contents, raw embeddings, signed URLs, or full request bodies by default. Support redaction and configurable retention. Keep audit events separate from diagnostic logs.

## Port security

Default local ports are loopback-only. In production, expose only the gateway; keep PostgreSQL, NATS, Qdrant, and internal runtimes on private networks with explicit firewall and NetworkPolicy rules. Alert on unexpected listeners and repeated authentication failures.
