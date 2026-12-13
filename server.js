import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const HOST = '0.0.0.0';
const API_VERSION = 'archon.dev/v1';
const LOCAL_ORG_ID = process.env.ARCHON_ORGANIZATION_ID || '00000000-0000-0000-0000-000000000001';

const NAME_PATTERN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const QUANTITY_PATTERN = /^[0-9]+(m|Ki|Mi|Gi|Ti|Pi|Ei)?$/;
const VALID_ENGINES = new Set(['qdrant', 'chroma', 'weaviate', 'milvus', 'pgvector', 'scylladb']);
const VALID_ROLES = new Set(['viewer', 'developer', 'operator', 'admin', 'owner']);
const ROLE_RANK = { viewer: 1, developer: 2, operator: 3, admin: 4, owner: 5 };
const VALID_BUCKET_VISIBILITY = new Set(['private', 'project', 'public']);
const VALID_ISOLATION = new Set(['trusted', 'sandbox', 'gvisor', 'microvm']);
const VALID_MODEL_PROVIDERS = new Set(['ollama', 'vllm', 'openai-compatible', 'anthropic-compatible']);
const STORAGE_SIGNING_SECRET =
  process.env.ARCHON_STORAGE_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(storedHash, password) {
  const [salt, keyHex] = String(storedHash).split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// In-memory store replacing PostgreSQL, S3, & Qdrant (data resets on container restart)
const usersById = new Map();
const usersByLogin = new Map();
const sessionsByHash = new Map();
const apiKeysById = new Map();
const projectsByName = new Map();
const databasesByProject = new Map();
const dbRecordsByProject = new Map();
const bucketsByProject = new Map();
const objectsByBucket = new Map();
const functionsByProject = new Map();
const modelsByProject = new Map();
const allocationsByProject = new Map();
const idempotencyCache = new Map();
const auditEvents = [];
const operations = [];

const orgSettings = {
  organizationId: LOCAL_ORG_ID,
  organizationName: 'hacrex lab',
  slug: 'local',
  defaultEnvironment: 'development',
  defaultRegion: 'local',
  showPreviewCapabilities: true,
  k3sConnected: false,
  k3sEndpoint: '',
};

function recordAudit(req, { eventType, resourceType = '', resourceId = '', outcome = 'success', actorEmail, actorUserId, summary = '' }) {
  auditEvents.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    eventType,
    resourceType,
    resourceId,
    outcome,
    actorUserId: actorUserId || req?.principal?.UserID || '',
    actorEmail: actorEmail || req?.principal?.Email || 'anonymous',
    requestId: req?.requestId || crypto.randomBytes(8).toString('hex'),
    summary,
  });
  if (auditEvents.length > 500) auditEvents.length = 500;
}

function recordOperation(req, { action, resourceKind, resourceName, project = '', status = 'Ready', message = '' }) {
  operations.unshift({
    id: crypto.randomUUID(),
    action,
    resourceKind,
    resourceName,
    project,
    status,
    message,
    actorEmail: req?.principal?.Email || 'system',
    requestId: req?.requestId || `req_${crypto.randomBytes(6).toString('hex')}`,
    createdAt: new Date().toISOString(),
  });
  if (operations.length > 200) operations.length = 200;
}

function makePreviewVector(text) {
  const hash = crypto.createHash('sha256').update(String(text || '')).digest();
  return Array.from({ length: 6 }, (_, i) => Number(((hash[i] / 255) * 2 - 1).toFixed(4)));
}

function validateObjectKey(key) {
  const raw = String(key || '');
  if (!raw) return 'object key is required';
  if (raw.startsWith('/')) return 'object key must not start with /';
  if (raw.includes('\\') || raw.includes('\0')) return 'object key contains invalid characters';
  const segments = raw.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    return 'object key cannot contain empty, . or .. segments';
  }
  return '';
}

function bucketObjectMapKey(projectName, bucketName) {
  return `${projectName}:${bucketName}`;
}

function estimateTokens(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return 0;
  return Math.max(1, Math.ceil(cleaned.length / 4));
}

function seedInMemoryData() {
  const now = new Date().toISOString();

  const demoUser = {
    userId: '10000000-0000-0000-0000-000000000002',
    username: 'demo',
    email: 'demo@archon.dev',
    displayName: 'Demo Operator',
    status: 'active',
    organizationId: LOCAL_ORG_ID,
    role: 'owner',
    passwordHash: hashPassword('demo1234'),
    createdAt: now,
  };
  usersById.set(demoUser.userId, demoUser);
  usersByLogin.set('demo', demoUser);
  usersByLogin.set(demoUser.email.toLowerCase(), demoUser);

  const owner = {
    userId: '10000000-0000-0000-0000-000000000001',
    username: 'hacrex',
    email: 'owner@example.com',
    displayName: 'hacrex',
    status: 'active',
    organizationId: LOCAL_ORG_ID,
    role: 'owner',
    passwordHash: hashPassword('archon-local-preview'),
    createdAt: now,
  };
  usersById.set(owner.userId, owner);
  usersByLogin.set('hacrex', owner);
  usersByLogin.set(owner.email.toLowerCase(), owner);

  const devMember = {
    userId: '10000000-0000-0000-0000-000000000003',
    username: 'alice',
    email: 'alice@archon.dev',
    displayName: 'Alice Chen',
    status: 'active',
    organizationId: LOCAL_ORG_ID,
    role: 'developer',
    passwordHash: hashPassword('alice1234'),
    createdAt: now,
  };
  usersById.set(devMember.userId, devMember);
  usersByLogin.set('alice', devMember);
  usersByLogin.set(devMember.email.toLowerCase(), devMember);

  const defaultProject = {
    apiVersion: API_VERSION,
    kind: 'Project',
    metadata: {
      uid: '20000000-0000-0000-0000-000000000001',
      name: 'support-bot',
      generation: 1,
      labels: { tier: 'preview' },
      annotations: {},
    },
    spec: {
      displayName: 'Support Bot',
      description: 'Local AI support assistant infrastructure',
      environment: 'development',
      region: 'local',
      quotas: {
        cpu: '2',
        memory: '2Gi',
        storage: '50Gi',
      },
    },
    status: {
      phase: 'Ready',
      observedGeneration: 1,
      message: 'Project is active (in-memory preview)',
      lastReconciledAt: now,
    },
  };
  projectsByName.set(defaultProject.metadata.name, defaultProject);

  const defaultDb = {
    apiVersion: API_VERSION,
    kind: 'DatabaseInstance',
    metadata: {
      uid: '30000000-0000-0000-0000-000000000001',
      name: 'docs-index',
      project: 'support-bot',
      generation: 1,
      labels: {},
      annotations: {},
    },
    spec: {
      engine: 'qdrant',
      version: 'v1.12.5',
      plan: 'standard-2',
      replicas: 1,
      shards: 1,
      storage: { size: '20Gi' },
      network: { exposure: 'private' },
    },
    status: {
      phase: 'Ready',
      observedGeneration: 1,
      message: 'Qdrant collection is ready (in-memory stub)',
      lastReconciledAt: now,
    },
  };
  const projectDbs = new Map();
  projectDbs.set(defaultDb.metadata.name, defaultDb);
  databasesByProject.set(defaultProject.metadata.name, projectDbs);

  const defaultDbRecords = new Map();
  defaultDbRecords.set('docs-index', [
    {
      id: 'vec_01_onboarding',
      text: 'Customers can reset API tokens from Admin Panel > API keys or via the Archon CLI.',
      metadata: { source: 'onboarding-faq.md', section: 'auth' },
      vectorPreview: makePreviewVector('Customers can reset API tokens from Admin Panel'),
      dimensions: 1536,
      createdAt: now,
    },
    {
      id: 'vec_02_refunds',
      text: 'Self-hosted Community editions are Apache 2.0 licensed with zero license fees.',
      metadata: { source: 'licensing.md', section: 'pricing' },
      vectorPreview: makePreviewVector('Self-hosted Community editions are Apache 2.0 licensed'),
      dimensions: 1536,
      createdAt: now,
    },
  ]);
  dbRecordsByProject.set(defaultProject.metadata.name, defaultDbRecords);

  const defaultBucket = {
    apiVersion: API_VERSION,
    kind: 'StorageBucket',
    metadata: {
      uid: '60000000-0000-0000-0000-000000000001',
      name: 'support-docs',
      project: 'support-bot',
      generation: 1,
    },
    spec: {
      visibility: 'private',
      versioning: true,
      maxObjectSizeMb: 25,
      retentionDays: 90,
    },
    status: {
      phase: 'Ready',
      message: 'Local MemoryStore adapter active (non-durable preview)',
      lastReconciledAt: now,
    },
  };
  const projectBuckets = new Map();
  projectBuckets.set(defaultBucket.metadata.name, defaultBucket);
  bucketsByProject.set(defaultProject.metadata.name, projectBuckets);

  const defaultObjects = new Map();
  const sampleMd = '# Support Onboarding FAQ\n\nUse `archon dev` for local execution or sign in to the control plane.';
  const sampleJson = JSON.stringify({ model: 'chat-llm', temperature: 0.2, maxTokens: 1024 }, null, 2);
  defaultObjects.set('guides/onboarding-faq.md', {
    key: 'guides/onboarding-faq.md',
    contentType: 'text/markdown',
    size: Buffer.byteLength(sampleMd),
    contentBase64: Buffer.from(sampleMd, 'utf8').toString('base64'),
    etag: crypto.createHash('md5').update(sampleMd).digest('hex'),
    updatedAt: now,
  });
  defaultObjects.set('prompts/system-config.json', {
    key: 'prompts/system-config.json',
    contentType: 'application/json',
    size: Buffer.byteLength(sampleJson),
    contentBase64: Buffer.from(sampleJson, 'utf8').toString('base64'),
    etag: crypto.createHash('md5').update(sampleJson).digest('hex'),
    updatedAt: now,
  });
  objectsByBucket.set(bucketObjectMapKey('support-bot', 'support-docs'), defaultObjects);

  const defaultFunction = {
    apiVersion: API_VERSION,
    kind: 'AgentFunction',
    metadata: {
      uid: '70000000-0000-0000-0000-000000000001',
      name: 'support-agent',
      project: 'support-bot',
      generation: 1,
    },
    spec: {
      runtime: 'python3.12',
      entrypoint: 'app:handle',
      isolation: 'sandbox',
      triggers: [
        { http: { path: '/chat', auth: 'project-key' } },
        { event: { subject: 'storage.support-docs.created' } },
      ],
      resources: { cpu: '250m', memory: '512Mi', timeout: '300s', concurrency: 10, gpu: 0 },
      bindings: {
        vector: [{ instance: 'docs-index', access: 'read-write' }],
        storage: [{ bucket: 'support-docs', access: 'read' }],
        models: [{ alias: 'chat-llm' }],
      },
    },
    status: {
      phase: 'Ready',
      invocations: 3,
      lastInvokedAt: now,
      message: 'Local preview runner ready',
      lastReconciledAt: now,
    },
  };
  const projectFunctions = new Map();
  projectFunctions.set(defaultFunction.metadata.name, defaultFunction);
  functionsByProject.set(defaultProject.metadata.name, projectFunctions);

  const defaultModel = {
    apiVersion: API_VERSION,
    kind: 'ModelEndpoint',
    metadata: {
      uid: '80000000-0000-0000-0000-000000000001',
      alias: 'chat-llm',
      project: 'support-bot',
      generation: 1,
    },
    spec: {
      provider: 'ollama',
      modelName: 'qwen2.5:7b',
      endpointUrl: 'http://127.0.0.1:11434',
      maxTokensPerRequest: 4096,
      dailyTokenQuota: 250000,
    },
    status: {
      phase: 'Ready',
      requests: 12,
      promptTokens: 1840,
      completionTokens: 960,
      message: 'Model gateway local preview accounting active',
      lastCheckedAt: now,
    },
  };
  const projectModels = new Map();
  projectModels.set(defaultModel.metadata.alias, defaultModel);
  modelsByProject.set(defaultProject.metadata.name, projectModels);

  const defaultAllocations = new Map();
  defaultAllocations.set('docs-index', {
    resource: 'docs-index',
    kind: 'DatabaseInstance',
    requested: { cpu: '500m', memory: '1Gi', storage: '20Gi', gpu: '0' },
    limit: { cpu: '1', memory: '2Gi', storage: '50Gi', gpu: '0' },
  });
  defaultAllocations.set('support-agent', {
    resource: 'support-agent',
    kind: 'AgentFunction',
    requested: { cpu: '250m', memory: '512Mi', storage: '0Gi', gpu: '0' },
    limit: { cpu: '1', memory: '1Gi', storage: '0Gi', gpu: '0' },
  });
  allocationsByProject.set(defaultProject.metadata.name, defaultAllocations);

  operations.push(
    {
      id: '40000000-0000-0000-0000-000000000001',
      action: 'reconcile DatabaseInstance/docs-index',
      resourceKind: 'DatabaseInstance',
      resourceName: 'docs-index',
      project: 'support-bot',
      status: 'Ready',
      message: 'Qdrant collection reconciled in local preview',
      actorEmail: 'system',
      requestId: 'req_01H_seed_db',
      createdAt: new Date(Date.now() - 14 * 60 * 1000).toISOString(),
    },
    {
      id: '40000000-0000-0000-0000-000000000003',
      action: 'provision StorageBucket/support-docs',
      resourceKind: 'StorageBucket',
      resourceName: 'support-docs',
      project: 'support-bot',
      status: 'Ready',
      message: 'Seeded 2 objects in local MemoryStore',
      actorEmail: 'system',
      requestId: 'req_01H_seed_bucket',
      createdAt: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
    },
    {
      id: '40000000-0000-0000-0000-000000000002',
      action: 'check cluster prerequisites',
      resourceKind: 'Cluster',
      resourceName: 'local-k3s',
      project: 'support-bot',
      status: 'Pending',
      message: 'K3s cluster not connected; local API mode active',
      actorEmail: 'system',
      requestId: 'req_01G_seed_cluster',
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    },
  );

  auditEvents.push({
    id: '50000000-0000-0000-0000-000000000001',
    timestamp: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    eventType: 'system.bootstrap',
    resourceType: 'Project',
    resourceId: 'support-bot',
    outcome: 'success',
    actorUserId: owner.userId,
    actorEmail: owner.email,
    requestId: 'req_01H_seed_boot',
    summary: 'Seeded support-bot with docs-index, support-docs bucket, support-agent, and chat-llm',
  });
}

