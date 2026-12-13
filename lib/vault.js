import crypto from 'node:crypto';

const ENV_VAULT_SECRET = String(process.env.ARCHON_VAULT_KEY || '').trim();
const FALLBACK_VAULT_KEY = crypto.randomBytes(32);

function getVaultKey() {
  if (ENV_VAULT_SECRET) {
    return crypto.createHash('sha256').update(ENV_VAULT_SECRET, 'utf8').digest();
  }
  return FALLBACK_VAULT_KEY;
}

export function getVaultMode() {
  return ENV_VAULT_SECRET ? 'env-configured' : 'ephemeral-local';
}

export function encryptSecret(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
}

export function decryptSecret({ iv, authTag, ciphertext }) {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getVaultKey(),
    Buffer.from(iv, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(authTag, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
