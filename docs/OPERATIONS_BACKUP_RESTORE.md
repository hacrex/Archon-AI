# Archon AI backup and restore runbook

This runbook covers the Phase 1 local Compose deployment. It is an operator procedure, not a production backup controller. Test every restore in an isolated environment before using it against an active installation. A backup is not considered valid until it has been restored and its contents and application readiness have been checked.

## Scope and recovery expectations

The control-plane source of truth is PostgreSQL. Qdrant contains derived vector data, but it must still be backed up when vectors cannot be regenerated or when recovery point objectives require it. NATS is an event transport in the local profile and is not treated as durable business state. The current local outbox retains publish state in PostgreSQL.

Before a backup, record the Git revision, Compose image digests, migration version, PostgreSQL version, Qdrant version, organization identifier, and the UTC backup timestamp. Keep backups outside the Compose volume directories and encrypt them at rest. Never put database passwords, API keys, or backup archives in Git.

## PostgreSQL logical backup

Create a consistent custom-format dump from the running Compose service. Substitute a password through an environment variable or an approved secret store rather than placing it in shell history:

```bash
export POSTGRES_USER=archon
export POSTGRES_DB=archon
export PGPASSWORD='use-a-local-secret-store'
export STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "backups/$STAMP"
pg_dump --format=custom --no-owner --no-acl \
  --file="backups/$STAMP/archon.postgres.dump" \
  --host=127.0.0.1 --port=5432 --username="$POSTGRES_USER" "$POSTGRES_DB"
unset PGPASSWORD STAMP
```

If the PostgreSQL client is not installed on the host, run the matching client from the PostgreSQL container and copy the archive out with `docker compose cp`. Record the resulting SHA-256 checksum and store it beside the archive in the protected backup location. The archive contains metadata, audit events, API-key hashes, and resource state; treat it as sensitive.

## Qdrant collection snapshots

List collections and take a snapshot for each Archon-managed collection. The local Compose profile publishes Qdrant only on loopback:

```bash
export QDRANT_URL=http://127.0.0.1:6333
curl --fail --silent "$QDRANT_URL/collections" | jq .
curl --fail --silent -X POST \
  "$QDRANT_URL/collections/archon_<project>_<database>/snapshots" | jq .
```

Copy the resulting snapshot from the Qdrant volume or use the Qdrant-supported snapshot download endpoint for the exact pinned Qdrant version. Record the collection name, snapshot filename, Qdrant version, vector size, distance, and checksum. Snapshot and restore endpoint details can vary by Qdrant release; verify them against the pinned version before executing a recovery.

## Restore procedure

First stop writers and preserve the original volumes. Restore into a disposable directory or separate Compose project whenever possible:

```bash
docker compose -p archon-restore up -d postgres qdrant
export PGPASSWORD='restore-only-secret'
createdb --host=127.0.0.1 --port=5432 --username=archon archon_restore
pg_restore --exit-on-error --clean --if-exists --no-owner --no-acl \
  --host=127.0.0.1 --port=5432 --username=archon \
  --dbname=archon_restore backups/<timestamp>/archon.postgres.dump
unset PGPASSWORD
```

Restore Qdrant snapshots using the version-matched Qdrant API and verify that every expected collection is present. Do not overwrite a live collection until the restored collection has passed a representative point-count and query check. If vectors are reproducible, compare the restored collection to the PostgreSQL resource state and regenerate rather than guessing at a partial restore.

Start the API against the restored PostgreSQL and Qdrant endpoints only after the database has been validated. Run migrations in the normal forward-only mode and check `/livez`, `/readyz`, and `/metrics`. Confirm that projects, database instances, observed phases, outbox rows, audit metadata, and representative vector queries are present. Revoke and reissue credentials if the restore may have exposed API-key material.

## Migration and image rollback boundaries

Migrations are applied forward by `cmd/archon-api` and are tracked in the `schema_migrations` table. Before applying a new migration, take a PostgreSQL backup. A failed migration must be investigated and restored from a tested backup; do not hand-edit migration history or run an unreviewed down migration against production-like data. A down migration may destroy columns or rows and is only appropriate for a disposable environment after its SQL has been reviewed.

For an application rollback, pin the API image to the previously recorded digest and keep the database schema compatible with that binary. Rolling back an image does not roll back PostgreSQL data or Qdrant collections. If the new schema is not backward-compatible, restore the database backup into a new environment and perform a planned cutover instead of mixing binaries and schemas.

## Validation and incident checklist

After recovery, verify checksums before use; confirm migration version and image digests; check PostgreSQL connectivity and query representative resources; compare Qdrant collections and sample queries; inspect outbox backlog and publish failures; check readiness and error metrics; and review audit events for unexpected mutations. Keep the original failed volumes read-only until the recovery is accepted.

Record backup start/end times, archive locations, checksums, versions, restore duration, missing data, and operator approval. If a backup cannot be restored, mark it invalid, preserve the failure logs without secrets, and create a replacement backup after fixing the cause.

The local Compose stack is loopback-only by default, but backups are portable files and therefore become a separate security boundary. Restrict their filesystem permissions, encrypt transfers, limit retention, and delete expired copies using an approved retention process. Never paste backup contents, database dumps, Qdrant snapshots, or credentials into issue trackers or chat.