seedInMemoryData();

const app = express();
app.use(express.json({ limit: '5mb' }));

app.use((req, res, next) => {
  const reqId = (req.get('X-Request-ID') || '').trim().slice(0, 128) || crypto.randomBytes(16).toString('hex');
  const traceId = (req.get('X-Trace-ID') || '').trim().slice(0, 128) || reqId;
  req.requestId = reqId;
  req.traceId = traceId;
  res.setHeader('X-Request-ID', reqId);
  res.setHeader('X-Trace-ID', traceId);
  next();
});

app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-ID, If-Match, Idempotency-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

function sendError(res, status, code, message, fields) {
  const payload = { code, error: message, requestId: res.getHeader('X-Request-ID') };
  if (fields && fields.length > 0) {
    payload.fields = fields;
  }
  return res.status(status).json(payload);
}

function extractBearer(req) {
  const header = (req.get('Authorization') || '').trim();
  const parts = header.split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }
  return parts[1];
}

function authenticate(req, res, next) {
  const token = extractBearer(req);
  if (!token) {
    return sendError(res, 401, 'unauthorized', 'a bearer token is required');
  }

  const tokenHash = hashToken(token);
  const session = sessionsByHash.get(tokenHash);
  if (session) {
    if (session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
      return sendError(res, 401, 'unauthorized', 'the bearer token is invalid or expired');
    }
    const user = usersById.get(session.userId);
    if (!user || user.status !== 'active') {
      return sendError(res, 401, 'unauthorized', 'the bearer token is invalid or expired');
    }
    req.principal = {
      UserID: user.userId,
      Username: user.username,
      DisplayName: user.displayName,
      Email: user.email,
      Organization: user.organizationId,
      Role: user.role,
    };
    return next();
  }

  for (const key of apiKeysById.values()) {
    if (key.tokenHash === tokenHash && !key.revokedAt) {
      const user = usersById.get(key.userId);
      if (user && user.status === 'active') {
        key.lastUsedAt = new Date().toISOString();
        req.principal = {
          UserID: user.userId,
          Username: user.username,
          DisplayName: user.displayName,
          Email: user.email,
          Organization: user.organizationId,
          Role: user.role,
        };
        return next();
      }
    }
  }

  return sendError(res, 401, 'unauthorized', 'the bearer token is invalid or expired');
}

function requireRole(minRole) {
  return (req, res, next) => {
    const rank = ROLE_RANK[req.principal?.Role] || 0;
    if (rank < (ROLE_RANK[minRole] || 0)) {
      return sendError(res, 403, 'forbidden', `requires ${minRole} access or higher`);
    }
    next();
  };
}

function parseIfMatch(req) {
  const raw = (req.get('If-Match') || '').trim().replace(/^"|"$/g, '');
  if (!raw) return { error: 'If-Match must contain the resource generation' };
  const gen = Number.parseInt(raw, 10);
  if (!Number.isInteger(gen) || gen < 1) {
    return { error: 'If-Match must contain a positive resource generation' };
  }
  return { generation: gen };
}

function idempotencyMiddleware(req, res, next) {
  const key = (req.get('Idempotency-Key') || '').trim();
  if (!key || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || req.path.startsWith('/v1/auth/')) {
    return next();
  }
  if (key.length > 255) {
    return sendError(res, 400, 'invalid_idempotency_key', 'Idempotency-Key must be 255 characters or fewer');
  }
  const scope = req.principal ? `${req.principal.Organization}:${req.principal.UserID}` : 'anonymous';
  const cacheKey = `${scope}\0${req.method}\0${req.originalUrl}\0${key}`;
  const fingerprint = crypto
    .createHash('sha256')
    .update(`${req.method}\0${req.originalUrl}\0${JSON.stringify(req.body || {})}`)
    .digest('hex');

  const existing = idempotencyCache.get(cacheKey);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return sendError(res, 409, 'idempotency_key_reused', 'Idempotency-Key was already used with a different request');
    }
    return res.status(existing.status).json(existing.body);
  }

  const origJson = res.json.bind(res);
  res.json = (body) => {
    idempotencyCache.set(cacheKey, { fingerprint, status: res.statusCode || 200, body });
    return origJson(body);
  };
  next();
}

function normalizeProject(input, existingName) {
  const spec = input.spec || {};
  const metadata = input.metadata || {};
  return {
    apiVersion: input.apiVersion || API_VERSION,
    kind: input.kind || 'Project',
    metadata: {
      uid: metadata.uid || crypto.randomUUID(),
      name: existingName || metadata.name || '',
      generation: metadata.generation || 1,
      labels: metadata.labels || {},
      annotations: metadata.annotations || {},
    },
    spec: {
      displayName: spec.displayName || '',
      description: spec.description || '',
      environment: spec.environment || orgSettings.defaultEnvironment,
      region: spec.region || orgSettings.defaultRegion,
      quotas: spec.quotas || { cpu: '2', memory: '2Gi', storage: '50Gi' },
    },
    status: {
      phase: input.status?.phase || 'Ready',
      observedGeneration: metadata.generation || 1,
      message: 'Project is active (in-memory preview)',
      lastReconciledAt: new Date().toISOString(),
    },
  };
}

