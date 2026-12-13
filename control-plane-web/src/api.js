const API_BASE = window.ARCHON_API_URL || '';

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (response.status === 204) return {};
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || body.message || `API request failed (${response.status})`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

function authHeaders(token, extra = {}) {
  return { Authorization: `Bearer ${token}`, ...extra };
}

export function getBootstrapStatus() {
  return request('/v1/auth/bootstrap-status');
}

export function bootstrapOwner(payload) {
  return request('/v1/auth/bootstrap', { method: 'POST', body: JSON.stringify(payload) });
}

export function login(email, password) {
  return request('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
}

export function me(token) {
  return request('/v1/auth/me', { headers: authHeaders(token) });
}

export function logout(token) {
  return request('/v1/auth/logout', { method: 'POST', headers: authHeaders(token) });
}

export function listProjects(token) {
  return request('/v1/projects', { headers: authHeaders(token) });
}

export function createProject(token, project) {
  return request('/v1/projects', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({
      metadata: { name: project.name },
      spec: {
        displayName: project.displayName,
        description: project.description || '',
        environment: project.environment,
        region: project.region,
      },
    }),
  });
}

export function updateProject(token, name, generation, patch) {
  return request(`/v1/projects/${encodeURIComponent(name)}`, {
    method: 'PATCH',
    headers: authHeaders(token, { 'If-Match': `"${generation}"` }),
    body: JSON.stringify({ spec: patch }),
  });
}

export function deleteProject(token, name, generation) {
  return request(`/v1/projects/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    headers: authHeaders(token, { 'If-Match': `"${generation}"` }),
  });
}

export function listDatabases(token, projectName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/databases`, {
    headers: authHeaders(token),
  });
}

export function createDatabase(token, projectName, db) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/databases`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({
      metadata: { name: db.name, project: projectName },
      spec: {
        engine: db.engine,
        plan: db.plan,
        replicas: Number(db.replicas) || 1,
        shards: Number(db.shards) || 1,
        storage: { size: db.storageSize || '20Gi' },
        network: { exposure: db.exposure || 'private' },
      },
    }),
  });
}

export function deleteDatabase(token, projectName, dbName, generation) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/databases/${encodeURIComponent(dbName)}`, {
    method: 'DELETE',
    headers: authHeaders(token, { 'If-Match': `"${generation}"` }),
  });
}

export function listAllocations(token, projectName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/allocations`, {
    headers: authHeaders(token),
  });
}

export function updateAllocation(token, projectName, resourceName, payload) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/allocations/${encodeURIComponent(resourceName)}`, {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
}

export function listOrganizationMembers(token) {
  return request('/v1/organization/members', { headers: authHeaders(token) });
}

export function inviteOrganizationMember(token, member) {
  return request('/v1/organization/members', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(member),
  });
}

export function updateOrganizationMember(token, userId, patch) {
  return request(`/v1/organization/members/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify(patch),
  });
}

export function listApiKeys(token) {
  return request('/v1/auth/api-keys', { headers: authHeaders(token) });
}

export function createApiKey(token, name) {
  return request('/v1/auth/api-keys', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ name }),
  });
}

export function revokeApiKey(token, id) {
  return request(`/v1/auth/api-keys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}

export function listOperations(token) {
  return request('/v1/operations', { headers: authHeaders(token) });
}

export function listAuditEvents(token) {
  return request('/v1/audit', { headers: authHeaders(token) });
}

export function getClusterStatus(token) {
  return request('/v1/cluster/status', { headers: authHeaders(token) });
}

export function runClusterCheck(token, endpoint = '') {
  return request('/v1/cluster/check', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ endpoint }),
  });
}

export function getSettings(token) {
  return request('/v1/settings', { headers: authHeaders(token) });
}

export function updateSettings(token, patch) {
  return request('/v1/settings', {
    method: 'PATCH',
    headers: authHeaders(token),
    body: JSON.stringify(patch),
  });
}

export function listDatabaseRecords(token, projectName, dbName, q = '') {
  const qs = q ? `?q=${encodeURIComponent(q)}` : '';
  return request(`/v1/projects/${encodeURIComponent(projectName)}/databases/${encodeURIComponent(dbName)}/records${qs}`, {
    headers: authHeaders(token),
  });
}

export function upsertDatabaseRecord(token, projectName, dbName, record) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/databases/${encodeURIComponent(dbName)}/records`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(record),
  });
}

export function deleteDatabaseRecord(token, projectName, dbName, recordId) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/databases/${encodeURIComponent(dbName)}/records/${encodeURIComponent(recordId)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}

export function listBuckets(token, projectName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/buckets`, {
    headers: authHeaders(token),
  });
}

export function createBucket(token, projectName, bucket) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/buckets`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({
      metadata: { name: bucket.name },
      spec: {
        visibility: bucket.visibility || 'private',
        versioning: bucket.versioning !== 'false' && bucket.versioning !== false,
        retentionDays: Number(bucket.retentionDays) || 90,
      },
    }),
  });
}

export function deleteBucket(token, projectName, bucketName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/buckets/${encodeURIComponent(bucketName)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}

export function listBucketObjects(token, projectName, bucketName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/buckets/${encodeURIComponent(bucketName)}/objects`, {
    headers: authHeaders(token),
  });
}

export function putBucketObject(token, projectName, bucketName, obj) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/buckets/${encodeURIComponent(bucketName)}/objects`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(obj),
  });
}

export function deleteBucketObject(token, projectName, bucketName, key) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/buckets/${encodeURIComponent(bucketName)}/objects?key=${encodeURIComponent(key)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}

export function createSignedUrl(token, projectName, bucketName, payload) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/buckets/${encodeURIComponent(bucketName)}/signed-url`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
}

export function listFunctions(token, projectName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/functions`, {
    headers: authHeaders(token),
  });
}

export function createFunction(token, projectName, fn) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/functions`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(fn),
  });
}

export function deleteFunction(token, projectName, fnName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/functions/${encodeURIComponent(fnName)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}

export function invokeFunction(token, projectName, fnName, payload) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/functions/${encodeURIComponent(fnName)}/invoke`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ payload }),
  });
}

export function listModels(token, projectName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/models`, {
    headers: authHeaders(token),
  });
}

export function createModel(token, projectName, model) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/models`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(model),
  });
}

export function deleteModel(token, projectName, alias) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/models/${encodeURIComponent(alias)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}

export function testModel(token, projectName, alias, prompt) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/models/${encodeURIComponent(alias)}/test`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ prompt }),
  });
}

export function listSecrets(token, projectName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/secrets`, {
    headers: authHeaders(token),
  });
}

export function upsertSecret(token, projectName, secret) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/secrets`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(secret),
  });
}

export function deleteSecret(token, projectName, secretName) {
  return request(`/v1/projects/${encodeURIComponent(projectName)}/secrets/${encodeURIComponent(secretName)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}
