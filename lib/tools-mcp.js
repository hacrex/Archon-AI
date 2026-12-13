import { assertSafeOutboundUrl } from './net-guard.js';

function hostMatchesRule(hostname, pattern) {
  const host = String(hostname || '').toLowerCase();
  const pat = String(pattern || '').trim().toLowerCase();
  if (!pat) return false;
  if (pat === '*') return true;
  if (pat.startsWith('*.')) {
    const suffix = pat.slice(1);
    return host.endsWith(suffix) && host.length > suffix.length;
  }
  return host === pat;
}

export function validateToolEgress(endpointUrl, egressAllowlist = []) {
  const parsed = assertSafeOutboundUrl(endpointUrl);
  const rules = Array.isArray(egressAllowlist)
    ? egressAllowlist.map((d) => String(d || '').trim()).filter(Boolean)
    : [];

  if (rules.length > 0 && !rules.some((pat) => hostMatchesRule(parsed.hostname, pat))) {
    const err = new Error(`Egress denied by tool policy: "${parsed.hostname}" is not in allowed domains (${rules.join(', ')})`);
    err.code = 'egress_denied';
    throw err;
  }
  return parsed;
}

function buildToolHeaders(tool, secrets = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const secretName = String(tool.spec?.authSecret || '').trim();
  if (secretName && secrets[secretName]) {
    headers.Authorization = `Bearer ${secrets[secretName]}`;
  }
  return headers;
}

export async function checkToolOrMcpHealth(tool, secrets = {}) {
  const started = Date.now();
  const kind = tool.kind;
  const transport = tool.spec?.transport || (kind === 'MCPServer' ? 'http-jsonrpc' : 'builtin');

  if (transport === 'builtin' || transport === 'function') {
    return {
      phase: 'Ready',
      latencyMs: Date.now() - started,
      discoveredTools: tool.spec?.capabilities || [tool.metadata.name],
      message: `${kind} (${transport}) ready locally`,
      checkedAt: new Date().toISOString(),
    };
  }

  const endpointUrl = String(tool.spec?.endpointUrl || '').trim();
  if (!endpointUrl) {
    return {
      phase: 'Failed',
      latencyMs: Date.now() - started,
      discoveredTools: [],
      message: 'endpointUrl is required for remote HTTP/MCP tools',
      checkedAt: new Date().toISOString(),
    };
  }

  let parsed;
  try {
    parsed = validateToolEgress(endpointUrl, tool.spec?.egressAllowlist || []);
  } catch (err) {
    return {
      phase: 'Failed',
      latencyMs: Date.now() - started,
      discoveredTools: [],
      message: err.message,
      checkedAt: new Date().toISOString(),
    };
  }

  const headers = buildToolHeaders(tool, secrets);
  try {
    if (kind === 'MCPServer') {
      const res = await fetch(parsed.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return {
          phase: 'Degraded',
          latencyMs: Date.now() - started,
          discoveredTools: [],
          message: `MCP endpoint returned HTTP ${res.status}`,
          checkedAt: new Date().toISOString(),
        };
      }
      const data = await res.json().catch(() => ({}));
      const listed = Array.isArray(data.result?.tools)
        ? data.result.tools.map((t) => t.name || String(t))
        : [];
      return {
        phase: 'Ready',
        latencyMs: Date.now() - started,
        discoveredTools: listed,
        message: `MCP server healthy (${listed.length} tools listed)`,
        checkedAt: new Date().toISOString(),
      };
    }

    const res = await fetch(parsed.toString(), {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    return {
      phase: res.ok ? 'Ready' : 'Degraded',
      latencyMs: Date.now() - started,
      discoveredTools: [tool.metadata.name],
      message: res.ok ? `HTTP tool reachable (${parsed.origin})` : `HTTP tool returned ${res.status}`,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      phase: 'Degraded',
      latencyMs: Date.now() - started,
      discoveredTools: [],
      message: `Health probe failed: ${err.message}`,
      checkedAt: new Date().toISOString(),
    };
  }
}

export async function invokeToolOrMcp({
  tool,
  argumentsObj = {},
  toolCallName = '',
  secrets = {},
  projectName,
  store,
  searchVectorDatabase,
}) {
  const started = Date.now();
  const kind = tool.kind;
  const transport = tool.spec?.transport || (kind === 'MCPServer' ? 'http-jsonrpc' : 'builtin');

  if (transport === 'builtin') {
    const builtinId = tool.spec?.builtinAction || 'echo';
    if (builtinId === 'vector-search') {
      const dbName = String(argumentsObj.database || store.listDatabases(projectName)[0]?.metadata?.name || '').trim();
      const db = dbName ? store.getDatabase(projectName, dbName) : null;
      if (!db) throw new Error('No target database found for vector-search tool');
      const query = String(argumentsObj.query || '').trim() || 'help';
      const recs = store.listDbRecords(projectName, dbName);
      const res = await searchVectorDatabase(projectName, db, recs, { query, topK: Number(argumentsObj.topK) || 3 }, secrets);
      return {
        live: true,
        durationMs: Date.now() - started,
        output: { database: dbName, adapter: res.adapter, matches: res.items },
      };
    }
    if (builtinId === 'bucket-list') {
      const bucketName = String(argumentsObj.bucket || store.listBuckets(projectName)[0]?.metadata?.name || '').trim();
      const items = bucketName ? store.listBucketObjects(projectName, bucketName).map((o) => ({ key: o.key, size: o.size, contentType: o.contentType })) : [];
      return {
        live: true,
        durationMs: Date.now() - started,
        output: { bucket: bucketName, objects: items },
      };
    }
    return {
      live: true,
      durationMs: Date.now() - started,
      output: { tool: tool.metadata.name, echoed: argumentsObj },
    };
  }

  const endpointUrl = String(tool.spec?.endpointUrl || '').trim();
  const parsed = validateToolEgress(endpointUrl, tool.spec?.egressAllowlist || []);
  const headers = buildToolHeaders(tool, secrets);

  if (kind === 'MCPServer') {
    const mcpTool = toolCallName || String(argumentsObj.tool || tool.status?.discoveredTools?.[0] || tool.metadata.name);
    const res = await fetch(parsed.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: mcpTool, arguments: argumentsObj.arguments || argumentsObj },
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) {
      throw new Error(body.error?.message || `MCP server error (HTTP ${res.status})`);
    }
    return {
      live: true,
      durationMs: Date.now() - started,
      output: body.result ?? body,
    };
  }

  const method = String(tool.spec?.httpMethod || 'POST').toUpperCase();
  const res = await fetch(parsed.toString(), {
    method,
    headers,
    ...(method !== 'GET' && method !== 'HEAD' ? { body: JSON.stringify(argumentsObj) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  let parsedBody = text;
  try {
    parsedBody = JSON.parse(text);
  } catch {
    // keep raw text
  }
  if (!res.ok) {
    throw new Error(`HTTP tool returned ${res.status}: ${typeof parsedBody === 'string' ? parsedBody.slice(0, 200) : JSON.stringify(parsedBody)}`);
  }
  return {
    live: true,
    durationMs: Date.now() - started,
    output: parsedBody,
  };
}
