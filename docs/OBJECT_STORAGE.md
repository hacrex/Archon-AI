# Object storage and signed URLs

E079 establishes the object-storage security boundary used by later storage adapters. The `internal/objectstore` package currently provides a backend-neutral HMAC-SHA256 signer; it does not pretend to be an S3, MinIO, or SeaweedFS client and does not persist object bytes.

## Signed URL contract

`objectstore.NewSigner` requires a storage base URL and a signing secret of at least 32 bytes. Secrets must come from deployment secret management or the process environment. The signer copies the secret in memory and never puts it in a URL.

`Signer.Sign` supports `GET` and `PUT` URLs. Each URL is bound to the HTTP method, bucket, object key, and an expiry timestamp. The default lifetime is 15 minutes and the maximum lifetime is 24 hours (or a lower deployment-specific limit passed to `NewSigner`). `Signer.Verify` must be called by the eventual object route before reading or writing any object.

Bucket names are restricted to lowercase DNS-compatible names. Keys cannot be empty, absolute, contain backslashes or NUL bytes, or contain empty, `.` or `..` path segments. Verification checks the configured scheme and host, method, expiry, and signature using a constant-time comparison. Query parameters must not be treated as authorization for any other bucket, key, method, or operation.

## Adapter boundary

A future S3-compatible adapter should map the signed path (`/objects/{bucket}/{key}`) to its provider API, enforce tenant/project authorization before issuing a URL, and apply provider-side content-length, content-type, lifecycle, and encryption controls. It must not log signed URLs. A production deployment should also use HTTPS and rotate signing secrets through a controlled key-versioning procedure.

For local development and tests, `objectstore.MemoryStore` provides put/get/delete operations with mutex protection and defensive byte copies. It is deliberately process-local and non-durable; it is not a production persistence option.