function validateProject(project) {
  const fields = [];
  if (project.apiVersion !== API_VERSION) {
    fields.push({ field: 'apiVersion', message: `must be ${API_VERSION}` });
  }
  if (project.kind !== 'Project') {
    fields.push({ field: 'kind', message: 'must be Project' });
  }
  if (!NAME_PATTERN.test(project.metadata.name)) {
    fields.push({ field: 'metadata.name', message: 'must be a lowercase DNS-compatible name' });
  }
  if (!String(project.spec.displayName || '').trim()) {
    fields.push({ field: 'spec.displayName', message: 'is required' });
  }
  const allowedEnv = new Set(['dev', 'development', 'staging', 'prod', 'production']);
  if (!allowedEnv.has(project.spec.environment)) {
    fields.push({ field: 'spec.environment', message: 'must be development, staging, or production' });
  }
  if (!String(project.spec.region || '').trim()) {
    fields.push({ field: 'spec.region', message: 'is required' });
  }
  return fields;
}

function normalizeDatabase(input, projectName, dbName) {
  const spec = input.spec || {};
  const metadata = input.metadata || {};
  return {
    apiVersion: input.apiVersion || API_VERSION,
    kind: input.kind || 'DatabaseInstance',
    metadata: {
      uid: metadata.uid || crypto.randomUUID(),
      name: dbName || metadata.name || '',
      project: projectName,
      generation: metadata.generation || 1,
      labels: metadata.labels || {},
      annotations: metadata.annotations || {},
    },
    spec: {
      engine: spec.engine || 'qdrant',
      version: spec.version || 'v1.12.5',
      plan: spec.plan || 'standard-1',
      replicas: Number(spec.replicas) || 1,
      shards: Number(spec.shards) || 1,
      storage: {
        ...(spec.storage?.class ? { class: spec.storage.class } : {}),
        size: spec.storage?.size || '20Gi',
      },
      ...(spec.backup ? { backup: spec.backup } : {}),
      network: {
        exposure: spec.network?.exposure || 'private',
      },
    },
    status: {
      phase: 'Ready',
      observedGeneration: metadata.generation || 1,
      message: `${spec.engine || 'qdrant'} collection is ready (in-memory stub)`,
      lastReconciledAt: new Date().toISOString(),
    },
  };
}

function validateDatabase(db) {
  const fields = [];
  if (db.apiVersion !== API_VERSION) {
    fields.push({ field: 'apiVersion', message: `must be ${API_VERSION}` });
  }
  if (db.kind !== 'DatabaseInstance') {
    fields.push({ field: 'kind', message: 'must be DatabaseInstance' });
  }
  if (!NAME_PATTERN.test(db.metadata.name)) {
    fields.push({ field: 'metadata.name', message: 'must be a lowercase DNS-compatible name' });
  }
  if (!NAME_PATTERN.test(db.metadata.project)) {
    fields.push({ field: 'metadata.project', message: 'must be a lowercase DNS-compatible project name' });
  }
  if (!VALID_ENGINES.has(db.spec.engine)) {
    fields.push({ field: 'spec.engine', message: 'must be qdrant, chroma, weaviate, milvus, pgvector, or scylladb' });
  }
  if (!String(db.spec.plan || '').trim()) {
    fields.push({ field: 'spec.plan', message: 'is required' });
  }
  if (!QUANTITY_PATTERN.test(db.spec.storage?.size || '')) {
    fields.push({ field: 'spec.storage.size', message: 'must be a quantity such as 20Gi' });
  }
  return fields;
}

// Health & Version endpoints
app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
app.get('/livez', (_req, res) => res.json({ status: 'ok' }));
app.get('/readyz', (_req, res) => res.json({ status: 'ready' }));
app.get('/v1/version', (_req, res) => res.json({ service: 'archon-api', version: '0.1.0-dev', runtime: 'node' }));

// Authentication routes
app.post('/v1/auth/login', (req, res) => {
  const loginInput = String(req.body?.email || req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = usersByLogin.get(loginInput);

  if (!user || user.status !== 'active' || !verifyPassword(user.passwordHash, password)) {
    recordAudit(req, {
      eventType: 'auth.login',
      resourceType: 'Session',
      outcome: 'failure',
      actorEmail: loginInput || 'unknown',
      summary: `Failed sign-in attempt for ${loginInput || 'unknown'}`,
    });
    return sendError(res, 401, 'invalid_credentials', 'username/email or password is invalid');
  }

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  sessionsByHash.set(hashToken(token), {
    id: crypto.randomUUID(),
    userId: user.userId,
    expiresAt,
    revokedAt: null,
  });

  recordAudit(req, {
    eventType: 'auth.login',
    resourceType: 'Session',
    resourceId: user.username,
    outcome: 'success',
    actorUserId: user.userId,
    actorEmail: user.email,
    summary: `Signed in as ${user.displayName} (${user.role})`,
  });

  return res.json({
    token,
    expiresAt,
    userId: user.userId,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    organizationId: user.organizationId,
    role: user.role,
  });
});

app.post('/v1/auth/logout', (req, res) => {
  const token = extractBearer(req);
  if (!token) {
    return sendError(res, 401, 'unauthorized', 'a bearer token is required');
  }
  const session = sessionsByHash.get(hashToken(token));
  if (session) {
    session.revokedAt = new Date().toISOString();
    const user = usersById.get(session.userId);
    recordAudit(req, {
      eventType: 'auth.logout',
      resourceType: 'Session',
      outcome: 'success',
      actorUserId: user?.userId || '',
      actorEmail: user?.email || 'unknown',
      summary: 'Signed out and revoked session token',
    });
  }
  return res.json({ status: 'signed_out' });
});

app.get('/v1/auth/me', authenticate, (req, res) => {
  return res.json(req.principal);
});

app.get('/v1/auth/api-keys', authenticate, (req, res) => {
  const items = Array.from(apiKeysById.values())
    .filter((k) => k.userId === req.principal.UserID)
    .map(({ id, userId, name, createdAt, revokedAt, lastUsedAt }) => ({
      id,
      userId,
      name,
      createdAt,
      ...(revokedAt ? { revokedAt } : {}),
      ...(lastUsedAt ? { lastUsedAt } : {}),
    }));
  return res.json({ items });
});

app.post('/v1/auth/api-keys', authenticate, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) {
    return sendError(res, 400, 'invalid_request', 'key name is required');
  }
  const id = crypto.randomUUID();
  const plaintext = `archon_pk_${crypto.randomBytes(24).toString('hex')}`;
  const createdAt = new Date().toISOString();
  apiKeysById.set(id, {
    id,
    userId: req.principal.UserID,
    name,
    tokenHash: hashToken(plaintext),
    createdAt,
    revokedAt: null,
    lastUsedAt: null,
  });
  recordAudit(req, {
    eventType: 'apikey.create',
    resourceType: 'APIKey',
    resourceId: name,
    outcome: 'success',
    summary: `Created API key "${name}"`,
  });
  return res.status(201).json({ id, name, createdAt, token: plaintext });
});

app.delete('/v1/auth/api-keys/:id', authenticate, (req, res) => {
  const key = apiKeysById.get(req.params.id);
  if (!key || key.userId !== req.principal.UserID) {
    return sendError(res, 404, 'not_found', 'API key not found');
  }
  key.revokedAt = new Date().toISOString();
  recordAudit(req, {
    eventType: 'apikey.revoke',
    resourceType: 'APIKey',
    resourceId: key.name,
    outcome: 'success',
    summary: `Revoked API key "${key.name}"`,
  });
  return res.status(204).end();
});

// Organization members
app.get('/v1/organization/members', authenticate, (_req, res) => {
  const items = Array.from(usersById.values()).map((u) => ({
    userId: u.userId,
    username: u.username,
    email: u.email,
    displayName: u.displayName,
    status: u.status,
    role: u.role,
    createdAt: u.createdAt,
  }));
  return res.json({ items });
});

