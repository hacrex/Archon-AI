# Model gateway and token accounting

E080 adds `internal/modelgateway`, a provider-neutral invocation boundary. A provider implements `Complete`; the gateway validates requests, invokes it, normalizes usage, and records prompt/completion tokens against a subject in a bounded in-memory ledger.

`EstimateTokens` is intentionally a deterministic fallback estimate for local operation, not a provider tokenizer or billing statement. Production integrations should report provider-native usage and persist ledger events before using the values for billing. Quota enforcement is local and process-scoped in this slice; retries, pricing, model routing, and durable billing remain integration work.
