import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Encrypts small secrets (e.g. a workspace's SMTP password) before they are stored in the
 * database: AES-256-GCM with a random 96-bit nonce; the key is derived from
 * SECRETS_ENCRYPTION_KEY with HKDF-SHA256. Output: "v1.<nonce>.<tag>.<ciphertext>" (base64url).
 * The tenant id is bound as additional authenticated data, so a value copied to another
 * workspace's row does not decrypt.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(secret: string) {
    if (secret.length < 32) throw new Error('encryption secret must be at least 32 characters');
    this.key = Buffer.from(
      hkdfSync('sha256', secret, Buffer.alloc(0), 'bloomstone-secret-box-v1', 32),
    );
  }

  encrypt(plaintext: string, context: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(context));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const parts = [nonce, cipher.getAuthTag(), ct].map((b) => b.toString('base64url'));
    return `v1.${parts.join('.')}`;
  }

  /** Throws if the value was tampered with, belongs to another context or another key. */
  decrypt(value: string, context: string): string {
    const [version, nonce, tag, ct] = value.split('.');
    if (version !== 'v1' || !nonce || !tag || ct === undefined) {
      throw new Error('unsupported secret format');
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(nonce, 'base64url'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(ct, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}

/** Development/test fallback only; env validation requires a real key in production. */
export const DEV_SECRETS_KEY = 'dev-only-secrets-key-not-for-production-0123456789';
