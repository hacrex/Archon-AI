import { pageHead, status, esc, formatTimeAgo, formatBytes } from './components.js';

export function databasesView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  const selectedDbName = state.selectedDatabase || state.databases[0]?.metadata?.name || '';
  const selectedDb = state.databases.find((d) => d.metadata?.name === selectedDbName);
  const query = (state.filters.dbRecordQuery || '').toLowerCase();
  const filteredRecords = (state.dbRecords || []).filter(
    (r) =>
      !query ||
      r.id.toLowerCase().includes(query) ||
      r.text.toLowerCase().includes(query) ||
      JSON.stringify(r.metadata || {}).toLowerCase().includes(query),
  );
  const searchRes = state.dbSearchResults?.database === selectedDbName ? state.dbSearchResults : null;
  const healthRes = state.dbHealthResult?.database === selectedDbName ? state.dbHealthResult.health : null;

  return `${pageHead('BUILD / DATABASES', 'Databases & Vector Stores', `Provision vector databases (Qdrant, pgvector, Chroma, Weaviate, Milvus), poll live health, and run cosine similarity search in ${project || 'your project'}.`, 'new-database')}
  <div class="split-workbench">
    <section class="panel">
      <div class="panel-heading">
        <div><h2>Database instances</h2><p>${state.databases.length} active in ${esc(project || 'none')}</p></div>
        <button class="button small primary" data-action="new-database">＋ Create database</button>
      </div>
      ${
        state.databases.length
          ? `<div class="service-list">${state.databases
              .map((db) => {
                const name = db.metadata?.name || '';
                const active = name === selectedDbName;
                const adapter = db.status?.adapter || 'sqlite-vector';
                return `<div class="service-list-item ${active ? 'active' : ''}">
                  <button class="service-select" type="button" data-action="select-database" data-name="${esc(name)}">
                    <span class="resource-icon">◈</span>
                    <span>
                      <strong>${esc(name)}</strong>
                      <small>${esc(db.spec?.engine || 'qdrant')} · ${esc(adapter)} · ${esc(db.spec?.storage?.size || '20Gi')} · ${esc(db.spec?.network?.exposure || 'private')}</small>
                    </span>
                    ${status(db.status?.phase || 'Ready')}
                  </button>
                  <div class="service-item-actions">
                    <button class="button small" data-action="check-db-health" data-name="${esc(name)}">Health</button>
                    <button class="button small" data-action="view-yaml" data-kind="DatabaseInstance" data-name="${esc(name)}">YAML</button>
                    <button class="button small danger" data-action="delete-database" data-name="${esc(name)}">Delete</button>
                  </div>
                </div>`;
              })
              .join('')}</div>`
          : `<div class="empty-state"><div class="empty-mark">◈</div><h3>No databases yet</h3><p>Create a vector or relational database instance for ${esc(project || 'this project')}.</p><button class="button primary" data-action="new-database">＋ Create database</button></div>`
      }
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div>
          <h2>${selectedDb ? `Collection explorer · ${esc(selectedDb.metadata.name)}` : 'Collection explorer'}</h2>
          <p>${selectedDb ? `${esc(selectedDb.spec?.engine)} (${esc(selectedDb.status?.adapter || 'sqlite-vector')}) · ${filteredRecords.length} records · ${esc(selectedDb.status?.message || '')}` : 'Select or create a database to browse, upsert, and search vector records.'}</p>
        </div>
        ${
          selectedDb
            ? `<div class="row-actions">
                <button class="button small" data-action="check-db-health" data-name="${esc(selectedDb.metadata.name)}">Poll health</button>
                <button class="button small primary" data-action="new-db-record" data-db="${esc(selectedDb.metadata.name)}">＋ Insert record</button>
              </div>`
            : ''
        }
      </div>
      ${
        healthRes
          ? `<div class="key-reveal" style="margin-bottom:14px"><div><strong>Health check · ${esc(healthRes.phase)} (${esc(healthRes.adapter)})</strong><span>${esc(healthRes.message)}${healthRes.latencyMs != null ? ` · ${esc(healthRes.latencyMs)}ms` : ''}</span></div>${status(healthRes.phase)}</div>`
          : ''
      }
      ${
        selectedDb
          ? `<form data-form="db-search" class="filter-row" style="margin-bottom:12px">
              <input type="hidden" name="dbName" value="${esc(selectedDb.metadata.name)}">
              <input class="filter-input" name="query" value="${esc(searchRes?.query || '')}" placeholder="Semantic vector search (e.g. reset API key)" aria-label="Semantic vector search" required />
              <button class="button small primary" type="submit">Semantic search</button>
              ${searchRes ? `<button class="button small" type="button" data-action="clear-db-search">Clear</button>` : ''}
            </form>
            ${
              searchRes
                ? `<div class="planned-banner" style="margin-bottom:14px"><span>◈</span><div style="width:100%"><strong>Semantic search matches (${esc(searchRes.adapter)} · top ${searchRes.items.length})</strong>${
                    searchRes.items.length
                      ? `<div class="table-wrap" style="margin-top:8px"><table class="data-table"><thead><tr><th>Score</th><th>ID</th><th>Document text</th><th>Metadata</th></tr></thead><tbody>${searchRes.items
                          .map(
                            (m) => `<tr><td class="num"><span class="tag">${esc(Number(m.score).toFixed(3))}</span></td><td class="mono">${esc(m.id)}</td><td class="wrap-cell">${esc(m.text)}</td><td class="mono muted">${esc(JSON.stringify(m.metadata || {}))}</td></tr>`,
                          )
                          .join('')}</tbody></table></div>`
                      : '<p class="muted" style="margin-top:4px">No matching vector records found.</p>'
                  }</div></div>`
                : ''
            }
            <div class="filter-row">
              <input class="filter-input" data-filter="dbRecordQuery" value="${esc(state.filters.dbRecordQuery)}" placeholder="Filter stored records by ID, text, or metadata" aria-label="Filter stored records" />
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>ID</th><th>Document text</th><th>Metadata</th><th>Vector preview</th><th>Dims</th><th>Actions</th></tr></thead>
                <tbody>
                  ${
                    filteredRecords.length
                      ? filteredRecords
                          .map(
                            (rec) => `<tr>
                              <td class="mono">${esc(rec.id)}</td>
                              <td class="wrap-cell">${esc(rec.text)}</td>
                              <td class="mono muted">${esc(JSON.stringify(rec.metadata || {}))}</td>
                              <td class="mono muted">[${esc((rec.vectorPreview || []).slice(0, 3).join(', '))}…]</td>
                              <td class="num muted">${esc(rec.dimensions || 1536)}</td>
                              <td><button class="button small danger" data-action="delete-db-record" data-db="${esc(selectedDb.metadata.name)}" data-id="${esc(rec.id)}">Delete</button></td>
                            </tr>`,
                          )
                          .join('')
                      : `<tr><td colspan="6" class="muted">No records in ${esc(selectedDb.metadata.name)}. Click "Insert record" to upsert a document & embedding.</td></tr>`
                  }
                </tbody>
              </table>
            </div>`
          : `<div class="empty-state"><h3>No database selected</h3><p>Create your first DatabaseInstance on the left to inspect and upsert vector records.</p></div>`
      }
    </section>
  </div>`;
}

