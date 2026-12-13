import net from 'node:net';

const ALWAYS_BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
  'fd00:ec2::254',
]);

function isPrivateOrLoopbackIPv4(ip) {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isPrivateOrLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    return true;
  }
  if (net.isIPv4(host)) {
    return isPrivateOrLoopbackIPv4(host);
  }
  if (net.isIPv6(host)) {
    return (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:') ||
      host.startsWith('::ffff:127.') ||
      host.startsWith('::ffff:10.') ||
      host.startsWith('::ffff:169.254.') ||
      host.startsWith('::ffff:192.168.')
    );
  }
  return false;
}

export function getEnvAllowlistedOrigins() {
  const origins = new Set();
  for (const envVar of [
    process.env.ARCHON_QDRANT_URL,
    process.env.ARCHON_OLLAMA_URL,
    process.env.ARCHON_PGVECTOR_URL,
    process.env.ARCHON_DB_URL,
  ]) {
    const raw = String(envVar || '').trim();
    if (!raw) continue;
    try {
      origins.add(new URL(raw).origin.toLowerCase());
    } catch {
      // ignore invalid URL
    }
  }
  const extraHosts = String(process.env.ARCHON_ALLOWED_EGRESS_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return { origins, hosts: new Set(extraHosts) };
}

export function assertSafeOutboundUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    const err = new Error('endpoint URL is invalid');
    err.code = 'invalid_endpoint';
    throw err;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    const err = new Error('endpoint URL must use http:// or https://');
    err.code = 'invalid_endpoint';
    throw err;
  }
  if (parsed.username || parsed.password) {
    const err = new Error('endpoint URL must not embed credentials; store credentials in Secrets Vault');
    err.code = 'invalid_endpoint';
    throw err;
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (ALWAYS_BLOCKED_HOSTS.has(hostname) || hostname.startsWith('169.254.')) {
    const err = new Error('cloud metadata and link-local addresses are blocked');
    err.code = 'blocked_endpoint';
    throw err;
  }

  const { origins, hosts } = getEnvAllowlistedOrigins();
  const originAllowed = origins.has(parsed.origin.toLowerCase());
  const hostAllowed = hosts.has(hostname) || hosts.has(parsed.host.toLowerCase());
  if (isPrivateOrLoopbackHost(hostname) && !originAllowed && !hostAllowed) {
    const err = new Error(
      `private or loopback host "${hostname}" requires server-side allowlisting via ARCHON_ALLOWED_EGRESS_HOSTS or ARCHON_QDRANT_URL/ARCHON_OLLAMA_URL`,
    );
    err.code = 'private_endpoint_blocked';
    throw err;
  }
  return parsed;
}
