import { state } from './state.js';
import * as api from './api.js';
import { modal, toast, esc } from './components.js';
import { resources, operations, admin, audit, settings, overview } from './routes.js';
import { databasesView, storageView, functionsView, modelsView, secretsView } from './services-routes.js';
import { loginScreen, liveProjects } from './live-routes.js';

function toYaml(obj, indent = 0) {
  const pad = '  '.repeat(indent);
  return Object.entries(obj || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => {
      if (Array.isArray(v)) {
        if (!v.length) return `${pad}${k}: []`;
        return `${pad}${k}:\n` + v.map((item) => `${pad}  - ${typeof item === 'object' ? JSON.stringify(item) : item}`).join('\n');
      }
      if (typeof v === 'object') {
        const keys = Object.keys(v);
        if (!keys.length) return `${pad}${k}: {}`;
        return `${pad}${k}:\n${toYaml(v, indent + 1)}`;
      }
      return `${pad}${k}: ${v}`;
    })
    .join('\n');
}

export function boot() {
  const app = document.querySelector('#app');
  const crumb = document.querySelector('#page-crumb');
  const pages = {
    overview: () => overview(state),
    projects: () => liveProjects(state),
    databases: () => databasesView(state),
    storage: () => storageView(state),
    functions: () => functionsView(state),
    models: () => modelsView(state),
    secrets: () => secretsView(state),
    resources: () => resources(state),
    operations: () => operations(state),
    admin: () => admin(state),
    audit: () => audit(state),
    settings: () => settings(state),
  };

  function syncChrome() {
    const activeName = state.selectedProject || state.projects[0]?.metadata?.name || 'no-project';
    const activeProject = state.projects.find((p) => p.metadata?.name === activeName);
    const orgSwitcher = document.querySelector('.context-switcher b');
    const orgCrumb = document.querySelector('.breadcrumbs span');
    const projSwitcherB = document.querySelector('.project-switcher b');
    const projSwitcherSmall = document.querySelector('.project-switcher small');
    const projIcon = document.querySelector('.project-icon');
    const userNameEl = document.querySelector('.user-card b');
    const userRoleEl = document.querySelector('.user-card small');
    const userAvatarEl = document.querySelector('.user-card .avatar');
    const notifDot = document.querySelector('[data-action="notifications"] em');

    if (orgSwitcher) orgSwitcher.textContent = state.settings.organizationName;
    if (orgCrumb) orgCrumb.textContent = state.settings.organizationName;
    if (projSwitcherB) projSwitcherB.textContent = activeName;
    if (projSwitcherSmall) projSwitcherSmall.textContent = activeProject?.spec?.environment || 'development';
    if (projIcon) projIcon.textContent = activeName.slice(0, 2).toUpperCase();
    if (userNameEl) userNameEl.textContent = state.user?.DisplayName || state.user?.Username || 'user';
    if (userRoleEl) userRoleEl.textContent = state.user?.Role || 'member';
    if (userAvatarEl) {
      const label = state.user?.DisplayName || state.user?.Email || 'AR';
      userAvatarEl.textContent = label.slice(0, 2).toUpperCase();
    }
    if (notifDot) notifDot.style.display = state.unreadNotifications > 0 ? 'block' : 'none';
  }

  function render() {
    document.body.classList.toggle('auth-mode', !state.token);
    if (!state.token) {
      app.innerHTML = loginScreen(state);
      return;
    }
    syncChrome();
    const raw = location.hash.replace(/^#\/?/, '') || 'overview';
    const parts = raw.split('/');
    state.route = parts[0];
    state.subroute = parts.slice(1).join('/');
    app.innerHTML = (pages[state.route] || pages.overview)();
    crumb.textContent =
      state.subroute === 'allocation'
        ? 'Resource allocation'
        : state.route === 'projects' && state.subroute
          ? `Projects / ${state.subroute}`
          : state.route === 'overview'
            ? 'Overview'
            : state.route[0].toUpperCase() + state.route.slice(1);
    document.querySelectorAll('[data-route]').forEach((link) => link.classList.toggle('active', link.dataset.route === state.route));
  }

  function handleUnauthorized(error) {
    if (error.status === 401) {
      state.token = '';
      state.authError = 'Your session expired. Please sign in again.';
    }
  }

  async function loadSelectedDbRecords(projectName, dbName) {
    if (!projectName || !dbName) {
      state.dbRecords = [];
      return;
    }
    try {
      const res = await api.listDatabaseRecords(state.token, projectName, dbName);
      state.dbRecords = res.items || [];
    } catch (_) {
      state.dbRecords = [];
    }
  }

  async function loadSelectedBucketObjects(projectName, bucketName) {
    if (!projectName || !bucketName) {
      state.bucketObjects = [];
      return;
    }
    try {
      const res = await api.listBucketObjects(state.token, projectName, bucketName);
      state.bucketObjects = res.items || [];
    } catch (_) {
      state.bucketObjects = [];
    }
  }

  async function loadProjectResources(projectName) {
    if (!projectName) {
      state.databases = [];
      state.selectedDatabase = '';
      state.dbRecords = [];
      state.buckets = [];
      state.selectedBucket = '';
      state.bucketObjects = [];
      state.functions = [];
      state.models = [];
      state.secrets = [];
      state.allocations = [];
      state.resources = state.projects.map((p) => ({
        name: p.metadata?.name || 'unnamed',
        type: 'Project',
        status: p.status?.phase || 'Ready',
        detail: `${p.spec?.environment || 'development'} · ${p.spec?.region || 'local'}`,
        updatedAt: p.status?.lastReconciledAt,
        route: `#/projects/${p.metadata?.name || ''}`,
      }));
      return;
    }
    state.databasesLoading = true;
    state.databasesError = '';
    try {
      const [dbRes, bucketRes, fnRes, modelRes, secretRes, allocRes] = await Promise.all([
        api.listDatabases(state.token, projectName),
        api.listBuckets(state.token, projectName),
        api.listFunctions(state.token, projectName),
        api.listModels(state.token, projectName),
        api.listSecrets(state.token, projectName),
        api.listAllocations(state.token, projectName),
      ]);
      state.databases = dbRes.items || [];
      state.buckets = bucketRes.items || [];
      state.functions = fnRes.items || [];
      state.models = modelRes.items || [];
      state.secrets = secretRes.items || [];
      state.vaultMode = secretRes.vaultMode || state.vaultMode;
      state.allocations = allocRes.items || [];

      if (!state.selectedDatabase || !state.databases.some((d) => d.metadata?.name === state.selectedDatabase)) {
        state.selectedDatabase = state.databases[0]?.metadata?.name || '';
      }
      if (!state.selectedBucket || !state.buckets.some((b) => b.metadata?.name === state.selectedBucket)) {
        state.selectedBucket = state.buckets[0]?.metadata?.name || '';
      }
      await Promise.all([
        loadSelectedDbRecords(projectName, state.selectedDatabase),
        loadSelectedBucketObjects(projectName, state.selectedBucket),
      ]);

      state.resources = [
        ...state.projects.map((p) => ({
          name: p.metadata?.name || 'unnamed',
          type: 'Project',
          status: p.status?.phase || 'Ready',
          detail: `${p.spec?.environment || 'development'} · ${p.spec?.region || 'local'}`,
          updatedAt: p.status?.lastReconciledAt,
          route: `#/projects/${p.metadata?.name || ''}`,
        })),
        ...state.databases.map((d) => ({
          name: d.metadata?.name || 'unnamed',
          type: 'DatabaseInstance',
          status: d.status?.phase || 'Ready',
          detail: `${d.spec?.engine || 'qdrant'} · ${d.spec?.plan || 'default'} · ${d.spec?.storage?.size || '20Gi'}`,
          updatedAt: d.status?.lastReconciledAt,
          route: '#/databases',
        })),
        ...state.buckets.map((b) => ({
          name: b.metadata?.name || 'unnamed',
          type: 'StorageBucket',
          status: b.status?.phase || 'Ready',
          detail: `${b.spec?.visibility || 'private'} · ${b.status?.objectCount ?? 0} objects`,
          updatedAt: b.status?.lastReconciledAt,
          route: '#/storage',
        })),
        ...state.functions.map((fn) => ({
          name: fn.metadata?.name || 'unnamed',
          type: 'AgentFunction',
          status: fn.status?.phase || 'Ready',
          detail: `${fn.spec?.runtime || 'python3.12'} · ${fn.spec?.isolation || 'sandbox'}`,
          updatedAt: fn.status?.lastReconciledAt,
          route: '#/functions',
        })),
        ...state.models.map((m) => ({
          name: m.metadata?.alias || 'unnamed',
          type: 'ModelEndpoint',
          status: m.status?.phase || 'Ready',
          detail: `${m.spec?.provider || 'ollama'} · ${m.spec?.modelName || ''}`,
          updatedAt: m.status?.lastCheckedAt,
          route: '#/models',
        })),
      ];
    } catch (error) {
      handleUnauthorized(error);
      state.databases = [];
      state.databasesError = error.message;
    } finally {
      state.databasesLoading = false;
    }
  }

  async function loadControlPlaneData() {
    state.projectsLoading = true;
    try {
      const [projRes, memRes, keyRes, opsRes, auditRes, clusterRes, settingsRes] = await Promise.all([
        api.listProjects(state.token),
        api.listOrganizationMembers(state.token),
        api.listApiKeys(state.token),
        api.listOperations(state.token),
        api.listAuditEvents(state.token),
        api.getClusterStatus(state.token),
        api.getSettings(state.token),
      ]);
      state.projects = projRes.items || [];
      state.members = memRes.items || [];
      state.apiKeys = keyRes.items || [];
      state.operations = opsRes.items || [];
      state.auditEvents = auditRes.items || [];
      state.clusterStatus = clusterRes;
      state.settings = settingsRes;
      state.projectsError = '';

      if (!state.selectedProject || !state.projects.some((p) => p.metadata?.name === state.selectedProject)) {
        state.selectedProject = state.projects[0]?.metadata?.name || '';
        if (state.selectedProject) localStorage.setItem('archon_selected_project', state.selectedProject);
      }
      await loadProjectResources(state.selectedProject);
    } catch (error) {
      handleUnauthorized(error);
      state.projectsError = error.message;
    } finally {
      state.projectsLoading = false;
    }
  }

  async function refreshOperationsAndAudit() {
    const [opsRes, auditRes, clusterRes] = await Promise.all([
      api.listOperations(state.token),
      api.listAuditEvents(state.token),
      api.getClusterStatus(state.token),
    ]);
    state.operations = opsRes.items || [];
    state.auditEvents = auditRes.items || [];
    state.clusterStatus = clusterRes;
  }

  async function loadBootstrapStatus() {
    try {
      state.bootstrapStatus = await api.getBootstrapStatus();
      if (state.bootstrapStatus?.vaultMode) state.vaultMode = state.bootstrapStatus.vaultMode;
    } catch (_) {
      /* ignore */
    }
  }

  async function loadSession() {
    await loadBootstrapStatus();
    if (!state.token) return render();
    try {
      state.user = await api.me(state.token);
      await loadControlPlaneData();
    } catch (error) {
      state.token = '';
      state.authError = error.status === 401 ? 'Your session expired. Please sign in again.' : error.message;
    }
    render();
  }

  document.addEventListener('input', (event) => {
    const filterKey = event.target.dataset?.filter;
    if (!filterKey) return;
    state.filters[filterKey] = event.target.value;
    const pos = event.target.selectionStart;
    render();
    const nextEl = document.querySelector(`[data-filter="${filterKey}"]`);
    if (nextEl && typeof nextEl.setSelectionRange === 'function') {
      nextEl.focus();
      nextEl.setSelectionRange(pos, pos);
    }
  });

  document.addEventListener('change', async (event) => {
    const filterKey = event.target.dataset?.filter;
    if (filterKey) {
      state.filters[filterKey] = event.target.value;
      render();
      return;
    }
    const memberId = event.target.dataset?.memberRole;
    if (memberId) {
      try {
        await api.updateOrganizationMember(state.token, memberId, { role: event.target.value });
        state.members = (await api.listOrganizationMembers(state.token)).items || [];
        await refreshOperationsAndAudit();
        toast(`Updated member role to ${event.target.value}`);
        render();
      } catch (error) {
        toast(error.message);
        render();
      }
    }
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-form]');
    if (!form) return;
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const formName = form.dataset.form;
    const submit = form.querySelector('button[type="submit"]');
    const errBox = form.querySelector('.form-error');

    if (formName === 'bootstrap') {
      state.authLoading = true;
      state.authError = '';
      render();
      try {
        const result = await api.bootstrapOwner({
          displayName: values.displayName,
          username: values.username,
          email: values.email,
          password: values.password,
        });
        state.token = result.token;
        state.authLoading = false;
        await loadSession();
        toast('Owner account created');
      } catch (error) {
        state.authLoading = false;
        state.authError = error.message;
        render();
      }
      return;
    }

    if (formName === 'login') {
      state.authLoading = true;
      state.authError = '';
      render();
      try {
        const result = await api.login(values.email, values.password);
        state.token = result.token;
        state.authLoading = false;
        await loadSession();
      } catch (error) {
        state.authLoading = false;
        state.authError = error.status === 401 ? 'Username/email or password is incorrect.' : error.message;
        render();
      }
      return;
    }

    if (submit) submit.disabled = true;
    try {
      if (formName === 'project') {
        await api.createProject(state.token, values);
        state.selectedProject = values.name;
        localStorage.setItem('archon_selected_project', values.name);
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        location.hash = '#/projects';
        toast(`Project "${values.name}" created`);
      } else if (formName === 'edit-project') {
        await api.updateProject(state.token, values.name, Number(values.generation), {
          displayName: values.displayName,
          description: values.description,
          environment: values.environment,
          region: values.region,
        });
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        toast(`Project "${values.name}" updated`);
      } else if (formName === 'database') {
        const projectName = values.project || state.selectedProject;
        state.selectedProject = projectName;
        state.selectedDatabase = values.name;
        await api.createDatabase(state.token, projectName, values);
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        location.hash = '#/databases';
        toast(`Database "${values.name}" created`);
      } else if (formName === 'db-record') {
        const metadata = values.metadata?.trim() ? JSON.parse(values.metadata) : {};
        await api.upsertDatabaseRecord(state.token, state.selectedProject, values.dbName, {
          id: values.id?.trim() || undefined,
          text: values.text,
          metadata,
          dimensions: Number(values.dimensions) || 1536,
        });
        document.querySelector('#modal-root').innerHTML = '';
        await loadSelectedDbRecords(state.selectedProject, values.dbName);
        await refreshOperationsAndAudit();
        toast('Vector record upserted');
      } else if (formName === 'bucket') {
        const projectName = values.project || state.selectedProject;
        state.selectedProject = projectName;
        state.selectedBucket = values.name;
        await api.createBucket(state.token, projectName, values);
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        location.hash = '#/storage';
        toast(`Storage bucket "${values.name}" created`);
      } else if (formName === 'text-object') {
        await api.putBucketObject(state.token, state.selectedProject, values.bucket, {
          key: values.key,
          contentType: values.contentType || 'text/plain',
          content: values.content || '',
          isBase64: false,
        });
        document.querySelector('#modal-root').innerHTML = '';
        await loadProjectResources(state.selectedProject);
        await refreshOperationsAndAudit();
        toast(`Saved "${values.key}"`);
      } else if (formName === 'upload-object') {
        const fileInput = form.querySelector('input[name="file"]');
        const file = fileInput?.files?.[0];
        if (!file) throw new Error('Choose a file to upload');
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = String(reader.result || '');
            resolve(res.includes(',') ? res.split(',')[1] : res);
          };
          reader.onerror = () => reject(new Error('Failed to read selected file'));
          reader.readAsDataURL(file);
        });
        const key = (values.key || '').trim() || file.name;
        await api.putBucketObject(state.token, state.selectedProject, values.bucket, {
          key,
          contentType: file.type || 'application/octet-stream',
          content: base64,
          isBase64: true,
        });
        document.querySelector('#modal-root').innerHTML = '';
        await loadProjectResources(state.selectedProject);
        await refreshOperationsAndAudit();
        toast(`Uploaded "${key}"`);
      } else if (formName === 'signed-url') {
        const signed = await api.createSignedUrl(state.token, state.selectedProject, values.bucket, {
          key: values.key,
          method: values.method,
          expiresInSeconds: Number(values.expiresInSeconds) || 900,
        });
        await refreshOperationsAndAudit();
        const fullUrl = `${location.origin}${signed.url}`;
        modal(
          `Signed URL · ${signed.key}`,
          `<p>Issued HMAC-SHA256 <strong>${esc(signed.method)}</strong> URL valid until ${esc(new Date(signed.expiresAt).toLocaleString())}.</p>
          <pre class="yaml-pre" style="word-break:break-all;white-space:pre-wrap">${esc(fullUrl)}</pre>`,
          `<button class="button" data-action="copy-text" data-copy="${esc(fullUrl)}">Copy URL</button>${signed.method === 'GET' ? `<a class="button primary" href="${esc(signed.url)}" target="_blank" rel="noopener noreferrer">Open signed GET ↗</a>` : ''}<button class="button" data-action="close-modal">Close</button>`,
        );
        return;
      } else if (formName === 'function') {
        const projectName = values.project || state.selectedProject;
        state.selectedProject = projectName;
        await api.createFunction(state.token, projectName, values);
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        location.hash = '#/functions';
        toast(`Function "${values.name}" deployed`);
      } else if (formName === 'invoke-function') {
        let payload;
        try {
          payload = values.payload?.trim() ? JSON.parse(values.payload) : {};
        } catch {
          payload = { query: values.payload };
        }
        state.lastInvokeResult = await api.invokeFunction(state.token, state.selectedProject, values.name, payload);
        document.querySelector('#modal-root').innerHTML = '';
        await loadProjectResources(state.selectedProject);
        await refreshOperationsAndAudit();
        toast(`Invoked "${values.name}" (${state.lastInvokeResult.durationMs}ms)`);
      } else if (formName === 'model') {
        const projectName = values.project || state.selectedProject;
        state.selectedProject = projectName;
        await api.createModel(state.token, projectName, values);
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        location.hash = '#/models';
        toast(`Model "${values.alias}" connected`);
      } else if (formName === 'test-model') {
        state.lastModelResult = await api.testModel(state.token, state.selectedProject, values.alias, values.prompt);
        document.querySelector('#modal-root').innerHTML = '';
        await loadProjectResources(state.selectedProject);
        await refreshOperationsAndAudit();
        toast(`Tested "${values.alias}" (${state.lastModelResult.usage?.totalTokens || 0} est. tokens)`);
      } else if (formName === 'allocation') {
        await api.updateAllocation(state.token, state.selectedProject, values.resource, {
          requested: { cpu: values.reqCpu, memory: values.reqMemory, storage: values.reqStorage, gpu: values.reqGpu },
          limit: { cpu: values.limCpu, memory: values.limMemory, storage: values.limStorage, gpu: values.limGpu },
        });
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        toast(`Allocation updated for ${values.resource}`);
      } else if (formName === 'api-key') {
        const created = await api.createApiKey(state.token, values.name);
        state.latestApiKeyToken = created.token;
        state.apiKeys = (await api.listApiKeys(state.token)).items || [];
        await refreshOperationsAndAudit();
        document.querySelector('#modal-root').innerHTML = '';
        toast(`API key "${values.name}" created`);
      } else if (formName === 'invite-member') {
        await api.inviteOrganizationMember(state.token, values);
        state.members = (await api.listOrganizationMembers(state.token)).items || [];
        await refreshOperationsAndAudit();
        document.querySelector('#modal-root').innerHTML = '';
        toast(`Invited ${values.email}`);
      } else if (formName === 'cluster-check') {
        const res = await api.runClusterCheck(state.token, values.endpoint || '');
        state.clusterChecks = res.checks;
        state.settings = await api.getSettings(state.token);
        await refreshOperationsAndAudit();
        document.querySelector('#modal-root').innerHTML = '';
        toast(res.k3sConnected ? `Connected to ${res.k3sEndpoint}` : 'Prerequisite checks completed');
      } else if (formName === 'settings-org') {
        state.settings = await api.updateSettings(state.token, { organizationName: values.organizationName });
        await refreshOperationsAndAudit();
        document.querySelector('#modal-root').innerHTML = '';
        toast('Organization profile updated');
      } else if (formName === 'settings-env') {
        state.settings = await api.updateSettings(state.token, {
          defaultEnvironment: values.defaultEnvironment,
          defaultRegion: values.defaultRegion,
        });
        await refreshOperationsAndAudit();
        document.querySelector('#modal-root').innerHTML = '';
        toast('Default project settings updated');
      } else if (formName === 'secret') {
        const projectName = values.project || state.selectedProject;
        await api.upsertSecret(state.token, projectName, {
          name: String(values.name || '').trim().toUpperCase(),
          value: values.value,
          description: values.description || '',
        });
        document.querySelector('#modal-root').innerHTML = '';
        await loadProjectResources(projectName);
        await refreshOperationsAndAudit();
        location.hash = '#/secrets';
        toast(`Secret "${String(values.name || '').trim().toUpperCase()}" encrypted and saved`);
      }
      render();
    } catch (error) {
      if (errBox) {
        errBox.hidden = false;
        errBox.textContent = error.message;
      } else {
        toast(error.message);
      }
      if (submit) submit.disabled = false;
    }
  });

  document.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    if (action === 'fill-demo') {
      const form = document.querySelector('[data-form="login"]');
      if (form) {
        form.elements.email.value = 'demo';
        form.elements.password.value = 'demo1234';
      }
      return;
    }

    if (action === 'dismiss-notice') document.querySelector('.notice-bar')?.remove();
    if (action === 'menu') document.querySelector('.sidebar').classList.toggle('open');
    if (action === 'close-modal') document.querySelector('#modal-root').innerHTML = '';

    if (action === 'user') {
      modal(
        'Account',
        `<p><strong>${esc(state.user?.DisplayName || 'User')}</strong> (${esc(state.user?.Email || '')})</p><p class="form-note">Role: ${esc(state.user?.Role || 'owner')} · Organization: ${esc(state.settings.organizationName)}</p>`,
        '<button class="button" data-action="close-modal">Cancel</button><button class="button primary" data-action="logout">Sign out</button>',
      );
    }

    if (action === 'logout') {
      try { await api.logout(state.token); } catch (_) { /* ignore */ }
      state.token = '';
      state.user = null;
      document.querySelector('#modal-root').innerHTML = '';
      await loadBootstrapStatus();
      render();
    }

    if (action === 'context') {
      if (!state.projects.length) {
        modal('Project context', '<p>No projects exist yet. Create your first project to switch context.</p>');
        return;
      }
      modal(
        'Switch active project',
        `<div class="live-project-list">${state.projects
          .map(
            (p) => `<div class="live-project"><div><h3>${esc(p.spec?.displayName || p.metadata?.name)}</h3><p>${esc(p.metadata?.name)} · ${esc(p.spec?.environment)}</p></div><button class="button small ${p.metadata?.name === state.selectedProject ? 'primary' : ''}" data-action="select-project" data-project="${esc(p.metadata?.name)}">${p.metadata?.name === state.selectedProject ? 'Active' : 'Switch'}</button></div>`,
          )
          .join('')}</div>`,
      );
    }

    if (action === 'select-project') {
      state.selectedProject = target.dataset.project;
      localStorage.setItem('archon_selected_project', state.selectedProject);
      document.querySelector('#modal-root').innerHTML = '';
      await loadProjectResources(state.selectedProject);
      toast(`Switched active project to ${state.selectedProject}`);
      render();
    }

    if (action === 'search') {
      const results = [
        ...state.projects.map((p) => ({ label: p.metadata.name, kind: 'Project', route: `#/projects/${p.metadata.name}` })),
        ...state.databases.map((d) => ({ label: d.metadata.name, kind: `DatabaseInstance (${d.spec.engine})`, route: '#/databases' })),
        ...state.buckets.map((b) => ({ label: b.metadata.name, kind: `StorageBucket (${b.spec.visibility})`, route: '#/storage' })),
        ...state.functions.map((f) => ({ label: f.metadata.name, kind: `AgentFunction (${f.spec.runtime})`, route: '#/functions' })),
        ...state.models.map((m) => ({ label: m.metadata.alias, kind: `ModelEndpoint (${m.spec.provider})`, route: '#/models' })),
        ...state.secrets.map((s) => ({ label: s.name, kind: 'ProjectSecret (AES-256-GCM)', route: '#/secrets' })),
        ...state.members.map((m) => ({ label: m.email, kind: `Member (${m.role})`, route: '#/admin' })),
      ];
      modal(
        'Quick navigation',
        `<div class="search-results">${results
          .map(
            (item) => `<a class="resource-row" href="${esc(item.route)}" data-action="close-modal"><span><strong>${esc(item.label)}</strong><small>${esc(item.kind)}</small></span></a>`,
          )
          .join('')}</div>`,
      );
    }

    if (action === 'notifications') {
      state.unreadNotifications = 0;
      const latest = state.operations.slice(0, 5);
      modal(
        'Recent notifications',
        latest.length
          ? `<div class="activity-list">${latest
              .map((op) => `<div class="activity-item"><span class="activity-icon">${op.status === 'Ready' ? '✓' : '!'}</span><div class="activity-copy"><strong>${esc(op.action)}</strong><small>${esc(op.message)}</small></div></div>`)
              .join('')}</div>`
          : '<p>No recent notifications.</p>',
      );
      render();
    }

    if (action === 'new-project') {
      modal(
        'Create AI infrastructure project',
        `<form data-form="project" class="auth-form">
          <label>Project name (DNS slug)<input name="name" required pattern="[a-z0-9]([-a-z0-9]*[a-z0-9])?" placeholder="rag-assistant"></label>
          <label>Display name<input name="displayName" required placeholder="RAG Assistant"></label>
          <label>Description<input name="description" placeholder="Knowledge base and vector backend"></label>
          <label>Environment<select name="environment"><option value="development">development</option><option value="staging">staging</option><option value="production">production</option></select></label>
          <label>Region<input name="region" value="${esc(state.settings.defaultRegion)}"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Create project</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'edit-project') {
      const p = state.projects.find((item) => item.metadata?.name === target.dataset.project);
      if (!p) return;
      modal(
        `Edit ${p.metadata.name}`,
        `<form data-form="edit-project" class="auth-form">
          <input type="hidden" name="name" value="${esc(p.metadata.name)}">
          <input type="hidden" name="generation" value="${esc(p.metadata.generation)}">
          <label>Display name<input name="displayName" required value="${esc(p.spec?.displayName || '')}"></label>
          <label>Description<input name="description" value="${esc(p.spec?.description || '')}"></label>
          <label>Environment<select name="environment">
            ${['development', 'staging', 'production']
              .map((env) => `<option value="${env}" ${p.spec?.environment === env ? 'selected' : ''}>${env}</option>`)
              .join('')}
          </select></label>
          <label>Region<input name="region" required value="${esc(p.spec?.region || 'local')}"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Save changes</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'delete-project') {
      const p = state.projects.find((item) => item.metadata?.name === target.dataset.project);
      if (!p) return;
      modal(
        `Delete project ${p.metadata.name}?`,
        `<p>Deleting a project removes its metadata and allocations. Projects with active DatabaseInstances cannot be deleted until those databases are removed.</p>`,
        `<button class="button" data-action="close-modal">Cancel</button><button class="button danger" data-action="confirm-delete-project" data-project="${esc(p.metadata.name)}" data-gen="${esc(p.metadata.generation)}">Delete project</button>`,
      );
    }

    if (action === 'confirm-delete-project') {
      try {
        await api.deleteProject(state.token, target.dataset.project, Number(target.dataset.gen));
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        location.hash = '#/projects';
        toast(`Project "${target.dataset.project}" deleted`);
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'new-resource' || action === 'new-database') {
      if (!state.projects.length) {
        modal('Create a project first', '<p>You need at least one project before creating a DatabaseInstance.</p>');
        return;
      }
      const activeName = state.selectedProject || state.projects[0].metadata.name;
      modal(
        'Create DatabaseInstance',
        `<form data-form="database" class="auth-form">
          <label>Project<select name="project">${state.projects
            .map((p) => `<option value="${esc(p.metadata.name)}" ${p.metadata.name === activeName ? 'selected' : ''}>${esc(p.metadata.name)}</option>`)
            .join('')}</select></label>
          <label>Database name<input name="name" required pattern="[a-z0-9]([-a-z0-9]*[a-z0-9])?" placeholder="kb-vectors"></label>
          <label>Engine<select name="engine"><option value="qdrant">qdrant</option><option value="pgvector">pgvector</option><option value="chroma">chroma</option><option value="weaviate">weaviate</option><option value="milvus">milvus</option></select></label>
          <label>Plan<select name="plan"><option value="standard-1">standard-1</option><option value="standard-2">standard-2</option><option value="performance-4">performance-4</option></select></label>
          <label>Storage size<input name="storageSize" required pattern="[0-9]+(Gi|Mi|Ti)" value="20Gi"></label>
          <label>Network exposure<select name="exposure"><option value="private">private</option><option value="project">project</option><option value="public">public</option></select></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Create database</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'select-database') {
      state.selectedDatabase = target.dataset.name;
      await loadSelectedDbRecords(state.selectedProject, state.selectedDatabase);
      render();
    }

    if (action === 'new-db-record') {
      const dbName = target.dataset.db || state.selectedDatabase;
      modal(
        `Insert record · ${dbName}`,
        `<form data-form="db-record" class="auth-form">
          <input type="hidden" name="dbName" value="${esc(dbName)}">
          <label>Record ID (optional)<input name="id" placeholder="vec_doc_03"></label>
          <label>Document text<textarea name="text" rows="3" required placeholder="Knowledge chunk to embed and index"></textarea></label>
          <label>Metadata (JSON)<input name="metadata" value='{"source":"manual"}'></label>
          <label>Dimensions<input name="dimensions" type="number" value="1536" min="16" max="4096"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Insert record</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'delete-db-record') {
      try {
        await api.deleteDatabaseRecord(state.token, state.selectedProject, target.dataset.db, target.dataset.id);
        await loadSelectedDbRecords(state.selectedProject, target.dataset.db);
        await refreshOperationsAndAudit();
        toast('Record deleted');
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'new-bucket') {
      if (!state.projects.length) {
        modal('Create a project first', '<p>Create a project before provisioning storage buckets.</p>');
        return;
      }
      const activeName = state.selectedProject || state.projects[0].metadata.name;
      modal(
        'Create Storage Bucket',
        `<form data-form="bucket" class="auth-form">
          <label>Project<select name="project">${state.projects
            .map((p) => `<option value="${esc(p.metadata.name)}" ${p.metadata.name === activeName ? 'selected' : ''}>${esc(p.metadata.name)}</option>`)
            .join('')}</select></label>
          <label>Bucket name (DNS slug)<input name="name" required pattern="[a-z0-9]([-a-z0-9]*[a-z0-9])?" placeholder="agent-uploads"></label>
          <label>Visibility<select name="visibility"><option value="private">private</option><option value="project">project</option><option value="public">public</option></select></label>
          <label>Versioning<select name="versioning"><option value="true">enabled</option><option value="false">disabled</option></select></label>
          <label>Retention (days)<input name="retentionDays" type="number" value="90" min="1" max="3650"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Create bucket</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'select-bucket') {
      state.selectedBucket = target.dataset.name;
      await loadSelectedBucketObjects(state.selectedProject, state.selectedBucket);
      render();
    }

    if (action === 'delete-bucket') {
      const bucketName = target.dataset.name;
      modal(
        `Delete bucket ${bucketName}?`,
        `<p>All objects inside <strong>${esc(bucketName)}</strong> will be removed from the local MemoryStore.</p>`,
        `<button class="button" data-action="close-modal">Cancel</button><button class="button danger" data-action="confirm-delete-bucket" data-name="${esc(bucketName)}">Delete bucket</button>`,
      );
    }

    if (action === 'confirm-delete-bucket') {
      try {
        await api.deleteBucket(state.token, state.selectedProject, target.dataset.name);
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        toast(`Bucket "${target.dataset.name}" deleted`);
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'new-text-object') {
      const bucket = target.dataset.bucket || state.selectedBucket;
      modal(
        `New object in ${bucket}`,
        `<form data-form="text-object" class="auth-form">
          <input type="hidden" name="bucket" value="${esc(bucket)}">
          <label>Object key / path<input name="key" required placeholder="prompts/welcome.md"></label>
          <label>Content type<select name="contentType"><option value="text/markdown">text/markdown</option><option value="application/json">application/json</option><option value="text/plain">text/plain</option></select></label>
          <label>Content<textarea name="content" rows="6" required placeholder="# Hello Archon"></textarea></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Save object</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'upload-object') {
      const bucket = target.dataset.bucket || state.selectedBucket;
      modal(
        `Upload file to ${bucket}`,
        `<form data-form="upload-object" class="auth-form">
          <input type="hidden" name="bucket" value="${esc(bucket)}">
          <label>Choose file<input name="file" type="file" required></label>
          <label>Object key override (optional)<input name="key" placeholder="uploads/document.pdf"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Upload to bucket</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'preview-object') {
      const obj = state.bucketObjects.find((o) => o.key === target.dataset.key);
      if (!obj) return;
      modal(
        `${target.dataset.bucket} / ${obj.key}`,
        `<pre class="yaml-pre">${esc(obj.previewText || '(Binary object)')}</pre>`,
        `<button class="button" data-action="copy-text" data-copy="${esc(obj.previewText || '')}">Copy text</button><button class="button primary" data-action="close-modal">Close</button>`,
      );
    }

    if (action === 'signed-url-modal') {
      modal(
        `Generate signed URL · ${target.dataset.key}`,
        `<form data-form="signed-url" class="auth-form">
          <input type="hidden" name="bucket" value="${esc(target.dataset.bucket)}">
          <input type="hidden" name="key" value="${esc(target.dataset.key)}">
          <label>HTTP method<select name="method"><option value="GET">GET (download)</option><option value="PUT">PUT (upload)</option></select></label>
          <label>Expires in (seconds)<input name="expiresInSeconds" type="number" value="900" min="60" max="86400"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Sign URL (HMAC-SHA256)</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'delete-object') {
      try {
        await api.deleteBucketObject(state.token, state.selectedProject, target.dataset.bucket, target.dataset.key);
        await loadProjectResources(state.selectedProject);
        await refreshOperationsAndAudit();
        toast(`Deleted "${target.dataset.key}"`);
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'new-function') {
      if (!state.projects.length) {
        modal('Create a project first', '<p>Create a project before deploying an AgentFunction.</p>');
        return;
      }
      const activeName = state.selectedProject || state.projects[0].metadata.name;
      modal(
        'Deploy AgentFunction',
        `<form data-form="function" class="auth-form">
          <label>Project<select name="project">${state.projects
            .map((p) => `<option value="${esc(p.metadata.name)}" ${p.metadata.name === activeName ? 'selected' : ''}>${esc(p.metadata.name)}</option>`)
            .join('')}</select></label>
          <label>Function name<input name="name" required pattern="[a-z0-9]([-a-z0-9]*[a-z0-9])?" placeholder="rag-worker"></label>
          <label>Runtime<select name="runtime"><option value="python3.12">python3.12</option><option value="node22">node22</option></select></label>
          <label>Entrypoint<input name="entrypoint" required value="app:handle"></label>
          <label>Isolation<select name="isolation"><option value="sandbox">sandbox</option><option value="trusted">trusted</option><option value="gvisor">gvisor</option></select></label>
          <label>Vector DB binding (optional)<select name="vectorBinding"><option value="">None</option>${state.databases
            .map((d) => `<option value="${esc(d.metadata.name)}">${esc(d.metadata.name)}</option>`)
            .join('')}</select></label>
          <label>Storage bucket binding (optional)<select name="storageBinding"><option value="">None</option>${state.buckets
            .map((b) => `<option value="${esc(b.metadata.name)}">${esc(b.metadata.name)}</option>`)
            .join('')}</select></label>
          <label>Model alias binding (optional)<select name="modelBinding"><option value="">None</option>${state.models
            .map((m) => `<option value="${esc(m.metadata.alias)}">${esc(m.metadata.alias)}</option>`)
            .join('')}</select></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Deploy function</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'invoke-function-modal') {
      modal(
        `Invoke ${target.dataset.name}`,
        `<form data-form="invoke-function" class="auth-form">
          <input type="hidden" name="name" value="${esc(target.dataset.name)}">
          <label>JSON payload<textarea name="payload" rows="4">{"query":"How do I rotate my API key?"}</textarea></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Run invocation</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'delete-function') {
      try {
        await api.deleteFunction(state.token, state.selectedProject, target.dataset.name);
        await loadControlPlaneData();
        toast(`Function "${target.dataset.name}" deleted`);
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'dismiss-invoke-result') {
      state.lastInvokeResult = null;
      render();
    }

    if (action === 'new-model') {
      if (!state.projects.length) {
        modal('Create a project first', '<p>Create a project before connecting a ModelEndpoint.</p>');
        return;
      }
      const activeName = state.selectedProject || state.projects[0].metadata.name;
      modal(
        'Connect Model Endpoint',
        `<form data-form="model" class="auth-form">
          <label>Project<select name="project">${state.projects
            .map((p) => `<option value="${esc(p.metadata.name)}" ${p.metadata.name === activeName ? 'selected' : ''}>${esc(p.metadata.name)}</option>`)
            .join('')}</select></label>
          <label>Alias<input name="alias" required pattern="[a-z0-9]([-a-z0-9]*[a-z0-9])?" placeholder="embed-model"></label>
          <label>Provider<select name="provider"><option value="ollama">ollama</option><option value="vllm">vllm</option><option value="openai-compatible">openai-compatible</option><option value="anthropic-compatible">anthropic-compatible</option></select></label>
          <label>Model ID<input name="modelName" required placeholder="qwen2.5:7b"></label>
          <label>Endpoint URL<input name="endpointUrl" required value="http://127.0.0.1:11434"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Connect model</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'test-model-modal') {
      modal(
        `Test model · ${target.dataset.alias}`,
        `<form data-form="test-model" class="auth-form">
          <input type="hidden" name="alias" value="${esc(target.dataset.alias)}">
          <label>Prompt<textarea name="prompt" rows="3">Summarize the support-bot setup in one sentence.</textarea></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Run gateway test</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'delete-model') {
      try {
        await api.deleteModel(state.token, state.selectedProject, target.dataset.alias);
        await loadControlPlaneData();
        toast(`Model "${target.dataset.alias}" removed`);
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'dismiss-model-result') {
      state.lastModelResult = null;
      render();
    }

    if (action === 'new-secret' || action === 'rotate-secret') {
      if (!state.projects.length) {
        modal('Create a project first', '<p>Create a project before storing project secrets.</p>');
        return;
      }
      const activeName = state.selectedProject || state.projects[0].metadata.name;
      const isRotate = action === 'rotate-secret';
      const secretName = target.dataset.name || '';
      const secretDesc = target.dataset.description || '';
      modal(
        isRotate ? `Rotate secret · ${secretName}` : 'Add encrypted secret',
        `<form data-form="secret" class="auth-form">
          <label>Project<select name="project">${state.projects
            .map((p) => `<option value="${esc(p.metadata.name)}" ${p.metadata.name === activeName ? 'selected' : ''}>${esc(p.metadata.name)}</option>`)
            .join('')}</select></label>
          <label>Secret name (UPPER_SNAKE_CASE)<input name="name" required pattern="[A-Z][A-Z0-9_]{1,63}" value="${esc(secretName)}" ${isRotate ? 'readonly' : ''} placeholder="OPENAI_API_KEY"></label>
          <label>${isRotate ? 'New secret value' : 'Secret value (write-only)'}<input name="value" type="password" required autocomplete="new-password" placeholder="sk-..."></label>
          <label>Description (optional)<input name="description" value="${esc(secretDesc)}" placeholder="Provider API key for chat-llm"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">${isRotate ? 'Rotate secret' : 'Encrypt & save'}</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'delete-secret') {
      try {
        await api.deleteSecret(state.token, state.selectedProject, target.dataset.name);
        await loadProjectResources(state.selectedProject);
        await refreshOperationsAndAudit();
        toast(`Secret "${target.dataset.name}" deleted`);
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'delete-database') {
      const db = state.databases.find((d) => d.metadata?.name === target.dataset.name);
      if (!db) return;
      modal(
        `Delete database ${db.metadata.name}?`,
        `<p>This deprovisions the <strong>${esc(db.spec?.engine)}</strong> DatabaseInstance and removes its stored vectors from project <strong>${esc(db.metadata.project)}</strong>.</p>`,
        `<button class="button" data-action="close-modal">Cancel</button><button class="button danger" data-action="confirm-delete-database" data-project="${esc(db.metadata.project)}" data-name="${esc(db.metadata.name)}" data-gen="${esc(db.metadata.generation)}">Delete database</button>`,
      );
    }

    if (action === 'confirm-delete-database') {
      try {
        await api.deleteDatabase(state.token, target.dataset.project, target.dataset.name, Number(target.dataset.gen));
        document.querySelector('#modal-root').innerHTML = '';
        await loadControlPlaneData();
        toast(`Database "${target.dataset.name}" deleted`);
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'view-yaml') {
      const { kind, name } = target.dataset;
      let obj = null;
      if (kind === 'Project') obj = state.projects.find((p) => p.metadata?.name === name);
      else if (kind === 'DatabaseInstance') obj = state.databases.find((d) => d.metadata?.name === name);
      else if (kind === 'StorageBucket') obj = state.buckets.find((b) => b.metadata?.name === name);
      else if (kind === 'AgentFunction') obj = state.functions.find((f) => f.metadata?.name === name);
      else if (kind === 'ModelEndpoint') obj = state.models.find((m) => m.metadata?.alias === name);
      if (!obj) return;
      const yaml = toYaml(obj);
      modal(
        `${kind} / ${name}`,
        `<pre class="yaml-pre">${esc(yaml)}</pre>`,
        `<button class="button" data-action="copy-text" data-copy="${esc(yaml)}">Copy YAML</button><button class="button primary" data-action="close-modal">Close</button>`,
      );
    }

    if (action === 'edit-allocation') {
      const alloc = state.allocations.find((a) => a.resource === target.dataset.resource);
      if (!alloc) return;
      modal(
        `Edit allocation · ${alloc.resource}`,
        `<form data-form="allocation" class="auth-form">
          <input type="hidden" name="resource" value="${esc(alloc.resource)}">
          <div class="allocation-form">
            <label>CPU request<input name="reqCpu" required value="${esc(alloc.requested?.cpu || '500m')}"></label>
            <label>CPU limit<input name="limCpu" required value="${esc(alloc.limit?.cpu || '1')}"></label>
            <label>Memory request<input name="reqMemory" required value="${esc(alloc.requested?.memory || '1Gi')}"></label>
            <label>Memory limit<input name="limMemory" required value="${esc(alloc.limit?.memory || '2Gi')}"></label>
            <label>Storage request<input name="reqStorage" required value="${esc(alloc.requested?.storage || '20Gi')}"></label>
            <label>Storage limit<input name="limStorage" required value="${esc(alloc.limit?.storage || '50Gi')}"></label>
            <label>GPU request<input name="reqGpu" required value="${esc(alloc.requested?.gpu || '0')}"></label>
            <label>GPU limit<input name="limGpu" required value="${esc(alloc.limit?.gpu || '0')}"></label>
          </div>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Save allocation</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'allocation-policy') {
      modal('Allocation policy', '<p>Requests reserve capacity on the target node profile; limits cap maximum runtime consumption. Enthusiast local profile baseline: 2 CPU cores, 8 GB RAM, 20 GB disk.</p>');
    }

    if (action === 'new-api-key') {
      modal(
        'Create API key',
        `<form data-form="api-key" class="auth-form">
          <label>Key name<input name="name" required placeholder="ci-deploy-key"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Generate API key</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'revoke-api-key') {
      try {
        await api.revokeApiKey(state.token, target.dataset.id);
        state.apiKeys = (await api.listApiKeys(state.token)).items || [];
        await refreshOperationsAndAudit();
        toast('API key revoked');
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'dismiss-key-token') {
      state.latestApiKeyToken = '';
      render();
    }

    if (action === 'invite-member') {
      modal(
        'Invite organization member',
        `<form data-form="invite-member" class="auth-form">
          <label>Display name<input name="displayName" required placeholder="Alex Rivera"></label>
          <label>Email<input name="email" type="email" required placeholder="alex@archon.dev"></label>
          <label>Role<select name="role"><option value="developer">developer</option><option value="operator">operator</option><option value="admin">admin</option><option value="viewer">viewer</option></select></label>
          <label>Initial password<input name="password" type="password" required value="demo1234"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Add member</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'toggle-member-status') {
      const nextStatus = target.dataset.status === 'active' ? 'suspended' : 'active';
      try {
        await api.updateOrganizationMember(state.token, target.dataset.userid, { status: nextStatus });
        state.members = (await api.listOrganizationMembers(state.token)).items || [];
        await refreshOperationsAndAudit();
        toast(`Member status set to ${nextStatus}`);
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'run-cluster-check' || action === 'connect-cluster') {
      modal(
        'Cluster & prerequisite checks',
        `<form data-form="cluster-check" class="auth-form">
          <p>Run host prerequisite checks and optionally register a local K3s API endpoint.</p>
          <label>K3s / Kubernetes API endpoint (optional)<input name="endpoint" value="${esc(state.settings.k3sEndpoint)}" placeholder="https://127.0.0.1:6443"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Run checks</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'export-audit') {
      const blob = new Blob([JSON.stringify(state.auditEvents, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `archon-audit-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Exported audit log JSON');
    }

    if (action === 'edit-org-settings') {
      modal(
        'Edit organization profile',
        `<form data-form="settings-org" class="auth-form">
          <label>Organization name<input name="organizationName" required value="${esc(state.settings.organizationName)}"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Save</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'edit-env-settings') {
      modal(
        'Default project configuration',
        `<form data-form="settings-env" class="auth-form">
          <label>Default environment<select name="defaultEnvironment">
            ${['development', 'staging', 'production']
              .map((env) => `<option value="${env}" ${state.settings.defaultEnvironment === env ? 'selected' : ''}>${env}</option>`)
              .join('')}
          </select></label>
          <label>Default region<input name="defaultRegion" required value="${esc(state.settings.defaultRegion)}"></label>
          <div class="form-error" hidden></div>
          <button class="button primary" type="submit">Save</button>
        </form>`,
        '<button class="button" data-action="close-modal">Cancel</button>',
      );
    }

    if (action === 'toggle-preview') {
      try {
        state.settings = await api.updateSettings(state.token, {
          showPreviewCapabilities: !state.settings.showPreviewCapabilities,
        });
        await refreshOperationsAndAudit();
        render();
      } catch (error) {
        toast(error.message);
      }
    }

    if (action === 'copy-text') {
      try {
        await navigator.clipboard.writeText(target.dataset.copy || '');
        toast('Copied to clipboard');
      } catch (_) {
        toast('Copy failed — select and copy manually');
      }
    }
  });

  window.addEventListener('hashchange', render);
  loadSession();
}
