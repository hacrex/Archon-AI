import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_STORAGE_DIR = path.resolve(process.cwd(), '.archon', 'objects');

export function resolveStorageRoot() {
  const configured = String(process.env.ARCHON_STORAGE_DIR || '').trim();
  const root = configured ? path.resolve(configured) : DEFAULT_STORAGE_DIR;
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  return root;
}

export function validateObjectKey(key) {
  const raw = String(key || '');
  if (!raw) return 'object key is required';
  if (raw.startsWith('/')) return 'object key must not start with /';
  if (raw.includes('\\') || raw.includes('\0')) return 'object key contains invalid characters';
  const segments = raw.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    return 'object key cannot contain empty, . or .. segments';
  }
  return '';
}

function validateSlug(value, label) {
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(String(value || ''))) {
    throw new Error(`invalid ${label}`);
  }
}

export function createObjectStore() {
  const storageRoot = resolveStorageRoot();

  function resolveBucketDir(projectName, bucketName) {
    validateSlug(projectName, 'project');
    validateSlug(bucketName, 'bucket');
    const dir = path.resolve(storageRoot, projectName, bucketName);
    if (!dir.startsWith(storageRoot + path.sep)) {
      throw new Error('bucket path escaped storage root');
    }
    return dir;
  }

  function resolveObjectPath(projectName, bucketName, key) {
    const keyErr = validateObjectKey(key);
    if (keyErr) throw new Error(keyErr);
    const bucketDir = resolveBucketDir(projectName, bucketName);
    const filePath = path.resolve(bucketDir, ...key.split('/'));
    if (!filePath.startsWith(bucketDir + path.sep)) {
      throw new Error('object path escaped bucket directory');
    }
    return { bucketDir, filePath };
  }

  return {
    storageRoot,
    backendName: 'filesystem',

    putObject(projectName, bucketName, key, buffer) {
      const { filePath } = resolveObjectPath(projectName, bucketName, key);
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, buffer, { mode: 0o600 });
      fs.renameSync(tmpPath, filePath);
      return {
        size: buffer.byteLength,
        etag: crypto.createHash('md5').update(buffer).digest('hex'),
        filePath,
      };
    },

    getObjectBuffer(projectName, bucketName, key, fallbackBase64 = '') {
      const { filePath } = resolveObjectPath(projectName, bucketName, key);
      if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath);
      }
      if (fallbackBase64) {
        const buf = Buffer.from(fallbackBase64, 'base64');
        // Backfill legacy seeded object onto filesystem volume cleanly
        try {
          this.putObject(projectName, bucketName, key, buf);
        } catch {
          // ignore backfill errors on read
        }
        return buf;
      }
      return null;
    },

    deleteObject(projectName, bucketName, key) {
      const { filePath } = resolveObjectPath(projectName, bucketName, key);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        return true;
      }
      return false;
    },

    deleteBucketDir(projectName, bucketName) {
      const bucketDir = resolveBucketDir(projectName, bucketName);
      if (fs.existsSync(bucketDir)) {
        fs.rmSync(bucketDir, { recursive: true, force: true });
      }
    },
  };
}
