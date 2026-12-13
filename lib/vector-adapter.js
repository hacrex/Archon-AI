import crypto from 'node:crypto';
import net from 'node:net';
import { assertSafeOutboundUrl } from './net-guard.js';

const EMBED_DIMS = 32;

export function embedText(text, dims = EMBED_DIMS) {
  const vec = new Array(dims).fill(0);
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    vec[0] = 1;
    return vec;
  }

  for (const tok of tokens) {
    const digest = crypto.createHash('sha256').update(tok).digest();
    const idxA = digest[0] % dims;
    const idxB = digest[1] % dims;
    const signA = digest[2] & 1 ? 1 : -1;
    const signB = digest[3] & 1 ? 1 : -1;
    vec[idxA] += signA * (1 + (digest[4] / 255) * 0.5);
    vec[idxB] += signB * 0.6;
  }

  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(4)));
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || !b.length) return 0;
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom ? Number((dot / denom).toFixed(4)) : 0;
}

function getCollectionName(projectName, dbName) {
  return `archon_${projectName}_${dbName}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function resolveDatabaseTarget(db) {
  const engine = db.spec?.engine || 'qdrant';
  const configured = String(db.spec?.endpointUrl || '').trim();
  if (configured) return configured;
  if (engine === 'qdrant') return String(process.env.ARCHON_QDRANT_URL || '').trim();
  if (engine === 'pgvector') return String(process.env.ARCHON_PGVECTOR_URL || process.env.ARCHON_DB_URL || '').trim();
  return '';
}

function probeTcp(host, port, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('TCP connection timeout'));
    }, timeoutMs);
    socket.on('connect', () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function qdrantHeaders(secrets = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (secrets.QDRANT_API_KEY) {
    headers['api-key'] = secrets.QDRANT_API_KEY;
  }
  return headers;
}

export async function provisionDatabaseAdapter(projectName, db, secrets = {}) {
  const target = resolveDatabaseTarget(db);
  const engine = db.spec?.engine || 'qdrant';
  if (!target) {
    return {
      phase: 'Ready',
      adapter: 'sqlite-vector',
      message: `${engine} vector index ready (SQLite cosine index — configure ARCHON_QDRANT_URL or ARCHON_PGVECTOR_URL for remote engine)`,
    };
  }

  if (engine === 'qdrant') {
    let parsed;
    try {
      parsed = assertSafeOutboundUrl(target);
    } catch (err) {
      return { phase: 'Failed', adapter: 'qdrant', message: err.message };
    }
    const baseUrl = parsed.toString().replace(/\/+$/, '');
    const collection = getCollectionName(projectName, db.metadata.name);
    try {
      const res = await fetch(`${baseUrl}/collections/${encodeURIComponent(collection)}`, {
        method: 'PUT',
        headers: qdrantHeaders(secrets),
        body: JSON.stringify({ vectors: { size: EMBED_DIMS, distance: 'Cosine' } }),
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        return {
          phase: 'Degraded',
          adapter: 'qdrant',
          message: `Qdrant responded HTTP ${res.status}; falling back to SQLite vector index`,
        };
      }
      return {
        phase: 'Ready',
        adapter: 'qdrant',
        message: `Qdrant collection "${collection}" ready at ${parsed.origin}`,
      };
    } catch (err) {
      return {
        phase: 'Degraded',
        adapter: 'qdrant',
        message: `Qdrant unreachable (${err.message}); SQLite vector index active`,
      };
    }
  }

  if (engine === 'pgvector') {
    try {
      const parsed = new URL(target);
      const port = Number(parsed.port) || 5432;
      await probeTcp(parsed.hostname, port, 3000);
      return {
        phase: 'Ready',
        adapter: 'pgvector',
        message: `PostgreSQL/pgvector reachable on ${parsed.hostname}:${port}`,
      };
    } catch (err) {
      return {
        phase: 'Degraded',
        adapter: 'pgvector',
        message: `pgvector target unreachable (${err.message}); SQLite vector index active`,
      };
    }
  }

  return {
    phase: 'Ready',
    adapter: 'sqlite-vector',
    message: `${engine} index active`,
  };
}

export async function checkDatabaseHealth(projectName, db, secrets = {}) {
  const started = Date.now();
  const target = resolveDatabaseTarget(db);
  const engine = db.spec?.engine || 'qdrant';
  if (!target) {
    return {
      phase: 'Ready',
      adapter: 'sqlite-vector',
      latencyMs: Date.now() - started,
      message: `${engine} index healthy (SQLite local vector store)`,
      checkedAt: new Date().toISOString(),
    };
  }

  if (engine === 'qdrant') {
    let parsed;
    try {
      parsed = assertSafeOutboundUrl(target);
    } catch (err) {
      return {
        phase: 'Failed',
        adapter: 'qdrant',
        latencyMs: Date.now() - started,
        message: err.message,
        checkedAt: new Date().toISOString(),
      };
    }
    const baseUrl = parsed.toString().replace(/\/+$/, '');
    const collection = getCollectionName(projectName, db.metadata.name);
    try {
      const res = await fetch(`${baseUrl}/collections/${encodeURIComponent(collection)}`, {
        headers: qdrantHeaders(secrets),
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
      });
      return {
        phase: res.ok ? 'Ready' : 'Degraded',
        adapter: 'qdrant',
        latencyMs: Date.now() - started,
        message: res.ok
          ? `Qdrant collection "${collection}" healthy`
          : `Qdrant returned HTTP ${res.status}`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        phase: 'Degraded',
        adapter: 'qdrant',
        latencyMs: Date.now() - started,
        message: `Qdrant health poll failed: ${err.message}`,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  if (engine === 'pgvector') {
    try {
      const parsed = new URL(target);
      const port = Number(parsed.port) || 5432;
      await probeTcp(parsed.hostname, port, 3000);
      return {
        phase: 'Ready',
        adapter: 'pgvector',
        latencyMs: Date.now() - started,
        message: `pgvector TCP check succeeded (${parsed.hostname}:${port})`,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        phase: 'Degraded',
        adapter: 'pgvector',
        latencyMs: Date.now() - started,
        message: `pgvector unreachable: ${err.message}`,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  return {
    phase: 'Ready',
    adapter: 'sqlite-vector',
    latencyMs: Date.now() - started,
    message: 'Local index healthy',
    checkedAt: new Date().toISOString(),
  };
}

export async function syncRecordToRemoteVector(projectName, db, record, secrets = {}) {
  const target = resolveDatabaseTarget(db);
  if (!target || db.spec?.engine !== 'qdrant') {
    return { synced: false, adapter: 'sqlite-vector' };
  }
  try {
    const parsed = assertSafeOutboundUrl(target);
    const baseUrl = parsed.toString().replace(/\/+$/, '');
    const collection = getCollectionName(projectName, db.metadata.name);
    const pointId = crypto.createHash('md5').update(String(record.id)).digest('hex');
    const res = await fetch(`${baseUrl}/collections/${encodeURIComponent(collection)}/points?wait=true`, {
      method: 'PUT',
      headers: qdrantHeaders(secrets),
      body: JSON.stringify({
        points: [
          {
            id: pointId,
            vector: record.vectorPreview,
            payload: { recordId: record.id, text: record.text, metadata: record.metadata || {} },
          },
        ],
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    return { synced: res.ok, adapter: 'qdrant', status: res.status };
  } catch (err) {
    return { synced: false, adapter: 'qdrant', error: err.message };
  }
}

export async function searchVectorDatabase(projectName, db, records, { query, topK = 5 }, secrets = {}) {
  const queryVec = embedText(query, EMBED_DIMS);
  const limit = Math.min(50, Math.max(1, Number(topK) || 5));
  const target = resolveDatabaseTarget(db);

  if (target && db.spec?.engine === 'qdrant') {
    try {
      const parsed = assertSafeOutboundUrl(target);
      const baseUrl = parsed.toString().replace(/\/+$/, '');
      const collection = getCollectionName(projectName, db.metadata.name);
      const res = await fetch(`${baseUrl}/collections/${encodeURIComponent(collection)}/points/search`, {
        method: 'POST',
        headers: qdrantHeaders(secrets),
        body: JSON.stringify({ vector: queryVec, limit, with_payload: true }),
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const body = await res.json();
        const items = (body.result || []).map((hit) => ({
          id: hit.payload?.recordId || String(hit.id),
          score: Number((hit.score || 0).toFixed(4)),
          text: hit.payload?.text || '',
          metadata: hit.payload?.metadata || {},
          adapter: 'qdrant',
        }));
        return { adapter: 'qdrant', items };
      }
    } catch {
      // fall through cleanly to SQLite cosine search
    }
  }

  const queryLower = String(query || '').toLowerCase();
  const scored = records.map((r) => {
    const recVec = Array.isArray(r.vectorPreview) && r.vectorPreview.length === EMBED_DIMS
      ? r.vectorPreview
      : embedText(r.text, EMBED_DIMS);
    let score = cosineSimilarity(queryVec, recVec);
    if (queryLower && r.text.toLowerCase().includes(queryLower)) {
      score = Math.min(1, Number((score + 0.25).toFixed(4)));
    }
    return {
      id: r.id,
      score,
      text: r.text,
      metadata: r.metadata || {},
      dimensions: r.dimensions || 1536,
      adapter: 'sqlite-vector',
    };
  });
  scored.sort((a, b) => b.score - a.score);
  return { adapter: 'sqlite-vector', items: scored.slice(0, limit) };
}
