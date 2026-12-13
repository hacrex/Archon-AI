import { pageHead, status, allocationBar, esc, formatTimeAgo } from './components.js';

export function loginScreen(state) {
  const boot = state.bootstrapStatus || {};
  if (boot.needsBootstrap) {
    return `<main class="auth-screen"><section class="auth-card"><div class="eyebrow">ARCHON AI / FIRST-RUN SETUP</div><h1>Claim your control plane owner account</h1><p>No users exist in this Archon installation yet. Create the initial owner account to initialize your SQLite-backed control plane.</p><form data-form="bootstrap" class="auth-form"><label>Display name<input name="displayName" type="text" required placeholder="Alex Rivera"></label><label>Username<input name="username" type="text" required pattern="[a-z0-9]([-a-z0-9]*[a-z0-9])?" placeholder="alex"></label><label>Email<input name="email" type="email" autocomplete="email" required placeholder="alex@company.com"></label><label>Password (min 8 characters)<input name="password" type="password" autocomplete="new-password" required minlength="8" placeholder="At least 8 characters"></label>${state.authError ? `<div class="form-error" role="alert">${esc(state.authError)}</div>` : ''}<div class="auth-actions"><button class="button primary" type="submit">${state.authLoading ? 'Creating owner…' : 'Create owner account'}</button></div></form><div class="demo-creds"><strong>First-run security</strong><span>This setup form locks automatically as soon as the first owner account is created.</span><span>Persistence: <code>${esc(boot.persistence || 'sqlite')}</code> · Vault: <code>${esc(boot.vaultMode || 'ephemeral-local')}</code></span></div></section></main>`;
  }

  const canRegister = boot.registrationEnabled !== false;
  const view = state.authView === 'register' && canRegister ? 'register' : state.authView === 'reset' ? 'reset' : 'login';

  const tabs = `<div class="auth-tabs" role="tablist">
    <button type="button" class="auth-tab ${view === 'login' ? 'active' : ''}" data-action="switch-auth-view" data-view="login">Sign in</button>
    ${canRegister ? `<button type="button" class="auth-tab ${view === 'register' ? 'active' : ''}" data-action="switch-auth-view" data-view="register">Create account</button>` : ''}
    <button type="button" class="auth-tab ${view === 'reset' ? 'active' : ''}" data-action="switch-auth-view" data-view="reset">Reset password</button>
  </div>`;

  if (view === 'register') {
    return `<main class="auth-screen"><section class="auth-card"><div class="eyebrow">ARCHON AI / SELF-SERVICE SIGNUP</div><h1>Create your Archon workspace</h1><p>Register a personal owner account and isolated organization to manage projects, vector stores, and AI gateways.</p>${tabs}<form data-form="register" class="auth-form"><label>Display name<input name="displayName" type="text" required placeholder="Maya Lin"></label><label>Organization name<input name="organizationName" type="text" placeholder="Maya AI Lab"></label><label>Email<input name="email" type="email" autocomplete="email" required placeholder="maya@example.com"></label><label>Username (optional lowercase slug)<input name="username" type="text" pattern="[a-z0-9]([-a-z0-9]*[a-z0-9])?" placeholder="maya"></label><label>Password (min 8 characters)<input name="password" type="password" autocomplete="new-password" required minlength="8" placeholder="At least 8 characters"></label>${state.authError ? `<div class="form-error" role="alert">${esc(state.authError)}</div>` : ''}<div class="auth-actions"><button class="button primary" type="submit">${state.authLoading ? 'Creating workspace…' : 'Create workspace'}</button></div></form></section></main>`;
  }

  if (view === 'reset') {
    return `<main class="auth-screen"><section class="auth-card"><div class="eyebrow">ARCHON AI / ACCOUNT RECOVERY</div><h1>Reset your password</h1><p>Enter a one-time reset token issued by your organization administrator along with a new password.</p>${tabs}<form data-form="reset-password" class="auth-form"><label>One-time reset token<input name="token" type="text" required placeholder="archon_rst_..."></label><label>New password (min 8 characters)<input name="newPassword" type="password" autocomplete="new-password" required minlength="8" placeholder="At least 8 characters"></label>${state.authError ? `<div class="form-error" role="alert">${esc(state.authError)}</div>` : ''}<div class="auth-actions"><button class="button primary" type="submit">${state.authLoading ? 'Updating password…' : 'Update password'}</button></div></form><div class="demo-creds"><strong>Need a reset token?</strong><span>Ask an organization owner or admin to generate a 15-minute recovery token from Admin panel → Organization members.</span></div></section></main>`;
  }

  const demoSection = boot.demoMode
    ? `<div class="demo-creds"><strong>Demo testing account</strong><span>Username: <code>demo</code> (or <code>demo@archon.dev</code>)</span><span>Password: <code>demo1234</code></span></div>`
    : '';

  return `<main class="auth-screen"><section class="auth-card"><div class="eyebrow">ARCHON AI / CONTROL PLANE</div><h1>Sign in to your AI infrastructure</h1><p>Connect to your Archon API to manage projects, vector backends, storage buckets, secrets, API keys, and audit events.</p>${tabs}<form data-form="login" class="auth-form"><label>Username or Email<input name="email" type="text" autocomplete="username" required placeholder="${boot.demoMode ? 'demo or demo@archon.dev' : 'admin@archon.local'}"></label><label>Password<input name="password" type="password" autocomplete="current-password" required placeholder="${boot.demoMode ? 'demo1234' : 'Enter password'}"></label>${state.authError ? `<div class="form-error" role="alert">${esc(state.authError)}</div>` : ''}<div class="auth-actions"><button class="button primary" type="submit">${state.authLoading ? 'Signing in…' : 'Sign in'}</button>${boot.demoMode ? `<button class="button" type="button" data-action="fill-demo">Fill demo credentials</button>` : ''}</div></form>${demoSection}</section></main>`;
}

