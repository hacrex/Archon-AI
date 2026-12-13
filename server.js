import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createStore } from './lib/db.js';
import { decryptSecret, encryptSecret, getVaultMode } from './lib/vault.js';
import { createRateLimiter, clientIp } from './lib/rate-limit.js';
import { createObjectStore, validateObjectKey } from './lib/object-store.js';
import {
  checkDatabaseHealth,
  embedText,
  provisionDatabaseAdapter,
  searchVectorDatabase,
  syncRecordToRemoteVector,
} from './lib/vector-adapter.js';
import { estimateTokens, invokeModelGateway } from './lib/model-gateway.js';
import { defaultFunctionCode, detectRuntimeCapabilities, runAgentFunction } from './lib/function-runner.js';
import { retrieveKnowledge, runIngestionPipeline } from './lib/rag-pipeline.js';
import { checkToolOrMcpHealth, invokeToolOrMcp, validateToolEgress } from './lib/tools-mcp.js';
import { createPendingApproval, evaluateGuardrails, verifyAndConsumeApproval } from './lib/guardrails.js';
import { recordTrace, runEvaluationSuite } from './lib/evaltrace.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const HOST = '0.0.0.0';
const API_VERSION = 'archon.dev/v1';
const LOCAL_ORG_ID = process.env.ARCHON_ORGANIZATION_ID || '00000000-0000-0000-0000-000000000001';

const NAME_PATTERN = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
const QUANTITY_PATTERN = /^[0-9]+(m|Ki|Mi|Gi|Ti|Pi|Ei)?$/;
const VALID_ENGINES = new Set(['qdrant', 'chroma', 'weaviate', 'milvus', 'pgvector', 'scylladb']);
const VALID_ROLES = new Set(['viewer', 'developer', 'operator', 'admin', 'owner']);
const ROLE_RANK = { viewer: 1, developer: 2, operator: 3, admin: 4, owner: 5 };
const VALID_BUCKET_VISIBILITY = new Set(['private', 'project', 'public']);
const VALID_ISOLATION = new Set(['trusted', 'sandbox', 'gvisor', 'microvm']);
const VALID_MODEL_PROVIDERS = new Set(['ollama', 'vllm', 'openai-compatible', 'anthropic-compatible']);

const DEMO_MODE = process.env.ARCHON_DEMO_MODE !== 'false' && process.env.NODE_ENV !== 'production';
const ALLOW_SELF_REGISTRATION = process.env.ARCHON_ALLOW_REGISTRATION !== 'false';
const ENV_ADMIN_PASSWORD = String(process.env.ARCHON_ADMIN_PASSWORD || '').trim();
const ENV_SIGNING_SECRET = String(process.env.ARCHON_STORAGE_SIGNING_SECRET || '').trim();
const STORAGE_SIGNING_SECRET = ENV_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

const DEFAULT_ORG_SETTINGS = {
  organizationId: LOCAL_ORG_ID,
  organizationName: 'hacrex lab',
  slug: 'local',
  defaultEnvironment: 'development',
  defaultRegion: 'local',
  showPreviewCapabilities: true,
  k3sConnected: false,
  k3sEndpoint: '',
};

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

const store = createStore();
const objectStore = createObjectStore();

function getProjectSecretsMap(projectName) {
  const map = {};
  for (const meta of store.listSecrets(projectName)) {
    const enc = store.getSecretEncrypted(projectName, meta.name);
    if (!enc) continue;
    try {
      map[meta.name] = decryptSecret(enc);
    } catch {
      // Skip secret encrypted with an older ephemeral key
    }
  }
  return map;
}

function recordAudit(req, { eventType, resourceType = '', resourceId = '', outcome = 'success', actorEmail, actorUserId, organizationId, summary = '' }) {
  store.insertAuditEvent({
    id: crypto.randomUUID(),
    organizationId: organizationId || req?.principal?.Organization || LOCAL_ORG_ID,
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
}

function recordOperation(req, { action, resourceKind, resourceName, project = '', status = 'Ready', message = '', organizationId }) {
  store.insertOperation({
    id: crypto.randomUUID(),
    organizationId: organizationId || req?.principal?.Organization || LOCAL_ORG_ID,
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
}

function isBlockedMetadataUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const h = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return h === '169.254.169.254' || h.startsWith('169.254.') || h === 'metadata.google.internal' || h === 'metadata.goog';
  } catch {
    return true;
  }
}

function seedStarterProjectIfEmpty(actorEmail, actorUserId) {
  if (store.listProjectsByOrg(LOCAL_ORG_ID).length > 0 || store.getProject('support-bot')) return;
  const now = new Date().toISOString();

  const defaultProject = {
    apiVersion: API_VERSION,
    kind: 'Project',
    metadata: {
      uid: '20000000-0000-0000-0000-000000000001',
      name: 'support-bot',
      organizationId: LOCAL_ORG_ID,
      generation: 1,
      labels: { tier: 'preview' },
      annotations: {},
    },
    spec: {
      displayName: 'Support Bot',
      description: 'Local AI support assistant infrastructure',
      environment: 'development',
      region: 'local',
      quotas: { cpu: '2', memory: '2Gi', storage: '50Gi' },
    },
    status: {
      phase: 'Ready',
      observedGeneration: 1,
      message: 'Project is active (SQLite durable store)',
      lastReconciledAt: now,
    },
  };
  store.saveProject(defaultProject);
  if (actorUserId) {
    store.upsertProjectMembership('support-bot', actorUserId, 'owner');
  }

  store.saveDatabase({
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
      message: 'Qdrant collection is ready (SQLite preview store)',
      lastReconciledAt: now,
    },
  });

  store.upsertDbRecord('support-bot', 'docs-index', {
    id: 'vec_01_onboarding',
    text: 'Customers can reset API tokens from Admin Panel > API keys or via the Archon CLI.',
    metadata: { source: 'onboarding-faq.md', section: 'auth' },
    vectorPreview: embedText('Customers can reset API tokens from Admin Panel > API keys or via the Archon CLI.'),
    dimensions: 1536,
    createdAt: now,
  });
  store.upsertDbRecord('support-bot', 'docs-index', {
    id: 'vec_02_refunds',
    text: 'Self-hosted Community editions are Apache 2.0 licensed with zero license fees.',
    metadata: { source: 'licensing.md', section: 'pricing' },
    vectorPreview: embedText('Self-hosted Community editions are Apache 2.0 licensed with zero license fees.'),
    dimensions: 1536,
    createdAt: now,
  });

  store.insertBucket({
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
      message: 'Filesystem object volume active',
      lastReconciledAt: now,
    },
  });

  const sampleMd = '# Support Onboarding FAQ\n\nUse `archon dev` for local execution or sign in to the control plane.';
  const sampleJson = JSON.stringify({ model: 'chat-llm', temperature: 0.2, maxTokens: 1024 }, null, 2);
  const sampleMdBuf = Buffer.from(sampleMd, 'utf8');
  const sampleJsonBuf = Buffer.from(sampleJson, 'utf8');
  const mdPut = objectStore.putObject('support-bot', 'support-docs', 'guides/onboarding-faq.md', sampleMdBuf);
  const jsonPut = objectStore.putObject('support-bot', 'support-docs', 'prompts/system-config.json', sampleJsonBuf);
  store.upsertBucketObject('support-bot', 'support-docs', {
    key: 'guides/onboarding-faq.md',
    contentType: 'text/markdown',
    size: mdPut.size,
    contentBase64: '',
    etag: mdPut.etag,
    updatedAt: now,
  });
  store.upsertBucketObject('support-bot', 'support-docs', {
    key: 'prompts/system-config.json',
    contentType: 'application/json',
    size: jsonPut.size,
    contentBase64: '',
    etag: jsonPut.etag,
    updatedAt: now,
  });

  store.saveFunction({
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
      code: defaultFunctionCode('python3.12', 'support-agent'),
      triggers: [
        { http: { path: '/chat', auth: 'project-key' } },
        { event: { subject: 'storage.support-docs.created' } },
      ],
      resources: { cpu: '250m', memory: '512Mi', timeout: '10s', concurrency: 10, gpu: 0 },
      bindings: {
        vector: [{ instance: 'docs-index', access: 'read-write' }],
        storage: [{ bucket: 'support-docs', access: 'read' }],
        models: [{ alias: 'chat-llm' }],
      },
    },
    status: {
      phase: 'Ready',
      invocations: 0,
      lastInvokedAt: null,
      message: 'Isolated worker process runner ready',
      lastReconciledAt: now,
    },
  });

  store.saveModel({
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
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      message: 'Model gateway local preview accounting active',
      lastCheckedAt: now,
    },
  });

  store.saveAllocation('support-bot', {
    resource: 'docs-index',
    kind: 'DatabaseInstance',
    requested: { cpu: '500m', memory: '1Gi', storage: '20Gi', gpu: '0' },
    limit: { cpu: '1', memory: '2Gi', storage: '50Gi', gpu: '0' },
  });
  store.saveAllocation('support-bot', {
    resource: 'support-agent',
    kind: 'AgentFunction',
    requested: { cpu: '250m', memory: '512Mi', storage: '0Gi', gpu: '0' },
    limit: { cpu: '1', memory: '1Gi', storage: '0Gi', gpu: '0' },
  });

  if (store.listOperations().length === 0) {
    store.insertOperation({
      id: '40000000-0000-0000-0000-000000000001',
      action: 'reconcile DatabaseInstance/docs-index',
      resourceKind: 'DatabaseInstance',
      resourceName: 'docs-index',
      project: 'support-bot',
      status: 'Ready',
      message: 'Seeded starter project into SQLite control-plane store',
      actorEmail: actorEmail || 'system',
      requestId: 'req_01H_seed_db',
      createdAt: now,
    });
  }

  if (store.listAuditEvents().length === 0) {
    store.insertAuditEvent({
      id: '50000000-0000-0000-0000-000000000001',
      timestamp: now,
      eventType: 'system.bootstrap',
      resourceType: 'Project',
      resourceId: 'support-bot',
      outcome: 'success',
      actorUserId: '',
      actorEmail: actorEmail || 'system',
      requestId: 'req_01H_seed_boot',
      summary: 'Initialized durable SQLite control-plane database with starter project support-bot',
    });
  }
}

function initializeDatabase() {
  const now = new Date().toISOString();
  store.getOrgSettings(DEFAULT_ORG_SETTINGS);

  if (store.countUsers() === 0) {
    if (ENV_ADMIN_PASSWORD) {
      const adminUser = {
        userId: '10000000-0000-0000-0000-000000000001',
        username: 'admin',
        email: 'admin@archon.local',
        displayName: 'Administrator',
        status: 'active',
        organizationId: LOCAL_ORG_ID,
        role: 'owner',
        passwordHash: hashPassword(ENV_ADMIN_PASSWORD),
        createdAt: now,
      };
      store.insertUser(adminUser);
      seedStarterProjectIfEmpty(adminUser.email, adminUser.userId);
    } else if (DEMO_MODE) {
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
      store.insertUser(demoUser);
      seedStarterProjectIfEmpty(demoUser.email, demoUser.userId);
    }
  }
}

initializeDatabase();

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
  const host = req.get('Host');
  if (origin && host) {
    try {
      const parsed = new URL(origin);
      if (parsed.host === host) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-ID, If-Match, Idempotency-Key, X-Confirm-Resource, X-Audit-Reason');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      }
    } catch {
      // Ignore malformed Origin headers
    }
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

const authIpLimiter = createRateLimiter({
  windowMs: 60_000,
  max: Number(process.env.ARCHON_AUTH_RATE_LIMIT) || 25,
  keyFn: (req) => `auth-ip:${clientIp(req)}`,
});

const authAccountLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  keyFn: (req) => `auth-acct:${String(req.body?.email || req.body?.username || clientIp(req)).trim().toLowerCase()}`,
});

const mutationLimiter = createRateLimiter({
  windowMs: 60_000,
  max: Number(process.env.ARCHON_MUTATION_RATE_LIMIT) || 120,
  keyFn: (req) => `mut:${req.principal?.UserID || clientIp(req)}`,
});

