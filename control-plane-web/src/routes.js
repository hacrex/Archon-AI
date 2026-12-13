import { pageHead, status, esc, formatTimeAgo } from './components.js';

const icon = { Project: '◇', DatabaseInstance: '◈', StorageBucket: '▤', AgentFunction: '✦', ModelEndpoint: '◎' };

export function overview(state) {
  const projectCount = String(state.projects.length).padStart(2, '0');
  const resourceCount = String(state.resources.length).padStart(2, '0');
  const readyCount = state.resources.filter((r) => r.status === 'Ready').length;
  const host = state.clusterStatus?.host || { totalMemoryGb: 8, usedMemoryGb: 2.4, cpuCores: 4, gpuMemoryGb: 0 };
  const dataPlane = state.clusterStatus?.dataPlane || { connected: false, checksPassed: 1, checksTotal: 3 };
  const memPct = Math.min(100, Math.round((host.usedMemoryGb / Math.max(host.totalMemoryGb, 1)) * 100));
  const recentOps = state.operations.slice(0, 4);
  const selectedName = state.selectedProject || state.projects[0]?.metadata?.name || 'none';

  const onboardingCard =
    state.projects.length === 0 && !state.onboardingDismissed
      ? `<section class="onboarding-card">
          <div class="panel-heading" style="margin-bottom:6px">
            <div><div class="eyebrow" style="margin-bottom:4px">WORKSPACE ONBOARDING</div><h2>Set up ${esc(state.settings.organizationName)}</h2><p>Your isolated organization is ready. Create your first project to unlock vector databases, storage buckets, and project RBAC.</p></div>
            <button class="button small" data-action="dismiss-onboarding">Skip</button>
          </div>
          <div class="onboarding-steps">
            <div class="onboarding-step"><small>STEP 1 · ORGANIZATION</small><strong>Confirm workspace defaults</strong><p>${esc(state.settings.defaultEnvironment)} · ${esc(state.settings.defaultRegion)}</p><button class="button small" data-action="edit-org-settings">Edit organization</button></div>
            <div class="onboarding-step"><small>STEP 2 · FIRST PROJECT</small><strong>Create an AI project</strong><p>Projects isolate databases, storage buckets, secrets, and team permissions.</p><button class="button small primary" data-action="new-project">＋ Create project</button></div>
            <div class="onboarding-step"><small>STEP 3 · SECURITY</small><strong>Manage sessions &amp; keys</strong><p>Inspect active sign-in sessions, change your password, or generate API keys.</p><a class="button small" href="#/settings">Open Settings</a></div>
          </div>
        </section>`
      : '';

  return `${pageHead(`ORGANIZATION / ${state.settings.organizationName.toUpperCase()}`, 'Control plane overview', `Build and operate AI databases, storage buckets, agent functions, and models for ${selectedName}.`, 'new-project')}
  ${onboardingCard}
  <div class="stat-grid">
    <div class="stat-card"><div class="stat-label">Projects</div><div class="stat-value num">${projectCount}</div><div class="stat-meta good">↑ ${state.projects.length} active ${state.projects.length === 1 ? 'project' : 'projects'}</div></div>
    <div class="stat-card"><div class="stat-label">Databases & Storage</div><div class="stat-value num">${String(state.databases.length + state.buckets.length).padStart(2, '0')}</div><div class="stat-meta good">${state.databases.length} databases · ${state.buckets.length} buckets</div></div>
    <div class="stat-card"><div class="stat-label">Functions & Models</div><div class="stat-value num">${String(state.functions.length + state.models.length).padStart(2, '0')}</div><div class="stat-meta good">${state.functions.length} functions · ${state.models.length} models</div></div>
    <div class="stat-card"><div class="stat-label">Data plane</div><div class="stat-value">${dataPlane.connected ? 'READY' : 'LOCAL'}</div><div class="stat-meta ${dataPlane.connected ? 'good' : 'warn'}">${readyCount}/${resourceCount} resources ready</div></div>
  </div>
  <section class="panel" style="margin-bottom:18px">
    <div class="panel-heading"><div><h2>Build AI backend services</h2><p>Create databases, object storage buckets, agent functions, and model endpoints in <strong class="mono">${esc(selectedName)}</strong>.</p></div><a class="panel-link" href="#/resources">All resources ↗</a></div>
    <div class="service-quick-grid">
      <div class="service-quick-card">
        <div class="service-quick-top"><span class="summary-icon blue">◈</span><span class="tag">${state.databases.length} active</span></div>
        <h3>Vector & SQL Databases</h3>
        <p>Provision Qdrant, pgvector, Chroma, Weaviate, or Milvus instances and browse records.</p>
        <div class="row-actions"><button class="button small primary" data-action="new-database">＋ Create database</button><a class="button small" href="#/databases">Open</a></div>
      </div>
      <div class="service-quick-card">
        <div class="service-quick-top"><span class="summary-icon">▤</span><span class="tag">${state.buckets.length} buckets</span></div>
        <h3>Object Storage</h3>
        <p>Create buckets, upload files or prompts, and issue HMAC-SHA256 signed URLs.</p>
        <div class="row-actions"><button class="button small primary" data-action="new-bucket">＋ Create storage</button><a class="button small" href="#/storage">Browse</a></div>
      </div>
      <div class="service-quick-card">
        <div class="service-quick-top"><span class="summary-icon amber">✦</span><span class="tag">${state.functions.length} deployed</span></div>
        <h3>Agent Functions</h3>
        <p>Deploy Python/Node agent runtimes bound to your vector stores, buckets, and models.</p>
        <div class="row-actions"><button class="button small primary" data-action="new-function">＋ Deploy function</button><a class="button small" href="#/functions">Invoke</a></div>
      </div>
      <div class="service-quick-card">
        <div class="service-quick-top"><span class="summary-icon">◎</span><span class="tag">${state.models.length} aliases</span></div>
        <h3>Model Gateway</h3>
        <p>Connect Ollama, vLLM, or OpenAI-compatible endpoints with token accounting.</p>
        <div class="row-actions"><button class="button small primary" data-action="new-model">＋ Connect model</button><a class="button small" href="#/models">Test</a></div>
      </div>
    </div>
  </section>
  <div class="dashboard-grid">
    <section class="panel">
      <div class="panel-heading"><div><h2>System health</h2><p>Control-plane and data-plane status are shown separately.</p></div><a class="panel-link" href="#/operations">View operations ↗</a></div>
      <div class="health-split">
        <div class="health-card"><h3>Control plane</h3><div class="health-title"><span class="health-dot"></span>Operational</div><p>Node.js API and SQLite durable store are responding.</p><div class="meter"><span style="width:99%"></span></div><div class="meter-label"><span>Availability</span><b class="num">99.9%</b></div></div>
        <div class="health-card"><h3>Data plane</h3><div class="health-title"><span class="health-dot ${dataPlane.connected ? '' : 'amber'}"></span>${dataPlane.connected ? 'Connected' : 'Needs connection'}</div><p>${dataPlane.connected ? `Cluster endpoint: ${esc(dataPlane.endpoint)}` : 'Connect a K3s cluster to reconcile workloads beyond local preview.'}</p><div class="meter"><span class="${dataPlane.connected ? '' : 'amber'}" style="width:${Math.round((dataPlane.checksPassed / dataPlane.checksTotal) * 100)}%"></span></div><div class="meter-label"><span>Cluster readiness</span><b class="num">${dataPlane.checksPassed} / ${dataPlane.checksTotal} checks</b></div></div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-heading"><div><h2>Host profile</h2><p>${esc(state.clusterStatus?.profile || 'Enthusiast / K3s practice tier')}</p></div><span class="tag">LIVE HOST</span></div>
      <div class="capacity-card">
        <div class="capacity-top"><strong>Host capacity</strong><span>${esc(host.platform || 'linux')}</span></div>
        <div class="capacity-grid">
          <div><div class="capacity-value num">${host.usedMemoryGb} / ${host.totalMemoryGb} GB</div><div class="capacity-label">Memory</div></div>
          <div><div class="capacity-value num">${host.cpuCores} cores</div><div class="capacity-label">CPU</div></div>
          <div><div class="capacity-value num">${host.gpuMemoryGb} / 1 GB</div><div class="capacity-label">Graphics</div></div>
        </div>
        <div class="meter"><span class="${host.totalMemoryGb < 8 ? 'amber' : ''}" style="width:${memPct}%"></span></div>
        <div class="meter-label"><span>${host.totalMemoryGb >= 8 ? 'Meets 8 GB practice baseline' : 'Below 8 GB recommended RAM'}</span><button class="panel-link link-btn" data-action="run-cluster-check">Run check ↗</button></div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-heading"><div><h2>Resources</h2><p>Authenticated resources for ${esc(selectedName)}.</p></div><a class="panel-link" href="#/resources">View all ↗</a></div>
      <div class="resource-list">
        ${
          state.resources.length
            ? state.resources
                .map(
                  (r) => `<a class="resource-row" href="#/resources"><span class="resource-icon">${icon[r.type] || '◈'}</span><span><strong>${esc(r.name)}</strong><small>${esc(r.type)} · ${esc(r.detail)}</small></span>${status(r.status)}</a>`,
                )
                .join('')
            : `<div class="empty-state"><h3>No resources yet</h3><p>Create a project or database instance to populate your inventory.</p></div>`
        }
      </div>
    </section>
    <section class="panel">
      <div class="panel-heading"><div><h2>Recent activity</h2><p>Latest control-plane operations.</p></div><a class="panel-link" href="#/audit">Audit log ↗</a></div>
      <div class="activity-list">
        ${
          recentOps.length
            ? recentOps
                .map(
                  (op) => `<div class="activity-item"><span class="activity-icon">${op.status === 'Ready' ? '✓' : '!'}</span><div class="activity-copy"><strong>${esc(op.action)}</strong><small>${esc(op.message)} · ${formatTimeAgo(op.createdAt)}</small></div></div>`,
                )
                .join('')
            : `<div class="muted">No operations recorded yet.</div>`
        }
      </div>
    </section>
  </div>`;
}