function parseCpuToCores(val) {
  const s = String(val || '0').trim();
  if (s.endsWith('m')) return Number.parseFloat(s.slice(0, -1)) / 1000;
  return Number.parseFloat(s) || 0;
}

function parseMemToGi(val) {
  const s = String(val || '0').trim();
  if (s.endsWith('Mi')) return Math.round((Number.parseFloat(s.slice(0, -2)) / 1024) * 100) / 100;
  if (s.endsWith('Gi')) return Number.parseFloat(s.slice(0, -2)) || 0;
  return Number.parseFloat(s) || 0;
}

export function liveProjects(state) {
  const selectedName = state.selectedProject || state.projects[0]?.metadata?.name || '';
  if (state.subroute && state.projects.some((p) => p.metadata?.name === state.subroute)) {
    return projectDetail(state, state.projects.find((p) => p.metadata?.name === state.subroute));
  }

  const query = state.filters.projectQuery.toLowerCase();
  const envFilter = state.filters.projectEnv;
  const filtered = state.projects.filter((p) => {
    const matchesQuery =
      !query ||
      p.metadata?.name?.toLowerCase().includes(query) ||
      p.spec?.displayName?.toLowerCase().includes(query);
    const matchesEnv = envFilter === 'all' || p.spec?.environment === envFilter;
    return matchesQuery && matchesEnv;
  });

  const totalCpuUsed = state.allocations.reduce((sum, a) => sum + parseCpuToCores(a.requested?.cpu), 0);
  const totalMemUsed = state.allocations.reduce((sum, a) => sum + parseMemToGi(a.requested?.memory), 0);
  const totalStorageUsed = state.allocations.reduce((sum, a) => sum + parseMemToGi(a.requested?.storage), 0);
  const activeProject = state.projects.find((p) => p.metadata?.name === selectedName) || state.projects[0];
  const memPct = Math.min(100, Math.round((totalMemUsed / 2) * 100));

  return `${pageHead('OPERATE / PROJECTS', 'Projects', 'Organize environments, resources, capacity, and team access around an AI application.', 'new-project')}
  <div class="project-summary-grid">
    <div class="summary-card"><span class="summary-icon">◇</span><div><b class="num">${String(state.projects.length).padStart(2, '0')}</b><small>Active projects</small></div></div>
    <div class="summary-card"><span class="summary-icon blue">◈</span><div><b class="num">${String(state.databases.length).padStart(2, '0')}</b><small>Databases in ${esc(selectedName || 'none')}</small></div></div>
    <div class="summary-card"><span class="summary-icon amber">▥</span><div><b class="num">${memPct}%</b><small>Memory allocated</small></div></div>
    <div class="summary-card"><span class="summary-icon">⌁</span><div><b>${esc((activeProject?.spec?.region || 'local').toUpperCase())}</b><small>Deployment profile</small></div></div>
  </div>
  ${state.projectsError ? `<div class="form-error" role="alert">${esc(state.projectsError)}</div>` : ''}
  <div class="project-layout">
    <section class="panel">
      <div class="panel-heading"><div><h2>Project inventory</h2><p>${state.projectsLoading ? 'Loading projects…' : 'Select a project to inspect resources, edit spec, or manage allocations.'}</p></div><span class="tag">API-BACKED</span></div>
      ${
        state.projects.length
          ? `<div class="live-project-list">${state.projects
              .map((project) => {
                const name = project.metadata?.name || 'unnamed';
                const isSelected = name === selectedName;
                const initials = name.slice(0, 2).toUpperCase();
                return `<div class="project-card ${isSelected ? 'active' : ''}">
                  <div class="project-card-head">
                    <div class="project-title">
                      <span class="project-icon large">${esc(initials)}</span>
                      <div>
                        <h3>${esc(project.spec?.displayName || name)}</h3>
                        <p>${esc(name)} · ${esc(project.spec?.environment || 'development')} · ${esc(project.spec?.region || 'local')}</p>
                      </div>
                    </div>
                    ${status(project.status?.phase || 'Pending')}
                  </div>
                  <div class="project-card-footer" style="margin-top:14px">
                    <button class="button small ${isSelected ? 'primary' : ''}" data-action="select-project" data-project="${esc(name)}">${isSelected ? 'Selected' : 'Select'}</button>
                    <a class="button small" href="#/projects/${esc(name)}">Details</a>
                    <button class="button small" data-action="edit-project" data-project="${esc(name)}">Edit</button>
                    <a class="panel-link" href="#/resources">Resources ↗</a>
                  </div>
                </div>`;
              })
              .join('')}</div>`
          : `<div class="empty-state"><div class="empty-mark">◇</div><h3>No projects yet</h3><p>Create your first AI infrastructure project to start adding vector databases and allocations.</p><button class="button primary" data-action="new-project">＋ Create project</button></div>`
      }
    </section>
    <section class="panel">
      <div class="panel-heading"><div><h2>Project capacity</h2><p>${esc(selectedName || 'No project selected')} desired allocation vs local profile.</p></div><span class="tag">LIVE</span></div>
      ${allocationBar('CPU', Math.round(totalCpuUsed * 100) / 100, 2, 'cores')}
      ${allocationBar('Memory', Math.round(totalMemUsed * 100) / 100, 2, 'GiB')}
      ${allocationBar('Storage', Math.round(totalStorageUsed * 100) / 100, 50, 'GiB')}
      <div class="allocation-note"><span>!</span><p>GPU capacity is unavailable on this local host. CPU-only practice remains supported.</p></div>
    </section>
  </div>
  <section class="panel">
    <div class="panel-heading"><div><h2>All projects</h2><p>Search and filter organization projects.</p></div></div>
    <div class="filter-row">
      <input class="filter-input" data-filter="projectQuery" value="${esc(state.filters.projectQuery)}" placeholder="Search projects by name" aria-label="Search projects" />
      <select class="filter-select" data-filter="projectEnv" aria-label="Filter environment">
        <option value="all" ${envFilter === 'all' ? 'selected' : ''}>All environments</option>
        <option value="development" ${envFilter === 'development' ? 'selected' : ''}>development</option>
        <option value="staging" ${envFilter === 'staging' ? 'selected' : ''}>staging</option>
        <option value="production" ${envFilter === 'production' ? 'selected' : ''}>production</option>
      </select>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Name</th><th>Environment</th><th>Region</th><th>Generation</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          ${
            filtered.length
              ? filtered
                  .map(
                    (p) => `<tr>
                      <td><a class="table-link" href="#/projects/${esc(p.metadata?.name)}">${esc(p.metadata?.name)}</a><small class="table-sub">${esc(p.spec?.displayName || '')}</small></td>
                      <td><span class="tag">${esc(p.spec?.environment || 'development')}</span></td>
                      <td class="muted">${esc(p.spec?.region || 'local')}</td>
                      <td class="num muted">v${esc(p.metadata?.generation || 1)}</td>
                      <td>${status(p.status?.phase || 'Ready')}</td>
                      <td><div class="row-actions"><button class="button small" data-action="edit-project" data-project="${esc(p.metadata?.name)}">Edit</button><button class="button small danger" data-action="delete-project" data-project="${esc(p.metadata?.name)}">Delete</button></div></td>
                    </tr>`,
                  )
                  .join('')
              : `<tr><td colspan="6" class="muted">No matching projects.</td></tr>`
          }
        </tbody>
      </table>
    </div>
  </section>`;
}