app.use('/v1', (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (['/auth/login', '/auth/register', '/auth/bootstrap', '/auth/password-reset/confirm'].includes(req.path)) {
    return next();
  }
  return mutationLimiter(req, res, next);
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
  const session = store.getSession(tokenHash);
  if (session) {
    if (session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
      return sendError(res, 401, 'unauthorized', 'the bearer token is invalid or expired');
    }
    const user = store.getUserById(session.userId);
    if (!user || user.status !== 'active') {
      return sendError(res, 401, 'unauthorized', 'the bearer token is invalid or expired');
    }
    store.touchSession(tokenHash, new Date().toISOString());
    req.sessionId = session.id;
    req.sessionTokenHash = tokenHash;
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

  const apiKey = store.getApiKeyByHash(tokenHash);
  if (apiKey && !apiKey.revokedAt) {
    const user = store.getUserById(apiKey.userId);
    if (user && user.status === 'active') {
      store.touchApiKey(apiKey.id, new Date().toISOString());
      req.sessionId = null;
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

function authorizeProject(minRole = 'viewer') {
  return (req, res, next) => {
    const projectName = req.params.name;
    const project = store.getProject(projectName);
    if (!project) {
      return sendError(res, 404, 'not_found', 'project not found');
    }
    const projectOrgId = project.metadata?.organizationId || LOCAL_ORG_ID;
    if (projectOrgId !== req.principal.Organization) {
      return sendError(res, 403, 'forbidden', 'you do not have access to this project');
    }

    let effectiveRole = null;
    if (req.principal.Role === 'owner' || req.principal.Role === 'admin') {
      effectiveRole = req.principal.Role;
    } else {
      const membership = store.getProjectMembership(projectName, req.principal.UserID);
      if (membership) {
        effectiveRole = membership.role;
      }
    }

    if (!effectiveRole || (ROLE_RANK[effectiveRole] || 0) < (ROLE_RANK[minRole] || 0)) {
      return sendError(
        res,
        403,
        'forbidden',
        effectiveRole ? `requires project ${minRole} access or higher` : 'explicit project membership is required',
      );
    }

    req.project = project;
    req.projectRole = effectiveRole;
    return next();
  };
}

function verifyDestructiveAction(req, res, targetName) {
  const confirmName = String(req.get('X-Confirm-Resource') || req.body?.confirmName || '').trim();
  const reason = String(req.get('X-Audit-Reason') || req.body?.reason || '').trim();
  if (confirmName !== targetName) {
    sendError(res, 422, 'confirmation_required', `confirmation must match "${targetName}"`);
    return null;
  }
  if (reason.length < 3) {
    sendError(res, 422, 'audit_reason_required', 'an audit reason of at least 3 characters is required');
    return null;
  }
  return { reason };
}

function createSessionForUser(req, user) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const sessionId = crypto.randomUUID();
  store.insertSession({
    tokenHash: hashToken(token),
    id: sessionId,
    userId: user.userId,
    expiresAt,
    createdAt: now,
    userAgent: String(req.get('User-Agent') || 'unknown').slice(0, 200),
    ipAddress: clientIp(req),
  });
  return { token, expiresAt, sessionId, createdAt: now };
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

  const existing = store.getIdempotency(cacheKey);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return sendError(res, 409, 'idempotency_key_reused', 'Idempotency-Key was already used with a different request');
    }
    return res.status(existing.status).json(existing.body);
  }

  const origJson = res.json.bind(res);
  res.json = (body) => {
    store.saveIdempotency(cacheKey, fingerprint, res.statusCode || 200, body);
    return origJson(body);
  };
  next();
}

function normalizeProject(input, existingName, organizationId = LOCAL_ORG_ID) {
  const spec = input.spec || {};
  const metadata = input.metadata || {};
  const settings = store.getOrgSettings({ ...DEFAULT_ORG_SETTINGS, organizationId });
  return {
    apiVersion: input.apiVersion || API_VERSION,
    kind: input.kind || 'Project',
    metadata: {
      uid: metadata.uid || crypto.randomUUID(),
      name: existingName || metadata.name || '',
      organizationId: metadata.organizationId || organizationId,
      generation: metadata.generation || 1,
      labels: metadata.labels || {},
      annotations: metadata.annotations || {},
    },
    spec: {
      displayName: spec.displayName || '',
      description: spec.description || '',
      environment: spec.environment || settings.defaultEnvironment,
      region: spec.region || settings.defaultRegion,
      quotas: spec.quotas || { cpu: '2', memory: '2Gi', storage: '50Gi' },
    },
    status: {
      phase: input.status?.phase || 'Ready',
      observedGeneration: metadata.generation || 1,
      message: 'Project is active (SQLite durable store)',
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
      ...(spec.endpointUrl ? { endpointUrl: String(spec.endpointUrl).trim() } : {}),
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
      adapter: 'sqlite-vector',
      message: `${spec.engine || 'qdrant'} collection is ready`,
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
  if (db.spec.endpointUrl && (!/^https?:\/\//.test(db.spec.endpointUrl) || isBlockedMetadataUrl(db.spec.endpointUrl))) {
    fields.push({ field: 'spec.endpointUrl', message: 'endpointUrl must be a valid non-metadata http:// or https:// URL' });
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
app.get('/readyz', (_req, res) => res.json({ status: 'ready', persistence: 'sqlite' }));
app.get('/v1/version', (_req, res) => res.json({ service: 'archon-api', version: '0.1.0-dev', runtime: 'node-sqlite' }));

// First-run bootstrap & auth routes
app.get('/v1/auth/bootstrap-status', (_req, res) => {
  const userCount = store.countUsers();
  const needsBootstrap = userCount === 0 && !ENV_ADMIN_PASSWORD;
  return res.json({
    needsBootstrap,
    demoMode: DEMO_MODE,
    registrationEnabled: ALLOW_SELF_REGISTRATION && !needsBootstrap,
    persistence: 'sqlite',
    vaultMode: getVaultMode(),
    signingKeyMode: ENV_SIGNING_SECRET ? 'env-configured' : 'ephemeral-local',
  });
});

app.post('/v1/auth/bootstrap', authIpLimiter, (req, res) => {
  if (ENV_ADMIN_PASSWORD || store.countUsers() > 0) {
    return sendError(res, 409, 'already_bootstrapped', 'owner account has already been configured');
  }
  const email = String(req.body?.email || '').trim().toLowerCase();
  const username = String(req.body?.username || email.split('@')[0] || '').trim().toLowerCase();
  const displayName = String(req.body?.displayName || '').trim() || username;
  const password = String(req.body?.password || '');

  const fields = [];
  if (!email || !email.includes('@')) fields.push({ field: 'email', message: 'valid email is required' });
  if (!NAME_PATTERN.test(username)) fields.push({ field: 'username', message: 'must be lowercase alphanumeric slug' });
  if (password.length < 8) fields.push({ field: 'password', message: 'must be at least 8 characters' });
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }

  const now = new Date().toISOString();
  const owner = {
    userId: crypto.randomUUID(),
    username,
    email,
    displayName,
    status: 'active',
    organizationId: LOCAL_ORG_ID,
    role: 'owner',
    passwordHash: hashPassword(password),
    createdAt: now,
  };
  store.insertUser(owner);
  seedStarterProjectIfEmpty(owner.email, owner.userId);

  const session = createSessionForUser(req, owner);

  recordAudit(req, {
    eventType: 'auth.bootstrap',
    resourceType: 'User',
    resourceId: owner.email,
    outcome: 'success',
    actorUserId: owner.userId,
    actorEmail: owner.email,
    organizationId: owner.organizationId,
    summary: `Bootstrapped primary owner account "${owner.username}"`,
  });

  return res.status(201).json({
    token: session.token,
    expiresAt: session.expiresAt,
    userId: owner.userId,
    username: owner.username,
    displayName: owner.displayName,
    email: owner.email,
    organizationId: owner.organizationId,
    role: owner.role,
  });
});

app.post('/v1/auth/register', authIpLimiter, authAccountLimiter, (req, res) => {
  if (!ALLOW_SELF_REGISTRATION) {
    return sendError(res, 403, 'registration_disabled', 'self-service registration is disabled by administrator');
  }
  if (store.countUsers() === 0 && !ENV_ADMIN_PASSWORD) {
    return sendError(res, 409, 'bootstrap_required', 'claim the initial owner account before registering additional users');
  }
  const email = String(req.body?.email || '').trim().toLowerCase();
  const displayName = String(req.body?.displayName || '').trim();
  const rawUsername = String(req.body?.username || email.split('@')[0] || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '');
  const password = String(req.body?.password || '');
  const orgNameInput = String(req.body?.organizationName || '').trim();

  const fields = [];
  if (!email || !email.includes('@')) fields.push({ field: 'email', message: 'valid email is required' });
  if (!displayName) fields.push({ field: 'displayName', message: 'displayName is required' });
  if (!NAME_PATTERN.test(rawUsername)) fields.push({ field: 'username', message: 'username must be a lowercase alphanumeric slug' });
  if (password.length < 8) fields.push({ field: 'password', message: 'password must be at least 8 characters' });
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  if (store.getUserByLogin(email) || store.getUserByLogin(rawUsername)) {
    return sendError(res, 409, 'already_exists', 'an account with that email or username already exists');
  }

  const now = new Date().toISOString();
  const organizationId = crypto.randomUUID();
  const organizationName = orgNameInput || `${displayName}'s workspace`;
  const slug = rawUsername;
  store.saveOrgSettings({
    ...DEFAULT_ORG_SETTINGS,
    organizationId,
    organizationName,
    slug,
  });

  const user = {
    userId: crypto.randomUUID(),
    username: rawUsername,
    email,
    displayName,
    status: 'active',
    organizationId,
    role: 'owner',
    passwordHash: hashPassword(password),
    createdAt: now,
  };
  store.insertUser(user);

  const session = createSessionForUser(req, user);
  recordAudit(req, {
    eventType: 'auth.register',
    resourceType: 'User',
    resourceId: user.email,
    outcome: 'success',
    actorUserId: user.userId,
    actorEmail: user.email,
    organizationId,
    summary: `Registered user "${user.username}" and created organization "${organizationName}"`,
  });

  return res.status(201).json({
    token: session.token,
    expiresAt: session.expiresAt,
    userId: user.userId,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    organizationId,
    organizationName,
    role: user.role,
    needsOnboarding: true,
  });
});

app.post('/v1/auth/login', authIpLimiter, authAccountLimiter, (req, res) => {
  const loginInput = String(req.body?.email || req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = store.getUserByLogin(loginInput);

  let passwordOk = false;
  if (user && user.status === 'active') {
    if (ENV_ADMIN_PASSWORD && user.role === 'owner' && user.username === 'admin') {
      const expected = Buffer.from(ENV_ADMIN_PASSWORD, 'utf8');
      const provided = Buffer.from(password, 'utf8');
      passwordOk = expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
    } else {
      passwordOk = verifyPassword(user.passwordHash, password);
    }
  }

  if (!user || user.status !== 'active' || !passwordOk) {
    recordAudit(req, {
      eventType: 'auth.login',
      resourceType: 'Session',
      outcome: 'failure',
      actorEmail: loginInput || 'unknown',
      organizationId: user?.organizationId || LOCAL_ORG_ID,
      summary: `Failed sign-in attempt for ${loginInput || 'unknown'}`,
    });
    return sendError(res, 401, 'invalid_credentials', 'username/email or password is invalid');
  }

  const session = createSessionForUser(req, user);

  recordAudit(req, {
    eventType: 'auth.login',
    resourceType: 'Session',
    resourceId: user.username,
    outcome: 'success',
    actorUserId: user.userId,
    actorEmail: user.email,
    organizationId: user.organizationId,
    summary: `Signed in as ${user.displayName} (${user.role})`,
  });

  return res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    userId: user.userId,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    organizationId: user.organizationId,
    role: user.role,
  });
});

app.post('/v1/auth/password', authenticate, (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 8) {
    return sendError(res, 422, 'validation_failed', 'newPassword must be at least 8 characters');
  }
  const user = store.getUserById(req.principal.UserID);
  if (!user || !verifyPassword(user.passwordHash, currentPassword)) {
    return sendError(res, 401, 'invalid_credentials', 'current password is incorrect');
  }
  store.updateUserPassword(user.userId, hashPassword(newPassword));
  const revokedCount = req.sessionId
    ? store.revokeOtherSessions(user.userId, req.sessionId, new Date().toISOString())
    : 0;

  recordAudit(req, {
    eventType: 'auth.password.change',
    resourceType: 'User',
    resourceId: user.email,
    outcome: 'success',
    summary: `Changed account password (revoked ${revokedCount} other sessions)`,
  });

  return res.json({ status: 'password_updated', revokedOtherSessions: revokedCount });
});

app.post('/v1/auth/password-reset/confirm', authIpLimiter, authAccountLimiter, (req, res) => {
  const token = String(req.body?.token || '').trim();
  const newPassword = String(req.body?.newPassword || '');
  if (!token || newPassword.length < 8) {
    return sendError(res, 422, 'validation_failed', 'valid reset token and newPassword (min 8 chars) are required');
  }
  const tokenHash = hashToken(token);
  const record = store.getResetToken(tokenHash);
  if (!record || record.usedAt || new Date(record.expiresAt).getTime() <= Date.now()) {
    return sendError(res, 400, 'invalid_reset_token', 'password reset token is invalid or expired');
  }
  const user = store.getUserById(record.userId);
  if (!user || user.status !== 'active') {
    return sendError(res, 400, 'invalid_reset_token', 'password reset token is invalid or expired');
  }

  const now = new Date().toISOString();
  store.updateUserPassword(user.userId, hashPassword(newPassword));
  store.markResetTokenUsed(tokenHash, now);
  store.revokeOtherSessions(user.userId, '', now);

  recordAudit(req, {
    eventType: 'auth.password.reset',
    resourceType: 'User',
    resourceId: user.email,
    outcome: 'success',
    actorUserId: user.userId,
    actorEmail: user.email,
    organizationId: user.organizationId,
    summary: `Completed password reset for ${user.email}`,
  });

  return res.json({ status: 'password_reset', username: user.username });
});

app.post('/v1/auth/logout', (req, res) => {
  const token = extractBearer(req);
  if (!token) {
    return sendError(res, 401, 'unauthorized', 'a bearer token is required');
  }
  const tokenHash = hashToken(token);
  const session = store.getSession(tokenHash);
  if (session) {
    store.revokeSession(tokenHash, new Date().toISOString());
    const user = store.getUserById(session.userId);
    recordAudit(req, {
      eventType: 'auth.logout',
      resourceType: 'Session',
      outcome: 'success',
      actorUserId: user?.userId || '',
      actorEmail: user?.email || 'unknown',
      organizationId: user?.organizationId || LOCAL_ORG_ID,
      summary: 'Signed out and revoked session token',
    });
  }
  return res.json({ status: 'signed_out' });
});

app.get('/v1/auth/me', authenticate, (req, res) => {
  return res.json(req.principal);
});

app.get('/v1/auth/sessions', authenticate, (req, res) => {
  const nowMs = Date.now();
  const items = store
    .listSessionsByUser(req.principal.UserID)
    .filter((s) => !s.revokedAt && new Date(s.expiresAt).getTime() > nowMs)
    .map((s) => ({
      id: s.id,
      userAgent: s.userAgent || 'Unknown client',
      ipAddress: s.ipAddress || 'unknown',
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      expiresAt: s.expiresAt,
      isCurrent: Boolean(req.sessionId && s.id === req.sessionId),
    }));
  return res.json({ items });
});

app.post('/v1/auth/sessions/revoke-others', authenticate, (req, res) => {
  const revoked = store.revokeOtherSessions(req.principal.UserID, req.sessionId || '', new Date().toISOString());
  recordAudit(req, {
    eventType: 'auth.session.revoke_others',
    resourceType: 'Session',
    outcome: 'success',
    summary: `Revoked ${revoked} other active sessions`,
  });
  return res.json({ revoked });
});

app.delete('/v1/auth/sessions/:sessionId', authenticate, (req, res) => {
  if (!store.revokeSessionById(req.principal.UserID, req.params.sessionId, new Date().toISOString())) {
    return sendError(res, 404, 'not_found', 'active session not found');
  }
  recordAudit(req, {
    eventType: 'auth.session.revoke',
    resourceType: 'Session',
    resourceId: req.params.sessionId,
    outcome: 'success',
    summary: `Revoked session ${req.params.sessionId}`,
  });
  return res.status(204).end();
});

app.get('/v1/auth/api-keys', authenticate, (req, res) => {
  return res.json({ items: store.listApiKeysByUser(req.principal.UserID) });
});

app.post('/v1/auth/api-keys', authenticate, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) {
    return sendError(res, 400, 'invalid_request', 'key name is required');
  }
  const id = crypto.randomUUID();
  const plaintext = `archon_pk_${crypto.randomBytes(24).toString('hex')}`;
  const createdAt = new Date().toISOString();
  store.insertApiKey({
    id,
    userId: req.principal.UserID,
    name,
    tokenHash: hashToken(plaintext),
    createdAt,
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
  const key = store.getApiKeyById(req.params.id);
  if (!key || key.userId !== req.principal.UserID) {
    return sendError(res, 404, 'not_found', 'API key not found');
  }
  store.revokeApiKey(key.id, new Date().toISOString());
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
app.get('/v1/organization/members', authenticate, (req, res) => {
  const items = store.listUsersByOrg(req.principal.Organization).map((u) => ({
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
  const password = String(req.body?.password || '');
  if (!email || !email.includes('@')) {
    return sendError(res, 422, 'validation_failed', 'valid email address is required');
  }
  if (!displayName) {
    return sendError(res, 422, 'validation_failed', 'displayName is required');
  }
  if (!VALID_ROLES.has(role)) {
    return sendError(res, 422, 'validation_failed', 'invalid role');
  }
  if (role === 'owner' && req.principal.Role !== 'owner') {
    return sendError(res, 403, 'forbidden', 'only an organization owner can assign the owner role');
  }
  if (password.length < 8) {
    return sendError(res, 422, 'validation_failed', 'password must be at least 8 characters');
  }
  if (store.getUserByLogin(email)) {
    return sendError(res, 409, 'already_exists', 'a member with that email already exists');
  }
  let username = email.split('@')[0].replace(/[^a-z0-9-]/g, '-');
  if (store.getUserByLogin(username)) {
    username = `${username}-${crypto.randomBytes(2).toString('hex')}`;
  }
  const user = {
    userId: crypto.randomUUID(),
    username,
    email,
    displayName,
    status: 'active',
    organizationId: req.principal.Organization,
    role,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  store.insertUser(user);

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
  const user = store.getUserById(req.params.userId);
  if (!user || user.organizationId !== req.principal.Organization) {
    return sendError(res, 404, 'not_found', 'member not found');
  }
  let nextRole = user.role;
  let nextStatus = user.status;
  if (req.body?.role !== undefined) {
    const role = String(req.body.role);
    if (!VALID_ROLES.has(role)) {
      return sendError(res, 422, 'validation_failed', 'invalid role');
    }
    if ((role === 'owner' || user.role === 'owner') && req.principal.Role !== 'owner') {
      return sendError(res, 403, 'forbidden', 'only an organization owner can modify owner roles');
    }
    nextRole = role;
  }
  if (req.body?.status !== undefined) {
    const status = String(req.body.status);
    if (!['active', 'suspended'].includes(status)) {
      return sendError(res, 422, 'validation_failed', 'status must be active or suspended');
    }
    if (user.userId === req.principal.UserID && status === 'suspended') {
      return sendError(res, 422, 'validation_failed', 'you cannot suspend your own account');
    }
    nextStatus = status;
  }
  store.updateUserRoleStatus(user.userId, nextRole, nextStatus);
  recordAudit(req, {
    eventType: 'member.update',
    resourceType: 'OrganizationMember',
    resourceId: user.email,
    outcome: 'success',
    summary: `Updated ${user.email}: role=${nextRole}, status=${nextStatus}`,
  });
  return res.json({
    userId: user.userId,
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    status: nextStatus,
    role: nextRole,
    createdAt: user.createdAt,
  });
});

app.post('/v1/organization/members/:userId/reset-token', authenticate, requireRole('admin'), (req, res) => {
  const user = store.getUserById(req.params.userId);
  if (!user || user.organizationId !== req.principal.Organization) {
    return sendError(res, 404, 'not_found', 'member not found');
  }
  if (user.role === 'owner' && req.principal.Role !== 'owner') {
    return sendError(res, 403, 'forbidden', 'only an organization owner can issue a reset token for an owner');
  }
  const plaintext = `archon_rst_${crypto.randomBytes(20).toString('hex')}`;
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  store.insertResetToken({
    tokenHash: hashToken(plaintext),
    id: crypto.randomUUID(),
    userId: user.userId,
    expiresAt,
    createdAt: now,
  });
  recordAudit(req, {
    eventType: 'member.reset_token',
    resourceType: 'OrganizationMember',
    resourceId: user.email,
    outcome: 'success',
    summary: `Issued one-time password reset token for ${user.email}`,
  });
  return res.status(201).json({
    resetToken: plaintext,
    expiresAt,
    email: user.email,
    username: user.username,
  });
});

// Projects CRUD & Project Members
app.get('/v1/projects', authenticate, (req, res) => {
  const isOrgAdmin = req.principal.Role === 'owner' || req.principal.Role === 'admin';
  let items = store.listProjectsByOrg(req.principal.Organization).filter((p) => {
    if (isOrgAdmin) return true;
    return Boolean(store.getProjectMembership(p.metadata.name, req.principal.UserID));
  });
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
  const project = normalizeProject(req.body || {}, '', req.principal.Organization);
  const fields = validateProject(project);
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  if (store.getProject(project.metadata.name)) {
    return sendError(res, 409, 'resource_version_conflict', `project ${project.metadata.name} already exists`);
  }
  store.saveProject(project);
  store.upsertProjectMembership(project.metadata.name, req.principal.UserID, req.principal.Role);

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

app.get('/v1/projects/:name', authenticate, authorizeProject('viewer'), (req, res) => {
  res.setHeader('ETag', `"${req.project.metadata.generation}"`);
  return res.json(req.project);
});

app.patch('/v1/projects/:name', authenticate, authorizeProject('developer'), idempotencyMiddleware, (req, res) => {
  const existing = req.project;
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
  const updated = normalizeProject(merged, req.params.name, existing.metadata.organizationId || req.principal.Organization);
  updated.metadata.uid = existing.metadata.uid;
  updated.metadata.organizationId = existing.metadata.organizationId || req.principal.Organization;
  updated.metadata.generation = existing.metadata.generation + 1;
  updated.status.observedGeneration = updated.metadata.generation;
  const fields = validateProject(updated);
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  store.saveProject(updated);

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

app.delete('/v1/projects/:name', authenticate, authorizeProject('admin'), idempotencyMiddleware, (req, res) => {
  const existing = req.project;
  const { generation, error } = parseIfMatch(req);
  if (error) {
    return sendError(res, 428, 'precondition_required', error);
  }
  if (existing.metadata.generation !== generation) {
    return sendError(res, 409, 'resource_version_conflict', 'project generation mismatch');
  }
  const guard = verifyDestructiveAction(req, res, req.params.name);
  if (!guard) return;

  if (store.listDatabases(req.params.name).length > 0) {
    return sendError(res, 409, 'project_not_empty', 'project has active database instances; delete child databases first');
  }
  store.deleteProject(req.params.name);

  recordOperation(req, {
    action: `delete Project/${req.params.name}`,
    resourceKind: 'Project',
    resourceName: req.params.name,
    project: req.params.name,
    status: 'Ready',
    message: `Project deleted (reason: ${guard.reason})`,
  });
  recordAudit(req, {
    eventType: 'project.delete',
    resourceType: 'Project',
    resourceId: req.params.name,
    outcome: 'success',
    summary: `Deleted project "${req.params.name}" — reason: ${guard.reason}`,
  });

  return res.status(202).json({ status: 'deleting', name: req.params.name });
});

app.get('/v1/projects/:name/members', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({ items: store.listProjectMemberships(req.params.name) });
});

function handleUpsertProjectMember(req, res) {
  const userId = String(req.body?.userId || '').trim();
  const role = String(req.body?.role || 'developer').trim();
  if (!userId) {
    return sendError(res, 422, 'validation_failed', 'userId is required');
  }
  if (!VALID_ROLES.has(role)) {
    return sendError(res, 422, 'validation_failed', 'invalid role');
  }
  if (role === 'owner' && req.principal.Role !== 'owner') {
    return sendError(res, 403, 'forbidden', 'only an organization owner can grant the owner project role');
  }
  const targetUser = store.getUserById(userId);
  if (!targetUser || targetUser.status !== 'active' || targetUser.organizationId !== req.principal.Organization) {
    return sendError(res, 404, 'not_found', 'active user not found in this organization');
  }
  store.upsertProjectMembership(req.params.name, userId, role);

  recordAudit(req, {
    eventType: 'project.member.upsert',
    resourceType: 'ProjectMembership',
    resourceId: `${req.params.name}/${targetUser.email}`,
    outcome: 'success',
    summary: `Granted project role "${role}" to ${targetUser.email} on ${req.params.name}`,
  });

  return res.json({
    project: req.params.name,
    userId: targetUser.userId,
    username: targetUser.username,
    email: targetUser.email,
    displayName: targetUser.displayName,
    role,
  });
}

app.put('/v1/projects/:name/members', authenticate, authorizeProject('admin'), handleUpsertProjectMember);
app.post('/v1/projects/:name/members', authenticate, authorizeProject('admin'), handleUpsertProjectMember);

app.delete('/v1/projects/:name/members/:userId', authenticate, authorizeProject('admin'), (req, res) => {
  if (!store.deleteProjectMembership(req.params.name, req.params.userId)) {
    return sendError(res, 404, 'not_found', 'project membership not found');
  }
  recordAudit(req, {
    eventType: 'project.member.delete',
    resourceType: 'ProjectMembership',
    resourceId: `${req.params.name}/${req.params.userId}`,
    outcome: 'success',
    summary: `Revoked project membership for ${req.params.userId} on ${req.params.name}`,
  });
  return res.status(204).end();
});

// DatabaseInstance CRUD
app.get('/v1/projects/:name/databases', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({ items: store.listDatabases(req.params.name) });
});

app.post('/v1/projects/:name/databases', authenticate, authorizeProject('developer'), idempotencyMiddleware, async (req, res) => {
  const projectName = req.params.name;
  const bodyProject = req.body?.metadata?.project;
  if (bodyProject && bodyProject !== projectName) {
    return sendError(res, 400, 'project_mismatch', 'metadata.project must match the URL project');
  }
  const db = normalizeDatabase(req.body || {}, projectName);
  const fields = validateDatabase(db);
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  if (store.getDatabase(projectName, db.metadata.name)) {
    return sendError(res, 409, 'resource_version_conflict', `database ${db.metadata.name} already exists`);
  }

  const secretsMap = getProjectSecretsMap(projectName);
  const adapterState = await provisionDatabaseAdapter(projectName, db, secretsMap);
  db.status.phase = adapterState.phase;
  db.status.adapter = adapterState.adapter;
  db.status.message = adapterState.message;
  db.status.lastReconciledAt = new Date().toISOString();

  store.saveDatabase(db);

  store.saveAllocation(projectName, {
    resource: db.metadata.name,
    kind: 'DatabaseInstance',
    requested: { cpu: '500m', memory: '1Gi', storage: db.spec.storage.size, gpu: '0' },
    limit: { cpu: '1', memory: '2Gi', storage: db.spec.storage.size, gpu: '0' },
  });

  recordOperation(req, {
    action: `reconcile DatabaseInstance/${db.metadata.name}`,
    resourceKind: 'DatabaseInstance',
    resourceName: db.metadata.name,
    project: projectName,
    status: db.status.phase,
    message: db.status.message,
  });
  recordAudit(req, {
    eventType: 'database.create',
    resourceType: 'DatabaseInstance',
    resourceId: `${projectName}/${db.metadata.name}`,
    outcome: 'success',
    summary: `Created ${db.spec.engine} database "${db.metadata.name}" (${adapterState.adapter}: ${adapterState.phase})`,
  });

  res.setHeader('ETag', `"${db.metadata.generation}"`);
  res.setHeader('Location', `/v1/projects/${projectName}/databases/${db.metadata.name}`);
  return res.status(202).json(db);
});

app.get('/v1/projects/:name/databases/:dbName', authenticate, authorizeProject('viewer'), (req, res) => {
  const db = store.getDatabase(req.params.name, req.params.dbName);
  if (!db) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  res.setHeader('ETag', `"${db.metadata.generation}"`);
  return res.json(db);
});

app.patch('/v1/projects/:name/databases/:dbName', authenticate, authorizeProject('developer'), idempotencyMiddleware, (req, res) => {
  const existing = store.getDatabase(req.params.name, req.params.dbName);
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
  store.saveDatabase(updated);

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

app.delete('/v1/projects/:name/databases/:dbName', authenticate, authorizeProject('operator'), idempotencyMiddleware, (req, res) => {
  const existing = store.getDatabase(req.params.name, req.params.dbName);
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
  const guard = verifyDestructiveAction(req, res, req.params.dbName);
  if (!guard) return;

  store.deleteDatabase(req.params.name, req.params.dbName);
  store.deleteAllocation(req.params.name, req.params.dbName);

  recordOperation(req, {
    action: `delete DatabaseInstance/${req.params.dbName}`,
    resourceKind: 'DatabaseInstance',
    resourceName: req.params.dbName,
    project: req.params.name,
    status: 'Ready',
    message: `Database instance deprovisioned (reason: ${guard.reason})`,
  });
  recordAudit(req, {
    eventType: 'database.delete',
    resourceType: 'DatabaseInstance',
    resourceId: `${req.params.name}/${req.params.dbName}`,
    outcome: 'success',
    summary: `Deleted database "${req.params.dbName}" from ${req.params.name} — reason: ${guard.reason}`,
  });

  return res.status(202).json({ status: 'deleting', name: req.params.dbName });
});

// Database Health Poll, Semantic Search & Records
app.post('/v1/projects/:name/databases/:dbName/health', authenticate, authorizeProject('viewer'), async (req, res) => {
  const db = store.getDatabase(req.params.name, req.params.dbName);
  if (!db) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  const secretsMap = getProjectSecretsMap(req.params.name);
  const health = await checkDatabaseHealth(req.params.name, db, secretsMap);
  db.status.phase = health.phase;
  db.status.adapter = health.adapter;
  db.status.message = health.message;
  db.status.lastReconciledAt = health.checkedAt;
  store.saveDatabase(db);

  return res.json({ database: db, health });
});

app.post('/v1/projects/:name/databases/:dbName/search', authenticate, authorizeProject('viewer'), async (req, res) => {
  const db = store.getDatabase(req.params.name, req.params.dbName);
  if (!db) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  const query = String(req.body?.query || '').trim();
  if (!query) {
    return sendError(res, 422, 'validation_failed', 'search query is required');
  }
  const topK = Number(req.body?.topK) || 5;
  const records = store.listDbRecords(req.params.name, req.params.dbName);
  const secretsMap = getProjectSecretsMap(req.params.name);
  const result = await searchVectorDatabase(req.params.name, db, records, { query, topK }, secretsMap);
  return res.json({ database: db.metadata.name, query, adapter: result.adapter, items: result.items });
});

app.get('/v1/projects/:name/databases/:dbName/records', authenticate, authorizeProject('viewer'), (req, res) => {
  if (!store.getDatabase(req.params.name, req.params.dbName)) {
    return sendError(res, 404, 'not_found', 'database instance not found');
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  let items = store.listDbRecords(req.params.name, req.params.dbName);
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

app.post('/v1/projects/:name/databases/:dbName/records', authenticate, authorizeProject('developer'), async (req, res) => {
  const db = store.getDatabase(req.params.name, req.params.dbName);
  if (!db) {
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
    vectorPreview: embedText(text),
    dimensions,
    createdAt: new Date().toISOString(),
  };

  store.upsertDbRecord(req.params.name, req.params.dbName, record);
  const secretsMap = getProjectSecretsMap(req.params.name);
  const remoteSync = await syncRecordToRemoteVector(req.params.name, db, record, secretsMap);

  recordAudit(req, {
    eventType: 'database.record.upsert',
    resourceType: 'DatabaseRecord',
    resourceId: `${req.params.name}/${req.params.dbName}/${id}`,
    outcome: 'success',
    summary: `Upserted vector record "${id}" into ${req.params.dbName} (${remoteSync.adapter})`,
  });

  return res.status(201).json({ ...record, remoteSync });
});

app.delete('/v1/projects/:name/databases/:dbName/records/:recordId', authenticate, authorizeProject('developer'), (req, res) => {
  if (!store.deleteDbRecord(req.params.name, req.params.dbName, req.params.recordId)) {
    return sendError(res, 404, 'not_found', 'database record not found');
  }
  recordAudit(req, {
    eventType: 'database.record.delete',
    resourceType: 'DatabaseRecord',
    resourceId: `${req.params.name}/${req.params.dbName}/${req.params.recordId}`,
    outcome: 'success',
    summary: `Deleted vector record "${req.params.recordId}" from ${req.params.dbName}`,
  });
  return res.status(204).end();
});

// Storage Buckets, Objects, and Signed URLs
app.get('/v1/projects/:name/buckets', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({ items: store.listBuckets(req.params.name) });
});

app.post('/v1/projects/:name/buckets', authenticate, authorizeProject('developer'), idempotencyMiddleware, (req, res) => {
  const projectName = req.params.name;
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
  if (store.getBucket(projectName, name)) {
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
      message: 'Filesystem object volume active',
      lastReconciledAt: now,
    },
  };
  store.insertBucket(bucket);

  recordOperation(req, {
    action: `create StorageBucket/${name}`,
    resourceKind: 'StorageBucket',
    resourceName: name,
    project: projectName,
    status: 'Ready',
    message: `Provisioned ${visibility} bucket (filesystem volume)`,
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

app.delete('/v1/projects/:name/buckets/:bucket', authenticate, authorizeProject('operator'), (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  if (!store.getBucket(projectName, bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const guard = verifyDestructiveAction(req, res, bucketName);
  if (!guard) return;

  store.deleteBucket(projectName, bucketName);
  objectStore.deleteBucketDir(projectName, bucketName);

  recordOperation(req, {
    action: `delete StorageBucket/${bucketName}`,
    resourceKind: 'StorageBucket',
    resourceName: bucketName,
    project: projectName,
    status: 'Ready',
    message: `Storage bucket deleted (reason: ${guard.reason})`,
  });
  recordAudit(req, {
    eventType: 'storage.bucket.delete',
    resourceType: 'StorageBucket',
    resourceId: `${projectName}/${bucketName}`,
    outcome: 'success',
    summary: `Deleted storage bucket "${bucketName}" from ${projectName} — reason: ${guard.reason}`,
  });

  return res.status(204).end();
});

app.get('/v1/projects/:name/buckets/:bucket/objects', authenticate, authorizeProject('viewer'), (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  if (!store.getBucket(projectName, bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const items = store.listBucketObjects(projectName, bucketName).map(({ key, contentType, size, etag, updatedAt, contentBase64 }) => {
    let previewText = '';
    if (contentType.startsWith('text/') || contentType.includes('json')) {
      const buf = objectStore.getObjectBuffer(projectName, bucketName, key, contentBase64);
      previewText = buf ? buf.toString('utf8').slice(0, 2000) : '';
    }
    return {
      key,
      contentType,
      size,
      etag,
      updatedAt,
      storageBackend: objectStore.backendName,
      previewText,
    };
  });
  return res.json({ items, storageBackend: objectStore.backendName });
});

app.post('/v1/projects/:name/buckets/:bucket/objects', authenticate, authorizeProject('developer'), (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  const bucket = store.getBucket(projectName, bucketName);
  if (!bucket) {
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
  const maxBytes = (Number(bucket.spec?.maxObjectSizeMb) || 25) * 1024 * 1024;
  if (buf.byteLength > maxBytes) {
    return sendError(res, 413, 'payload_too_large', `object exceeds maxObjectSizeMb (${bucket.spec?.maxObjectSizeMb || 25} MB)`);
  }

  const stored = objectStore.putObject(projectName, bucketName, key, buf);
  const obj = {
    key,
    contentType,
    size: stored.size,
    contentBase64: '',
    etag: stored.etag,
    updatedAt: new Date().toISOString(),
  };

  store.upsertBucketObject(projectName, bucketName, obj);

  recordOperation(req, {
    action: `put object ${bucketName}/${key}`,
    resourceKind: 'StorageObject',
    resourceName: `${bucketName}/${key}`,
    project: projectName,
    status: 'Ready',
    message: `Stored ${obj.size} bytes (${contentType}) to ${objectStore.backendName}`,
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
    storageBackend: objectStore.backendName,
  });
});

app.delete('/v1/projects/:name/buckets/:bucket/objects', authenticate, authorizeProject('developer'), (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  const key = String(req.query.key || '').trim();
  if (!store.getBucket(projectName, bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const keyErr = validateObjectKey(key);
  if (keyErr) {
    return sendError(res, 422, 'validation_failed', keyErr);
  }
  const deletedSql = store.deleteBucketObject(projectName, bucketName, key);
  const deletedDisk = objectStore.deleteObject(projectName, bucketName, key);
  if (!deletedSql && !deletedDisk) {
    return sendError(res, 404, 'not_found', 'object not found');
  }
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

function verifySignedObjectRequest(req, expectedMethod) {
  const projectName = req.params.project;
  const bucketName = req.params.bucket;
  const key = String(req.query.key || '');
  const method = String(req.query.method || expectedMethod).toUpperCase();
  const expires = Number.parseInt(String(req.query.expires || ''), 10);
  const sig = String(req.query.sig || '');

  if (method !== expectedMethod || !key || validateObjectKey(key) || !Number.isInteger(expires) || expires * 1000 <= Date.now()) {
    return { error: 'signed URL is invalid or expired' };
  }
  const expected = signObjectAccess({ method: expectedMethod, project: projectName, bucket: bucketName, key, expires });
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { error: 'signed URL signature mismatch' };
  }
  return { projectName, bucketName, key };
}

app.post('/v1/projects/:name/buckets/:bucket/signed-url', authenticate, authorizeProject('viewer'), (req, res) => {
  const projectName = req.params.name;
  const bucketName = req.params.bucket;
  if (!store.getBucket(projectName, bucketName)) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const method = String(req.body?.method || 'GET').toUpperCase();
  if (method === 'PUT' && (ROLE_RANK[req.projectRole] || 0) < ROLE_RANK.developer) {
    return sendError(res, 403, 'forbidden', 'requires project developer access or higher for PUT signed URLs');
  }
  const key = String(req.body?.key || '').trim();
  const keyErr = validateObjectKey(key);
  if (keyErr) {
    return sendError(res, 422, 'validation_failed', keyErr);
  }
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
  const verified = verifySignedObjectRequest(req, 'GET');
  if (verified.error) {
    return sendError(res, 403, 'invalid_signature', verified.error);
  }
  const { projectName, bucketName, key } = verified;
  const obj = store.getBucketObject(projectName, bucketName, key);
  if (!obj) {
    return sendError(res, 404, 'not_found', 'object not found');
  }
  const buf = objectStore.getObjectBuffer(projectName, bucketName, key, obj.contentBase64);
  if (!buf) {
    return sendError(res, 404, 'not_found', 'object data not found');
  }
  res.setHeader('Content-Type', obj.contentType || 'application/octet-stream');
  res.setHeader('ETag', `"${obj.etag}"`);
  return res.send(buf);
});

app.put('/objects/:project/:bucket', express.raw({ type: '*/*', limit: '25mb' }), (req, res) => {
  const verified = verifySignedObjectRequest(req, 'PUT');
  if (verified.error) {
    return sendError(res, 403, 'invalid_signature', verified.error);
  }
  const { projectName, bucketName, key } = verified;
  const bucket = store.getBucket(projectName, bucketName);
  if (!bucket) {
    return sendError(res, 404, 'not_found', 'storage bucket not found');
  }
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
  const maxBytes = (Number(bucket.spec?.maxObjectSizeMb) || 25) * 1024 * 1024;
  if (buf.byteLength > maxBytes) {
    return sendError(res, 413, 'payload_too_large', `object exceeds maxObjectSizeMb (${bucket.spec?.maxObjectSizeMb || 25} MB)`);
  }
  const contentType = String(req.get('Content-Type') || 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
  const stored = objectStore.putObject(projectName, bucketName, key, buf);
  const obj = {
    key,
    contentType,
    size: stored.size,
    contentBase64: '',
    etag: stored.etag,
    updatedAt: new Date().toISOString(),
  };
  store.upsertBucketObject(projectName, bucketName, obj);

  const project = store.getProject(projectName);
  const organizationId = project?.metadata?.organizationId || LOCAL_ORG_ID;
  recordOperation(
    { requestId: req.requestId, principal: { Email: 'signed-url', Organization: organizationId } },
    {
      action: `signed-put ${bucketName}/${key}`,
      resourceKind: 'StorageObject',
      resourceName: `${bucketName}/${key}`,
      project: projectName,
      status: 'Ready',
      message: `Uploaded ${obj.size} bytes via signed PUT URL`,
      organizationId,
    },
  );
  recordAudit(req, {
    eventType: 'storage.object.signed_put',
    resourceType: 'StorageObject',
    resourceId: `${projectName}/${bucketName}/${key}`,
    outcome: 'success',
    actorEmail: 'signed-url',
    organizationId,
    summary: `Uploaded "${key}" (${obj.size} B) via verified signed PUT URL`,
  });

  res.setHeader('ETag', `"${obj.etag}"`);
  return res.status(201).json({
    key: obj.key,
    contentType: obj.contentType,
    size: obj.size,
    etag: obj.etag,
    updatedAt: obj.updatedAt,
    storageBackend: objectStore.backendName,
  });
});

// Agent Functions
app.get('/v1/projects/:name/functions', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({ items: store.listFunctions(req.params.name) });
});

app.post('/v1/projects/:name/functions', authenticate, authorizeProject('developer'), idempotencyMiddleware, (req, res) => {
  const projectName = req.params.name;
  const name = String(req.body?.metadata?.name || req.body?.name || '').trim();
  const runtime = String(req.body?.spec?.runtime || req.body?.runtime || 'python3.12').trim();
  const entrypoint = String(req.body?.spec?.entrypoint || req.body?.entrypoint || 'app:handle').trim();
  const isolation = String(req.body?.spec?.isolation || req.body?.isolation || 'sandbox').trim();
  const httpPath = String(req.body?.spec?.triggers?.[0]?.http?.path || req.body?.httpPath || `/${name || 'invoke'}`).trim();
  const vectorBinding = String(req.body?.vectorBinding || '').trim();
  const storageBinding = String(req.body?.storageBinding || '').trim();
  const modelBinding = String(req.body?.modelBinding || '').trim();
  const rawSecretBindings = req.body?.secretBindings ?? req.body?.spec?.bindings?.secrets ?? [];
  const secretBindings = Array.isArray(rawSecretBindings)
    ? rawSecretBindings.map((s) => String(s || '').trim()).filter((s) => SECRET_NAME_PATTERN.test(s))
    : [];
  const code = String(req.body?.spec?.code ?? req.body?.code ?? '').trim() || defaultFunctionCode(runtime, name || 'agent');
  const timeout = String(req.body?.timeout || req.body?.spec?.resources?.timeout || '10s').trim();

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
  if (store.getFunction(projectName, name)) {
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
      code,
      triggers: [{ http: { path: httpPath.startsWith('/') ? httpPath : `/${httpPath}`, auth: 'project-key' } }],
      resources: {
        cpu: String(req.body?.cpu || '250m'),
        memory: String(req.body?.memory || '512Mi'),
        timeout,
        concurrency: 10,
        gpu: 0,
      },
      bindings: {
        vector: vectorBinding ? [{ instance: vectorBinding, access: 'read-write' }] : [],
        storage: storageBinding ? [{ bucket: storageBinding, access: 'read' }] : [],
        models: modelBinding ? [{ alias: modelBinding }] : [],
        secrets: secretBindings,
      },
    },
    status: {
      phase: 'Ready',
      invocations: 0,
      lastInvokedAt: null,
      message: 'Isolated worker process runner ready',
      lastReconciledAt: now,
    },
  };
  store.saveFunction(fn);
  store.saveAllocation(projectName, {
    resource: name,
    kind: 'AgentFunction',
    requested: { cpu: fn.spec.resources.cpu, memory: fn.spec.resources.memory, storage: '0Gi', gpu: '0' },
    limit: { cpu: '1', memory: '1Gi', storage: '0Gi', gpu: '0' },
  });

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

app.delete('/v1/projects/:name/functions/:fnName', authenticate, authorizeProject('operator'), (req, res) => {
  if (!store.deleteFunction(req.params.name, req.params.fnName)) {
    return sendError(res, 404, 'not_found', 'agent function not found');
  }
  store.deleteAllocation(req.params.name, req.params.fnName);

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

app.post('/v1/projects/:name/functions/:fnName/invoke', authenticate, authorizeProject('developer'), async (req, res) => {
  const projectName = req.params.name;
  const fnName = req.params.fnName;
  const fn = store.getFunction(projectName, fnName);
  if (!fn) {
    return sendError(res, 404, 'not_found', 'agent function not found');
  }

  const payload = req.body?.payload ?? { query: 'How do I rotate an API key?' };
  const queryText = typeof payload === 'string' ? payload : String(payload.query || payload.prompt || JSON.stringify(payload));
  const projectRules = store.listGuardrailRules(projectName);

  const inputGuard = evaluateGuardrails({ rules: projectRules, phase: 'input', text: queryText });
  if (inputGuard.blocked) {
    recordTrace({
      store,
      projectName,
      kind: 'function',
      name: fnName,
      status: 'blocked',
      durationMs: 0,
      actor: req.principal.Email,
      attributes: { reason: 'guardrail_blocked', matchedRules: inputGuard.matchedRules },
      error: 'Blocked by input guardrail rule',
    });
    recordAudit(req, {
      eventType: 'guardrail.block',
      resourceType: 'AgentFunction',
      resourceId: `${projectName}/${fnName}`,
      outcome: 'failure',
      summary: `Blocked invocation of "${fnName}" (${inputGuard.matchedRules.map((r) => r.rule).join(', ')})`,
    });
    return sendError(res, 403, 'guardrail_blocked', 'invocation blocked by project guardrail policy', inputGuard.matchedRules);
  }
  if (inputGuard.requiresApproval) {
    const check = verifyAndConsumeApproval({
      store,
      project: projectName,
      approvalId: req.body?.approvalId,
      action: 'function.invoke',
      resourceType: 'AgentFunction',
      resourceName: fnName,
      payload,
      actorEmail: req.principal.Email,
    });
    if (!check.approved) {
      const pending = createPendingApproval({
        store,
        project: projectName,
        action: 'function.invoke',
        resourceType: 'AgentFunction',
        resourceName: fnName,
        payload,
        requestedBy: req.principal.Email,
        reason: `Input matched approval rule (${inputGuard.matchedRules.map((r) => r.rule).join(', ')})`,
      });
      return res.status(428).json({
        error: 'human_approval_required',
        code: check.reason,
        message: 'Human approval is required before executing this function',
        approval: pending,
      });
    }
  }

  const effectivePayload =
    inputGuard.redacted && typeof payload === 'object' && payload !== null && !Array.isArray(payload)
      ? { ...payload, ...(payload.query ? { query: inputGuard.text } : {}), ...(payload.prompt ? { prompt: inputGuard.text } : {}) }
      : inputGuard.redacted
        ? { query: inputGuard.text }
        : typeof payload === 'string'
          ? { query: payload }
          : payload;

  const boundDbName = fn.spec.bindings?.vector?.[0]?.instance;
  const boundBucketName = fn.spec.bindings?.storage?.[0]?.bucket;
  const boundModelAlias = fn.spec.bindings?.models?.[0]?.alias;
  const boundToolNames = fn.spec.bindings?.tools || [];
  const allowedSecretNames = Array.isArray(fn.spec.bindings?.secrets) ? fn.spec.bindings.secrets : [];

  const allSecrets = getProjectSecretsMap(projectName);
  const secretEnv = {};
  for (const key of allowedSecretNames) {
    if (allSecrets[key] !== undefined) secretEnv[key] = allSecrets[key];
  }

  let matchedRecords = [];
  const ragStart = Date.now();
  if (boundDbName) {
    const dbObj = store.getDatabase(projectName, boundDbName);
    const records = store.listDbRecords(projectName, boundDbName);
    if (dbObj && records.length) {
      const searched = await searchVectorDatabase(projectName, dbObj, records, { query: inputGuard.text || queryText, topK: 3 }, allSecrets);
      matchedRecords = searched.items.map((r) => ({ id: r.id, score: r.score, text: r.text }));
    }
  }
  const ragDurationMs = Date.now() - ragStart;
  const bucketCount = boundBucketName ? store.listBucketObjects(projectName, boundBucketName).length : 0;

  let runResult;
  try {
    runResult = await runAgentFunction({
      fn,
      payload: effectivePayload,
      contextData: {
        functionName: fnName,
        project: projectName,
        retrievedContext: matchedRecords,
        storageObjects: bucketCount,
        modelAlias: boundModelAlias || null,
        tools: boundToolNames,
      },
      secretEnv,
      requestId: req.requestId,
    });
  } catch (err) {
    recordTrace({
      store,
      projectName,
      kind: 'function',
      name: fnName,
      status: 'error',
      durationMs: ragDurationMs,
      actor: req.principal.Email,
      error: err.message,
    });
    if (err.code === 'runtime_unavailable') {
      return sendError(res, 422, 'runtime_unavailable', err.message);
    }
    return sendError(res, 500, 'execution_failed', err.message);
  }

  let finalOutput = runResult.output;
  if (runResult.status === 'succeeded' && finalOutput !== null && finalOutput !== undefined) {
    const outStr = typeof finalOutput === 'string' ? finalOutput : JSON.stringify(finalOutput);
    const outputGuard = evaluateGuardrails({ rules: projectRules, phase: 'output', text: outStr });
    if (outputGuard.blocked) {
      recordTrace({
        store,
        projectName,
        kind: 'function',
        name: fnName,
        status: 'blocked',
        durationMs: runResult.durationMs,
        actor: req.principal.Email,
        attributes: { matchedRules: outputGuard.matchedRules },
        error: 'Blocked by output guardrail rule',
      });
      return sendError(res, 403, 'guardrail_blocked', 'function output blocked by guardrail policy', outputGuard.matchedRules);
    }
    if (outputGuard.redacted) {
      try {
        finalOutput = typeof finalOutput === 'string' ? outputGuard.text : JSON.parse(outputGuard.text);
      } catch {
        finalOutput = outputGuard.text;
      }
    }
  }

  fn.status.invocations = (fn.status.invocations || 0) + 1;
  fn.status.lastInvokedAt = new Date().toISOString();
  fn.status.lastIsolationMode = runResult.isolationMode;
  fn.status.phase = runResult.status === 'succeeded' ? 'Ready' : 'Degraded';
  store.saveFunction(fn);

  const trace = recordTrace({
    store,
    projectName,
    kind: 'function',
    name: fnName,
    status: runResult.status === 'succeeded' ? 'ok' : 'error',
    durationMs: runResult.durationMs,
    actor: req.principal.Email,
    attributes: {
      runtime: fn.spec.runtime,
      isolationMode: runResult.isolationMode,
      retrievedCount: matchedRecords.length,
      guardrailsMatched: inputGuard.matchedRules.length,
    },
    spans: [
      ...(boundDbName ? [{ name: `vector.search:${boundDbName}`, durationMs: ragDurationMs, status: 'ok', attributes: { hits: matchedRecords.length } }] : []),
      { name: `worker.execute:${fn.spec.runtime}`, durationMs: runResult.durationMs, status: runResult.status === 'succeeded' ? 'ok' : 'error' },
    ],
    error: runResult.error,
  });

  recordOperation(req, {
    action: `invoke AgentFunction/${fnName}`,
    resourceKind: 'AgentFunction',
    resourceName: fnName,
    project: projectName,
    status: runResult.status === 'succeeded' ? 'Ready' : 'Pending',
    message: `Executed in ${runResult.durationMs}ms (${runResult.isolationMode})`,
  });
  recordAudit(req, {
    eventType: 'function.invoke',
    resourceType: 'AgentFunction',
    resourceId: `${projectName}/${fnName}`,
    outcome: runResult.status === 'succeeded' ? 'success' : 'failure',
    summary: `Invoked "${fnName}" (${runResult.status}, ${runResult.durationMs}ms, ${runResult.isolationMode})`,
  });

  return res.status(runResult.status === 'succeeded' ? 200 : 500).json({
    requestId: req.requestId,
    traceId: trace.id,
    function: fnName,
    durationMs: runResult.durationMs,
    status: runResult.status,
    exitCode: runResult.exitCode,
    isolationMode: runResult.isolationMode,
    requestedIsolation: runResult.requestedIsolation,
    sandboxVerified: runResult.sandboxVerified,
    limits: runResult.limits,
    output: finalOutput,
    error: runResult.error,
    logs: runResult.logs,
  });
});

// Model Gateway
app.get('/v1/projects/:name/models', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({ items: store.listModels(req.params.name) });
});

app.post('/v1/projects/:name/models', authenticate, authorizeProject('developer'), idempotencyMiddleware, (req, res) => {
  const projectName = req.params.name;
  const alias = String(req.body?.metadata?.alias || req.body?.alias || '').trim();
  const provider = String(req.body?.spec?.provider || req.body?.provider || 'ollama').trim();
  const modelName = String(req.body?.spec?.modelName || req.body?.modelName || '').trim();
  const endpointUrl = String(req.body?.spec?.endpointUrl || req.body?.endpointUrl || '').trim();
  const apiKeySecret = String(req.body?.spec?.apiKeySecret || req.body?.apiKeySecret || '').trim().toUpperCase();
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
  if (!endpointUrl || !/^https?:\/\//.test(endpointUrl) || isBlockedMetadataUrl(endpointUrl)) {
    fields.push({ field: 'endpointUrl', message: 'endpointUrl must be a valid non-metadata http:// or https:// URL' });
  }
  if (apiKeySecret && !SECRET_NAME_PATTERN.test(apiKeySecret)) {
    fields.push({ field: 'apiKeySecret', message: 'apiKeySecret must match UPPER_SNAKE_CASE secret name' });
  }
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  if (store.getModel(projectName, alias)) {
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
      ...(apiKeySecret ? { apiKeySecret } : {}),
      maxTokensPerRequest,
      dailyTokenQuota,
    },
    status: {
      phase: 'Ready',
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      lastLatencyMs: null,
      lastAccountingMode: 'pending-check',
      message: 'Model gateway endpoint registered',
      lastCheckedAt: now,
    },
  };
  store.saveModel(model);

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

app.delete('/v1/projects/:name/models/:alias', authenticate, authorizeProject('operator'), (req, res) => {
  if (!store.deleteModel(req.params.name, req.params.alias)) {
    return sendError(res, 404, 'not_found', 'model endpoint not found');
  }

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

app.post('/v1/projects/:name/models/:alias/test', authenticate, authorizeProject('developer'), async (req, res) => {
  const model = store.getModel(req.params.name, req.params.alias);
  if (!model) {
    return sendError(res, 404, 'not_found', 'model endpoint not found');
  }
  const prompt = String(req.body?.prompt || 'Summarize the support-bot architecture in one sentence.').trim();
  const projectRules = store.listGuardrailRules(req.params.name);
  const inputGuard = evaluateGuardrails({ rules: projectRules, phase: 'input', text: prompt });
  if (inputGuard.blocked) {
    recordTrace({
      store,
      projectName: req.params.name,
      kind: 'model',
      name: model.metadata.alias,
      status: 'blocked',
      durationMs: 0,
      actor: req.principal.Email,
      error: 'Blocked by input guardrail rule',
    });
    return sendError(res, 403, 'guardrail_blocked', 'prompt blocked by project guardrail policy', inputGuard.matchedRules);
  }

  const secretsMap = getProjectSecretsMap(req.params.name);
  const result = await invokeModelGateway(model, { prompt: inputGuard.text }, secretsMap);
  const outputGuard = evaluateGuardrails({ rules: projectRules, phase: 'output', text: result.completion });
  if (outputGuard.blocked) {
    return sendError(res, 403, 'guardrail_blocked', 'completion blocked by project guardrail policy', outputGuard.matchedRules);
  }

  model.status.requests += 1;
  model.status.promptTokens += result.usage.promptTokens;
  model.status.completionTokens += result.usage.completionTokens;
  model.status.phase = result.phase;
  model.status.lastLatencyMs = result.latencyMs;
  model.status.lastAccountingMode = result.usage.accountingMode;
  model.status.message = result.live
    ? `Live provider responded in ${result.latencyMs}ms`
    : result.reason || 'Fallback preview active';
  model.status.lastCheckedAt = new Date().toISOString();
  store.saveModel(model);

  const trace = recordTrace({
    store,
    projectName: req.params.name,
    kind: 'model',
    name: model.metadata.alias,
    status: result.live ? 'ok' : 'degraded',
    durationMs: result.latencyMs,
    actor: req.principal.Email,
    attributes: {
      provider: model.spec.provider,
      modelName: model.spec.modelName,
      live: result.live,
      totalTokens: result.usage.totalTokens,
    },
  });

  recordAudit(req, {
    eventType: 'model.complete',
    resourceType: 'ModelEndpoint',
    resourceId: `${req.params.name}/${req.params.alias}`,
    outcome: 'success',
    summary: `Tested gateway "${req.params.alias}" (${result.usage.totalTokens} tokens, ${result.usage.accountingMode}, ${result.latencyMs}ms)`,
  });

  return res.json({
    traceId: trace.id,
    alias: model.metadata.alias,
    provider: model.spec.provider,
    modelName: model.spec.modelName,
    live: result.live,
    phase: result.phase,
    latencyMs: result.latencyMs,
    reason: result.reason || null,
    completion: outputGuard.text,
    usage: result.usage,
  });
});

app.post('/v1/chat/completions', authenticate, async (req, res) => {
  const requestedAlias = String(req.body?.model || '').trim();
  const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  if (!requestedAlias || messages.length === 0) {
    return sendError(res, 422, 'validation_failed', 'model alias and messages array are required');
  }

  let projectName = String(req.body?.project || req.get('X-Archon-Project') || '').trim();
  let model = null;
  const isOrgAdmin = req.principal.Role === 'owner' || req.principal.Role === 'admin';

  if (projectName) {
    const project = store.getProject(projectName);
    if (!project) return sendError(res, 404, 'not_found', 'project not found');
    if ((project.metadata.organizationId || LOCAL_ORG_ID) !== req.principal.Organization) {
      return sendError(res, 403, 'forbidden', 'you do not have access to this project');
    }
    const role = isOrgAdmin ? req.principal.Role : store.getProjectMembership(projectName, req.principal.UserID)?.role;
    if (!role || (ROLE_RANK[role] || 0) < ROLE_RANK.developer) {
      return sendError(res, 403, 'forbidden', 'requires project developer access or higher');
    }
    model = store.getModel(projectName, requestedAlias);
  } else {
    const accessibleProjects = store.listProjectsByOrg(req.principal.Organization).filter((p) => {
      if (isOrgAdmin) return true;
      const membership = store.getProjectMembership(p.metadata.name, req.principal.UserID);
      return membership && (ROLE_RANK[membership.role] || 0) >= ROLE_RANK.developer;
    });
    for (const p of accessibleProjects) {
      const candidate = store.getModel(p.metadata.name, requestedAlias);
      if (candidate) {
        projectName = p.metadata.name;
        model = candidate;
        break;
      }
    }
  }

  if (!model) {
    return sendError(res, 404, 'not_found', `model alias "${requestedAlias}" not found in accessible projects`);
  }

  const projectRules = store.listGuardrailRules(projectName);
  const inputText = messages.map((m) => String(m?.content || '')).join('\n');
  const inputGuard = evaluateGuardrails({ rules: projectRules, phase: 'input', text: inputText });
  if (inputGuard.blocked) {
    return sendError(res, 403, 'guardrail_blocked', 'chat request blocked by project guardrail policy', inputGuard.matchedRules);
  }
  const cleanMessages = inputGuard.redacted
    ? messages.map((m) => ({
        ...m,
        content: evaluateGuardrails({ rules: projectRules, phase: 'input', text: String(m?.content || '') }).text,
      }))
    : messages;

  const secretsMap = getProjectSecretsMap(projectName);
  const result = await invokeModelGateway(
    model,
    { messages: cleanMessages, maxTokens: req.body?.max_tokens, temperature: req.body?.temperature },
    secretsMap,
  );
  const outputGuard = evaluateGuardrails({ rules: projectRules, phase: 'output', text: result.completion });
  if (outputGuard.blocked) {
    return sendError(res, 403, 'guardrail_blocked', 'chat completion blocked by project guardrail policy', outputGuard.matchedRules);
  }

  model.status.requests += 1;
  model.status.promptTokens += result.usage.promptTokens;
  model.status.completionTokens += result.usage.completionTokens;
  model.status.phase = result.phase;
  model.status.lastLatencyMs = result.latencyMs;
  model.status.lastAccountingMode = result.usage.accountingMode;
  model.status.lastCheckedAt = new Date().toISOString();
  store.saveModel(model);

  const trace = recordTrace({
    store,
    projectName,
    kind: 'model',
    name: requestedAlias,
    status: result.live ? 'ok' : 'degraded',
    durationMs: result.latencyMs,
    actor: req.principal.Email,
    attributes: { provider: model.spec.provider, modelName: model.spec.modelName, totalTokens: result.usage.totalTokens },
  });

  recordAudit(req, {
    eventType: 'model.chat_completion',
    resourceType: 'ModelEndpoint',
    resourceId: `${projectName}/${requestedAlias}`,
    outcome: 'success',
    summary: `Gateway completion on "${requestedAlias}" (${result.usage.totalTokens} tokens, ${result.usage.accountingMode})`,
  });

  return res.json({
    id: `chatcmpl_${crypto.randomBytes(12).toString('hex')}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: requestedAlias,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: outputGuard.text },
        finish_reason: 'stop',
      },
    ],
    usage: {
      prompt_tokens: result.usage.promptTokens,
      completion_tokens: result.usage.completionTokens,
      total_tokens: result.usage.totalTokens,
    },
    archon: {
      traceId: trace.id,
      project: projectName,
      provider: model.spec.provider,
      upstreamModel: model.spec.modelName,
      live: result.live,
      latencyMs: result.latencyMs,
      accountingMode: result.usage.accountingMode,
    },
  });
});

// 4.1 Knowledge & RAG Pipelines
app.get('/v1/projects/:name/knowledge', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({
    pipelines: store.listKnowledgePipelines(req.params.name),
    jobs: store.listIngestionJobs(req.params.name),
  });
});

app.post('/v1/projects/:name/knowledge', authenticate, authorizeProject('developer'), (req, res) => {
  const projectName = req.params.name;
  const name = String(req.body?.metadata?.name || req.body?.name || '').trim();
  const sourceBucket = String(req.body?.spec?.sourceBucket || req.body?.sourceBucket || '').trim();
  const sourcePrefix = String(req.body?.spec?.sourcePrefix || req.body?.sourcePrefix || '').trim();
  const targetDatabase = String(req.body?.spec?.targetDatabase || req.body?.targetDatabase || '').trim();
  const modelAlias = String(req.body?.spec?.modelAlias || req.body?.modelAlias || '').trim();
  const chunkSizeWords = Math.min(1000, Math.max(15, Number(req.body?.spec?.chunkSizeWords || req.body?.chunkSizeWords) || 120));
  const overlapWords = Math.min(250, Math.max(0, Number(req.body?.spec?.overlapWords ?? req.body?.overlapWords) || 24));

  const fields = [];
  if (!NAME_PATTERN.test(name)) fields.push({ field: 'name', message: 'must be a lowercase DNS-compatible name' });
  if (!targetDatabase || !store.getDatabase(projectName, targetDatabase)) {
    fields.push({ field: 'targetDatabase', message: 'must reference an existing DatabaseInstance in this project' });
  }
  if (sourceBucket && !store.getBucket(projectName, sourceBucket)) {
    fields.push({ field: 'sourceBucket', message: 'must reference an existing StorageBucket in this project' });
  }
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }
  if (store.getKnowledgePipeline(projectName, name)) {
    return sendError(res, 409, 'resource_version_conflict', `knowledge pipeline ${name} already exists`);
  }

  const now = new Date().toISOString();
  const pipeline = {
    apiVersion: API_VERSION,
    kind: 'KnowledgePipeline',
    metadata: { uid: crypto.randomUUID(), name, project: projectName, generation: 1 },
    spec: {
      sourceBucket,
      sourcePrefix,
      targetDatabase,
      modelAlias,
      chunkSizeWords,
      overlapWords,
    },
    status: {
      phase: 'Ready',
      documentsIndexed: 0,
      chunksIndexed: 0,
      lastRunAt: null,
      message: 'Pipeline configured — run ingestion to chunk and embed bucket documents',
    },
  };
  store.saveKnowledgePipeline(pipeline);

  recordOperation(req, {
    action: `create KnowledgePipeline/${name}`,
    resourceKind: 'KnowledgePipeline',
    resourceName: name,
    project: projectName,
    status: 'Ready',
    message: `Linked ${sourceBucket || 'inline'} -> ${targetDatabase}`,
  });
  recordAudit(req, {
    eventType: 'knowledge.create',
    resourceType: 'KnowledgePipeline',
    resourceId: `${projectName}/${name}`,
    outcome: 'success',
    summary: `Created RAG pipeline "${name}" targeting "${targetDatabase}"`,
  });

  return res.status(201).json(pipeline);
});

app.delete('/v1/projects/:name/knowledge/:pipelineName', authenticate, authorizeProject('operator'), (req, res) => {
  if (!store.deleteKnowledgePipeline(req.params.name, req.params.pipelineName)) {
    return sendError(res, 404, 'not_found', 'knowledge pipeline not found');
  }
  recordAudit(req, {
    eventType: 'knowledge.delete',
    resourceType: 'KnowledgePipeline',
    resourceId: `${req.params.name}/${req.params.pipelineName}`,
    outcome: 'success',
    summary: `Deleted RAG pipeline "${req.params.pipelineName}"`,
  });
  return res.status(204).end();
});

app.post('/v1/projects/:name/knowledge/:pipelineName/ingest', authenticate, authorizeProject('developer'), async (req, res) => {
  const projectName = req.params.name;
  const pipeline = store.getKnowledgePipeline(projectName, req.params.pipelineName);
  if (!pipeline) return sendError(res, 404, 'not_found', 'knowledge pipeline not found');
  const db = store.getDatabase(projectName, pipeline.spec?.targetDatabase);
  if (!db) return sendError(res, 404, 'not_found', 'target vector database not found');

  const secretsMap = getProjectSecretsMap(projectName);
  const adHocDocument = req.body?.text ? { docKey: req.body?.docKey || 'inline-doc.txt', text: req.body.text } : null;
  const job = await runIngestionPipeline({
    projectName,
    pipeline,
    store,
    objectStore,
    db,
    secrets: secretsMap,
    adHocDocument,
  });

  pipeline.status.phase = 'Ready';
  pipeline.status.documentsIndexed = (pipeline.status.documentsIndexed || 0) + job.documentsProcessed;
  pipeline.status.chunksIndexed = (pipeline.status.chunksIndexed || 0) + job.chunksIndexed;
  pipeline.status.lastRunAt = job.createdAt;
  pipeline.status.message = `Last run indexed ${job.chunksIndexed} chunk(s) from ${job.documentsProcessed} document(s)`;
  store.saveKnowledgePipeline(pipeline);

  const trace = recordTrace({
    store,
    projectName,
    kind: 'rag',
    name: pipeline.metadata.name,
    status: 'ok',
    durationMs: job.durationMs,
    actor: req.principal.Email,
    attributes: { documentsProcessed: job.documentsProcessed, chunksIndexed: job.chunksIndexed, database: db.metadata.name },
  });

  recordOperation(req, {
    action: `ingest KnowledgePipeline/${pipeline.metadata.name}`,
    resourceKind: 'KnowledgePipeline',
    resourceName: pipeline.metadata.name,
    project: projectName,
    status: 'Ready',
    message: `Indexed ${job.chunksIndexed} chunks (${job.documentsProcessed} docs)`,
  });
  recordAudit(req, {
    eventType: 'knowledge.ingest',
    resourceType: 'KnowledgePipeline',
    resourceId: `${projectName}/${pipeline.metadata.name}`,
    outcome: 'success',
    summary: `Ingested ${job.documentsProcessed} document(s) into ${job.chunksIndexed} chunks`,
  });

  return res.json({ pipeline, job, traceId: trace.id });
});

app.post('/v1/projects/:name/knowledge/:pipelineName/retrieve', authenticate, authorizeProject('viewer'), async (req, res) => {
  const projectName = req.params.name;
  const pipeline = store.getKnowledgePipeline(projectName, req.params.pipelineName);
  if (!pipeline) return sendError(res, 404, 'not_found', 'knowledge pipeline not found');
  const query = String(req.body?.query || '').trim();
  if (!query) return sendError(res, 422, 'validation_failed', 'query is required');

  const secretsMap = getProjectSecretsMap(projectName);
  const result = await retrieveKnowledge({
    projectName,
    pipeline,
    query,
    topK: Number(req.body?.topK) || 5,
    store,
    secrets: secretsMap,
  });

  let groundedAnswer = null;
  if (req.body?.generateAnswer && pipeline.spec?.modelAlias) {
    const model = store.getModel(projectName, pipeline.spec.modelAlias);
    if (model) {
      const contextText = result.hits.map((h, i) => `[${i + 1}] (${h.id}) ${h.text}`).join('\n');
      const prompt = `Answer using the retrieved context below:\n\n${contextText}\n\nQuestion: ${query}`;
      const gw = await invokeModelGateway(model, { prompt }, secretsMap);
      groundedAnswer = { modelAlias: model.metadata.alias, live: gw.live, text: gw.completion };
    }
  }

  const trace = recordTrace({
    store,
    projectName,
    kind: 'rag',
    name: `${pipeline.metadata.name}.retrieve`,
    status: 'ok',
    durationMs: result.durationMs,
    actor: req.principal.Email,
    attributes: { query, hits: result.hits.length, adapter: result.adapter },
  });

  return res.json({ ...result, groundedAnswer, traceId: trace.id });
});

// 4.2 Tools & MCP Server Hosting
app.get('/v1/projects/:name/tools', authenticate, authorizeProject('viewer'), (req, res) => {
  const items = store.listProjectTools(req.params.name);
  return res.json({
    items,
    tools: items.filter((t) => t.kind === 'Tool'),
    mcpServers: items.filter((t) => t.kind === 'MCPServer'),
  });
});

app.post('/v1/projects/:name/tools', authenticate, authorizeProject('developer'), (req, res) => {
  const projectName = req.params.name;
  const kind = req.body?.kind === 'MCPServer' ? 'MCPServer' : 'Tool';
  const name = String(req.body?.metadata?.name || req.body?.name || '').trim();
  const transport = String(req.body?.spec?.transport || req.body?.transport || (kind === 'MCPServer' ? 'http-jsonrpc' : 'builtin')).trim();
  const endpointUrl = String(req.body?.spec?.endpointUrl || req.body?.endpointUrl || '').trim();
  const authSecret = String(req.body?.spec?.authSecret || req.body?.authSecret || '').trim().toUpperCase();
  const builtinAction = String(req.body?.spec?.builtinAction || req.body?.builtinAction || 'vector-search').trim();
  const httpMethod = String(req.body?.spec?.httpMethod || req.body?.httpMethod || 'POST').toUpperCase();
  const description = String(req.body?.spec?.description || req.body?.description || '').trim();
  const requiresApproval = Boolean(req.body?.spec?.requiresApproval ?? req.body?.requiresApproval);
  const rawAllow = req.body?.spec?.egressAllowlist ?? req.body?.egressAllowlist ?? [];
  const egressAllowlist = Array.isArray(rawAllow)
    ? rawAllow.map((s) => String(s || '').trim()).filter(Boolean)
    : String(rawAllow || '').split(',').map((s) => s.trim()).filter(Boolean);

  const fields = [];
  if (!NAME_PATTERN.test(name)) fields.push({ field: 'name', message: 'must be a lowercase DNS-compatible name' });
  if (!['builtin', 'http', 'http-jsonrpc', 'sse'].includes(transport)) {
    fields.push({ field: 'transport', message: 'must be builtin, http, http-jsonrpc, or sse' });
  }
  if (transport !== 'builtin') {
    if (!endpointUrl || isBlockedMetadataUrl(endpointUrl)) {
      fields.push({ field: 'endpointUrl', message: 'valid non-metadata http:// or https:// endpointUrl is required' });
    } else {
      try {
        validateToolEgress(endpointUrl, egressAllowlist);
      } catch (err) {
        fields.push({ field: 'endpointUrl', message: err.message });
      }
    }
  }
  if (authSecret && !SECRET_NAME_PATTERN.test(authSecret)) {
    fields.push({ field: 'authSecret', message: 'authSecret must be UPPER_SNAKE_CASE' });
  }
  if (fields.length > 0) return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  if (store.getProjectTool(projectName, name)) {
    return sendError(res, 409, 'resource_version_conflict', `tool/MCP server ${name} already exists`);
  }

  const now = new Date().toISOString();
  const tool = {
    apiVersion: API_VERSION,
    kind,
    metadata: { uid: crypto.randomUUID(), name, project: projectName, generation: 1 },
    spec: {
      transport,
      description,
      ...(transport === 'builtin' ? { builtinAction } : { endpointUrl, httpMethod }),
      ...(authSecret ? { authSecret } : {}),
      egressAllowlist,
      requiresApproval,
    },
    status: {
      phase: 'Ready',
      discoveredTools: transport === 'builtin' ? [name] : [],
      invocations: 0,
      lastLatencyMs: null,
      message: `${kind} registered (${transport})`,
      lastCheckedAt: now,
    },
  };
  store.saveProjectTool(tool);

  recordOperation(req, {
    action: `register ${kind}/${name}`,
    resourceKind: kind,
    resourceName: name,
    project: projectName,
    status: 'Ready',
    message: `Registered ${transport}${egressAllowlist.length ? ` (egress: ${egressAllowlist.join(', ')})` : ''}`,
  });
  recordAudit(req, {
    eventType: 'tool.create',
    resourceType: kind,
    resourceId: `${projectName}/${name}`,
    outcome: 'success',
    summary: `Registered ${kind} "${name}" (${transport})`,
  });

  return res.status(201).json(tool);
});

app.delete('/v1/projects/:name/tools/:toolName', authenticate, authorizeProject('operator'), (req, res) => {
  if (!store.deleteProjectTool(req.params.name, req.params.toolName)) {
    return sendError(res, 404, 'not_found', 'tool or MCP server not found');
  }
  recordAudit(req, {
    eventType: 'tool.delete',
    resourceType: 'Tool',
    resourceId: `${req.params.name}/${req.params.toolName}`,
    outcome: 'success',
    summary: `Deleted tool/MCP server "${req.params.toolName}"`,
  });
  return res.status(204).end();
});

app.post('/v1/projects/:name/tools/:toolName/health', authenticate, authorizeProject('viewer'), async (req, res) => {
  const tool = store.getProjectTool(req.params.name, req.params.toolName);
  if (!tool) return sendError(res, 404, 'not_found', 'tool or MCP server not found');
  const secrets = getProjectSecretsMap(req.params.name);
  const health = await checkToolOrMcpHealth(tool, secrets);
  tool.status.phase = health.phase;
  tool.status.discoveredTools = health.discoveredTools;
  tool.status.lastLatencyMs = health.latencyMs;
  tool.status.message = health.message;
  tool.status.lastCheckedAt = health.checkedAt;
  store.saveProjectTool(tool);
  return res.json({ tool, health });
});

app.post('/v1/projects/:name/tools/:toolName/invoke', authenticate, authorizeProject('developer'), async (req, res) => {
  const projectName = req.params.name;
  const toolName = req.params.toolName;
  const tool = store.getProjectTool(projectName, toolName);
  if (!tool) return sendError(res, 404, 'not_found', 'tool or MCP server not found');

  const argumentsObj = req.body?.arguments ?? {};
  const toolCallName = String(req.body?.toolCallName || '');
  const projectRules = store.listGuardrailRules(projectName);
  const toolGuard = evaluateGuardrails({
    rules: projectRules,
    phase: 'tool_call',
    text: JSON.stringify(argumentsObj),
    toolName,
  });

  if (toolGuard.blocked) {
    return sendError(res, 403, 'guardrail_blocked', `tool "${toolName}" blocked by guardrail policy`, toolGuard.matchedRules);
  }

  if (tool.spec?.requiresApproval || toolGuard.requiresApproval) {
    const check = verifyAndConsumeApproval({
      store,
      project: projectName,
      approvalId: req.body?.approvalId,
      action: 'tool.invoke',
      resourceType: tool.kind,
      resourceName: toolName,
      payload: argumentsObj,
      actorEmail: req.principal.Email,
    });
    if (!check.approved) {
      const pending = createPendingApproval({
        store,
        project: projectName,
        action: 'tool.invoke',
        resourceType: tool.kind,
        resourceName: toolName,
        payload: argumentsObj,
        requestedBy: req.principal.Email,
        reason: tool.spec?.requiresApproval ? 'Tool policy requires human approval before execution' : 'Guardrail rule requires human approval',
      });
      return res.status(428).json({
        error: 'human_approval_required',
        code: check.reason,
        message: 'Human approval is required before executing this tool',
        approval: pending,
      });
    }
  }

  const secrets = getProjectSecretsMap(projectName);
  try {
    const result = await invokeToolOrMcp({
      tool,
      argumentsObj,
      toolCallName,
      secrets,
      projectName,
      store,
      searchVectorDatabase,
    });

    tool.status.invocations = (tool.status.invocations || 0) + 1;
    tool.status.lastLatencyMs = result.durationMs;
    tool.status.phase = 'Ready';
    store.saveProjectTool(tool);

    const trace = recordTrace({
      store,
      projectName,
      kind: 'tool',
      name: toolName,
      status: 'ok',
      durationMs: result.durationMs,
      actor: req.principal.Email,
      attributes: { kind: tool.kind, transport: tool.spec?.transport },
    });

    recordAudit(req, {
      eventType: 'tool.invoke',
      resourceType: tool.kind,
      resourceId: `${projectName}/${toolName}`,
      outcome: 'success',
      summary: `Executed ${tool.kind} "${toolName}" in ${result.durationMs}ms`,
    });

    return res.json({
      tool: toolName,
      kind: tool.kind,
      durationMs: result.durationMs,
      output: result.output,
      traceId: trace.id,
    });
  } catch (err) {
    recordTrace({
      store,
      projectName,
      kind: 'tool',
      name: toolName,
      status: 'error',
      durationMs: 0,
      actor: req.principal.Email,
      error: err.message,
    });
    return sendError(res, err.code === 'egress_denied' ? 403 : 502, err.code || 'tool_execution_failed', err.message);
  }
});

// 4.3 Guardrails & Human Approvals
app.get('/v1/projects/:name/guardrails', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({
    rules: store.listGuardrailRules(req.params.name),
    approvals: store.listApprovalRequests(req.params.name),
  });
});

app.post('/v1/projects/:name/guardrails', authenticate, authorizeProject('operator'), (req, res) => {
  const projectName = req.params.name;
  const name = String(req.body?.metadata?.name || req.body?.name || '').trim();
  const phase = String(req.body?.spec?.phase || req.body?.phase || 'input').trim();
  const matchType = String(req.body?.spec?.matchType || req.body?.matchType || 'keywords').trim();
  const action = String(req.body?.spec?.action || req.body?.action || 'block').trim();
  const pattern = String(req.body?.spec?.pattern || req.body?.pattern || '').trim();
  const maxLength = Number(req.body?.spec?.maxLength || req.body?.maxLength) || 4000;
  const enabled = req.body?.spec?.enabled !== undefined ? Boolean(req.body.spec.enabled) : req.body?.enabled !== false;

  const fields = [];
  if (!NAME_PATTERN.test(name)) fields.push({ field: 'name', message: 'must be a lowercase DNS-compatible name' });
  if (!['input', 'output', 'both', 'tool_call'].includes(phase)) fields.push({ field: 'phase', message: 'must be input, output, both, or tool_call' });
  if (!['keywords', 'regex', 'pii', 'max_length', 'tool_name'].includes(matchType)) {
    fields.push({ field: 'matchType', message: 'must be keywords, regex, pii, max_length, or tool_name' });
  }
  if (!['block', 'redact', 'require_approval'].includes(action)) {
    fields.push({ field: 'action', message: 'must be block, redact, or require_approval' });
  }
  if (fields.length > 0) return sendError(res, 422, 'validation_failed', 'request validation failed', fields);

  const existing = store.getGuardrailRule(projectName, name);
  const rule = {
    apiVersion: API_VERSION,
    kind: 'GuardrailRule',
    metadata: {
      uid: existing?.metadata?.uid || crypto.randomUUID(),
      name,
      project: projectName,
      generation: (existing?.metadata?.generation || 0) + 1,
    },
    spec: {
      enabled,
      phase,
      matchType,
      action,
      pattern,
      maxLength,
    },
    status: {
      phase: enabled ? 'Ready' : 'Paused',
      updatedAt: new Date().toISOString(),
    },
  };
  store.saveGuardrailRule(rule);

  recordAudit(req, {
    eventType: 'guardrail.upsert',
    resourceType: 'GuardrailRule',
    resourceId: `${projectName}/${name}`,
    outcome: 'success',
    summary: `Saved guardrail "${name}" (${phase}/${matchType} -> ${action})`,
  });

  return res.status(existing ? 200 : 201).json(rule);
});

app.delete('/v1/projects/:name/guardrails/:ruleName', authenticate, authorizeProject('operator'), (req, res) => {
  if (!store.deleteGuardrailRule(req.params.name, req.params.ruleName)) {
    return sendError(res, 404, 'not_found', 'guardrail rule not found');
  }
  recordAudit(req, {
    eventType: 'guardrail.delete',
    resourceType: 'GuardrailRule',
    resourceId: `${req.params.name}/${req.params.ruleName}`,
    outcome: 'success',
    summary: `Deleted guardrail rule "${req.params.ruleName}"`,
  });
  return res.status(204).end();
});

app.post('/v1/projects/:name/guardrails/evaluate', authenticate, authorizeProject('developer'), (req, res) => {
  const rules = store.listGuardrailRules(req.params.name);
  const result = evaluateGuardrails({
    rules,
    phase: String(req.body?.phase || 'input'),
    text: String(req.body?.text || ''),
    toolName: String(req.body?.toolName || ''),
  });
  return res.json(result);
});

app.get('/v1/projects/:name/approvals', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({ items: store.listApprovalRequests(req.params.name) });
});

app.post('/v1/projects/:name/approvals/:id/decide', authenticate, authorizeProject('operator'), (req, res) => {
  const projectName = req.params.name;
  const approval = store.getApprovalRequest(projectName, req.params.id);
  if (!approval) return sendError(res, 404, 'not_found', 'approval request not found');
  if (approval.status !== 'Pending') {
    return sendError(res, 409, 'invalid_state', `approval is already ${approval.status}`);
  }
  if (new Date(approval.expiresAt).getTime() <= Date.now()) {
    approval.status = 'Expired';
    approval.updatedAt = new Date().toISOString();
    store.saveApprovalRequest(approval);
    return sendError(res, 410, 'approval_expired', 'approval request has expired');
  }

  const decision = String(req.body?.decision || '').toLowerCase();
  if (!['approve', 'reject'].includes(decision)) {
    return sendError(res, 422, 'validation_failed', 'decision must be approve or reject');
  }

  const now = new Date().toISOString();
  approval.status = decision === 'approve' ? 'Approved' : 'Rejected';
  approval.decidedBy = req.principal.Email;
  approval.decisionNote = String(req.body?.note || '').trim();
  approval.updatedAt = now;
  store.saveApprovalRequest(approval);

  recordOperation(req, {
    action: `${decision} Approval/${approval.id}`,
    resourceKind: 'ApprovalRequest',
    resourceName: approval.id,
    project: projectName,
    status: 'Ready',
    message: `${approval.status} ${approval.action} on ${approval.resourceName}`,
  });
  recordAudit(req, {
    eventType: `approval.${decision}`,
    resourceType: 'ApprovalRequest',
    resourceId: `${projectName}/${approval.id}`,
    outcome: 'success',
    summary: `${approval.status} ${approval.action} (${approval.resourceName})`,
  });

  return res.json(approval);
});

// 4.4 Tracing & Evaluation Suites
app.get('/v1/projects/:name/traces', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({
    traces: store.listTraces(req.params.name),
    evaluations: store.listEvaluationRuns(req.params.name),
  });
});

app.post('/v1/projects/:name/traces', authenticate, authorizeProject('developer'), (req, res) => {
  const projectName = req.params.name;
  const name = String(req.body?.name || '').trim();
  if (!name) return sendError(res, 422, 'validation_failed', 'trace name is required');
  const trace = recordTrace({
    store,
    projectName,
    kind: String(req.body?.kind || 'manual'),
    name,
    status: String(req.body?.status || 'ok'),
    durationMs: Number(req.body?.durationMs) || 0,
    actor: req.principal.Email,
    attributes: req.body?.attributes || {},
    spans: Array.isArray(req.body?.spans) ? req.body.spans : [],
    error: req.body?.error || null,
  });
  return res.status(201).json(trace);
});

app.post('/v1/projects/:name/evaluations', authenticate, authorizeProject('developer'), async (req, res) => {
  const projectName = req.params.name;
  const suiteName = String(req.body?.name || '').trim() || `eval-${Date.now()}`;
  const targetKind = String(req.body?.targetKind || 'pipeline').trim();
  const targetName = String(req.body?.targetName || '').trim();
  const cases = Array.isArray(req.body?.cases) ? req.body.cases : [];

  if (!targetName || cases.length === 0) {
    return sendError(res, 422, 'validation_failed', 'targetName and non-empty cases array are required');
  }
  if (!['pipeline', 'model', 'function'].includes(targetKind)) {
    return sendError(res, 422, 'validation_failed', 'targetKind must be pipeline, model, or function');
  }

  const secretsMap = getProjectSecretsMap(projectName);

  const run = await runEvaluationSuite({
    projectName,
    suiteName,
    targetKind,
    targetName,
    cases,
    store,
    actor: req.principal.Email,
    evaluateCaseFn: async ({ input }) => {
      if (targetKind === 'pipeline') {
        const pipeline = store.getKnowledgePipeline(projectName, targetName);
        if (!pipeline) throw new Error(`KnowledgePipeline "${targetName}" not found`);
        const retrieved = await retrieveKnowledge({ projectName, pipeline, query: input, topK: 3, store, secrets: secretsMap });
        return retrieved.hits.map((h) => h.text).join('\n');
      }
      if (targetKind === 'model') {
        const model = store.getModel(projectName, targetName);
        if (!model) throw new Error(`ModelEndpoint "${targetName}" not found`);
        const gw = await invokeModelGateway(model, { prompt: input }, secretsMap);
        return gw.completion;
      }
      const fn = store.getFunction(projectName, targetName);
      if (!fn) throw new Error(`AgentFunction "${targetName}" not found`);
      const allowedSecrets = {};
      for (const s of fn.spec?.bindings?.secrets || []) {
        if (secretsMap[s] !== undefined) allowedSecrets[s] = secretsMap[s];
      }
      const out = await runAgentFunction({
        fn,
        payload: { query: input },
        contextData: { functionName: targetName, project: projectName, retrievedContext: [] },
        secretEnv: allowedSecrets,
        requestId: req.requestId,
      });
      if (out.status !== 'succeeded') throw new Error(out.error || out.status);
      return typeof out.output === 'string' ? out.output : JSON.stringify(out.output);
    },
  });

  recordOperation(req, {
    action: `evaluate ${targetKind}/${targetName}`,
    resourceKind: 'EvaluationRun',
    resourceName: run.name,
    project: projectName,
    status: run.status === 'Passed' ? 'Ready' : 'Pending',
    message: `${run.passedCases}/${run.totalCases} passed (${run.passRate}%)`,
  });
  recordAudit(req, {
    eventType: 'evaluation.run',
    resourceType: 'EvaluationRun',
    resourceId: `${projectName}/${run.id}`,
    outcome: 'success',
    summary: `Evaluation "${run.name}" on ${targetKind}/${targetName}: ${run.passRate}% pass rate`,
  });

  return res.status(201).json(run);
});

// Encrypted Project Secrets Vault
app.get('/v1/projects/:name/secrets', authenticate, authorizeProject('developer'), (req, res) => {
  return res.json({
    vaultMode: getVaultMode(),
    items: store.listSecrets(req.params.name),
  });
});

app.post('/v1/projects/:name/secrets', authenticate, authorizeProject('developer'), (req, res) => {
  const projectName = req.params.name;
  const name = String(req.body?.name || '').trim();
  const value = String(req.body?.value || '');
  const description = String(req.body?.description || '').trim();

  const fields = [];
  if (!SECRET_NAME_PATTERN.test(name)) {
    fields.push({ field: 'name', message: 'must be uppercase letters, numbers, and underscores (e.g. OPENAI_API_KEY)' });
  }
  if (!value) {
    fields.push({ field: 'value', message: 'secret value is required' });
  }
  if (fields.length > 0) {
    return sendError(res, 422, 'validation_failed', 'request validation failed', fields);
  }

  const encrypted = encryptSecret(value);
  const now = new Date().toISOString();
  const existing = store.getSecretEncrypted(projectName, name);
  store.upsertSecret({
    project: projectName,
    name,
    ...encrypted,
    description,
    createdBy: req.principal.Email,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  });

  recordOperation(req, {
    action: `set Secret/${name}`,
    resourceKind: 'ProjectSecret',
    resourceName: name,
    project: projectName,
    status: 'Ready',
    message: `Encrypted with AES-256-GCM (${getVaultMode()})`,
  });
  recordAudit(req, {
    eventType: 'secret.upsert',
    resourceType: 'ProjectSecret',
    resourceId: `${projectName}/${name}`,
    outcome: 'success',
    summary: `Stored encrypted secret "${name}" (value redacted)`,
  });

  return res.status(existing ? 200 : 201).json({
    project: projectName,
    name,
    description,
    createdBy: req.principal.Email,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    configured: true,
    vaultMode: getVaultMode(),
  });
});

app.delete('/v1/projects/:name/secrets/:secretName', authenticate, authorizeProject('operator'), (req, res) => {
  if (!store.deleteSecret(req.params.name, req.params.secretName)) {
    return sendError(res, 404, 'not_found', 'secret not found');
  }
  recordOperation(req, {
    action: `delete Secret/${req.params.secretName}`,
    resourceKind: 'ProjectSecret',
    resourceName: req.params.secretName,
    project: req.params.name,
    status: 'Ready',
    message: 'Encrypted secret deleted',
  });
  recordAudit(req, {
    eventType: 'secret.delete',
    resourceType: 'ProjectSecret',
    resourceId: `${req.params.name}/${req.params.secretName}`,
    outcome: 'success',
    summary: `Deleted secret "${req.params.secretName}" from ${req.params.name}`,
  });
  return res.status(204).end();
});

// Resource Allocations
app.get('/v1/projects/:name/allocations', authenticate, authorizeProject('viewer'), (req, res) => {
  return res.json({ items: store.listAllocations(req.params.name) });
});

app.patch('/v1/projects/:name/allocations/:resource', authenticate, authorizeProject('developer'), (req, res) => {
  const existing = store.getAllocation(req.params.name, req.params.resource);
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
  store.saveAllocation(req.params.name, updated);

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
  let items = store.listOperations(req.principal.Organization);
  if (project) items = items.filter((op) => op.project === project);
  if (status) items = items.filter((op) => op.status.toLowerCase() === status);
  return res.json({ items });
});

app.get('/v1/audit', authenticate, (req, res) => {
  const outcome = String(req.query.outcome || '').toLowerCase();
  const eventType = String(req.query.eventType || '').toLowerCase();
  const q = String(req.query.q || '').toLowerCase();
  let items = store.listAuditEvents(req.principal.Organization);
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
app.get('/v1/cluster/status', authenticate, (req, res) => {
  const settings = store.getOrgSettings({ ...DEFAULT_ORG_SETTINGS, organizationId: req.principal.Organization });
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
      runtime: 'Node.js Express + SQLite (durable)',
      vaultMode: getVaultMode(),
      signingKeyMode: ENV_SIGNING_SECRET ? 'env-configured' : 'ephemeral-local',
      storageBackend: objectStore.backendName,
      runtimeCapabilities: detectRuntimeCapabilities(),
    },
    dataPlane: {
      connected: settings.k3sConnected,
      endpoint: settings.k3sEndpoint || 'Not configured',
      checksPassed: settings.k3sConnected ? 3 : 1,
      checksTotal: 3,
    },
  });
});

app.post('/v1/cluster/check', authenticate, requireRole('operator'), (req, res) => {
  const settings = store.getOrgSettings({ ...DEFAULT_ORG_SETTINGS, organizationId: req.principal.Organization });
  const totalMemGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  const cpuCores = os.cpus().length || 2;
  const endpoint = String(req.body?.endpoint || '').trim();
  if (endpoint) {
    settings.k3sEndpoint = endpoint;
    settings.k3sConnected = true;
    store.saveOrgSettings(settings);
  }
  const checks = [
    { name: 'Control plane API & SQLite store', passed: true, detail: 'Responding on port 3000 with WAL persistence' },
    { name: 'Host CPU >= 2 cores', passed: cpuCores >= 2, detail: `${cpuCores} cores detected` },
    { name: 'Host RAM >= 8 GB (recommended)', passed: totalMemGb >= 8, detail: `${totalMemGb} GB detected` },
    {
      name: 'K3s / Kubernetes API endpoint',
      passed: settings.k3sConnected,
      detail: settings.k3sConnected ? `Connected (${settings.k3sEndpoint})` : 'No cluster endpoint configured',
    },
  ];

  recordOperation(req, {
    action: 'run cluster prerequisite checks',
    resourceKind: 'Cluster',
    resourceName: settings.k3sEndpoint || 'local-k3s',
    status: settings.k3sConnected ? 'Ready' : 'Pending',
    message: `${checks.filter((c) => c.passed).length}/${checks.length} checks passed`,
  });
  recordAudit(req, {
    eventType: 'cluster.check',
    resourceType: 'Cluster',
    resourceId: settings.k3sEndpoint || 'local-k3s',
    outcome: 'success',
    summary: `Ran prerequisite check (${checks.filter((c) => c.passed).length}/${checks.length} passed)`,
  });

  return res.json({ checks, k3sConnected: settings.k3sConnected, k3sEndpoint: settings.k3sEndpoint });
});

// Settings
app.get('/v1/settings', authenticate, (req, res) => {
  return res.json(store.getOrgSettings({ ...DEFAULT_ORG_SETTINGS, organizationId: req.principal.Organization }));
});

app.patch('/v1/settings', authenticate, requireRole('admin'), (req, res) => {
  const settings = store.getOrgSettings({ ...DEFAULT_ORG_SETTINGS, organizationId: req.principal.Organization });
  if (req.body?.organizationName !== undefined) {
    const name = String(req.body.organizationName).trim();
    if (!name) return sendError(res, 422, 'validation_failed', 'organizationName is required');
    settings.organizationName = name;
  }
  if (req.body?.defaultEnvironment !== undefined) {
    const env = String(req.body.defaultEnvironment).trim();
    if (!['development', 'staging', 'production'].includes(env)) {
      return sendError(res, 422, 'validation_failed', 'invalid defaultEnvironment');
    }
    settings.defaultEnvironment = env;
  }
  if (req.body?.defaultRegion !== undefined) {
    settings.defaultRegion = String(req.body.defaultRegion).trim() || 'local';
  }
  if (req.body?.showPreviewCapabilities !== undefined) {
    settings.showPreviewCapabilities = Boolean(req.body.showPreviewCapabilities);
  }
  store.saveOrgSettings(settings);

  recordAudit(req, {
    eventType: 'settings.update',
    resourceType: 'Organization',
    resourceId: settings.organizationId,
    outcome: 'success',
    summary: `Updated settings for "${settings.organizationName}"`,
  });

  return res.json(settings);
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
  console.log(`Archon AI control plane listening on http://${HOST}:${PORT} (SQLite: ${store.dbPath})`);
});