export function resources(state) {
  const allocation = state.subroute === 'allocation';
  const activeProject = state.selectedProject || state.projects[0]?.metadata?.name || '';
  return `${pageHead('OPERATE / RESOURCES', allocation ? 'Resource allocation' : 'Resources', allocation ? `Manage CPU, memory, storage, and GPU requests and limits for ${activeProject || 'the selected project'}.` : `Inspect desired state, observed status, and database instances for ${activeProject || 'your projects'}.`, 'new-resource')}
  <div class="resource-tabs">
    <a class="${allocation ? '' : 'active'}" href="#/resources">Inventory</a>
    <a class="${allocation ? 'active' : ''}" href="#/resources/allocation">Allocation</a>
  </div>
  ${allocation ? allocationView(state) : inventoryView(state)}`;
}

function allocationView(state) {
  return `<section class="panel">
    <div class="panel-heading"><div><h2>Resource allocations</h2><p>Requests reserve capacity; limits cap runtime usage.</p></div><button class="button small" data-action="allocation-policy">Allocation policy</button></div>
    <div class="table-wrap">
      <table class="data-table allocation-table">
        <thead><tr><th>Resource</th><th>CPU req / limit</th><th>Memory req / limit</th><th>Storage</th><th>GPU</th><th></th></tr></thead>
        <tbody>
          ${
            state.allocations.length
              ? state.allocations
                  .map(
                    (a) => `<tr>
                      <td><strong>${esc(a.resource)}</strong><small class="table-sub">${esc(a.kind)}</small></td>
                      <td class="num">${esc(a.requested?.cpu)} / ${esc(a.limit?.cpu)}</td>
                      <td class="num">${esc(a.requested?.memory)} / ${esc(a.limit?.memory)}</td>
                      <td class="num">${esc(a.requested?.storage || '—')}</td>
                      <td class="num">${esc(a.requested?.gpu || '0')}</td>
                      <td><button class="button small" data-action="edit-allocation" data-resource="${esc(a.resource)}">Edit</button></td>
                    </tr>`,
                  )
                  .join('')
              : `<tr><td colspan="6" class="muted">No allocations configured for this project yet. Create a DatabaseInstance to allocate capacity.</td></tr>`
          }
        </tbody>
      </table>
    </div>
    <div class="allocation-footnote"><span>ⓘ</span> Changes are saved directly to the control-plane API for the active project.</div>
  </section>`;
}

