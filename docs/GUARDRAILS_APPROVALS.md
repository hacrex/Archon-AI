# Guardrails and human approvals

E083 adds `internal/guardrails`. The engine evaluates ordered rules and denies malformed requests. Destructive or otherwise sensitive actions can require an approval issued for one exact action and subject. Approval tokens expire and are atomically single-use; they cannot be replayed for another project or operation.

The package is a local policy primitive. Production policy authoring, identity-backed approver attribution, durable audit storage, and UI workflows must wrap these contracts rather than bypass them.