export function storageView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  const selectedBucketName = state.selectedBucket || state.buckets[0]?.metadata?.name || '';
  const selectedBucket = state.buckets.find((b) => b.metadata?.name === selectedBucketName);
  const query = (state.filters.objectQuery || '').toLowerCase();
  const filteredObjects = (state.bucketObjects || []).filter(
    (obj) =>
      !query ||
      obj.key.toLowerCase().includes(query) ||
      (obj.contentType || '').toLowerCase().includes(query),
  );
  const storageBackend = state.clusterStatus?.controlPlane?.storageBackend || 'filesystem';

  return `${pageHead('BUILD / STORAGE', 'Object Storage & Buckets', `Create storage buckets, store files on durable disk volumes (${storageBackend}), and upload/download via HMAC-SHA256 signed URLs in ${project || 'your project'}.`, 'new-bucket')}
  <div class="split-workbench">
    <section class="panel">
      <div class="panel-heading">
        <div><h2>Storage buckets</h2><p>${state.buckets.length} buckets · ${esc(storageBackend)} volume</p></div>
        <button class="button small primary" data-action="new-bucket">＋ Create bucket</button>
      </div>
      ${
        state.buckets.length
          ? `<div class="service-list">${state.buckets
              .map((b) => {
                const name = b.metadata?.name || '';
                const active = name === selectedBucketName;
                const count = b.status?.objectCount ?? 0;
                const bytes = formatBytes(b.status?.totalBytes ?? 0);
                return `<div class="service-list-item ${active ? 'active' : ''}">
                  <button class="service-select" type="button" data-action="select-bucket" data-name="${esc(name)}">
                    <span class="resource-icon">▤</span>
                    <span>
                      <strong>${esc(name)}</strong>
                      <small>${esc(b.spec?.visibility || 'private')} · ${count} objects · ${bytes}${b.spec?.versioning ? ' · versioned' : ''}</small>
                    </span>
                    ${status(b.status?.phase || 'Ready')}
                  </button>
                  <div class="service-item-actions">
                    <button class="button small danger" data-action="delete-bucket" data-name="${esc(name)}">Delete</button>
                  </div>
                </div>`;
              })
              .join('')}</div>`
          : `<div class="empty-state"><div class="empty-mark">▤</div><h3>No storage buckets yet</h3><p>Create a bucket to store training documents, prompts, or agent artifacts.</p><button class="button primary" data-action="new-bucket">＋ Create bucket</button></div>`
      }
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div>
          <h2>${selectedBucket ? `Objects · ${esc(selectedBucket.metadata.name)}` : 'Bucket browser'}</h2>
          <p>${selectedBucket ? `Visibility: ${esc(selectedBucket.spec?.visibility)} · Retention: ${esc(selectedBucket.spec?.retentionDays || 90)}d · Max ${esc(selectedBucket.spec?.maxObjectSizeMb || 25)} MB` : 'Select or create a bucket to upload and manage objects.'}</p>
        </div>
        ${
          selectedBucket
            ? `<div class="row-actions">
                <button class="button small" data-action="signed-put-modal" data-bucket="${esc(selectedBucket.metadata.name)}">Signed PUT</button>
                <button class="button small" data-action="new-text-object" data-bucket="${esc(selectedBucket.metadata.name)}">＋ New file</button>
                <button class="button small primary" data-action="upload-object" data-bucket="${esc(selectedBucket.metadata.name)}">↑ Upload file</button>
              </div>`
            : ''
        }
      </div>
      ${
        selectedBucket
          ? `<div class="filter-row">
              <input class="filter-input" data-filter="objectQuery" value="${esc(state.filters.objectQuery)}" placeholder="Filter objects by key or MIME type" aria-label="Filter objects" />
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Object key</th><th>Content type</th><th>Size</th><th>Updated</th><th>Actions</th></tr></thead>
                <tbody>
                  ${
                    filteredObjects.length
                      ? filteredObjects
                          .map(
                            (obj) => `<tr>
                              <td class="mono"><strong>${esc(obj.key)}</strong></td>
                              <td class="muted">${esc(obj.contentType)}</td>
                              <td class="num muted">${formatBytes(obj.size)}</td>
                              <td class="num muted">${formatTimeAgo(obj.updatedAt)}</td>
                              <td>
                                <div class="row-actions">
                                  ${obj.previewText ? `<button class="button small" data-action="preview-object" data-bucket="${esc(selectedBucket.metadata.name)}" data-key="${esc(obj.key)}">Preview</button>` : ''}
                                  <button class="button small" data-action="signed-url-modal" data-bucket="${esc(selectedBucket.metadata.name)}" data-key="${esc(obj.key)}">Signed URL</button>
                                  <button class="button small danger" data-action="delete-object" data-bucket="${esc(selectedBucket.metadata.name)}" data-key="${esc(obj.key)}">Delete</button>
                                </div>
                              </td>
                            </tr>`,
                          )
                          .join('')
                      : `<tr><td colspan="5" class="muted">Bucket is empty. Upload a file or create a text/JSON object above.</td></tr>`
                  }
                </tbody>
              </table>
            </div>`
          : `<div class="empty-state"><h3>No bucket selected</h3><p>Create a bucket on the left to manage files and HMAC-SHA256 signed URLs.</p></div>`
      }
    </section>
  </div>`;
}