function inventoryView(state) {
  const loading = state.databasesLoading || state.projectsLoading;
  const query = state.filters.resourceQuery.toLowerCase();
  const typeFilter = state.filters.resourceType;
  const statusFilter = state.filters.resourceStatus;

  const filtered = state.resources.filter((r) => {
    const matchQ = !query || r.name.toLowerCase().includes(query) || r.detail.toLowerCase().includes(query);
    const matchT = typeFilter === 'all' || r.type === typeFilter;
    const matchS = statusFilter === 'all' || r.status.toLowerCase() === statusFilter.toLowerCase();
    return matchQ && matchT && matchS;
  });

  const banner = state.settings.showPreviewCapabilities
    ? `<div class="planned-banner"><span>◌</span><div><strong>Full backend catalog is live</strong>Databases, Storage Buckets, Agent Functions, and Model Endpoints are backed by the authenticated API. Use the BUILD sidebar section to inspect records, upload files, or test invocations.</div></div>`
    : '';

  const message = state.databasesError
    ? `<div class="form-error" role="alert">${esc(state.databasesError)}</div>`
    : loading
      ? '<div class="empty-state"><h3>Loading resources</h3><p>Reading projects and backend resources from the authenticated API.</p></div>'
      : '';

  return `${banner}
  <section class="panel">
    <div class="filter-row">
      <input class="filter-input" data-filter="resourceQuery" value="${esc(state.filters.resourceQuery)}" placeholder="Search resources" aria-label="Search resources" />
      <select class="filter-select" data-filter="resourceType" aria-label="Filter resource type">
        <option value="all" ${typeFilter === 'all' ? 'selected' : ''}>All types</option>
        <option value="Project" ${typeFilter === 'Project' ? 'selected' : ''}>Project</option>
        <option value="DatabaseInstance" ${typeFilter === 'DatabaseInstance' ? 'selected' : ''}>DatabaseInstance</option>
        <option value="StorageBucket" ${typeFilter === 'StorageBucket' ? 'selected' : ''}>StorageBucket</option>
        <option value="AgentFunction" ${typeFilter === 'AgentFunction' ? 'selected' : ''}>AgentFunction</option>
        <option value="ModelEndpoint" ${typeFilter === 'ModelEndpoint' ? 'selected' : ''}>ModelEndpoint</option>
      </select>
      <select class="filter-select" data-filter="resourceStatus" aria-label="Filter resource status">
        <option value="all" ${statusFilter === 'all' ? 'selected' : ''}>All statuses</option>
        <option value="Ready" ${statusFilter === 'Ready' ? 'selected' : ''}>Ready</option>
        <option value="Pending" ${statusFilter === 'Pending' ? 'selected' : ''}>Pending</option>
      </select>
      <a class="button small" href="#/resources/allocation">Manage allocation ↗</a>
    </div>
    ${message}
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Resource</th><th>Kind</th><th>Detail</th><th>Observed state</th><th>Last update</th><th>Actions</th></tr></thead>
        <tbody>
          ${
            filtered.length
              ? filtered
                  .map(
                    (r) => `<tr>
                      <td><strong>${esc(r.name)}</strong></td>
                      <td class="muted">${esc(r.type)}</td>
                      <td class="muted">${esc(r.detail)}</td>
                      <td>${status(r.status)}</td>
                      <td class="muted num">${formatTimeAgo(r.updatedAt)}</td>
                      <td><div class="row-actions">${r.route ? `<a class="button small" href="${esc(r.route)}">Open</a>` : ''}<button class="button small" data-action="view-yaml" data-kind="${esc(r.type)}" data-name="${esc(r.name)}">YAML</button>${r.type === 'DatabaseInstance' ? `<button class="button small danger" data-action="delete-database" data-name="${esc(r.name)}">Delete</button>` : ''}</div></td>
                    </tr>`,
                  )
                  .join('')
              : `<tr><td colspan="6" class="muted">No matching resources found.</td></tr>`
          }
        </tbody>
      </table>
    </div>
  </section>`;
}

