import { pageHead, status, esc, formatTimeAgo } from './components.js';

export function knowledgeView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  const rag = state.lastRagResult;
  return `${pageHead('BUILD / KNOWLEDGE & RAG', 'Knowledge & RAG Pipelines', `Chunk documents from Storage Buckets, embed into Vector Databases, and test grounded RAG retrieval in ${project || 'your project'}.`, 'new-knowledge')}
  ${
    rag
      ? `<section class="panel" style="margin-bottom:18px">
          <div class="panel-heading">
            <div><h2>RAG retrieval result · ${esc(rag.pipeline)}</h2><p>Database <code class="mono">${esc(rag.database)}</code> · ${esc(rag.adapter)} · ${esc(rag.durationMs)}ms · ${rag.hits?.length || 0} hit(s)</p></div>
            <button class="button small" data-action="dismiss-rag-result">Dismiss</button>
          </div>
          <pre class="yaml-pre">${esc(JSON.stringify(rag, null, 2))}</pre>
        </section>`
      : ''
  }
  <section class="panel" style="margin-bottom:18px">
    <div class="panel-heading">
      <div><h2>RAG ingestion pipelines</h2><p>${state.knowledgePipelines.length} configured in ${esc(project || 'none')}</p></div>
      <button class="button small primary" data-action="new-knowledge">＋ Create pipeline</button>
    </div>
    ${
      state.knowledgePipelines.length
        ? `<div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Name</th><th>Source Bucket</th><th>Target Vector DB</th><th>Chunking</th><th>Indexed</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${state.knowledgePipelines
                  .map((p) => {
                    const name = p.metadata?.name || '';
                    return `<tr>
                      <td><strong>${esc(name)}</strong><small class="table-sub">${esc(p.spec?.modelAlias ? `model:${p.spec.modelAlias}` : 'retrieval-only')}</small></td>
                      <td class="mono">${esc(p.spec?.sourceBucket || 'inline')}${p.spec?.sourcePrefix ? `/${esc(p.spec.sourcePrefix)}` : ''}</td>
                      <td class="mono">${esc(p.spec?.targetDatabase || '')}</td>
                      <td class="muted">${esc(p.spec?.chunkSizeWords || 120)}w / ${esc(p.spec?.overlapWords ?? 24)}w overlap</td>
                      <td class="num">${esc(p.status?.documentsIndexed ?? 0)} docs · ${esc(p.status?.chunksIndexed ?? 0)} chunks</td>
                      <td>${status(p.status?.phase || 'Ready')}</td>
                      <td>
                        <div class="row-actions">
                          <button class="button small primary" data-action="ingest-knowledge" data-name="${esc(name)}">Ingest bucket</button>
                          <button class="button small" data-action="retrieve-knowledge-modal" data-name="${esc(name)}">Retrieve</button>
                          <button class="button small danger" data-action="delete-knowledge" data-name="${esc(name)}">Delete</button>
                        </div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`
        : `<div class="empty-state"><div class="empty-mark">❐</div><h3>No RAG pipelines yet</h3><p>Connect a Storage Bucket to a Vector Database to chunk, embed, and retrieve documents.</p><button class="button primary" data-action="new-knowledge">＋ Create pipeline</button></div>`
    }
  </section>
  <section class="panel">
    <div class="panel-heading"><div><h2>Recent ingestion jobs</h2><p>Each run chunks documents deterministically and embeds into the target vector index.</p></div></div>
    ${
      state.ingestionJobs.length
        ? `<div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Job ID</th><th>Pipeline</th><th>Source -> Target</th><th>Processed</th><th>Duration</th><th>When</th><th>Status</th></tr></thead>
              <tbody>
                ${state.ingestionJobs
                  .map(
                    (j) => `<tr>
                      <td class="mono">${esc(j.id)}</td>
                      <td><strong>${esc(j.pipelineName)}</strong></td>
                      <td class="mono muted">${esc(j.sourceBucket)} → ${esc(j.targetDatabase)}</td>
                      <td class="num">${esc(j.documentsProcessed)} docs · ${esc(j.chunksIndexed)} chunks</td>
                      <td class="num muted">${esc(j.durationMs)}ms</td>
                      <td class="num muted">${formatTimeAgo(j.createdAt)}</td>
                      <td>${status(j.status || 'Ready')}</td>
                    </tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
        : `<div class="empty-state"><h3>No ingestion runs yet</h3><p>Create a pipeline and click "Ingest bucket" to populate your vector collection.</p></div>`
    }
  </section>`;
}

export function toolsView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  const res = state.lastToolResult;
  return `${pageHead('BUILD / TOOLS & MCP', 'Tools & MCP Server Hosting', `Register project tools and remote MCP servers with strict egress domain allowlists, Vault auth secrets, and approval gating in ${project || 'your project'}.`, 'new-tool')}
  ${
    res
      ? `<section class="panel" style="margin-bottom:18px">
          <div class="panel-heading">
            <div><h2>Last tool execution · ${esc(res.tool)}</h2><p>${esc(res.kind)} · ${esc(res.durationMs)}ms · trace <code class="mono">${esc(res.traceId || '')}</code></p></div>
            <button class="button small" data-action="dismiss-tool-result">Dismiss</button>
          </div>
          <pre class="yaml-pre">${esc(JSON.stringify(res, null, 2))}</pre>
        </section>`
      : ''
  }
  <section class="panel">
    <div class="panel-heading">
      <div><h2>Registered tools &amp; MCP servers</h2><p>${state.tools.length} registered in ${esc(project || 'none')}</p></div>
      <button class="button small primary" data-action="new-tool">＋ Register tool / MCP</button>
    </div>
    ${
      state.tools.length
        ? `<div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Name</th><th>Kind</th><th>Transport / Target</th><th>Egress Policy</th><th>Approval</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${state.tools
                  .map((t) => {
                    const name = t.metadata?.name || '';
                    const egress = t.spec?.egressAllowlist?.length ? t.spec.egressAllowlist.join(', ') : t.spec?.transport === 'builtin' ? 'local-only' : 'host-policy';
                    return `<tr>
                      <td><strong>${esc(name)}</strong><small class="table-sub">${esc(t.spec?.description || '—')}</small></td>
                      <td><span class="tag">${esc(t.kind)}</span></td>
                      <td class="mono muted">${esc(t.spec?.transport)}${t.spec?.endpointUrl ? ` · ${esc(t.spec.endpointUrl)}` : ` · ${esc(t.spec?.builtinAction || 'echo')}`}</td>
                      <td class="mono muted">${esc(egress)}</td>
                      <td>${t.spec?.requiresApproval ? '<span class="tag">REQUIRED</span>' : '<span class="muted">Auto</span>'}</td>
                      <td>${status(t.status?.phase || 'Ready')}</td>
                      <td>
                        <div class="row-actions">
                          <button class="button small" data-action="check-tool-health" data-name="${esc(name)}">Health</button>
                          <button class="button small primary" data-action="invoke-tool-modal" data-name="${esc(name)}">Invoke</button>
                          <button class="button small danger" data-action="delete-tool" data-name="${esc(name)}">Delete</button>
                        </div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`
        : `<div class="empty-state"><div class="empty-mark">⚒</div><h3>No tools or MCP servers yet</h3><p>Register a built-in project tool, outbound HTTP webhook tool, or JSON-RPC MCP server.</p><button class="button primary" data-action="new-tool">＋ Register tool / MCP</button></div>`
    }
  </section>`;
}

export function guardrailsView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  const evalRes = state.lastGuardrailEval;
  return `${pageHead('BUILD / GUARDRAILS', 'Guardrails & Human Approvals', `Define input/output/tool-call guardrail policies and review single-use scoped human approval requests in ${project || 'your project'}.`, 'new-guardrail')}
  <section class="panel" style="margin-bottom:18px">
    <div class="panel-heading">
      <div><h2>Policy simulator</h2><p>Test text or tool calls against active guardrail rules before deploying.</p></div>
      ${evalRes ? `<button class="button small" data-action="dismiss-guardrail-eval">Clear</button>` : ''}
    </div>
    <form data-form="guardrail-evaluate" class="filter-row" style="margin-bottom:${evalRes ? '12px' : '0'}">
      <select class="filter-select" name="phase"><option value="input">input</option><option value="output">output</option><option value="tool_call">tool_call</option></select>
      <input class="filter-input" name="toolName" placeholder="Optional tool name" style="max-width:180px" />
      <input class="filter-input" name="text" required placeholder="Sample prompt, response, email/key PII, or arguments" />
      <button class="button small primary" type="submit">Evaluate policy</button>
    </form>
    ${evalRes ? `<pre class="yaml-pre">${esc(JSON.stringify(evalRes, null, 2))}</pre>` : ''}
  </section>

  <div class="split-workbench">
    <section class="panel">
      <div class="panel-heading">
        <div><h2>Guardrail rules</h2><p>${state.guardrailRules.length} policy rule(s) active</p></div>
        <button class="button small primary" data-action="new-guardrail">＋ New rule</button>
      </div>
      ${
        state.guardrailRules.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Rule</th><th>Phase</th><th>Matcher</th><th>Action</th><th>Actions</th></tr></thead>
                <tbody>
                  ${state.guardrailRules
                    .map(
                      (r) => `<tr>
                        <td><strong>${esc(r.metadata?.name)}</strong><small class="table-sub mono">${esc(r.spec?.pattern || (r.spec?.matchType === 'pii' ? 'built-in PII patterns' : `max ${r.spec?.maxLength || 4000} chars`))}</small></td>
                        <td class="mono">${esc(r.spec?.phase)}</td>
                        <td><span class="tag">${esc(r.spec?.matchType)}</span></td>
                        <td><span class="tag">${esc(r.spec?.action)}</span></td>
                        <td><button class="button small danger" data-action="delete-guardrail" data-name="${esc(r.metadata?.name)}">Delete</button></td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : `<div class="empty-state"><div class="empty-mark">⛨</div><h3>No guardrail rules yet</h3><p>Add rules to block unsafe prompts, redact PII/API keys, or require human approval.</p><button class="button primary" data-action="new-guardrail">＋ New rule</button></div>`
      }
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div><h2>Human approval queue</h2><p>Single-use approvals bound to exact action, resource, and payload hash.</p></div>
      </div>
      ${
        state.approvals.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>ID</th><th>Action / Resource</th><th>Requested by</th><th>Status</th><th>Decision</th></tr></thead>
                <tbody>
                  ${state.approvals
                    .map(
                      (a) => `<tr>
                        <td class="mono">${esc(a.id)}</td>
                        <td><strong>${esc(a.action)}</strong><small class="table-sub mono">${esc(a.resourceName)} · ${esc(a.payloadPreview || '')}</small></td>
                        <td class="muted">${esc(a.requestedBy)}</td>
                        <td>${status(a.status)}</td>
                        <td>
                          ${
                            a.status === 'Pending'
                              ? `<div class="row-actions">
                                  <button class="button small primary" data-action="decide-approval" data-id="${esc(a.id)}" data-decision="approve">Approve</button>
                                  <button class="button small danger" data-action="decide-approval" data-id="${esc(a.id)}" data-decision="reject">Reject</button>
                                </div>`
                              : `<span class="muted">${esc(a.decidedBy || '—')}</span>`
                          }
                        </td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : `<div class="empty-state"><h3>No approval requests</h3><p>Requests appear here when a tool or guardrail rule triggers <code class="mono">require_approval</code>.</p></div>`
      }
    </section>
  </div>`;
}

export function tracesView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  return `${pageHead('BUILD / TRACES & EVALS', 'Tracing & Evaluation Suites', `Inspect request traces/spans across functions, RAG pipelines, tools, and models, and run dataset evaluations in ${project || 'your project'}.`, 'new-evaluation')}
  <div class="split-workbench">
    <section class="panel">
      <div class="panel-heading">
        <div><h2>Evaluation runs</h2><p>${state.evaluations.length} evaluation suite run(s)</p></div>
        <button class="button small primary" data-action="new-evaluation">＋ Run evaluation</button>
      </div>
      ${
        state.evaluations.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Suite</th><th>Target</th><th>Pass rate</th><th>Duration</th><th>Status</th><th>Inspect</th></tr></thead>
                <tbody>
                  ${state.evaluations
                    .map(
                      (ev) => `<tr>
                        <td><strong>${esc(ev.name)}</strong><small class="table-sub">${formatTimeAgo(ev.createdAt)}</small></td>
                        <td class="mono">${esc(ev.targetKind)}:${esc(ev.targetName)}</td>
                        <td class="num"><strong>${esc(ev.passRate)}%</strong> (${esc(ev.passedCases)}/${esc(ev.totalCases)})</td>
                        <td class="num muted">${esc(ev.durationMs)}ms</td>
                        <td>${status(ev.status === 'Passed' ? 'Ready' : ev.status)}</td>
                        <td><button class="button small" data-action="view-eval-run" data-id="${esc(ev.id)}">Details</button></td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : `<div class="empty-state"><div class="empty-mark">∿</div><h3>No evaluations run yet</h3><p>Test a RAG pipeline, AgentFunction, or ModelEndpoint against structured test cases.</p><button class="button primary" data-action="new-evaluation">＋ Run evaluation</button></div>`
      }
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div><h2>Execution traces</h2><p>${state.traces.length} trace(s) recorded in ${esc(project || 'none')}</p></div>
      </div>
      ${
        state.traces.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Trace ID</th><th>Kind / Target</th><th>Spans</th><th>Duration</th><th>Status</th><th>Inspect</th></tr></thead>
                <tbody>
                  ${state.traces
                    .map(
                      (tr) => `<tr>
                        <td class="mono">${esc(tr.id)}</td>
                        <td><span class="tag">${esc(tr.kind)}</span> <strong>${esc(tr.name)}</strong><small class="table-sub">${esc(tr.actor || 'system')} · ${formatTimeAgo(tr.createdAt)}</small></td>
                        <td class="num muted">${esc(tr.spans?.length || 1)}</td>
                        <td class="num muted">${esc(tr.durationMs)}ms</td>
                        <td>${status(tr.status === 'ok' ? 'Ready' : 'Degraded')}</td>
                        <td><button class="button small" data-action="view-trace" data-id="${esc(tr.id)}">Spans</button></td>
                      </tr>`,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
          : `<div class="empty-state"><h3>No execution traces yet</h3><p>Invoke an AgentFunction, test a Model, run RAG retrieval, or call a Tool to record traces.</p></div>`
      }
    </section>
  </div>`;
}
