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

    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_memberships (
      project_name TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, user_id),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token_hash TEXT PRIMARY KEY,
      id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS knowledge_pipelines (
      project_name TEXT NOT NULL,
      name TEXT NOT NULL,
      uid TEXT NOT NULL,
      generation INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, name),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ingestion_jobs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      project_name TEXT NOT NULL,
      pipeline_name TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_name, pipeline_name) REFERENCES knowledge_pipelines(project_name, name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_tools (
      project_name TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      uid TEXT NOT NULL,
      generation INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, name),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS guardrail_rules (
      project_name TEXT NOT NULL,
      name TEXT NOT NULL,
      uid TEXT NOT NULL,
      generation INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_name, name),
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      project_name TEXT NOT NULL,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS traces (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      project_name TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS evaluation_runs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      project_name TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_name) REFERENCES projects(name) ON DELETE CASCADE
    );
  `);

  function ensureColumn(table, column, definition) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  const DEFAULT_ORG_ID = process.env.ARCHON_ORGANIZATION_ID || '00000000-0000-0000-0000-000000000001';
  ensureColumn('sessions', 'user_agent', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('sessions', 'ip_address', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('sessions', 'last_seen_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('projects', 'organization_id', `TEXT NOT NULL DEFAULT '${DEFAULT_ORG_ID.replace(/'/g, "''")}'`);
  ensureColumn('operations', 'organization_id', `TEXT NOT NULL DEFAULT '${DEFAULT_ORG_ID.replace(/'/g, "''")}'`);
  ensureColumn('audit_events', 'organization_id', `TEXT NOT NULL DEFAULT '${DEFAULT_ORG_ID.replace(/'/g, "''")}'`);

  const stmts = {
    countUsers: db.prepare('SELECT COUNT(*) AS count FROM users'),
    getUserById: db.prepare('SELECT * FROM users WHERE user_id = ?'),
    getUserByLogin: db.prepare('SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1'),
    listUsers: db.prepare('SELECT * FROM users ORDER BY created_at ASC'),
    listUsersByOrg: db.prepare('SELECT * FROM users WHERE organization_id = ? ORDER BY created_at ASC'),
    insertUser: db.prepare(`
      INSERT INTO users (user_id, username, email, display_name, status, organization_id, role, password_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateUserRoleStatus: db.prepare('UPDATE users SET role = ?, status = ? WHERE user_id = ?'),
    updateUserPassword: db.prepare('UPDATE users SET password_hash = ? WHERE user_id = ?'),

    getSession: db.prepare('SELECT * FROM sessions WHERE token_hash = ?'),
    listSessionsByUser: db.prepare('SELECT id, user_id, expires_at, revoked_at, created_at, user_agent, ip_address, last_seen_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC'),
    insertSession: db.prepare(`
      INSERT INTO sessions (token_hash, id, user_id, expires_at, revoked_at, created_at, user_agent, ip_address, last_seen_at)
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
    `),
    touchSession: db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?'),
    revokeSession: db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?'),
    revokeSessionById: db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id = ? AND revoked_at IS NULL'),
    revokeOtherSessions: db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL'),

    insertResetToken: db.prepare(`
      INSERT INTO password_reset_tokens (token_hash, id, user_id, expires_at, used_at, created_at)
      VALUES (?, ?, ?, ?, NULL, ?)
    `),
    getResetToken: db.prepare('SELECT * FROM password_reset_tokens WHERE token_hash = ?'),
    markResetTokenUsed: db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ?'),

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
    getOrganization: db.prepare('SELECT payload_json FROM organizations WHERE id = ?'),
    upsertOrganization: db.prepare(`
      INSERT INTO organizations (id, payload_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),

    listProjects: db.prepare('SELECT payload_json FROM projects ORDER BY name ASC'),
    listProjectsByOrg: db.prepare('SELECT payload_json FROM projects WHERE organization_id = ? ORDER BY name ASC'),
    getProject: db.prepare('SELECT payload_json, organization_id FROM projects WHERE name = ?'),
    upsertProject: db.prepare(`
      INSERT INTO projects (name, uid, generation, organization_id, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET generation = excluded.generation, organization_id = excluded.organization_id, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteProject: db.prepare('DELETE FROM projects WHERE name = ?'),

    listProjectMemberships: db.prepare(`
      SELECT pm.project_name, pm.user_id, pm.role, pm.created_at, pm.updated_at, u.username, u.email, u.display_name, u.status
      FROM project_memberships pm
      JOIN users u ON u.user_id = pm.user_id
      WHERE pm.project_name = ?
      ORDER BY pm.created_at ASC
    `),
    getProjectMembership: db.prepare('SELECT project_name, user_id, role, created_at, updated_at FROM project_memberships WHERE project_name = ? AND user_id = ?'),
    upsertProjectMembership: db.prepare(`
      INSERT INTO project_memberships (project_name, user_id, role, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(project_name, user_id) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at
    `),
    deleteProjectMembership: db.prepare('DELETE FROM project_memberships WHERE project_name = ? AND user_id = ?'),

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

    insertOperation: db.prepare('INSERT INTO operations (id, organization_id, payload_json, created_at) VALUES (?, ?, ?, ?)'),
    listOperations: db.prepare('SELECT payload_json FROM operations ORDER BY seq DESC LIMIT 200'),
    listOperationsByOrg: db.prepare('SELECT payload_json FROM operations WHERE organization_id = ? ORDER BY seq DESC LIMIT 200'),

    insertAuditEvent: db.prepare('INSERT INTO audit_events (id, organization_id, payload_json, timestamp) VALUES (?, ?, ?, ?)'),
    listAuditEvents: db.prepare('SELECT payload_json FROM audit_events ORDER BY seq DESC LIMIT 500'),
    listAuditEventsByOrg: db.prepare('SELECT payload_json FROM audit_events WHERE organization_id = ? ORDER BY seq DESC LIMIT 500'),

    getIdempotency: db.prepare('SELECT * FROM idempotency_keys WHERE cache_key = ?'),
    insertIdempotency: db.prepare(`
      INSERT OR REPLACE INTO idempotency_keys (cache_key, fingerprint, status, body_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `),

    listKnowledgePipelines: db.prepare('SELECT payload_json FROM knowledge_pipelines WHERE project_name = ? ORDER BY name ASC'),
    getKnowledgePipeline: db.prepare('SELECT payload_json FROM knowledge_pipelines WHERE project_name = ? AND name = ?'),
    upsertKnowledgePipeline: db.prepare(`
      INSERT INTO knowledge_pipelines (project_name, name, uid, generation, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, name) DO UPDATE SET generation = excluded.generation, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteKnowledgePipeline: db.prepare('DELETE FROM knowledge_pipelines WHERE project_name = ? AND name = ?'),

    insertIngestionJob: db.prepare('INSERT INTO ingestion_jobs (id, project_name, pipeline_name, payload_json, created_at) VALUES (?, ?, ?, ?, ?)'),
    listIngestionJobs: db.prepare('SELECT payload_json FROM ingestion_jobs WHERE project_name = ? ORDER BY seq DESC LIMIT 100'),

    listProjectTools: db.prepare('SELECT payload_json FROM project_tools WHERE project_name = ? ORDER BY kind ASC, name ASC'),
    getProjectTool: db.prepare('SELECT payload_json FROM project_tools WHERE project_name = ? AND name = ?'),
    upsertProjectTool: db.prepare(`
      INSERT INTO project_tools (project_name, name, kind, uid, generation, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, name) DO UPDATE SET kind = excluded.kind, generation = excluded.generation, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteProjectTool: db.prepare('DELETE FROM project_tools WHERE project_name = ? AND name = ?'),

    listGuardrailRules: db.prepare('SELECT payload_json FROM guardrail_rules WHERE project_name = ? ORDER BY name ASC'),
    getGuardrailRule: db.prepare('SELECT payload_json FROM guardrail_rules WHERE project_name = ? AND name = ?'),
    upsertGuardrailRule: db.prepare(`
      INSERT INTO guardrail_rules (project_name, name, uid, generation, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_name, name) DO UPDATE SET generation = excluded.generation, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),
    deleteGuardrailRule: db.prepare('DELETE FROM guardrail_rules WHERE project_name = ? AND name = ?'),

    listApprovalRequests: db.prepare('SELECT payload_json FROM approval_requests WHERE project_name = ? ORDER BY seq DESC LIMIT 200'),
    getApprovalRequest: db.prepare('SELECT payload_json FROM approval_requests WHERE project_name = ? AND id = ?'),
    upsertApprovalRequest: db.prepare(`
      INSERT INTO approval_requests (id, project_name, status, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `),

    insertTrace: db.prepare('INSERT INTO traces (id, project_name, kind, status, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    listTraces: db.prepare('SELECT payload_json FROM traces WHERE project_name = ? ORDER BY seq DESC LIMIT 200'),

    insertEvaluationRun: db.prepare('INSERT INTO evaluation_runs (id, project_name, name, status, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    listEvaluationRuns: db.prepare('SELECT payload_json FROM evaluation_runs WHERE project_name = ? ORDER BY seq DESC LIMIT 100'),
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
    listUsersByOrg(organizationId) {
      return stmts.listUsersByOrg.all(organizationId).map(rowToUser);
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
    updateUserPassword(userId, passwordHash) {
      stmts.updateUserPassword.run(passwordHash, userId);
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
        userAgent: row.user_agent || '',
        ipAddress: row.ip_address || '',
        lastSeenAt: row.last_seen_at || row.created_at,
      };
    },
    listSessionsByUser(userId) {
      return stmts.listSessionsByUser.all(userId).map((row) => ({
        id: row.id,
        userId: row.user_id,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        createdAt: row.created_at,
        userAgent: row.user_agent || '',
        ipAddress: row.ip_address || '',
        lastSeenAt: row.last_seen_at || row.created_at,
      }));
    },
    insertSession({ tokenHash, id, userId, expiresAt, createdAt, userAgent = '', ipAddress = '' }) {
      stmts.insertSession.run(tokenHash, id, userId, expiresAt, createdAt, userAgent, ipAddress, createdAt);
    },
    touchSession(tokenHash, lastSeenAt) {
      stmts.touchSession.run(lastSeenAt, tokenHash);
    },
    revokeSession(tokenHash, revokedAt) {
      stmts.revokeSession.run(revokedAt, tokenHash);
    },
    revokeSessionById(userId, sessionId, revokedAt) {
      return stmts.revokeSessionById.run(revokedAt, userId, sessionId).changes > 0;
    },
    revokeOtherSessions(userId, keepSessionId, revokedAt) {
      return stmts.revokeOtherSessions.run(revokedAt, userId, keepSessionId).changes;
    },

    insertResetToken({ tokenHash, id, userId, expiresAt, createdAt }) {
      stmts.insertResetToken.run(tokenHash, id, userId, expiresAt, createdAt);
    },
    getResetToken(tokenHash) {
      const row = stmts.getResetToken.get(tokenHash);
      if (!row) return null;
      return {
        id: row.id,
        userId: row.user_id,
        expiresAt: row.expires_at,
        usedAt: row.used_at,
        createdAt: row.created_at,
      };
    },
    markResetTokenUsed(tokenHash, usedAt) {
      stmts.markResetTokenUsed.run(usedAt, tokenHash);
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
      const orgId = defaultSettings.organizationId || DEFAULT_ORG_ID;
      const orgRow = stmts.getOrganization.get(orgId);
      if (orgRow) {
        return { ...defaultSettings, ...JSON.parse(orgRow.payload_json), organizationId: orgId };
      }
      if (orgId === DEFAULT_ORG_ID) {
        const legacyRow = stmts.getOrgSettings.get('default');
        if (legacyRow) {
          const merged = { ...defaultSettings, ...JSON.parse(legacyRow.payload_json), organizationId: orgId };
          stmts.upsertOrganization.run(orgId, JSON.stringify(merged), new Date().toISOString());
          return merged;
        }
      }
      stmts.upsertOrganization.run(orgId, JSON.stringify({ ...defaultSettings, organizationId: orgId }), new Date().toISOString());
      return { ...defaultSettings, organizationId: orgId };
    },
    saveOrgSettings(settings) {
      const orgId = settings.organizationId || DEFAULT_ORG_ID;
      stmts.upsertOrganization.run(orgId, JSON.stringify({ ...settings, organizationId: orgId }), new Date().toISOString());
      if (orgId === DEFAULT_ORG_ID) {
        stmts.upsertOrgSettings.run('default', JSON.stringify(settings), new Date().toISOString());
      }
    },

    listProjects() {
      return stmts.listProjects.all().map((r) => JSON.parse(r.payload_json));
    },
    listProjectsByOrg(organizationId) {
      return stmts.listProjectsByOrg.all(organizationId).map((r) => {
        const parsed = JSON.parse(r.payload_json);
        if (!parsed.metadata.organizationId) parsed.metadata.organizationId = organizationId;
        return parsed;
      });
    },
    getProject(name) {
      const row = stmts.getProject.get(name);
      if (!row) return null;
      const parsed = JSON.parse(row.payload_json);
      if (!parsed.metadata.organizationId) parsed.metadata.organizationId = row.organization_id || DEFAULT_ORG_ID;
      return parsed;
    },
    saveProject(project) {
      const orgId = project.metadata?.organizationId || DEFAULT_ORG_ID;
      project.metadata.organizationId = orgId;
      stmts.upsertProject.run(
        project.metadata.name,
        project.metadata.uid,
        project.metadata.generation,
        orgId,
        JSON.stringify(project),
        new Date().toISOString(),
      );
    },
    deleteProject(name) {
      stmts.deleteProject.run(name);
    },

    listProjectMemberships(projectName) {
      return stmts.listProjectMemberships.all(projectName).map((r) => ({
        project: r.project_name,
        userId: r.user_id,
        role: r.role,
        username: r.username,
        email: r.email,
        displayName: r.display_name,
        status: r.status,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    },
    getProjectMembership(projectName, userId) {
      const row = stmts.getProjectMembership.get(projectName, userId);
      if (!row) return null;
      return {
        project: row.project_name,
        userId: row.user_id,
        role: row.role,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    },
    upsertProjectMembership(projectName, userId, role) {
      const now = new Date().toISOString();
      stmts.upsertProjectMembership.run(projectName, userId, role, now, now);
    },
    deleteProjectMembership(projectName, userId) {
      return stmts.deleteProjectMembership.run(projectName, userId).changes > 0;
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
      stmts.insertOperation.run(op.id, op.organizationId || DEFAULT_ORG_ID, JSON.stringify(op), op.createdAt);
    },
    listOperations(organizationId) {
      const rows = organizationId ? stmts.listOperationsByOrg.all(organizationId) : stmts.listOperations.all();
      return rows.map((r) => JSON.parse(r.payload_json));
    },

    insertAuditEvent(ev) {
      stmts.insertAuditEvent.run(ev.id, ev.organizationId || DEFAULT_ORG_ID, JSON.stringify(ev), ev.timestamp);
    },
    listAuditEvents(organizationId) {
      const rows = organizationId ? stmts.listAuditEventsByOrg.all(organizationId) : stmts.listAuditEvents.all();
      return rows.map((r) => JSON.parse(r.payload_json));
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

    listKnowledgePipelines(projectName) {
      return stmts.listKnowledgePipelines.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
    getKnowledgePipeline(projectName, name) {
      const row = stmts.getKnowledgePipeline.get(projectName, name);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveKnowledgePipeline(pipeline) {
      stmts.upsertKnowledgePipeline.run(
        pipeline.metadata.project,
        pipeline.metadata.name,
        pipeline.metadata.uid,
        pipeline.metadata.generation,
        JSON.stringify(pipeline),
        new Date().toISOString(),
      );
    },
    deleteKnowledgePipeline(projectName, name) {
      return stmts.deleteKnowledgePipeline.run(projectName, name).changes > 0;
    },

    insertIngestionJob(job) {
      stmts.insertIngestionJob.run(job.id, job.project, job.pipelineName, JSON.stringify(job), job.createdAt);
    },
    listIngestionJobs(projectName) {
      return stmts.listIngestionJobs.all(projectName).map((r) => JSON.parse(r.payload_json));
    },

    listProjectTools(projectName) {
      return stmts.listProjectTools.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
    getProjectTool(projectName, name) {
      const row = stmts.getProjectTool.get(projectName, name);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveProjectTool(tool) {
      stmts.upsertProjectTool.run(
        tool.metadata.project,
        tool.metadata.name,
        tool.kind,
        tool.metadata.uid,
        tool.metadata.generation,
        JSON.stringify(tool),
        new Date().toISOString(),
      );
    },
    deleteProjectTool(projectName, name) {
      return stmts.deleteProjectTool.run(projectName, name).changes > 0;
    },

    listGuardrailRules(projectName) {
      return stmts.listGuardrailRules.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
    getGuardrailRule(projectName, name) {
      const row = stmts.getGuardrailRule.get(projectName, name);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveGuardrailRule(rule) {
      stmts.upsertGuardrailRule.run(
        rule.metadata.project,
        rule.metadata.name,
        rule.metadata.uid,
        rule.metadata.generation,
        JSON.stringify(rule),
        new Date().toISOString(),
      );
    },
    deleteGuardrailRule(projectName, name) {
      return stmts.deleteGuardrailRule.run(projectName, name).changes > 0;
    },

    listApprovalRequests(projectName) {
      return stmts.listApprovalRequests.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
    getApprovalRequest(projectName, id) {
      const row = stmts.getApprovalRequest.get(projectName, id);
      return row ? JSON.parse(row.payload_json) : null;
    },
    saveApprovalRequest(approval) {
      stmts.upsertApprovalRequest.run(
        approval.id,
        approval.project,
        approval.status,
        JSON.stringify(approval),
        approval.createdAt,
        approval.updatedAt || approval.createdAt,
      );
    },

    insertTrace(trace) {
      stmts.insertTrace.run(trace.id, trace.project, trace.kind, trace.status, JSON.stringify(trace), trace.createdAt);
    },
    listTraces(projectName) {
      return stmts.listTraces.all(projectName).map((r) => JSON.parse(r.payload_json));
    },

    insertEvaluationRun(run) {
      stmts.insertEvaluationRun.run(run.id, run.project, run.name, run.status, JSON.stringify(run), run.createdAt);
    },
    listEvaluationRuns(projectName) {
      return stmts.listEvaluationRuns.all(projectName).map((r) => JSON.parse(r.payload_json));
    },
  };
}
