# Production sandbox boundary

The current Archon local runner is a trusted subprocess and is not a sandbox. It
must run only developer-controlled source and must not be exposed as a hosted
multi-tenant execution service.

A production agent runtime is not complete until all of the following controls
are implemented and tested:

- Run each invocation inside gVisor, a hardened container boundary, or a
  Firecracker/Kata microVM. The control plane and runtime must use separate
  service identities and failure domains.
- Use a read-only image/root filesystem, no host mounts, no Docker socket, no
  host PID/IPC/network namespaces, and a dedicated unprivileged UID. Drop all
  unnecessary Linux capabilities and enforce seccomp/AppArmor or an equivalent
  policy.
- Apply CPU, memory, process-count, disk, wall-clock, and output-size limits.
  A runaway invocation must not exhaust the API process or neighboring tenants.
- Default network egress to deny. Permit only policy-approved destinations via
  the egress abstraction; block loopback, link-local, metadata, and private
  service ranges unless an explicit internal policy is evaluated.
- Inject secrets through an ephemeral broker or file descriptor with scoped
  identity and rotation. Never put plaintext secrets in images, manifests,
  command arguments, or logs.
- Verify signed images and attached SBOM/provenance before execution. Emit
  metadata-only audit events for image, policy, identity, and invocation
  decisions.
- Treat agent input, retrieved documents, tool output, and model output as
  untrusted data. Prompt injection is not an isolation boundary.

Until these controls have passing integration and escape-regression tests, the
supported product claim remains **trusted local execution only**. The manifest
values `sandbox`, `gvisor`, and `microvm` are declarative targets, not evidence
that the local runner supplies those boundaries.
