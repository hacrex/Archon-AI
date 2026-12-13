# Tracing and evaluation suites

E082 adds `internal/evaltrace` for local trace/span lifecycle recording and deterministic evaluation cases. Recorders preserve trace correlation, bounded attributes, completion timestamps, and error text; evaluators return per-case results and an aggregate pass rate.

The package is an instrumentation contract, not an exporter or hosted observability backend. Integrations can translate completed spans to OpenTelemetry and persist evaluation results without changing the local interfaces.
