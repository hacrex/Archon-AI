import os from 'node:os';

const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

function escapeLabel(val) {
  return String(val ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n');
}

function normalizeRoutePath(req) {
  const raw = (req.baseUrl || '') + (req.route?.path || req.path || '/');
  return raw
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:uuid')
    .replace(/\/(projects|databases|buckets|functions|models|secrets|knowledge|tools|guardrails|approvals|allocations)\/[^/]+/g, '/$1/:name')
    .slice(0, 120) || '/';
}

export function createMetricsCollector() {
  const startedAt = Date.now();
  const requestCounts = new Map();
  const errorCounts = new Map();
  const latencyBuckets = new Map(DURATION_BUCKETS.map((b) => [b, 0]));
  let latencyInf = 0;
  let latencySum = 0;
  let latencyCount = 0;

  function middleware(req, res, next) {
    if (req.path === '/metrics') return next();
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
      const route = normalizeRoutePath(req);
      const status = String(res.statusCode || 200);
      const method = String(req.method || 'GET').toUpperCase();

      const key = `${method}\0${route}\0${status}`;
      requestCounts.set(key, (requestCounts.get(key) || 0) + 1);

      if (res.statusCode >= 400) {
        const cls = `${Math.floor(res.statusCode / 100)}xx`;
        errorCounts.set(cls, (errorCounts.get(cls) || 0) + 1);
      }

      latencyCount += 1;
      latencySum += durationSec;
      latencyInf += 1;
      for (const b of DURATION_BUCKETS) {
        if (durationSec <= b) {
          latencyBuckets.set(b, (latencyBuckets.get(b) || 0) + 1);
        }
      }
    });
    next();
  }

  function collectInventorySummary(store) {
    const projects = store.listProjects();
    const dbPhases = new Map();
    const approvalStatuses = new Map();
    let databases = 0;
    let buckets = 0;
    let functions = 0;
    let models = 0;
    let modelRequests = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let pipelines = 0;
    let tools = 0;
    let guardrails = 0;
    let traces = 0;
    let evaluations = 0;

    for (const p of projects) {
      const pName = p.metadata?.name;
      if (!pName) continue;

      const dbs = store.listDatabases(pName);
      databases += dbs.length;
      for (const d of dbs) {
        const ph = d.status?.phase || 'Unknown';
        dbPhases.set(ph, (dbPhases.get(ph) || 0) + 1);
      }

      buckets += store.listBuckets(pName).length;
      functions += store.listFunctions(pName).length;

      const mods = store.listModels(pName);
      models += mods.length;
      for (const m of mods) {
        modelRequests += Number(m.status?.requests || 0);
        promptTokens += Number(m.status?.promptTokens || 0);
        completionTokens += Number(m.status?.completionTokens || 0);
      }

      pipelines += store.listKnowledgePipelines(pName).length;
      tools += store.listProjectTools(pName).length;
      guardrails += store.listGuardrailRules(pName).length;

      for (const a of store.listApprovalRequests(pName)) {
        const st = a.status || 'Pending';
        approvalStatuses.set(st, (approvalStatuses.get(st) || 0) + 1);
      }

      traces += store.listTraces(pName).length;
      evaluations += store.listEvaluationRuns(pName).length;
    }

    return {
      projects: projects.length,
      databases,
      dbPhases,
      buckets,
      functions,
      models,
      modelRequests,
      promptTokens,
      completionTokens,
      pipelines,
      tools,
      guardrails,
      approvalStatuses,
      traces,
      evaluations,
    };
  }

  function renderPrometheus({ store, objectStore, vaultMode, signingKeyMode }) {
    const inv = collectInventorySummary(store);
    const lines = [];
    const uptimeSeconds = Math.round(((Date.now() - startedAt) / 1000) * 1000) / 1000;
    const rssBytes = process.memoryUsage().rss;

    lines.push('# HELP archon_process_uptime_seconds Control plane process uptime in seconds.');
    lines.push('# TYPE archon_process_uptime_seconds gauge');
    lines.push(`archon_process_uptime_seconds ${uptimeSeconds}`);

    lines.push('# HELP archon_process_resident_memory_bytes Resident set size in bytes.');
    lines.push('# TYPE archon_process_resident_memory_bytes gauge');
    lines.push(`archon_process_resident_memory_bytes ${rssBytes}`);

    lines.push('# HELP archon_http_requests_total Total HTTP requests processed by the control plane.');
    lines.push('# TYPE archon_http_requests_total counter');
    for (const [key, count] of requestCounts.entries()) {
      const [method, route, status] = key.split('\0');
      lines.push(
        `archon_http_requests_total{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${escapeLabel(status)}"} ${count}`,
      );
    }

    lines.push('# HELP archon_http_errors_total Total HTTP 4xx and 5xx responses.');
    lines.push('# TYPE archon_http_errors_total counter');
    for (const cls of ['4xx', '5xx']) {
      lines.push(`archon_http_errors_total{status_class="${cls}"} ${errorCounts.get(cls) || 0}`);
    }

    lines.push('# HELP archon_http_request_duration_seconds HTTP request duration histogram in seconds.');
    lines.push('# TYPE archon_http_request_duration_seconds histogram');
    for (const b of DURATION_BUCKETS) {
      lines.push(`archon_http_request_duration_seconds_bucket{le="${b}"} ${latencyBuckets.get(b) || 0}`);
    }
    lines.push(`archon_http_request_duration_seconds_bucket{le="+Inf"} ${latencyInf}`);
    lines.push(`archon_http_request_duration_seconds_sum ${latencySum.toFixed(6)}`);
    lines.push(`archon_http_request_duration_seconds_count ${latencyCount}`);

    lines.push('# HELP archon_projects_total Total control-plane projects.');
    lines.push('# TYPE archon_projects_total gauge');
    lines.push(`archon_projects_total ${inv.projects}`);

    lines.push('# HELP archon_databases_total DatabaseInstances by phase.');
    lines.push('# TYPE archon_databases_total gauge');
    for (const phase of ['Ready', 'Pending', 'Degraded', 'Failed']) {
      lines.push(`archon_databases_total{phase="${phase}"} ${inv.dbPhases.get(phase) || 0}`);
    }

    lines.push('# HELP archon_buckets_total Total StorageBuckets.');
    lines.push('# TYPE archon_buckets_total gauge');
    lines.push(`archon_buckets_total ${inv.buckets}`);

    lines.push('# HELP archon_functions_total Total deployed AgentFunctions.');
    lines.push('# TYPE archon_functions_total gauge');
    lines.push(`archon_functions_total ${inv.functions}`);

    lines.push('# HELP archon_models_total Total registered ModelEndpoints.');
    lines.push('# TYPE archon_models_total gauge');
    lines.push(`archon_models_total ${inv.models}`);

    lines.push('# HELP archon_model_requests_total Total model gateway requests recorded.');
    lines.push('# TYPE archon_model_requests_total counter');
    lines.push(`archon_model_requests_total ${inv.modelRequests}`);

    lines.push('# HELP archon_model_tokens_total Total tokens processed through the model gateway.');
    lines.push('# TYPE archon_model_tokens_total counter');
    lines.push(`archon_model_tokens_total{type="prompt"} ${inv.promptTokens}`);
    lines.push(`archon_model_tokens_total{type="completion"} ${inv.completionTokens}`);

    lines.push('# HELP archon_knowledge_pipelines_total Total Knowledge/RAG pipelines.');
    lines.push('# TYPE archon_knowledge_pipelines_total gauge');
    lines.push(`archon_knowledge_pipelines_total ${inv.pipelines}`);

    lines.push('# HELP archon_tools_total Total Tools and MCPServers.');
    lines.push('# TYPE archon_tools_total gauge');
    lines.push(`archon_tools_total ${inv.tools}`);

    lines.push('# HELP archon_guardrail_rules_total Total GuardrailRules.');
    lines.push('# TYPE archon_guardrail_rules_total gauge');
    lines.push(`archon_guardrail_rules_total ${inv.guardrails}`);

    lines.push('# HELP archon_approvals_total ApprovalRequests by status.');
    lines.push('# TYPE archon_approvals_total gauge');
    for (const st of ['Pending', 'Approved', 'Rejected', 'Consumed', 'Expired']) {
      lines.push(`archon_approvals_total{status="${st}"} ${inv.approvalStatuses.get(st) || 0}`);
    }

    lines.push('# HELP archon_traces_total Total persisted execution traces.');
    lines.push('# TYPE archon_traces_total gauge');
    lines.push(`archon_traces_total ${inv.traces}`);

    lines.push('# HELP archon_evaluations_total Total persisted evaluation runs.');
    lines.push('# TYPE archon_evaluations_total gauge');
    lines.push(`archon_evaluations_total ${inv.evaluations}`);

    lines.push('# HELP archon_control_plane_info Control-plane configuration mode indicators.');
    lines.push('# TYPE archon_control_plane_info gauge');
    lines.push(
      `archon_control_plane_info{storage_backend="${escapeLabel(objectStore.backendName)}",vault_mode="${escapeLabel(vaultMode)}",signing_mode="${escapeLabel(signingKeyMode)}"} 1`,
    );

    return `${lines.join('\n')}\n`;
  }

  function getStatsSnapshot() {
    let totalRequests = 0;
    for (const count of requestCounts.values()) totalRequests += count;
    const errors4xx = errorCounts.get('4xx') || 0;
    const errors5xx = errorCounts.get('5xx') || 0;
    return {
      uptimeSeconds: Math.round(((Date.now() - startedAt) / 1000) * 1000) / 1000,
      totalRequests,
      errors4xx,
      errors5xx,
      avgLatencyMs: latencyCount > 0 ? Math.round((latencySum / latencyCount) * 1000 * 100) / 100 : 0,
    };
  }

  return {
    middleware,
    renderPrometheus,
    getStatsSnapshot,
  };
}