function projectDetail(state, project) {
  const name = project.metadata?.name || '';
  return `${pageHead('OPERATE / PROJECT DETAIL', project.spec?.displayName || name, project.spec?.description || 'Project configuration, resources, and lifecycle state.', 'new-resource')}
  <div class="filter-row">
    <a class="button small" href="#/projects">← Back to projects</a>
    <button class="button small" data-action="edit-project" data-project="${esc(name)}">Edit project</button>
    <button class="button small" data-action="view-yaml" data-kind="Project" data-name="${esc(name)}">View YAML</button>
    <button class="button small danger" data-action="delete-project" data-project="${esc(name)}">Delete project</button>
  </div>
  <div class="dashboard-grid">
    <section class="panel">
      <div class="panel-heading"><div><h2>Project specification</h2><p>API contract metadata and desired state.</p></div>${status(project.status?.phase || 'Ready')}</div>
      <div class="detail-kv">
        <div><span>Metadata Name</span><strong>${esc(name)}</strong></div>
        <div><span>UID</span><strong class="mono">${esc(project.metadata?.uid || '—')}</strong></div>
        <div><span>Environment</span><strong>${esc(project.spec?.environment || 'development')}</strong></div>
        <div><span>Region</span><strong>${esc(project.spec?.region || 'local')}</strong></div>
        <div><span>Generation</span><strong class="num">${esc(project.metadata?.generation || 1)}</strong></div>
        <div><span>Last Reconciled</span><strong>${formatTimeAgo(project.status?.lastReconciledAt)}</strong></div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-heading"><div><h2>Backend services in ${esc(name)}</h2><p>Databases, storage buckets, agent functions, and models.</p></div><div class="row-actions"><button class="button small" data-action="new-database">＋ Database</button><button class="button small" data-action="new-bucket">＋ Bucket</button></div></div>
      <div class="resource-list">
        ${state.databases
          .map(
            (d) => `<a class="resource-row" href="#/databases"><span class="resource-icon">◈</span><span><strong>${esc(d.metadata?.name)}</strong><small>Database · ${esc(d.spec?.engine)} · ${esc(d.spec?.storage?.size)}</small></span>${status(d.status?.phase || 'Ready')}</a>`,
          )
          .join('')}
        ${state.buckets
          .map(
            (b) => `<a class="resource-row" href="#/storage"><span class="resource-icon">▤</span><span><strong>${esc(b.metadata?.name)}</strong><small>StorageBucket · ${esc(b.spec?.visibility)} · ${b.status?.objectCount ?? 0} objects</small></span>${status(b.status?.phase || 'Ready')}</a>`,
          )
          .join('')}
        ${state.functions
          .map(
            (fn) => `<a class="resource-row" href="#/functions"><span class="resource-icon">✦</span><span><strong>${esc(fn.metadata?.name)}</strong><small>AgentFunction · ${esc(fn.spec?.runtime)} · ${esc(fn.spec?.isolation)}</small></span>${status(fn.status?.phase || 'Ready')}</a>`,
          )
          .join('')}
        ${state.models
          .map(
            (m) => `<a class="resource-row" href="#/models"><span class="resource-icon">◎</span><span><strong>${esc(m.metadata?.alias)}</strong><small>ModelEndpoint · ${esc(m.spec?.provider)} / ${esc(m.spec?.modelName)}</small></span>${status(m.status?.phase || 'Ready')}</a>`,
          )
          .join('')}
        ${
          !state.databases.length && !state.buckets.length && !state.functions.length && !state.models.length
            ? `<div class="empty-state"><h3>No backend services in this project</h3><p>Create a vector database or storage bucket to get started.</p></div>`
            : ''
        }
      </div>
    </section>
  </div>
  <section class="panel" style="margin-top:18px">
    <div class="panel-heading"><div><h2>Project access &amp; RBAC members</h2><p>Organization owners and admins have workspace-wide access. Operators, developers, and viewers require explicit project membership.</p></div>${['owner', 'admin'].includes(state.user?.Role) ? `<button class="button small primary" data-action="add-project-member" data-project="${esc(name)}">＋ Grant project access</button>` : ''}</div>
    ${
      state.projectMembers.length
        ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Member</th><th>Email</th><th>Project role</th><th>Status</th><th>Actions</th></tr></thead><tbody>${state.projectMembers
            .map(
              (m) => `<tr>
                <td><strong>${esc(m.displayName || m.username)}</strong><small class="table-sub">@${esc(m.username || '')}</small></td>
                <td class="muted">${esc(m.email || '')}</td>
                <td><span class="tag">${esc(m.role)}</span></td>
                <td>${status(m.status || 'active')}</td>
                <td>${['owner', 'admin'].includes(state.user?.Role) ? `<button class="button small danger" data-action="remove-project-member" data-project="${esc(name)}" data-userid="${esc(m.userId)}">Revoke</button>` : '<span class="muted">—</span>'}</td>
              </tr>`,
            )
            .join('')}</tbody></table></div>`
        : `<div class="empty-state"><h3>No explicit project grants yet</h3><p>Grant project access to developers, operators, or viewers in your organization.</p></div>`
    }
  </section>`;
}