export function operations(state) {
  const statusFilter = state.filters.operationsStatus;
  const items = state.operations.filter((op) => statusFilter === 'all' || op.status.toLowerCase() === statusFilter.toLowerCase());

  return `${pageHead('OPERATE / OPERATIONS', 'Operations', 'Track reconciliations, cluster prerequisite checks, and actions that change infrastructure.', 'run-cluster-check')}
  <section class="panel">
    <div class="panel-heading"><div><h2>Operation history</h2><p>Every mutation is traceable to an actor and request ID.</p></div>
      <div class="filter-row" style="margin:0">
        <select class="filter-select" data-filter="operationsStatus" aria-label="Filter operations status">
          <option value="all" ${statusFilter === 'all' ? 'selected' : ''}>All statuses</option>
          <option value="Ready" ${statusFilter === 'Ready' ? 'selected' : ''}>Ready</option>
          <option value="Pending" ${statusFilter === 'Pending' ? 'selected' : ''}>Pending</option>
        </select>
      </div>
    </div>
    <div class="activity-list">
      ${
        items.length
          ? items
              .map(
                (op) => `<div class="activity-item"><span class="activity-icon">${op.status === 'Ready' ? '✓' : '!'}</span><div class="activity-copy"><strong>${esc(op.action)}</strong><small>${esc(op.message)} · actor ${esc(op.actorEmail)} · request <code class="mono">${esc(op.requestId)}</code> · ${formatTimeAgo(op.createdAt)}</small></div>${status(op.status)}</div>`,
              )
              .join('')
          : `<div class="empty-state"><h3>No operations matching filter</h3><p>Create a project, provision a database, or run cluster checks to record operations.</p></div>`
      }
    </div>
  </section>`;
}