function sanitizeUrlEndpoint(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    u.username = '';
    u.password = '';
    u.search = '';
    return u.toString();
  } catch {
    return '[invalid-url]';
  }
}

export function buildSanitizedDiagnosticsBundle({
  organizationId,
  settings,
  store,
  objectStore,
  vaultMode,
  signingKeyMode,
  runtimeCapabilities,
  metricsCollector,
}) {
  const projects = store.listProjectsByOrg(organizationId);
  const projectDiagnostics = projects.map((p) => {
    const pName = p.metadata?.name;
    const databases = store.listDatabases(pName).map((d) => ({
      name: d.metadata?.name,
      engine: d.spec?.engine,
      phase: d.status?.phase,
      adapter: d.status?.adapter || 'sqlite-vector',
      endpointUrl: sanitizeUrlEndpoint(d.spec?.endpointUrl),
      lastReconciledAt: d.status?.lastReconciledAt,
    }));
    const buckets = store.listBuckets(pName).map((b) => ({
      name: b.metadata?.name,
      visibility: b.spec?.visibility,
      objectCount: b.status?.objectCount ?? 0,
      totalBytes: b.status?.totalBytes ?? 0,
    }));
    const functions = store.listFunctions(pName).map((f) => ({
      name: f.metadata?.name,
      runtime: f.spec?.runtime,
      isolation: f.status?.lastIsolationMode || f.spec?.isolation,
      invocations: f.status?.invocations ?? 0,
      phase: f.status?.phase,
      secretNamesConfigured: f.spec?.bindings?.secrets || [],
    }));
    const models = store.listModels(pName).map((m) => ({
      alias: m.metadata?.alias,
      provider: m.spec?.provider,
      modelName: m.spec?.modelName,
      endpointUrl: sanitizeUrlEndpoint(m.spec?.endpointUrl),
      apiKeySecretConfigured: Boolean(m.spec?.apiKeySecret),
      phase: m.status?.phase,
      requests: m.status?.requests ?? 0,
      promptTokens: m.status?.promptTokens ?? 0,
      completionTokens: m.status?.completionTokens ?? 0,
      lastLatencyMs: m.status?.lastLatencyMs ?? null,
    }));
    const pipelines = store.listKnowledgePipelines(pName).map((kp) => ({
      name: kp.metadata?.name,
      sourceBucket: kp.spec?.sourceBucket || 'inline',
      targetDatabase: kp.spec?.targetDatabase,
      documentsIndexed: kp.status?.documentsIndexed ?? 0,
      chunksIndexed: kp.status?.chunksIndexed ?? 0,
    }));
    const tools = store.listProjectTools(pName).map((t) => ({
      name: t.metadata?.name,
      kind: t.kind,
      transport: t.spec?.transport,
      endpointUrl: sanitizeUrlEndpoint(t.spec?.endpointUrl),
      egressAllowlist: t.spec?.egressAllowlist || [],
      authSecretConfigured: Boolean(t.spec?.authSecret),
      requiresApproval: Boolean(t.spec?.requiresApproval),
      phase: t.status?.phase,
    }));
    const guardrails = store.listGuardrailRules(pName).map((g) => ({
      name: g.metadata?.name,
      phase: g.spec?.phase,
      matchType: g.spec?.matchType,
      action: g.spec?.action,
      enabled: Boolean(g.spec?.enabled),
    }));
    const traces = store.listTraces(pName).slice(0, 20).map((tr) => ({
      id: tr.id,
      kind: tr.kind,
      name: tr.name,
      status: tr.status,
      durationMs: tr.durationMs,
      createdAt: tr.createdAt,
    }));
    const evaluations = store.listEvaluationRuns(pName).slice(0, 10).map((ev) => ({
      id: ev.id,
      name: ev.name,
      targetKind: ev.targetKind,
      targetName: ev.targetName,
      passRate: ev.passRate,
      passedCases: ev.passedCases,
      totalCases: ev.totalCases,
      createdAt: ev.createdAt,
    }));

    return {
      name: pName,
      environment: p.spec?.environment,
      region: p.spec?.region,
      phase: p.status?.phase,
      secretsCount: store.listSecrets(pName).length,
      databases,
      buckets,
      functions,
      models,
      pipelines,
      tools,
      guardrails,
      recentTraces: traces,
      recentEvaluations: evaluations,
    };
  });

  const recentOperations = store.listOperations(organizationId).slice(0, 25).map((op) => ({
    id: op.id,
    action: op.action,
    resourceKind: op.resourceKind,
    resourceName: op.resourceName,
    project: op.project,
    status: op.status,
    requestId: op.requestId,
    createdAt: op.createdAt,
  }));

  const recentAuditSummary = store.listAuditEvents(organizationId).slice(0, 25).map((ev) => ({
    id: ev.id,
    timestamp: ev.timestamp,
    eventType: ev.eventType,
    resourceType: ev.resourceType,
    outcome: ev.outcome,
    requestId: ev.requestId,
  }));

  return {
    schema: 'archon.diagnostics.bundle/v1',
    redactionNotice: 'All secrets, passwords, API keys, signed URLs, and raw prompt payloads are omitted.',
    generatedAt: new Date().toISOString(),
    service: {
      name: 'archon-api',
      version: '0.1.0-dev',
      nodeVersion: process.version,
      platform: os.platform(),
      arch: os.arch(),
    },
    host: {
      cpuCores: os.cpus().length || 2,
      totalMemoryMb: Math.round(os.totalmem() / 1024 / 1024),
      freeMemoryMb: Math.round(os.freemem() / 1024 / 1024),
    },
    controlPlane: {
      storageBackend: objectStore.backendName,
      vaultMode,
      signingKeyMode,
      runtimeCapabilities,
      httpStats: metricsCollector.getStatsSnapshot(),
    },
    organization: {
      organizationId,
      organizationName: settings.organizationName,
      defaultEnvironment: settings.defaultEnvironment,
      defaultRegion: settings.defaultRegion,
      k3sConnected: Boolean(settings.k3sConnected),
      k3sEndpoint: sanitizeUrlEndpoint(settings.k3sEndpoint),
    },
    projects: projectDiagnostics,
    recentOperations,
    recentAuditSummary,
  };
}
