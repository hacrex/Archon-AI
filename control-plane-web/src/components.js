export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatTimeAgo(iso) {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function pageHead(eyebrow, title, description, action = '') {
  const labels = {
    'new-project': 'New project',
    'new-resource': 'Create database',
    'new-database': 'Create database',
    'new-bucket': 'Create bucket',
    'new-function': 'Deploy function',
    'new-model': 'Connect model',
    'new-secret': 'Add secret',
    'new-api-key': 'New API key',
    'run-cluster-check': 'Run checks',
    'export-audit': 'Export JSON',
  };
  const label = labels[action] || 'Create';
  return `<div class="page-heading"><div><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action ? `<button class="button primary" data-action="${esc(action)}">＋ ${esc(label)}</button>` : ''}</div>`;
}

export function status(value) {
  const str = String(value || 'Pending');
  const low = str.toLowerCase();
  const cls =
    low === 'ready' || low === 'active' || low === 'success'
      ? 'ready'
      : low === 'planned'
        ? 'planned'
        : low === 'failed' || low === 'failure' || low === 'suspended' || low === 'revoked'
          ? 'failed'
          : 'pending';
  return `<span class="status-badge ${cls}">${esc(str)}</span>`;
}

export function allocationBar(label, used, total, unit) {
  const safeTotal = total > 0 ? total : 1;
  const pct = Math.min(100, Math.round((used / safeTotal) * 100));
  return `<div class="allocation-line"><div class="allocation-line-top"><span>${esc(label)}</span><b class="num">${used} / ${total} ${esc(unit)}</b></div><div class="meter"><span style="width:${pct}%"></span></div><div class="allocation-line-foot"><span>${pct}% allocated</span><span>${Math.max(0, Math.round((total - used) * 100) / 100)} ${esc(unit)} available</span></div></div>`;
}

export function modal(title, body, actions = '') {
  document.querySelector('#modal-root').innerHTML = `<div class="modal-backdrop" data-action="close-modal"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" onclick="event.stopPropagation()"><h2 id="modal-title">${esc(title)}</h2><div class="modal-body">${body}</div><div class="modal-actions">${actions || '<button class="button primary" data-action="close-modal">Close</button>'}</div></div></div>`;
}

export function toast(message) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}