export function functionsView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  const inv = state.lastInvokeResult;
  return `${pageHead('BUILD / FUNCTIONS', 'Agent Functions', `Execute real Python 3 & Node.js agent functions in isolated child processes with scrubbed environments and allowlisted Vault secrets in ${project || 'your project'}.`, 'new-function')}
  ${
    inv
      ? `<section class="panel" style="margin-bottom:18px">
          <div class="panel-heading">
            <div>
              <h2>Last invocation · ${esc(inv.function)}</h2>
              <p>Request <code class="mono">${esc(inv.requestId)}</code> · ${esc(inv.durationMs)}ms · <span class="tag">${esc(inv.isolationMode || 'isolated-worker-process')}</span> · strict sandbox: ${inv.sandboxVerified ? 'verified' : 'process-only'}</p>
            </div>
            <div class="row-actions">
              ${status(inv.status === 'succeeded' ? 'Ready' : 'Degraded')}
              <button class="button small" data-action="dismiss-invoke-result">Dismiss</button>
            </div>
          </div>
          <pre class="yaml-pre">${esc(JSON.stringify(inv, null, 2))}</pre>
        </section>`
      : ''
  }
  <section class="panel">
    <div class="panel-heading">
      <div><h2>Deployed functions</h2><p>${state.functions.length} functions in ${esc(project || 'none')}</p></div>
      <button class="button small primary" data-action="new-function">＋ Deploy function</button>
    </div>
    ${
      state.functions.length
        ? `<div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Name</th><th>Runtime</th><th>Isolation</th><th>Bindings</th><th>Invocations</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${state.functions
                  .map((fn) => {
                    const name = fn.metadata?.name || '';
                    const vec = fn.spec?.bindings?.vector?.map((b) => `db:${b.instance}`).join(', ');
                    const st = fn.spec?.bindings?.storage?.map((b) => `bucket:${b.bucket}`).join(', ');
                    const mod = fn.spec?.bindings?.models?.map((b) => `model:${b.alias}`).join(', ');
                    const sec = fn.spec?.bindings?.secrets?.length ? `secrets:${fn.spec.bindings.secrets.join(',')}` : '';
                    const bindings = [vec, st, mod, sec].filter(Boolean).join(' · ') || 'None';
                    const iso = fn.status?.lastIsolationMode || fn.spec?.isolation || 'sandbox';
                    return `<tr>
                      <td><strong>${esc(name)}</strong><small class="table-sub mono">${esc(fn.spec?.entrypoint || 'app:handle')} · ${esc(fn.spec?.resources?.timeout || '10s')}</small></td>
                      <td class="mono">${esc(fn.spec?.runtime || 'python3.12')}</td>
                      <td><span class="tag">${esc(iso)}</span></td>
                      <td class="muted">${esc(bindings)}</td>
                      <td class="num">${esc(fn.status?.invocations ?? 0)}</td>
                      <td>${status(fn.status?.phase || 'Ready')}</td>
                      <td>
                        <div class="row-actions">
                          <button class="button small primary" data-action="invoke-function-modal" data-name="${esc(name)}">Invoke</button>
                          <button class="button small" data-action="view-yaml" data-kind="AgentFunction" data-name="${esc(name)}">YAML</button>
                          <button class="button small danger" data-action="delete-function" data-name="${esc(name)}">Delete</button>
                        </div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`
        : `<div class="empty-state"><div class="empty-mark">✦</div><h3>No agent functions yet</h3><p>Deploy an AgentFunction with Python or Node.js handler code, vector bindings, and Vault secret access.</p><button class="button primary" data-action="new-function">＋ Deploy function</button></div>`
    }
  </section>`;
}

export function modelsView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  const modRes = state.lastModelResult;
  return `${pageHead('BUILD / MODELS', 'Model Gateway', `Proxy Ollama, vLLM, OpenAI-compatible, and Anthropic-compatible endpoints with Vault keys and OpenAI-compatible POST /v1/chat/completions in ${project || 'your project'}.`, 'new-model')}
  ${
    modRes
      ? `<section class="panel" style="margin-bottom:18px">
          <div class="panel-heading">
            <div>
              <h2>Gateway completion · ${esc(modRes.alias)}</h2>
              <p>${esc(modRes.provider)} / ${esc(modRes.modelName)} · ${modRes.live ? 'LIVE PROVIDER' : 'FALLBACK PREVIEW'} · ${esc(modRes.latencyMs ?? 0)}ms · ${esc(modRes.usage?.totalTokens || 0)} tokens</p>
            </div>
            <div class="row-actions">
              ${status(modRes.phase || (modRes.live ? 'Ready' : 'Degraded'))}
              <button class="button small" data-action="dismiss-model-result">Dismiss</button>
            </div>
          </div>
          <pre class="yaml-pre">${esc(JSON.stringify(modRes, null, 2))}</pre>
        </section>`
      : ''
  }
  <section class="panel">
    <div class="panel-heading">
      <div><h2>Registered model endpoints</h2><p>OpenAI-compatible endpoint: <code class="mono">POST /v1/chat/completions</code> (Vault credentials injected server-side)</p></div>
      <button class="button small primary" data-action="new-model">＋ Connect model</button>
    </div>
    ${
      state.models.length
        ? `<div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Alias</th><th>Provider</th><th>Model</th><th>Endpoint</th><th>Vault key</th><th>Mode / Latency</th><th>Requests</th><th>Tokens (in/out)</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${state.models
                  .map((m) => {
                    const alias = m.metadata?.alias || '';
                    const mode = m.status?.lastAccountingMode || 'pending-check';
                    const latency = m.status?.lastLatencyMs != null ? `${m.status.lastLatencyMs}ms` : '—';
                    return `<tr>
                      <td><strong>${esc(alias)}</strong></td>
                      <td><span class="tag">${esc(m.spec?.provider || 'ollama')}</span></td>
                      <td class="mono">${esc(m.spec?.modelName || '')}</td>
                      <td class="mono muted">${esc(m.spec?.endpointUrl || '')}</td>
                      <td class="mono muted">${esc(m.spec?.apiKeySecret || '—')}</td>
                      <td class="muted">${esc(mode)} · ${esc(latency)}</td>
                      <td class="num">${esc(m.status?.requests ?? 0)}</td>
                      <td class="num">${esc(m.status?.promptTokens ?? 0)} / ${esc(m.status?.completionTokens ?? 0)}</td>
                      <td>${status(m.status?.phase || 'Ready')}</td>
                      <td>
                        <div class="row-actions">
                          <button class="button small primary" data-action="test-model-modal" data-alias="${esc(alias)}">Test</button>
                          <button class="button small danger" data-action="delete-model" data-alias="${esc(alias)}">Delete</button>
                        </div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>`
        : `<div class="empty-state"><div class="empty-mark">◎</div><h3>No model endpoints connected</h3><p>Register an Ollama, vLLM, OpenAI-compatible, or Anthropic-compatible model endpoint to bind into your AgentFunctions.</p><button class="button primary" data-action="new-model">＋ Connect model</button></div>`
    }
  </section>`;
}

export function secretsView(state) {
  const project = state.selectedProject || state.projects[0]?.metadata?.name || '';
  const vaultMode = state.vaultMode || state.bootstrapStatus?.vaultMode || 'ephemeral-local';
  const envConfigured = vaultMode === 'env-configured';
  const banner = envConfigured
    ? `<div class="key-reveal" style="margin-bottom:18px"><div><strong>AES-256-GCM Vault active (ARCHON_VAULT_KEY configured)</strong><span>Secrets are encrypted at rest in SQLite and remain write-only across restarts.</span></div><span class="tag">ENV CONFIGURED</span></div>`
    : `<div class="planned-banner"><span>⚿</span><div><strong>Ephemeral Vault Key (local preview)</strong>Set <code>ARCHON_VAULT_KEY</code> in your environment so encrypted secrets stay decryptable across server restarts. Values are stored encrypted with AES-256-GCM and never returned after save.</div></div>`;

  return `${pageHead('BUILD / SECRETS', 'Project Secrets Vault', `Store write-only LLM API keys, webhook tokens, and integration credentials encrypted at rest for ${project || 'your project'}.`, 'new-secret')}
  ${banner}
  <section class="panel">
    <div class="panel-heading">
      <div><h2>Encrypted secrets</h2><p>${state.secrets.length} configured in ${esc(project || 'none')} · plaintext values are never exposed after save</p></div>
      <button class="button small primary" data-action="new-secret">＋ Add secret</button>
    </div>
    ${
      state.secrets.length
        ? `<div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Name</th><th>Description</th><th>Updated by</th><th>Updated</th><th>State</th><th>Actions</th></tr></thead>
              <tbody>
                ${state.secrets
                  .map(
                    (s) => `<tr>
                      <td class="mono"><strong>${esc(s.name)}</strong></td>
                      <td class="muted wrap-cell">${esc(s.description || '—')}</td>
                      <td class="muted">${esc(s.createdBy || 'system')}</td>
                      <td class="muted num">${formatTimeAgo(s.updatedAt)}</td>
                      <td>${status('Active')}</td>
                      <td>
                        <div class="row-actions">
                          <button class="button small" data-action="rotate-secret" data-name="${esc(s.name)}" data-description="${esc(s.description || '')}">Rotate</button>
                          <button class="button small danger" data-action="delete-secret" data-name="${esc(s.name)}">Delete</button>
                        </div>
                      </td>
                    </tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
        : `<div class="empty-state"><div class="empty-mark">⚿</div><h3>No project secrets yet</h3><p>Add an encrypted API key such as <code>OPENAI_API_KEY</code> or <code>QDRANT_API_KEY</code> for ${esc(project || 'this project')}.</p><button class="button primary" data-action="new-secret">＋ Add secret</button></div>`
    }
  </section>`;
}