app.post('/v1/organization/members', authenticate, requireRole('admin'), (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const displayName = String(req.body?.displayName || '').trim();
  const role = String(req.body?.role || 'developer').trim();
  const password = String(req.body?.password || 'demo1234');
  if (!email || !email.includes('@')) {
    return sendError(res, 422, 'validation_failed', 'valid email address is required');
  }
  if (!displayName) {
    return sendError(res, 422, 'validation_failed', 'displayName is required');
  }
  if (!VALID_ROLES.has(role)) {
    return sendError(res, 422, 'validation_failed', 'invalid role');
  }
  if (usersByLogin.has(email)) {
    return sendError(res, 409, 'already_exists', 'a member with that email already exists');
  }
  const username = email.split('@')[0];
  const user = {
    userId: crypto.randomUUID(),
    username,
    email,
    displayName,
    status: 'active',
    organizationId: LOCAL_ORG_ID,
    role,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  usersById.set(user.userId, user);
  usersByLogin.set(email, user);
  if (!usersByLogin.has(username)) usersByLogin.set(username, user);

  recordAudit(req, {
    eventType: 'member.invite',
    resourceType: 'OrganizationMember',
    resourceId: email,
    outcome: 'success',
    summary: `Added ${displayName} (${email}) with role ${role}`,
  });

  return res.status(201).json({
    userId: user.userId,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    status: user.status,
    role: user.role,
    createdAt: user.createdAt,
  });
});

app.patch('/v1/organization/members/:userId', authenticate, requireRole('admin'), (req, res) => {
  const user = usersById.get(req.params.userId);
  if (!user) {
    return sendError(res, 404, 'not_found', 'member not found');
  }
  if (req.body?.role !== undefined) {
    const role = String(req.body.role);
    if (!VALID_ROLES.has(role)) {
      return sendError(res, 422, 'validation_failed', 'invalid role');
    }
    user.role = role;
  }
  if (req.body?.status !== undefined) {
    const status = String(req.body.status);
    if (!['active', 'suspended'].includes(status)) {
      return sendError(res, 422, 'validation_failed', 'status must be active or suspended');
    }
    user.status = status;
  }
  recordAudit(req, {
    eventType: 'member.update',
    resourceType: 'OrganizationMember',
    resourceId: user.email,
    outcome: 'success',
    summary: `Updated ${user.email}: role=${user.role}, status=${user.status}`,
  });
  return res.json({
    userId: user.userId,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    status: user.status,
    role: user.role,
    createdAt: user.createdAt,
  });
});

// Projects CRUD
app.get('/v1/projects', authenticate, (req, res) => {
  let items = Array.from(projectsByName.values()).sort((a, b) =>
    a.metadata.name.localeCompare(b.metadata.name),
  );
  const phase = String(req.query.phase || '').toLowerCase();
  const name = String(req.query.name || '');
  if (phase) {
    items = items.filter((p) => String(p.status?.phase || '').toLowerCase() === phase);
  }
  if (name) {
    items = items.filter((p) => p.metadata.name === name);
  }

  let limit = 50;
  if (req.query.limit !== undefined) {
    const parsed = Number.parseInt(String(req.query.limit), 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
      return sendError(res, 422, 'validation_failed', 'limit must be an integer between 1 and 200');
    }
    limit = parsed;
  }

  let start = 0;
  const cursor = String(req.query.cursor || '');
  if (cursor) {
    const idx = items.findIndex((p) => p.metadata.name === cursor);
    if (idx === -1) {
      return sendError(res, 422, 'validation_failed', 'cursor does not reference a known project');
    }
    start = idx + 1;
  }

  const page = items.slice(start, start + limit);
  const resp = { items: page };
  if (start + limit < items.length && page.length > 0) {
    resp.next_cursor = page[page.length - 1].metadata.name;
  }
  return res.json(resp);
});

app.post('/v1/projects', authenticate, requireRole('developer'), idempotencyMiddleware, (req, res) => {
  const project = normalizeProject(req.body || {});
  const fields = validateProject(project);
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  if (projectsByName.has(project.metadata.name)) {
    return sendError(res, 409, 'resource_version_conflict', `project ${project.metadata.name} already exists`);
  }
  projectsByName.set(project.metadata.name, project);
  databasesByProject.set(project.metadata.name, new Map());
  dbRecordsByProject.set(project.metadata.name, new Map());
  bucketsByProject.set(project.metadata.name, new Map());
  functionsByProject.set(project.metadata.name, new Map());
  modelsByProject.set(project.metadata.name, new Map());
  allocationsByProject.set(project.metadata.name, new Map());

  recordOperation(req, {
    action: `create Project/${project.metadata.name}`,
    resourceKind: 'Project',
    resourceName: project.metadata.name,
    project: project.metadata.name,
    status: 'Ready',
    message: `Created project in ${project.spec.environment} (${project.spec.region})`,
  });
  recordAudit(req, {
    eventType: 'project.create',
    resourceType: 'Project',
    resourceId: project.metadata.name,
    outcome: 'success',
    summary: `Created project "${project.metadata.name}" (${project.spec.environment})`,
  });

  res.setHeader('Location', `/v1/projects/${project.metadata.name}`);
  return res.status(201).json(project);
});

app.get('/v1/projects/:name', authenticate, (req, res) => {
  const project = projectsByName.get(req.params.name);
  if (!project) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  res.setHeader('ETag', `"${project.metadata.generation}"`);
  return res.json(project);
});

app.patch('/v1/projects/:name', authenticate, requireRole('developer'), idempotencyMiddleware, (req, res) => {
  const existing = projectsByName.get(req.params.name);
  if (!existing) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const { generation, error } = parseIfMatch(req);
  if (error) {
    return sendError(res, 428, 'precondition_required', error);
  }
  if (existing.metadata.generation !== generation) {
    return sendError(res, 409, 'resource_version_conflict', 'project generation mismatch');
  }
  const merged = {
    ...existing,
    ...req.body,
    spec: { ...existing.spec, ...(req.body?.spec || {}) },
  };
  const updated = normalizeProject(merged, req.params.name);
  updated.metadata.uid = existing.metadata.uid;
  updated.metadata.generation = existing.metadata.generation + 1;
  updated.status.observedGeneration = updated.metadata.generation;
  const fields = validateProject(updated);
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  projectsByName.set(req.params.name, updated);

  recordOperation(req, {
    action: `update Project/${req.params.name}`,
    resourceKind: 'Project',
    resourceName: req.params.name,
    project: req.params.name,
    status: 'Ready',
    message: `Updated project generation to ${updated.metadata.generation}`,
  });
  recordAudit(req, {
    eventType: 'project.update',
    resourceType: 'Project',
    resourceId: req.params.name,
    outcome: 'success',
    summary: `Updated project "${req.params.name}" (generation ${updated.metadata.generation})`,
  });

  res.setHeader('ETag', `"${updated.metadata.generation}"`);
  return res.json(updated);
});

app.delete('/v1/projects/:name', authenticate, requireRole('admin'), idempotencyMiddleware, (req, res) => {
  const existing = projectsByName.get(req.params.name);
  if (!existing) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const { generation, error } = parseIfMatch(req);
  if (error) {
    return sendError(res, 428, 'precondition_required', error);
  }
  if (existing.metadata.generation !== generation) {
    return sendError(res, 409, 'resource_version_conflict', 'project generation mismatch');
  }
  const dbs = databasesByProject.get(req.params.name);
  if (dbs && dbs.size > 0) {
    return sendError(res, 409, 'project_not_empty', 'project has active database instances; delete child databases first');
  }
  projectsByName.delete(req.params.name);
  databasesByProject.delete(req.params.name);
  dbRecordsByProject.delete(req.params.name);
  const projectBuckets = bucketsByProject.get(req.params.name);
  if (projectBuckets) {
    for (const bucketName of projectBuckets.keys()) {
      objectsByBucket.delete(bucketObjectMapKey(req.params.name, bucketName));
    }
  }
  bucketsByProject.delete(req.params.name);
  functionsByProject.delete(req.params.name);
  modelsByProject.delete(req.params.name);
  allocationsByProject.delete(req.params.name);

  recordOperation(req, {
    action: `delete Project/${req.params.name}`,
    resourceKind: 'Project',
    resourceName: req.params.name,
    project: req.params.name,
    status: 'Ready',
    message: 'Project deleted',
  });
  recordAudit(req, {
    eventType: 'project.delete',
    resourceType: 'Project',
    resourceId: req.params.name,
    outcome: 'success',
    summary: `Deleted project "${req.params.name}"`,
  });

  return res.status(202).json({ status: 'deleting', name: req.params.name });
});

// DatabaseInstance CRUD
app.get('/v1/projects/:name/databases', authenticate, (req, res) => {
  if (!projectsByName.has(req.params.name)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const dbs = databasesByProject.get(req.params.name) || new Map();
  const items = Array.from(dbs.values()).sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  return res.json({ items });
});

app.post('/v1/projects/:name/databases', authenticate, requireRole('developer'), idempotencyMiddleware, (req, res) => {
  const projectName = req.params.name;
  if (!projectsByName.has(projectName)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const bodyProject = req.body?.metadata?.project;
  if (bodyProject && bodyProject !== projectName) {
    return sendError(res, 400, 'project_mismatch', 'metadata.project must match the URL project');
  }
  const db = normalizeDatabase(req.body || {}, projectName);
  const fields = validateDatabase(db);
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  const dbs = databasesByProject.get(projectName) || new Map();
  if (dbs.has(db.metadata.name)) {
    return sendError(res, 409, 'resource_version_conflict', `database ${db.metadata.name} already exists`);
  }
  dbs.set(db.metadata.name, db);
  databasesByProject.set(projectName, dbs);

  const allocs = allocationsByProject.get(projectName) || new Map();
  allocs.set(db.metadata.name, {
    resource: db.metadata.name,
    kind: 'DatabaseInstance',
    requested: { cpu: '500m', memory: '1Gi', storage: db.spec.storage.size, gpu: '0' },
    limit: { cpu: '1', memory: '2Gi', storage: db.spec.storage.size, gpu: '0' },
  });
  allocationsByProject.set(projectName, allocs);

  recordOperation(req, {
    action: `reconcile DatabaseInstance/${db.metadata.name}`,
    resourceKind: 'DatabaseInstance',
    resourceName: db.metadata.name,
    project: projectName,
    status: 'Ready',
    message: `Provisioned ${db.spec.engine} (${db.spec.plan}, ${db.spec.storage.size})`,
  });
  recordAudit(req, {
    eventType: 'database.create',
    resourceType: 'DatabaseInstance',
    resourceId: `${projectName}/${db.metadata.name}`,
    outcome: 'success',
    summary: `Created ${db.spec.engine} database "${db.metadata.name}" in ${projectName}`,
  });

  res.setHeader('ETag', `"${db.metadata.generation}"`);
  res.setHeader('Location', `/v1/projects/${projectName}/databases/${db.metadata.name}`);
  return res.status(202).json(db);
});

app.get('/v1/projects/:name/databases/:dbName', authenticate, (req, res) => {
  const dbs = databasesByProject.get(req.params.name);
  const db = dbs?.get(req.params.dbName);
  if (!db) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  res.setHeader('ETag', `"${db.metadata.generation}"`);
  return res.json(db);
});

app.patch('/v1/projects/:name/databases/:dbName', authenticate, requireRole('developer'), idempotencyMiddleware, (req, res) => {
  const dbs = databasesByProject.get(req.params.name);
  const existing = dbs?.get(req.params.dbName);
  if (!existing) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  const { generation, error } = parseIfMatch(req);
  if (error) {
    return sendError(res, 428, 'precondition_required', error);
  }
  if (existing.metadata.generation !== generation) {
    return sendError(res, 409, 'resource_version_conflict', 'database generation mismatch');
  }
  const updated = normalizeDatabase(req.body || {}, req.params.name, req.params.dbName);
  updated.metadata.uid = existing.metadata.uid;
  updated.metadata.generation = existing.metadata.generation + 1;
  updated.status.observedGeneration = updated.metadata.generation;
  const fields = validateDatabase(updated);
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  dbs.set(req.params.dbName, updated);

  recordOperation(req, {
    action: `update DatabaseInstance/${req.params.dbName}`,
    resourceKind: 'DatabaseInstance',
    resourceName: req.params.dbName,
    project: req.params.name,
    status: 'Ready',
    message: `Updated ${updated.spec.engine} specification (gen ${updated.metadata.generation})`,
  });
  recordAudit(req, {
    eventType: 'database.update',
    resourceType: 'DatabaseInstance',
    resourceId: `${req.params.name}/${req.params.dbName}`,
    outcome: 'success',
    summary: `Updated database "${req.params.dbName}" in ${req.params.name}`,
  });

  res.setHeader('ETag', `"${updated.metadata.generation}"`);
  return res.json(updated);
});

app.delete('/v1/projects/:name/databases/:dbName', authenticate, requireRole('operator'), idempotencyMiddleware, (req, res) => {
  const dbs = databasesByProject.get(req.params.name);
  const existing = dbs?.get(req.params.dbName);
  if (!existing) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  const { generation, error } = parseIfMatch(req);
  if (error) {
    return sendError(res, 428, 'precondition_required', error);
  }
  if (existing.metadata.generation !== generation) {
    return sendError(res, 409, 'resource_version_conflict', 'database generation mismatch');
  }
  dbs.delete(req.params.dbName);
  dbRecordsByProject.get(req.params.name)?.delete(req.params.dbName);
  allocationsByProject.get(req.params.name)?.delete(req.params.dbName);

  recordOperation(req, {
    action: `delete DatabaseInstance/${req.params.dbName}`,
    resourceKind: 'DatabaseInstance',
    resourceName: req.params.dbName,
    project: req.params.name,
    status: 'Ready',
    message: 'Database instance deprovisioned',
  });
  recordAudit(req, {
    eventType: 'database.delete',
    resourceType: 'DatabaseInstance',
    resourceId: `${req.params.name}/${req.params.dbName}`,
    outcome: 'success',
    summary: `Deleted database "${req.params.dbName}" from ${req.params.name}`,
  });

  return res.status(202).json({ status: 'deleting', name: req.params.dbName });
});

// Database Records / Vector Explorer
app.get('/v1/projects/:name/databases/:dbName/records', authenticate, (req, res) => {
  const dbs = databasesByProject.get(req.params.name);
  if (!dbs?.has(req.params.dbName)) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  const recordsMap = dbRecordsByProject.get(req.params.name) || new Map();
  let items = recordsMap.get(req.params.dbName) || [];
  if (q) {
    items = items.filter(
      (r) =>
        r.id.toLowerCase().includes(q) ||
        r.text.toLowerCase().includes(q) ||
        JSON.stringify(r.metadata || {}).toLowerCase().includes(q),
    );
  }
  return res.json({ items });
});

app.post('/v1/projects/:name/databases/:dbName/records', authenticate, requireRole('developer'), (req, res) => {
  const dbs = databasesByProject.get(req.params.name);
  if (!dbs?.has(req.params.dbName)) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  const text = String(req.body?.text || '').trim();
  if (!text) {
    return sendError(res, 422, 'validation_failed', 'record text content is required');
  }
  let metadata = req.body?.metadata || {};
  if (typeof metadata === 'string') {
    try {
      metadata = metadata.trim() ? JSON.parse(metadata) : {};
    } catch {
      return sendError(res, 422, 'validation_failed', 'metadata must be valid JSON');
    }
  }
  const id = String(req.body?.id || '').trim() || `vec_${crypto.randomBytes(4).toString('hex')}`;
  const dimensions = Number(req.body?.dimensions) || 1536;
  const record = {
    id,
    text,
    metadata,
    vectorPreview: makePreviewVector(text),
    dimensions,
    createdAt: new Date().toISOString(),
  };

  let projectRecords = dbRecordsByProject.get(req.params.name);
  if (!projectRecords) {
    projectRecords = new Map();
    dbRecordsByProject.set(req.params.name, projectRecords);
  }
  const list = projectRecords.get(req.params.dbName) || [];
  const existingIdx = list.findIndex((item) => item.id === id);
  if (existingIdx >= 0) {
    list[existingIdx] = record;
  } else {
    list.unshift(record);
  }
  projectRecords.set(req.params.dbName, list);

  recordAudit(req, {
    eventType: 'database.record.upsert',
    resourceType: 'DatabaseRecord',
    resourceId: `${req.params.name}/${req.params.dbName}/${id}`,
    outcome: 'success',
    summary: `Upserted vector record "${id}" into ${req.params.dbName}`,
  });

  return res.status(201).json(record);
});

app.delete('/v1/projects/:name/databases/:dbName/records/:recordId', authenticate, requireRole('developer'), (req, res) => {
  const projectRecords = dbRecordsByProject.get(req.params.name);
  const list = projectRecords?.get(req.params.dbName);
  if (!list) {
    return sendError(res, 404, 'not_found', 'database record not found');
  }
  const idx = list.findIndex((item) => item.id === req.params.recordId);
  if (idx === -1) {
    return sendError(res, 404, 'not_found', 'database record not found');
  }
  list.splice(idx, 1);
  recordAudit(req, {
    eventType: 'database.record.delete',
    resourceType: 'DatabaseRecord',
    resourceId: `${req.params.name}/${req.params.dbName}/${req.params.recordId}`,
    outcome: 'success',
    summary: `Deleted vector record "${req.params.recordId}" from ${req.params.dbName}`,
  });
  return res.status(204).end();
});

// Storage Buckets, Objects, and Signed URLs (OBJECT_STORAGE.md contract)
app.get('/v1/projects/:name/buckets', authenticate, (req, res) => {
  if (!projectsByName.has(req.params.name)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const buckets = bucketsByProject.get(req.params.name) || new Map();
  const items = Array.from(buckets.values())
    .map((bucket) => {
      const objs = objectsByBucket.get(bucketObjectMapKey(req.params.name, bucket.metadata.name)) || new Map();
      let totalBytes = 0;
      for (const obj of objs.values()) totalBytes += obj.size || 0;
      return {
        ...bucket,
        status: {
          ...bucket.status,
          objectCount: objs.size,
          totalBytes,
        },
      };
    })
    .sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  return res.json({ items });
});

app.post('/v1/projects/:name/buckets', authenticate, requireRole('developer'), idempotencyMiddleware, (req, res) => {
  const projectName = req.params.name;
  if (!projectsByName.has(projectName)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const name = String(req.body?.metadata?.name || req.body?.name || '').trim();
  const visibility = String(req.body?.spec?.visibility || req.body?.visibility || 'private').trim();
  const versioning = req.body?.spec?.versioning !== undefined ? Boolean(req.body.spec.versioning) : Boolean(req.body?.versioning ?? true);
  const retentionDays = Number(req.body?.spec?.retentionDays || req.body?.retentionDays) || 90;
  const maxObjectSizeMb = Number(req.body?.spec?.maxObjectSizeMb || req.body?.maxObjectSizeMb) || 25;

  const fields = [];
  if (!NAME_PATTERN.test(name)) {
    fields.push({ field: 'name', message: 'bucket name must be a lowercase DNS-compatible slug' });
  }
  if (!VALID_BUCKET_VISIBILITY.has(visibility)) {
    fields.push({ field: 'visibility', message: 'visibility must be private, project, or public' });
  }
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }

  const buckets = bucketsByProject.get(projectName) || new Map();
  if (buckets.has(name)) {
    return sendError(res, 409, 'resource_version_conflict', `bucket ${name} already exists`);
  }

  const now = new Date().toISOString();
  const bucket = {
    apiVersion: API_VERSION,
    kind: 'StorageBucket',
    metadata: {
      uid: crypto.randomUUID(),
      name,
      project: projectName,
      generation: 1,
    },
    spec: {
      visibility,
      versioning,
      maxObjectSizeMb,
      retentionDays,
    },
    status: {
      phase: 'Ready',
      objectCount: 0,
      totalBytes: 0,
      message: 'Local MemoryStore adapter active (non-durable preview)',
      lastReconciledAt: now,
    },
  };
  buckets.set(name, bucket);
  bucketsByProject.set(projectName, buckets);
  objectsByBucket.set(bucketObjectMapKey(projectName, name), new Map());

  recordOperation(req, {
    action: `create StorageBucket/${name}`,
    resourceKind: 'StorageBucket',
    resourceName: name,
    project: projectName,
    status: 'Ready',
    message: `Provisioned ${visibility} bucket (versioning ${versioning ? 'on' : 'off'})`,
  });
  recordAudit(req, {
    eventType: 'storage.bucket.create',
    resourceType: 'StorageBucket',
    resourceId: `${projectName}/${name}`,
    outcome: 'success',
    summary: `Created storage bucket "${name}" (${visibility}) in ${projectName}`,
  });

  return res.status(201).json(bucket);
});

app.delete('/v1/projects/:name/buckets/:bucket', authenticate, requireRole('operator'), (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  const buckets = bucketsByProject.get(projectName);
  if (!buckets?.has(bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  buckets.delete(bucketName);
  objectsByBucket.delete(bucketObjectMapKey(projectName, bucketName));

  recordOperation(req, {
    action: `delete StorageBucket/${bucketName}`,
    resourceKind: 'StorageBucket',
    resourceName: bucketName,
    project: projectName,
    status: 'Ready',
    message: 'Storage bucket deleted from MemoryStore',
  });
  recordAudit(req, {
    eventType: 'storage.bucket.delete',
    resourceType: 'StorageBucket',
    resourceId: `${projectName}/${bucketName}`,
    outcome: 'success',
    summary: `Deleted storage bucket "${bucketName}" from ${projectName}`,
  });

  return res.status(204).end();
});

app.get('/v1/projects/:name/buckets/:bucket/objects', authenticate, (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  if (!bucketsByProject.get(projectName)?.has(bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const objs = objectsByBucket.get(bucketObjectMapKey(projectName, bucketName)) || new Map();
  const items = Array.from(objs.values())
    .map(({ key, contentType, size, etag, updatedAt, contentBase64 }) => ({
      key,
      contentType,
      size,
      etag,
      updatedAt,
      previewText: contentType.startsWith('text/') || contentType.includes('json')
        ? Buffer.from(contentBase64, 'base64').toString('utf8').slice(0, 2000)
        : '',
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
  return res.json({ items });
});

app.post('/v1/projects/:name/buckets/:bucket/objects', authenticate, requireRole('developer'), (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  if (!bucketsByProject.get(projectName)?.has(bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const key = String(req.body?.key || '').trim();
  const keyErr = validateObjectKey(key);
  if (keyErr) {
    return sendError(res, 422, 'validation_failed', keyErr);
  }
  const contentType = String(req.body?.contentType || 'text/plain').trim() || 'application/octet-stream';
  const isBase64 = Boolean(req.body?.isBase64);
  const rawContent = String(req.body?.content ?? '');
  const buf = isBase64 ? Buffer.from(rawContent, 'base64') : Buffer.from(rawContent, 'utf8');
  const obj = {
    key,
    contentType,
    size: buf.byteLength,
    contentBase64: buf.toString('base64'),
    etag: crypto.createHash('md5').update(buf).digest('hex'),
    updatedAt: new Date().toISOString(),
  };

  const mapKey = bucketObjectMapKey(projectName, bucketName);
  const objs = objectsByBucket.get(mapKey) || new Map();
  objs.set(key, obj);
  objectsByBucket.set(mapKey, objs);

  recordOperation(req, {
    action: `put object ${bucketName}/${key}`,
    resourceKind: 'StorageObject',
    resourceName: `${bucketName}/${key}`,
    project: projectName,
    status: 'Ready',
    message: `Stored ${obj.size} bytes (${contentType})`,
  });
  recordAudit(req, {
    eventType: 'storage.object.put',
    resourceType: 'StorageObject',
    resourceId: `${projectName}/${bucketName}/${key}`,
    outcome: 'success',
    summary: `Uploaded "${key}" (${obj.size} B) to bucket "${bucketName}"`,
  });

  return res.status(201).json({
    key: obj.key,
    contentType: obj.contentType,
    size: obj.size,
    etag: obj.etag,
    updatedAt: obj.updatedAt,
  });
});

app.delete('/v1/projects/:name/buckets/:bucket/objects', authenticate, requireRole('developer'), (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  const key = String(req.query.key || '').trim();
  if (!bucketsByProject.get(projectName)?.has(bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const objs = objectsByBucket.get(bucketObjectMapKey(projectName, bucketName));
  if (!key || !objs?.has(key)) {
    return sendError(res, 404, 'not_found', 'object not found');
  }
  objs.delete(key);
  recordAudit(req, {
    eventType: 'storage.object.delete',
    resourceType: 'StorageObject',
    resourceId: `${projectName}/${bucketName}/${key}`,
    outcome: 'success',
    summary: `Deleted "${key}" from bucket "${bucketName}"`,
  });
  return res.status(204).end();
});

function signObjectAccess({ method, project, bucket, key, expires }) {
  const canonical = `${method.toUpperCase()}\n${project}\n${bucket}\n${key}\n${expires}`;
  return crypto.createHmac('sha256', STORAGE_SIGNING_SECRET).update(canonical).digest('hex');
}

app.post('/v1/projects/:name/buckets/:bucket/signed-url', authenticate, (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  if (!bucketsByProject.get(projectName)?.has(bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const key = String(req.body?.key || '').trim();
  const keyErr = validateObjectKey(key);
  if (keyErr) {
    return sendError(res, 422, 'validation_failed', keyErr);
  }
  const method = String(req.body?.method || 'GET').toUpperCase();
  if (!['GET', 'PUT'].includes(method)) {
    return sendError(res, 422, 'validation_failed', 'method must be GET or PUT');
  }
  const ttl = Math.min(86400, Math.max(60, Number(req.body?.expiresInSeconds) || 900));
  const expires = Math.floor(Date.now() / 1000) + ttl;
  const sig = signObjectAccess({ method, project: projectName, bucket: bucketName, key, expires });
  const params = new URLSearchParams({ key, method, expires: String(expires), sig });
  const url = `/objects/${encodeURIComponent(projectName)}/${encodeURIComponent(bucketName)}?${params.toString()}`;

  recordAudit(req, {
    eventType: 'storage.signed_url.create',
    resourceType: 'StorageObject',
    resourceId: `${projectName}/${bucketName}/${key}`,
    outcome: 'success',
    summary: `Issued ${method} signed URL for "${key}" (TTL ${ttl}s)`,
  });

  return res.json({
    url,
    method,
    bucket: bucketName,
    key,
    expiresInSeconds: ttl,
    expiresAt: new Date(expires * 1000).toISOString(),
  });
});

app.get('/objects/:project/:bucket', (req, res) => {
  const projectName = req.params.project;
  const bucketName = req.params.bucket;
  const key = String(req.query.key || '');
  const method = String(req.query.method || 'GET').toUpperCase();
  const expires = Number.parseInt(String(req.query.expires || ''), 10);
  const sig = String(req.query.sig || '');

  if (method !== 'GET' || !key || !Number.isInteger(expires) || expires * 1000 <= Date.now()) {
    return sendError(res, 403, 'invalid_signature', 'signed URL is invalid or expired');
  }
  const expected = signObjectAccess({ method: 'GET', project: projectName, bucket: bucketName, key, expires });
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return sendError(res, 403, 'invalid_signature', 'signed URL signature mismatch');
  }
  const obj = objectsByBucket.get(bucketObjectMapKey(projectName, bucketName))?.get(key);
  if (!obj) {
    return sendError(res, 404, 'not_found', 'object not found');
  }
  res.setHeader('Content-Type', obj.contentType || 'application/octet-stream');
  res.setHeader('ETag', `"${obj.etag}"`);
  return res.send(Buffer.from(obj.contentBase64, 'base64'));
});

// Agent Functions (api/v1/agent-function.schema.json)
app.get('/v1/projects/:name/functions', authenticate, (req, res) => {
  if (!projectsByName.has(req.params.name)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const fns = functionsByProject.get(req.params.name) || new Map();
  const items = Array.from(fns.values()).sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  return res.json({ items });
});

app.post('/v1/projects/:name/functions', authenticate, requireRole('developer'), idempotencyMiddleware, (req, res) => {
  const projectName = req.params.name;
  if (!projectsByName.has(projectName)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const name = String(req.body?.metadata?.name || req.body?.name || '').trim();
  const runtime = String(req.body?.spec?.runtime || req.body?.runtime || 'python3.12').trim();
  const entrypoint = String(req.body?.spec?.entrypoint || req.body?.entrypoint || 'app:handle').trim();
  const isolation = String(req.body?.spec?.isolation || req.body?.isolation || 'sandbox').trim();
  const httpPath = String(req.body?.spec?.triggers?.[0]?.http?.path || req.body?.httpPath || `/${name || 'invoke'}`).trim();
  const vectorBinding = String(req.body?.vectorBinding || '').trim();
  const storageBinding = String(req.body?.storageBinding || '').trim();
  const modelBinding = String(req.body?.modelBinding || '').trim();

  const fields = [];
  if (!NAME_PATTERN.test(name)) {
    fields.push({ field: 'name', message: 'must be a lowercase DNS-compatible name' });
  }
  if (!/^[a-z][a-z0-9._-]*$/.test(runtime)) {
    fields.push({ field: 'runtime', message: 'must be a valid runtime such as python3.12 or node22' });
  }
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*:[A-Za-z_][A-Za-z0-9_.-]*$/.test(entrypoint)) {
    fields.push({ field: 'entrypoint', message: 'must match module:function (e.g. app:handle)' });
  }
  if (!VALID_ISOLATION.has(isolation)) {
    fields.push({ field: 'isolation', message: 'must be trusted, sandbox, gvisor, or microvm' });
  }
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }

  const fns = functionsByProject.get(projectName) || new Map();
  if (fns.has(name)) {
    return sendError(res, 409, 'resource_version_conflict', `function ${name} already exists`);
  }

  const now = new Date().toISOString();
  const fn = {
    apiVersion: API_VERSION,
    kind: 'AgentFunction',
    metadata: {
      uid: crypto.randomUUID(),
      name,
      project: projectName,
      generation: 1,
    },
    spec: {
      runtime,
      entrypoint,
      isolation,
      triggers: [{ http: { path: httpPath.startsWith('/') ? httpPath : `/${httpPath}`, auth: 'project-key' } }],
      resources: {
        cpu: String(req.body?.cpu || '250m'),
        memory: String(req.body?.memory || '512Mi'),
        timeout: '300s',
        concurrency: 10,
        gpu: 0,
      },
      bindings: {
        vector: vectorBinding ? [{ instance: vectorBinding, access: 'read-write' }] : [],
        storage: storageBinding ? [{ bucket: storageBinding, access: 'read' }] : [],
        models: modelBinding ? [{ alias: modelBinding }] : [],
      },
    },
    status: {
      phase: 'Ready',
      invocations: 0,
      lastInvokedAt: null,
      message: 'Local preview runner ready',
      lastReconciledAt: now,
    },
  };
  fns.set(name, fn);
  functionsByProject.set(projectName, fns);

  const allocs = allocationsByProject.get(projectName) || new Map();
  allocs.set(name, {
    resource: name,
    kind: 'AgentFunction',
    requested: { cpu: fn.spec.resources.cpu, memory: fn.spec.resources.memory, storage: '0Gi', gpu: '0' },
    limit: { cpu: '1', memory: '1Gi', storage: '0Gi', gpu: '0' },
  });
  allocationsByProject.set(projectName, allocs);

  recordOperation(req, {
    action: `deploy AgentFunction/${name}`,
    resourceKind: 'AgentFunction',
    resourceName: name,
    project: projectName,
    status: 'Ready',
    message: `Registered ${runtime} (${entrypoint}, ${isolation})`,
  });
  recordAudit(req, {
    eventType: 'function.create',
    resourceType: 'AgentFunction',
    resourceId: `${projectName}/${name}`,
    outcome: 'success',
    summary: `Deployed function "${name}" (${runtime}) in ${projectName}`,
  });

  return res.status(201).json(fn);
});

app.delete('/v1/projects/:name/functions/:fnName', authenticate, requireRole('operator'), (req, res) => {
  const fns = functionsByProject.get(req.params.name);
  if (!fns?.has(req.params.fnName)) {
    return sendError(res, 404, 'not_found', 'agent function not found');
  }
  fns.delete(req.params.fnName);
  allocationsByProject.get(req.params.name)?.delete(req.params.fnName);

  recordOperation(req, {
    action: `delete AgentFunction/${req.params.fnName}`,
    resourceKind: 'AgentFunction',
    resourceName: req.params.fnName,
    project: req.params.name,
    status: 'Ready',
    message: 'Agent function removed',
  });
  recordAudit(req, {
    eventType: 'function.delete',
    resourceType: 'AgentFunction',
    resourceId: `${req.params.name}/${req.params.fnName}`,
    outcome: 'success',
    summary: `Deleted function "${req.params.fnName}" from ${req.params.name}`,
  });

  return res.status(204).end();
});

app.post('/v1/projects/:name/functions/:fnName/invoke', authenticate, (req, res) => {
  const projectName = req.params.name;
  const fnName = req.params.fnName;
  const fn = functionsByProject.get(projectName)?.get(fnName);
  if (!fn) {
    return sendError(res, 404, 'not_found', 'agent function not found');
  }

  const start = Date.now();
  const payload = req.body?.payload ?? { query: 'How do I rotate an API key?' };
  const queryText = typeof payload === 'string' ? payload : String(payload.query || payload.prompt || JSON.stringify(payload));

  const boundDbName = fn.spec.bindings?.vector?.[0]?.instance;
  const boundBucketName = fn.spec.bindings?.storage?.[0]?.bucket;
  const boundModelAlias = fn.spec.bindings?.models?.[0]?.alias;

  const matchedRecords = boundDbName
    ? (dbRecordsByProject.get(projectName)?.get(boundDbName) || []).slice(0, 2).map((r) => ({ id: r.id, text: r.text }))
    : [];
  const bucketCount = boundBucketName
    ? (objectsByBucket.get(bucketObjectMapKey(projectName, boundBucketName))?.size || 0)
    : 0;

  fn.status.invocations = (fn.status.invocations || 0) + 1;
  fn.status.lastInvokedAt = new Date().toISOString();

  const durationMs = Math.max(12, Date.now() - start + 24);
  const logs = [
    `[runner] isolation=${fn.spec.isolation} runtime=${fn.spec.runtime} entrypoint=${fn.spec.entrypoint}`,
    boundDbName ? `[binding:vector] queried ${boundDbName} (${matchedRecords.length} context hits)` : '[binding:vector] none',
    boundBucketName ? `[binding:storage] mounted ${boundBucketName} (${bucketCount} objects)` : '[binding:storage] none',
    boundModelAlias ? `[binding:model] routed completion via ${boundModelAlias}` : '[binding:model] none',
  ];

  recordOperation(req, {
    action: `invoke AgentFunction/${fnName}`,
    resourceKind: 'AgentFunction',
    resourceName: fnName,
    project: projectName,
    status: 'Ready',
    message: `Executed in ${durationMs}ms (local preview runner)`,
  });
  recordAudit(req, {
    eventType: 'function.invoke',
    resourceType: 'AgentFunction',
    resourceId: `${projectName}/${fnName}`,
    outcome: 'success',
    summary: `Invoked "${fnName}" (${durationMs}ms)`,
  });

  return res.json({
    requestId: req.requestId,
    function: fnName,
    durationMs,
    status: 'succeeded',
    output: {
      answer: `Local preview response from ${fnName} for "${queryText.slice(0, 120)}"`,
      retrievedContext: matchedRecords,
      modelAlias: boundModelAlias || null,
      note: 'Executed by in-memory preview runner; bind a K3s runtime for production container isolation.',
    },
    logs,
  });
});

// Model Gateway (docs/MODEL_GATEWAY.md)
app.get('/v1/projects/:name/models', authenticate, (req, res) => {
  if (!projectsByName.has(req.params.name)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const models = modelsByProject.get(req.params.name) || new Map();
  const items = Array.from(models.values()).sort((a, b) => a.metadata.alias.localeCompare(b.metadata.alias));
  return res.json({ items });
});

app.post('/v1/projects/:name/models', authenticate, requireRole('developer'), idempotencyMiddleware, (req, res) => {
  const projectName = req.params.name;
  if (!projectsByName.has(projectName)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const alias = String(req.body?.metadata?.alias || req.body?.alias || '').trim();
  const provider = String(req.body?.spec?.provider || req.body?.provider || 'ollama').trim();
  const modelName = String(req.body?.spec?.modelName || req.body?.modelName || '').trim();
  const endpointUrl = String(req.body?.spec?.endpointUrl || req.body?.endpointUrl || '').trim();
  const maxTokensPerRequest = Number(req.body?.maxTokensPerRequest) || 4096;
  const dailyTokenQuota = Number(req.body?.dailyTokenQuota) || 250000;

  const fields = [];
  if (!NAME_PATTERN.test(alias)) {
    fields.push({ field: 'alias', message: 'must be a lowercase DNS-compatible alias' });
  }
  if (!VALID_MODEL_PROVIDERS.has(provider)) {
    fields.push({ field: 'provider', message: 'must be ollama, vllm, openai-compatible, or anthropic-compatible' });
  }
  if (!modelName) {
    fields.push({ field: 'modelName', message: 'modelName is required' });
  }
  if (!endpointUrl || !/^https?:\/\//.test(endpointUrl)) {
    fields.push({ field: 'endpointUrl', message: 'endpointUrl must start with http:// or https://' });
  }
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }

  const models = modelsByProject.get(projectName) || new Map();
  if (models.has(alias)) {
    return sendError(res, 409, 'resource_version_conflict', `model alias ${alias} already exists`);
  }

  const now = new Date().toISOString();
  const model = {
    apiVersion: API_VERSION,
    kind: 'ModelEndpoint',
    metadata: {
      uid: crypto.randomUUID(),
      alias,
      project: projectName,
      generation: 1,
    },
    spec: {
      provider,
      modelName,
      endpointUrl,
      maxTokensPerRequest,
      dailyTokenQuota,
    },
    status: {
      phase: 'Ready',
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      message: 'Model gateway local preview accounting active',
      lastCheckedAt: now,
    },
  };
  models.set(alias, model);
  modelsByProject.set(projectName, models);

  recordOperation(req, {
    action: `register ModelEndpoint/${alias}`,
    resourceKind: 'ModelEndpoint',
    resourceName: alias,
    project: projectName,
    status: 'Ready',
    message: `Connected ${provider} (${modelName})`,
  });
  recordAudit(req, {
    eventType: 'model.create',
    resourceType: 'ModelEndpoint',
    resourceId: `${projectName}/${alias}`,
    outcome: 'success',
    summary: `Registered model alias "${alias}" (${provider}/${modelName})`,
  });

  return res.status(201).json(model);
});

app.delete('/v1/projects/:name/models/:alias', authenticate, requireRole('operator'), (req, res) => {
  const models = modelsByProject.get(req.params.name);
  if (!models?.has(req.params.alias)) {
    return sendError(res, 404, 'not_found', 'model endpoint not found');
  }
  models.delete(req.params.alias);

  recordOperation(req, {
    action: `delete ModelEndpoint/${req.params.alias}`,
    resourceKind: 'ModelEndpoint',
    resourceName: req.params.alias,
    project: req.params.name,
    status: 'Ready',
    message: 'Model endpoint removed',
  });
  recordAudit(req, {
    eventType: 'model.delete',
    resourceType: 'ModelEndpoint',
    resourceId: `${req.params.name}/${req.params.alias}`,
    outcome: 'success',
    summary: `Removed model alias "${req.params.alias}" from ${req.params.name}`,
  });

  return res.status(204).end();
});

app.post('/v1/projects/:name/models/:alias/test', authenticate, (req, res) => {
  const model = modelsByProject.get(req.params.name)?.get(req.params.alias);
  if (!model) {
    return sendError(res, 404, 'not_found', 'model endpoint not found');
  }
  const prompt = String(req.body?.prompt || 'Summarize the support-bot architecture in one sentence.').trim();
  const completion = `[Local gateway preview · ${model.spec.provider}/${model.spec.modelName}] Gateway validated prompt (${prompt.length} chars) under alias "${model.metadata.alias}" with local token accounting.`;
  const promptTokens = estimateTokens(prompt);
  const completionTokens = estimateTokens(completion);

  model.status.requests += 1;
  model.status.promptTokens += promptTokens;
  model.status.completionTokens += completionTokens;
  model.status.lastCheckedAt = new Date().toISOString();

  recordAudit(req, {
    eventType: 'model.complete',
    resourceType: 'ModelEndpoint',
    resourceId: `${req.params.name}/${req.params.alias}`,
    outcome: 'success',
    summary: `Tested gateway "${req.params.alias}" (${promptTokens + completionTokens} est. tokens)`,
  });

  return res.json({
    alias: model.metadata.alias,
    provider: model.spec.provider,
    modelName: model.spec.modelName,
    completion,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      accountingMode: 'deterministic-estimate',
    },
  });
});

// Resource Allocations
app.get('/v1/projects/:name/allocations', authenticate, (req, res) => {
  if (!projectsByName.has(req.params.name)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const allocs = allocationsByProject.get(req.params.name) || new Map();
  return res.json({ items: Array.from(allocs.values()) });
});

app.patch('/v1/projects/:name/allocations/:resource', authenticate, requireRole('developer'), (req, res) => {
  if (!projectsByName.has(req.params.name)) {
    return sendError(res, 404, 'not_found', 'project not found');
  }
  const allocs = allocationsByProject.get(req.params.name) || new Map();
  const existing = allocs.get(req.params.resource);
  if (!existing) {
    return sendError(res, 404, 'not_found', 'resource allocation not found');
  }
  const updated = {
    ...existing,
    requested: {
      cpu: String(req.body?.requested?.cpu || existing.requested.cpu),
      memory: String(req.body?.requested?.memory || existing.requested.memory),
      storage: String(req.body?.requested?.storage || existing.requested.storage),
      gpu: String(req.body?.requested?.gpu ?? existing.requested.gpu),
    },
    limit: {
      cpu: String(req.body?.limit?.cpu || existing.limit.cpu),
      memory: String(req.body?.limit?.memory || existing.limit.memory),
      storage: String(req.body?.limit?.storage || existing.limit.storage),
      gpu: String(req.body?.limit?.gpu ?? existing.limit.gpu),
    },
  };
  allocs.set(req.params.resource, updated);
  allocationsByProject.set(req.params.name, allocs);

  recordOperation(req, {
    action: `update allocation ${req.params.resource}`,
    resourceKind: existing.kind,
    resourceName: req.params.resource,
    project: req.params.name,
    status: 'Ready',
    message: `Updated CPU ${updated.requested.cpu}/${updated.limit.cpu}, Memory ${updated.requested.memory}/${updated.limit.memory}`,
  });
  recordAudit(req, {
    eventType: 'allocation.update',
    resourceType: existing.kind,
    resourceId: `${req.params.name}/${req.params.resource}`,
    outcome: 'success',
    summary: `Updated resource allocation for ${req.params.resource}`,
  });

  return res.json(updated);
});

// Operations & Audit Log
app.get('/v1/operations', authenticate, (req, res) => {
  const project = String(req.query.project || '');
  const status = String(req.query.status || '').toLowerCase();
  let items = operations;
  if (project) items = items.filter((op) => op.project === project);
  if (status) items = items.filter((op) => op.status.toLowerCase() === status);
  return res.json({ items });
});

app.get('/v1/audit', authenticate, (req, res) => {
  const outcome = String(req.query.outcome || '').toLowerCase();
  const eventType = String(req.query.eventType || '').toLowerCase();
  const q = String(req.query.q || '').toLowerCase();
  let items = auditEvents;
  if (outcome) items = items.filter((e) => e.outcome.toLowerCase() === outcome);
  if (eventType) items = items.filter((e) => e.eventType.toLowerCase().includes(eventType));
  if (q) {
    items = items.filter(
      (e) =>
        e.eventType.toLowerCase().includes(q) ||
        e.resourceId.toLowerCase().includes(q) ||
        e.actorEmail.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q),
    );
  }
  return res.json({ items });
});

// Host & Cluster Status
app.get('/v1/cluster/status', authenticate, (_req, res) => {
  const totalMemGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  const freeMemGb = Math.round((os.freemem() / 1024 ** 3) * 10) / 10;
  const usedMemGb = Math.max(0, Math.round((totalMemGb - freeMemGb) * 10) / 10);
  const cpuCores = os.cpus().length || 2;
  return res.json({
    profile: 'Enthusiast / K3s practice tier',
    host: {
      totalMemoryGb: totalMemGb,
      usedMemoryGb: usedMemGb,
      cpuCores,
      gpuMemoryGb: 0,
      platform: `${os.platform()} (${os.arch()})`,
    },
    controlPlane: {
      status: 'Operational',
      availability: '99.9%',
      runtime: 'Node.js Express (in-memory preview)',
    },
    dataPlane: {
      connected: orgSettings.k3sConnected,
      endpoint: orgSettings.k3sEndpoint || 'Not configured',
      checksPassed: orgSettings.k3sConnected ? 3 : 1,
      checksTotal: 3,
    },
  });
});

app.post('/v1/cluster/check', authenticate, requireRole('operator'), (req, res) => {
  const totalMemGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  const cpuCores = os.cpus().length || 2;
  const endpoint = String(req.body?.endpoint || '').trim();
  if (endpoint) {
    orgSettings.k3sEndpoint = endpoint;
    orgSettings.k3sConnected = true;
  }
  const checks = [
    { name: 'Control plane API & in-memory store', passed: true, detail: 'Responding on port 3000' },
    { name: 'Host CPU >= 2 cores', passed: cpuCores >= 2, detail: `${cpuCores} cores detected` },
    { name: 'Host RAM >= 8 GB (recommended)', passed: totalMemGb >= 8, detail: `${totalMemGb} GB detected` },
    {
      name: 'K3s / Kubernetes API endpoint',
      passed: orgSettings.k3sConnected,
      detail: orgSettings.k3sConnected ? `Connected (${orgSettings.k3sEndpoint})` : 'No cluster endpoint configured',
    },
  ];

  recordOperation(req, {
    action: 'run cluster prerequisite checks',
    resourceKind: 'Cluster',
    resourceName: orgSettings.k3sEndpoint || 'local-k3s',
    status: orgSettings.k3sConnected ? 'Ready' : 'Pending',
    message: `${checks.filter((c) => c.passed).length}/${checks.length} checks passed`,
  });
  recordAudit(req, {
    eventType: 'cluster.check',
    resourceType: 'Cluster',
    resourceId: orgSettings.k3sEndpoint || 'local-k3s',
    outcome: 'success',
    summary: `Ran prerequisite check (${checks.filter((c) => c.passed).length}/${checks.length} passed)`,
  });

  return res.json({ checks, k3sConnected: orgSettings.k3sConnected, k3sEndpoint: orgSettings.k3sEndpoint });
});

// Settings
app.get('/v1/settings', authenticate, (_req, res) => {
  return res.json(orgSettings);
});

app.patch('/v1/settings', authenticate, requireRole('admin'), (req, res) => {
  if (req.body?.organizationName !== undefined) {
    const name = String(req.body.organizationName).trim();
    if (!name) return sendError(res, 422, 'validation_failed', 'organizationName is required');
    orgSettings.organizationName = name;
  }
  if (req.body?.defaultEnvironment !== undefined) {
    const env = String(req.body.defaultEnvironment).trim();
    if (!['development', 'staging', 'production'].includes(env)) {
      return sendError(res, 422, 'validation_failed', 'invalid defaultEnvironment');
    }
    orgSettings.defaultEnvironment = env;
  }
  if (req.body?.defaultRegion !== undefined) {
    orgSettings.defaultRegion = String(req.body.defaultRegion).trim() || 'local';
  }
  if (req.body?.showPreviewCapabilities !== undefined) {
    orgSettings.showPreviewCapabilities = Boolean(req.body.showPreviewCapabilities);
  }

  recordAudit(req, {
    eventType: 'settings.update',
    resourceType: 'Organization',
    resourceId: orgSettings.organizationId,
    outcome: 'success',
    summary: `Updated settings for "${orgSettings.organizationName}"`,
  });

  return res.json(orgSettings);
});

// Stub remaining /v1 and /metrics routes not yet migrated
app.all('/metrics', (_req, res) => res.status(501).json({ error: 'Not yet migrated' }));
app.use('/v1', (_req, res) => res.status(501).json({ error: 'Not yet migrated' }));

// Static web frontends & docs
app.use('/marketing', express.static(path.join(__dirname, 'marketing-web')));
app.use('/docs', express.static(path.join(__dirname, 'docs')));
app.use(express.static(path.join(__dirname, 'control-plane-web')));

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, 'control-plane-web', 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Archon AI control plane listening on http://${HOST}:${PORT}`);
});
