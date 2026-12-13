import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_DB_DIR = path.resolve(process.cwd(), '.archon');
const DEFAULT_DB_PATH = path.join(DEFAULT_DB_DIR, 'control-plane.db');

export function resolveSqlitePath() {
  const configured = String(process.env.ARCHON_SQLITE_PATH || '').trim();
  if (!configured) {
    fs.mkdirSync(DEFAULT_DB_DIR, { recursive: true, mode: 0o700 });
    return DEFAULT_DB_PATH;
  }
  const resolved = path.resolve(configured);
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  return resolved;
}

export function createStore() {
  const dbPath = resolveSqlitePath();
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      status TEXT NOT NULL,
      organization_id TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      revoked_at TEXT,
      last_used_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS org_settings (
      id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      name TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      generation INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS databases (
      project_name TEXT NOT NULL,
      name TEXT NOT NULL,
      uid TEXT NOT NULL,
      generation INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, name),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS db_records (
      project_name TEXT NOT NULL,
      db_name TEXT NOT NULL,
      id TEXT NOT NULL,
      text TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      vector_preview_json TEXT NOT NULL,
      dimensions INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (project_name, db_name, id),
      FOREIGN KEY (project_name, db_name) REFERENCES databases(project_name, name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS buckets (
      project_name TEXT NOT NULL,
      name TEXT NOT NULL,
      uid TEXT NOT NULL,
      generation INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, name),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bucket_objects (
      project_name TEXT NOT NULL,
      bucket_name TEXT NOT NULL,
      object_key TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      content_base64 TEXT NOT NULL,
      etag TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, bucket_name, object_key),
      FOREIGN KEY (project_name, bucket_name) REFERENCES buckets(project_name, name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agent_functions (
      project_name TEXT NOT NULL,
      name TEXT NOT NULL,
      uid TEXT NOT NULL,
      generation INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, name),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS model_endpoints (
      project_name TEXT NOT NULL,
      alias TEXT NOT NULL,
      uid TEXT NOT NULL,
      generation INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, alias),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_secrets (
      project_name TEXT NOT NULL,
      name TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      description TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, name),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS allocations (
      project_name TEXT NOT NULL,
      resource TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, resource),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS operations (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      cache_key TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      status INTEGER NOT NULL,
      body_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const stmts = {
    countUsers: db.prepare('SELECT COUNT(*) AS count FROM users'),
    getUserById: db.prepare('SELECT * FROM users WHERE user_id = ?'),
    getUserByLogin: db.prepare('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1'),
    listUsers: db.prepare('SELECT * FROM users ORDER BY created_at ASC'),
    insertUser: db.prepare(`
      INSERT INTO users (user_id, username, email, display_name, status, organization_id, role, password_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateUserRoleStatus: db.prepare('UPDATE users SET role = ?, status = ? WHERE user_id = ?'),

    getSession: db.prepare('SELECT * FROM sessions WHERE token_hash = ?'),
    insertSession: db.prepare(`
      INSERT INTO sessions (token_hash, id, user_id, expires_at, revoked_at, created_at)
      VALUES (?, ?, ?, ?, NULL, ?)
    `),
    revokeSession: db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?'),

    listApiKeysByUser: db.prepare('SELECT id, user_id, name, created_at, revoked_at, last_used_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC'),
    getApiKeyByHash: db.prepare('SELECT * FROM api_keys WHERE token_hash = ?'),
    getApiKeyById: db.prepare('SELECT * FROM api_keys WHERE id = ?'),
    insertApiKey: db.prepare(`
      INSERT INTO api_keys (id, user_id, name, token_hash, created_at, revoked_at, last_used_at)
      VALUES (?, ?, ?, ?, ?, NULL, NULL)
    `),
    touchApiKey: db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?'),
    revokeApiKey: db.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ?'),

    getOrgSettings: db.prepare('SELECT payload_json FROM org_settings WHERE id = ?'),
    upsertOrgSettings: db.prepare(`
      INSERT INTO org_settings (id, payload_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),

    listProjects: db.prepare('SELECT payload_json FROM projects ORDER BY name ASC'),
    getProject: db.prepare('SELECT payload_json FROM projects WHERE name = ?'),
    upsertProject: db.prepare(`
      INSERT INTO projects (name, uid, generation, payload_json, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET generation = excluded.generation, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteProject: db.prepare('DELETE FROM projects WHERE name = ?'),

    listDatabases: db.prepare('SELECT payload_json FROM databases WHERE project_name = ? ORDER BY name ASC'),
    getDatabase: db.prepare('SELECT payload_json FROM databases WHERE project_name = ? AND name = ?'),
    upsertDatabase: db.prepare(`
      INSERT INTO databases (project_name, name, uid, generation, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, name) DO UPDATE SET generation = excluded.generation, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteDatabase: db.prepare('DELETE FROM databases WHERE project_name = ? AND name = ?'),

    listDbRecords: db.prepare('SELECT * FROM db_records WHERE project_name = ? AND db_name = ? ORDER BY created_at DESC'),
    upsertDbRecord: db.prepare(`
      INSERT INTO db_records (project_name, db_name, id, text, metadata_json, vector_preview_json, dimensions, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, db_name, id) DO UPDATE SET
        text = excluded.text,
        metadata_json = excluded.metadata_json,
        vector_preview_json = excluded.vector_preview_json,
        dimensions = excluded.dimensions,
        created_at = excluded.created_at
    `),
    deleteDbRecord: db.prepare('DELETE FROM db_records WHERE project_name = ? AND db_name = ? AND id = ?'),

    listBuckets: db.prepare('SELECT payload_json FROM buckets WHERE project_name = ? ORDER BY name ASC'),
    getBucket: db.prepare('SELECT payload_json FROM buckets WHERE project_name = ? AND name = ?'),
    insertBucket: db.prepare(`
      INSERT INTO buckets (project_name, name, uid, generation, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    deleteBucket: db.prepare('DELETE FROM buckets WHERE project_name = ? AND name = ?'),

    listBucketObjects: db.prepare('SELECT * FROM bucket_objects WHERE project_name = ? AND bucket_name = ? ORDER BY object_key ASC'),
    countBucketObjects: db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS total_bytes FROM bucket_objects WHERE project_name = ? AND bucket_name = ?'),
    getBucketObject: db.prepare('SELECT * FROM bucket_objects WHERE project_name = ? AND bucket_name = ? AND object_key = ?'),
    upsertBucketObject: db.prepare(`
      INSERT INTO bucket_objects (project_name, bucket_name, object_key, content_type, size, content_base64, etag, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, bucket_name, object_key) DO UPDATE SET
        content_type = excluded.content_type,
        size = excluded.size,
        content_base64 = excluded.content_base64,
        etag = excluded.etag,
        updated_at = excluded.updated_at
    `),
    deleteBucketObject: db.prepare('DELETE FROM bucket_objects WHERE project_name = ? AND bucket_name = ? AND object_key = ?'),

    listFunctions: db.prepare('SELECT payload_json FROM agent_functions WHERE project_name = ? ORDER BY name ASC'),
    getFunction: db.prepare('SELECT payload_json FROM agent_functions WHERE project_name = ? AND name = ?'),
    upsertFunction: db.prepare(`
      INSERT INTO agent_functions (project_name, name, uid, generation, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, name) DO UPDATE SET generation = excluded.generation, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteFunction: db.prepare('DELETE FROM agent_functions WHERE project_name = ? AND name = ?'),

    listModels: db.prepare('SELECT payload_json FROM model_endpoints WHERE project_name = ? ORDER BY alias ASC'),
    getModel: db.prepare('SELECT payload_json FROM model_endpoints WHERE project_name = ? AND alias = ?'),
    upsertModel: db.prepare(`
      INSERT INTO model_endpoints (project_name, alias, uid, generation, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, alias) DO UPDATE SET generation = excluded.generation, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteModel: db.prepare('DELETE FROM model_endpoints WHERE project_name = ? AND alias = ?'),

    listSecrets: db.prepare('SELECT project_name, name, description, created_by, created_at, updated_at FROM project_secrets WHERE project_name = ? ORDER BY name ASC'),
    getSecret: db.prepare('SELECT * FROM project_secrets WHERE project_name = ? AND name = ?'),
    upsertSecret: db.prepare(`
      INSERT INTO project_secrets (project_name, name, iv, auth_tag, ciphertext, description, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, name) DO UPDATE SET
        iv = excluded.iv,
        auth_tag = excluded.auth_tag,
        ciphertext = excluded.ciphertext,
        description = excluded.description,
        updated_at = excluded.updated_at
    `),
    deleteSecret: db.prepare('DELETE FROM project_secrets WHERE project_name = ? AND name = ?'),

    listAllocations: db.prepare('SELECT payload_json FROM allocations WHERE project_name = ? ORDER BY resource ASC'),
    getAllocation: db.prepare('SELECT payload_json FROM allocations WHERE project_name = ? AND resource = ?'),
    upsertAllocation: db.prepare(`
      INSERT INTO allocations (project_name, resource, kind, payload_json, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(project_name, resource) DO UPDATE SET kind = excluded.kind, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteAllocation: db.prepare('DELETE FROM allocations WHERE project_name = ? AND resource = ?'),

    insertOperation: db.prepare('INSERT INTO operations (id, payload_json, created_at) VALUES (?, ?, ?)'),
    listOperations: db.prepare('SELECT payload_json FROM operations ORDER BY seq DESC LIMIT 200'),

    insertAuditEvent: db.prepare('INSERT INTO audit_events (id, payload_json, timestamp) VALUES (?, ?, ?)'),
    listAuditEvents: db.prepare('SELECT payload_json FROM audit_events ORDER BY seq DESC LIMIT 500'),

    getIdempotency: db.prepare('SELECT * FROM idempotency_keys WHERE cache_key = ?'),
    insertIdempotency: db.prepare(`
      INSERT OR REPLACE INTO idempotency_keys (cache_key, fingerprint, status, body_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `),
  };

  function rowToUser(row) {
    if (!row) return null;
    return {
      userId: row.user_id,
      username: row.username,
      email: row.email,
      displayName: row.display_name,
      status: row.status,
      organizationId: row.organization_id,
      role: row.role,
      passwordHash: row.password_hash,
      createdAt: row.created_at,
    };
  }

  return {
    dbPath,
    countUsers() {
      return Number(stmts.countUsers.get().count || 0);
    },
    getUserById(userId) {
      return rowToUser(stmts.getUserById.get(userId));
    },
    getUserByLogin(loginInput) {
      const normalized = String(loginInput || '').trim().toLowerCase();
      return rowToUser(stmts.getUserByLogin.get(normalized, normalized));
    },
    listUsers() {
      return stmts.listUsers.all().map(rowToUser);
    },
    insertUser(user) {
      stmts.insertUser.run(
        user.userId,
        user.username,
        user.email,
        user.displayName,
        user.status,
        user.organizationId,
        user.role,
        user.passwordHash,
        user.createdAt,
      );
    },
    updateUserRoleStatus(userId, role, status) {
      stmts.updateUserRoleStatus.run(role, status, userId);
    },

    getSession(tokenHash) {
      const row = stmts.getSession.get(tokenHash);
      if (!row) return null;
      return {
        id: row.id,
        userId: row.user_id,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        createdAt: row.created_at,
      };
    },
    insertSession({ tokenHash, id, userId, expiresAt, createdAt }) {
      stmts.insertSession.run(tokenHash, id, userId, expiresAt, createdAt);
    },
    revokeSession(tokenHash, revokedAt) {
      stmts.revokeSession.run(revokedAt, tokenHash);
    },

    listApiKeysByUser(userId) {
      return stmts.listApiKeysByUser.all(userId).map((row) => ({
        id: row.id,
        userId: row.user_id,
        name: row.name,
        createdAt: row.created_at,
        ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
        ...(row.last_used_at ? { lastUsedAt: row.last_used_at } : {}),
      }));
    },
    getApiKeyByHash(tokenHash) {
      const row = stmts.getApiKeyByHash.get(tokenHash);
      if (!row) return null;
      return {
        id: row.id,
        userId: row.user_id,
        name: row.name,
        tokenHash: row.token_hash,
        createdAt: row.created_at,
        revokedAt: row.revoked_at,
        lastUsedAt: row.last_used_at,
      };
    },
    getApiKeyById(id) {
      const row = stmts.getApiKeyById.get(id);
      if (!row) return null;
      return {
        id: row.id,
        userId: row.user_id,
        name: row.name,
        tokenHash: row.token_hash,
        createdAt: row.created_at,
        revokedAt: row.revoked_at,
        lastUsedAt: row.last_used_at,
      };
    },
    insertApiKey(key) {
      stmts.insertApiKey.run(key.id, key.userId, key.name, key.tokenHash, key.createdAt);
    },
    touchApiKey(id, ts) {
      stmts.touchApiKey.run(ts, id);
    },
    revokeApiKey(id, ts) {
      stmts.revokeApiKey.run(ts, id);
    },

    getOrgSettings(defaultSettings) {
      const row = stmts.getOrgSettings.get('default');
      if (!row) {
        stmts.upsertOrgSettings.run('default', JSON.stringify(defaultSettings), new Date().toISOString());
        return { ...defaultSettings };
      }
      return { ...defaultSettings, ...JSON.parse(row.payload_json) };
    },
    saveOrgSettings(settings) {
      stmts.upsertOrgSettings.run('default', JSON.stringify(settings), new Date().toISOString());
    },

    listProjects() {
      return stmts.listProjects.all().map((r) => JSON.parse(r.payload_json));
    },
    getProject(name) {
      const row = stmts.getProject.get(name);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveProject(project) {
      stmts.upsertProject.run(
        project.metadata.name,
        project.metadata.uid,
        project.metadata.generation,
        JSON.stringify(project),
        new Date().toISOString(),
      );
    },
    deleteProject(name) {
      stmts.deleteProject.run(name);
    },

    listDatabases(projectName) {
      return stmts.listDatabases.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
    getDatabase(projectName, dbName) {
      const row = stmts.getDatabase.get(projectName, dbName);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveDatabase(dbObj) {
      stmts.upsertDatabase.run(
        dbObj.metadata.project,
        dbObj.metadata.name,
        dbObj.metadata.uid,
        dbObj.metadata.generation,
        JSON.stringify(dbObj),
        new Date().toISOString(),
      );
    },
    deleteDatabase(projectName, dbName) {
      stmts.deleteDatabase.run(projectName, dbName);
    },

    listDbRecords(projectName, dbName) {
      return stmts.listDbRecords.all(projectName, dbName).map((row) => ({
        id: row.id,
        text: row.text,
        metadata: JSON.parse(row.metadata_json),
        vectorPreview: JSON.parse(row.vector_preview_json),
        dimensions: row.dimensions,
        createdAt: row.created_at,
      }));
    },
    upsertDbRecord(projectName, dbName, record) {
      stmts.upsertDbRecord.run(
        projectName,
        dbName,
        record.id,
        record.text,
        JSON.stringify(record.metadata || {}),
        JSON.stringify(record.vectorPreview || []),
        record.dimensions,
        record.createdAt,
      );
    },
    deleteDbRecord(projectName, dbName, recordId) {
      return stmts.deleteDbRecord.run(projectName, dbName, recordId).changes > 0;
    },

    listBuckets(projectName) {
      return stmts.listBuckets.all(projectName).map((r) => {
        const bucket = JSON.parse(r.payload_json);
        const stats = stmts.countBucketObjects.get(projectName, bucket.metadata.name);
        return {
          ...bucket,
          status: {
            ...bucket.status,
            objectCount: Number(stats?.count || 0),
            totalBytes: Number(stats?.total_bytes || 0),
          },
        };
      });
    },
    getBucket(projectName, bucketName) {
      const row = stmts.getBucket.get(projectName, bucketName);
      return row ? JSON.parse(row.payload_json) : null;
    },
    insertBucket(bucket) {
      stmts.insertBucket.run(
        bucket.metadata.project,
        bucket.metadata.name,
        bucket.metadata.uid,
        bucket.metadata.generation,
        JSON.stringify(bucket),
        new Date().toISOString(),
      );
    },
    deleteBucket(projectName, bucketName) {
      stmts.deleteBucket.run(projectName, bucketName);
    },

    listBucketObjects(projectName, bucketName) {
      return stmts.listBucketObjects.all(projectName, bucketName).map((row) => ({
        key: row.object_key,
        contentType: row.content_type,
        size: row.size,
        contentBase64: row.content_base64,
        etag: row.etag,
        updatedAt: row.updated_at,
      }));
    },
    getBucketObject(projectName, bucketName, key) {
      const row = stmts.getBucketObject.get(projectName, bucketName, key);
      if (!row) return null;
      return {
        key: row.object_key,
        contentType: row.content_type,
        size: row.size,
        contentBase64: row.content_base64,
        etag: row.etag,
        updatedAt: row.updated_at,
      };
    },
    upsertBucketObject(projectName, bucketName, obj) {
      stmts.upsertBucketObject.run(
        projectName,
        bucketName,
        obj.key,
        obj.contentType,
        obj.size,
        obj.contentBase64,
        obj.etag,
        obj.updatedAt,
      );
    },
    deleteBucketObject(projectName, bucketName, key) {
      return stmts.deleteBucketObject.run(projectName, bucketName, key).changes > 0;
    },

    listFunctions(projectName) {
      return stmts.listFunctions.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
    getFunction(projectName, fnName) {
      const row = stmts.getFunction.get(projectName, fnName);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveFunction(fn) {
      stmts.upsertFunction.run(
        fn.metadata.project,
        fn.metadata.name,
        fn.metadata.uid,
        fn.metadata.generation,
        JSON.stringify(fn),
        new Date().toISOString(),
      );
    },
    deleteFunction(projectName, fnName) {
      return stmts.deleteFunction.run(projectName, fnName).changes > 0;
    },

    listModels(projectName) {
      return stmts.listModels.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
    getModel(projectName, alias) {
      const row = stmts.getModel.get(projectName, alias);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveModel(model) {
      stmts.upsertModel.run(
        model.metadata.project,
        model.metadata.alias,
        model.metadata.uid,
        model.metadata.generation,
        JSON.stringify(model),
        new Date().toISOString(),
      );
    },
    deleteModel(projectName, alias) {
      return stmts.deleteModel.run(projectName, alias).changes > 0;
    },

    listSecrets(projectName) {
      return stmts.listSecrets.all(projectName).map((row) => ({
        project: row.project_name,
        name: row.name,
        description: row.description,
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        configured: true,
      }));
    },
    getSecretEncrypted(projectName, name) {
      const row = stmts.getSecret.get(projectName, name);
      if (!row) return null;
      return {
        project: row.project_name,
        name: row.name,
        iv: row.iv,
        authTag: row.auth_tag,
        ciphertext: row.ciphertext,
        description: row.description,
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    },
    upsertSecret(secret) {
      stmts.upsertSecret.run(
        secret.project,
        secret.name,
        secret.iv,
        secret.authTag,
        secret.ciphertext,
        secret.description || '',
        secret.createdBy || '',
        secret.createdAt,
        secret.updatedAt,
      );
    },
    deleteSecret(projectName, name) {
      return stmts.deleteSecret.run(projectName, name).changes > 0;
    },

    listAllocations(projectName) {
      return stmts.listAllocations.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
    getAllocation(projectName, resource) {
      const row = stmts.getAllocation.get(projectName, resource);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveAllocation(projectName, alloc) {
      stmts.upsertAllocation.run(
        projectName,
        alloc.resource,
        alloc.kind,
        JSON.stringify(alloc),
        new Date().toISOString(),
      );
    },
    deleteAllocation(projectName, resource) {
      stmts.deleteAllocation.run(projectName, resource);
    },

    insertOperation(op) {
      stmts.insertOperation.run(op.id, JSON.stringify(op), op.createdAt);
    },
    listOperations() {
      return stmts.listOperations.all().map((r) => JSON.parse(r.payload_json));
    },

    insertAuditEvent(ev) {
      stmts.insertAuditEvent.run(ev.id, JSON.stringify(ev), ev.timestamp);
    },
    listAuditEvents() {
      return stmts.listAuditEvents.all().map((r) => JSON.parse(r.payload_json));
    },

    getIdempotency(cacheKey) {
      const row = stmts.getIdempotency.get(cacheKey);
      if (!row) return null;
      return {
        fingerprint: row.fingerprint,
        status: row.status,
        body: JSON.parse(row.body_json),
      };
    },
    saveIdempotency(cacheKey, fingerprint, status, body) {
      stmts.insertIdempotency.run(cacheKey, fingerprint, status, JSON.stringify(body), new Date().toISOString());
    },
  };
}