export function admin(state) {
  const memberContent = state.membersError
    ? `<div class="form-error" role="alert">${esc(state.membersError)}</div>`
    : state.membersLoading
      ? '<div class="empty-state"><h3>Loading members</h3><p>Reading organization membership from the authenticated API.</p></div>'
      : `<div class="table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>${state.members
          .map(
            (member) => `<tr>
              <td><strong>${esc(member.displayName)}</strong><small class="table-sub">@${esc(member.username || member.email.split('@')[0])}</small></td>
              <td class="muted">${esc(member.email)}</td>
              <td>
                <select class="filter-select compact" data-member-role="${esc(member.userId)}" aria-label="Role for ${esc(member.email)}">
                  ${['owner', 'admin', 'operator', 'developer', 'viewer']
                    .map((r) => `<option value="${r}" ${member.role === r ? 'selected' : ''}>${r}</option>`)
                    .join('')}
                </select>
              </td>
              <td>${status(member.status)}</td>
              <td><div class="row-actions"><button class="button small" data-action="issue-reset-token" data-userid="${esc(member.userId)}" data-email="${esc(member.email)}">Reset token</button><button class="button small" data-action="toggle-member-status" data-userid="${esc(member.userId)}" data-status="${esc(member.status)}">${member.status === 'active' ? 'Suspend' : 'Restore'}</button></div></td>
            </tr>`,
          )
          .join('')}</tbody></table></div>`;

  const apiKeyContent = state.apiKeys.length
    ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Key name</th><th>Created</th><th>Last used</th><th>Status</th><th></th></tr></thead><tbody>${state.apiKeys
        .map(
          (k) => `<tr>
            <td><strong>${esc(k.name)}</strong><small class="table-sub mono">${esc(k.id)}</small></td>
            <td class="muted num">${formatTimeAgo(k.createdAt)}</td>
            <td class="muted num">${k.lastUsedAt ? formatTimeAgo(k.lastUsedAt) : 'Never'}</td>
            <td>${status(k.revokedAt ? 'Revoked' : 'Active')}</td>
            <td>${k.revokedAt ? '' : `<button class="button small danger" data-action="revoke-api-key" data-id="${esc(k.id)}">Revoke</button>`}</td>
          </tr>`,
        )
        .join('')}</tbody></table></div>`
    : `<div class="empty-state"><h3>No API keys yet</h3><p>Create a personal bearer key for CLI or SDK automation.</p></div>`;

  return `${pageHead('GOVERN / ADMIN PANEL', 'Administration', 'Manage organization members, API keys, data-plane checks, and audit diagnostics.', 'new-api-key')}
  <div class="admin-grid">
    <div class="admin-card"><div class="card-icon">♙</div><h3>Members & roles</h3><p>Invite team members, adjust RBAC roles, or suspend access.</p><button class="button small primary" data-action="invite-member">＋ Invite member</button></div>
    <div class="admin-card"><div class="card-icon">⌁</div><h3>Clusters</h3><p>${state.settings.k3sConnected ? `Connected to ${esc(state.settings.k3sEndpoint)}` : 'Connect a K3s/Kubernetes data plane or run host checks.'}</p><button class="button small" data-action="connect-cluster">${state.settings.k3sConnected ? 'Manage cluster' : 'Connect cluster'}</button></div>
    <div class="admin-card"><div class="card-icon">≡</div><h3>Audit & diagnostics</h3><p>Review all authentication and resource mutation records.</p><a class="button small" href="#/audit">Open audit log</a></div>
  </div>
  ${
    state.latestApiKeyToken
      ? `<div class="key-reveal"><div><strong>New API key created — copy it now (shown once)</strong><code class="mono">${esc(state.latestApiKeyToken)}</code></div><div class="row-actions"><button class="button small primary" data-action="copy-text" data-copy="${esc(state.latestApiKeyToken)}">Copy token</button><button class="button small" data-action="dismiss-key-token">Dismiss</button></div></div>`
      : ''
  }
  ${
    state.latestResetToken
      ? `<div class="key-reveal"><div><strong>One-time password reset token for ${esc(state.latestResetToken.email)} (expires ${esc(new Date(state.latestResetToken.expiresAt).toLocaleTimeString())})</strong><code class="mono">${esc(state.latestResetToken.resetToken)}</code></div><div class="row-actions"><button class="button small primary" data-action="copy-text" data-copy="${esc(state.latestResetToken.resetToken)}">Copy reset token</button><button class="button small" data-action="dismiss-reset-token">Dismiss</button></div></div>`
      : ''
  }
  <section class="panel" style="margin-bottom:18px">
    <div class="panel-heading"><div><h2>Organization members</h2><p>Manage active accounts and roles in ${esc(state.settings.organizationName)}.</p></div><button class="button small" data-action="invite-member">＋ Invite member</button></div>
    ${memberContent}
  </section>
  <section class="panel">
    <div class="panel-heading"><div><h2>API keys</h2><p>Bearer credentials for CLI and automation clients.</p></div><button class="button small" data-action="new-api-key">＋ New API key</button></div>
    ${apiKeyContent}
  </section>`;
}

export function audit(state) {
  const q = state.filters.auditQuery.toLowerCase();
  const outcome = state.filters.auditOutcome;
  const items = state.auditEvents.filter((e) => {
    const matchO = outcome === 'all' || e.outcome === outcome;
    const matchQ =
      !q ||
      e.eventType.toLowerCase().includes(q) ||
      e.resourceId.toLowerCase().includes(q) ||
      e.actorEmail.toLowerCase().includes(q) ||
      e.summary.toLowerCase().includes(q);
    return matchO && matchQ;
  });

  return `${pageHead('GOVERN / AUDIT', 'Audit log', 'A durable record of authentication, resource mutations, API keys, and membership changes.', 'export-audit')}
  <section class="panel">
    <div class="filter-row">
      <input class="filter-input" data-filter="auditQuery" value="${esc(state.filters.auditQuery)}" placeholder="Search by event, actor, or resource" aria-label="Search audit events" />
      <select class="filter-select" data-filter="auditOutcome" aria-label="Filter outcome">
        <option value="all" ${outcome === 'all' ? 'selected' : ''}>All outcomes</option>
        <option value="success" ${outcome === 'success' ? 'selected' : ''}>success</option>
        <option value="failure" ${outcome === 'failure' ? 'selected' : ''}>failure</option>
      </select>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Time</th><th>Event</th><th>Actor</th><th>Resource</th><th>Summary</th><th>Outcome</th></tr></thead>
        <tbody>
          ${
            items.length
              ? items
                  .map(
                    (e) => `<tr>
                      <td class="muted num">${formatTimeAgo(e.timestamp)}</td>
                      <td><span class="tag">${esc(e.eventType)}</span></td>
                      <td>${esc(e.actorEmail)}</td>
                      <td class="mono muted">${esc(e.resourceId || e.resourceType || '—')}</td>
                      <td>${esc(e.summary)}</td>
                      <td>${status(e.outcome)}</td>
                    </tr>`,
                  )
                  .join('')
              : `<tr><td colspan="6" class="muted">No audit events match the current filters.</td></tr>`
          }
        </tbody>
      </table>
    </div>
  </section>`;
}

export function settings(state) {
  const cp = state.clusterStatus?.controlPlane || {};
  const boot = state.bootstrapStatus || {};
  const vaultMode = state.vaultMode || cp.vaultMode || boot.vaultMode || 'ephemeral-local';
  const signingMode = cp.signingKeyMode || boot.signingKeyMode || 'ephemeral-local';
  return `${pageHead('GOVERN / SETTINGS', 'Settings', 'Configure the selected organization and project defaults without exposing credentials.')}
  <section class="panel" style="margin-bottom:18px">
    <div class="settings-list">
      <div class="settings-row">
        <div><h3>Organization profile</h3><p>${esc(state.settings.organizationName)} · ${esc(state.settings.organizationId)}</p></div>
        <button class="button small" data-action="edit-org-settings">Edit</button>
      </div>
      <div class="settings-row">
        <div><h3>Default project environment & region</h3><p>${esc(state.settings.defaultEnvironment)} · ${esc(state.settings.defaultRegion)}</p></div>
        <button class="button small" data-action="edit-env-settings">Configure</button>
      </div>
      <div class="settings-row">
        <div><h3>Preview capabilities</h3><p>Show capability guidance banners in the console</p></div>
        <button type="button" class="switch ${state.settings.showPreviewCapabilities ? 'on' : ''}" data-action="toggle-preview" role="switch" aria-checked="${state.settings.showPreviewCapabilities ? 'true' : 'false'}" aria-label="Toggle preview capabilities"><span></span></button>
      </div>
    </div>
  </section>
  <section class="panel" style="margin-bottom:18px">
    <div class="panel-heading"><div><h2>Account security &amp; active sessions</h2><p>Change your password or revoke active sign-in sessions across devices.</p></div><div class="row-actions"><button class="button small" data-action="change-password">Change password</button><button class="button small danger" data-action="revoke-other-sessions">Sign out other devices</button></div></div>
    ${
      state.sessions.length
        ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Client</th><th>IP address</th><th>Last active</th><th>Expires</th><th>State</th><th></th></tr></thead><tbody>${state.sessions
            .map(
              (s) => `<tr>
                <td><strong>${esc(s.isCurrent ? 'This browser session' : 'Signed-in client')}</strong><small class="table-sub">${esc((s.userAgent || '').slice(0, 64))}</small></td>
                <td class="mono muted">${esc(s.ipAddress || 'unknown')}</td>
                <td class="muted num">${formatTimeAgo(s.lastSeenAt || s.createdAt)}</td>
                <td class="muted num">${esc(new Date(s.expiresAt).toLocaleDateString())}</td>
                <td>${s.isCurrent ? '<span class="tag">CURRENT</span>' : status('Active')}</td>
                <td>${s.isCurrent ? '<span class="muted">Active</span>' : `<button class="button small danger" data-action="revoke-session" data-id="${esc(s.id)}">Revoke</button>`}</td>
              </tr>`,
            )
            .join('')}</tbody></table></div>`
        : `<div class="empty-state"><h3>No active browser sessions</h3><p>Your active bearer sessions will appear here.</p></div>`
    }
  </section>
  <section class="panel">
    <div class="panel-heading"><div><h2>Persistence & cryptographic configuration</h2><p>Environment-backed keys keep secrets and signed URLs valid across restarts.</p></div><a class="button small" href="#/secrets">Open Secrets Vault</a></div>
    <div class="settings-list">
      <div class="settings-row">
        <div><h3>Control-plane database</h3><p>${esc(cp.runtime || 'Node.js Express + SQLite (durable)')}</p></div>
        <span class="tag">SQLITE DURABLE</span>
      </div>
      <div class="settings-row">
        <div><h3>Secrets Vault encryption (ARCHON_VAULT_KEY)</h3><p>${vaultMode === 'env-configured' ? 'Configured from environment for persistent AES-256-GCM decryption.' : 'Using ephemeral local key — set ARCHON_VAULT_KEY in production.'}</p></div>
        <span class="tag">${esc(vaultMode.toUpperCase())}</span>
      </div>
      <div class="settings-row">
        <div><h3>Signed URL key (ARCHON_STORAGE_SIGNING_SECRET)</h3><p>${signingMode === 'env-configured' ? 'Configured from environment for persistent HMAC-SHA256 signatures.' : 'Using ephemeral local key — set ARCHON_STORAGE_SIGNING_SECRET to preserve URLs across restarts.'}</p></div>
        <span class="tag">${esc(signingMode.toUpperCase())}</span>
      </div>
    </div>
  </section>`;
}
