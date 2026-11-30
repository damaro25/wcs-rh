import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

/**
 * Application-level encryption for sensitive fields (identity numbers, salaries, medical reasons).
 * Format: [1 byte key version][12 bytes IV][16 bytes auth tag][ciphertext]. AES-256-GCM.
 * Key rotation: add a new version first in DATA_ENCRYPTION_KEYS; old versions keep decrypting.
 *
 * Plain module (no NestJS) so that the seed and import scripts can use it too.
 */
export interface KeyRing {
  current: number;
  keys: Map<number, Buffer>;
}

export function parseKeyRing(spec: string): KeyRing {
  const keys = new Map<number, Buffer>();
  let current: number | undefined;
  for (const entry of spec
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)) {
    const [versionText, keyB64] = entry.split(':');
    const version = Number(versionText);
    if (!Number.isInteger(version) || version < 1 || version > 255 || !keyB64) {
      throw new Error(`Invalid encryption key entry "${versionText}:…"`);
    }
    const key = Buffer.from(keyB64, 'base64');
    if (key.length !== 32) {
      throw new Error(`Encryption key version ${version} must be 32 bytes (got ${key.length})`);
    }
    keys.set(version, key);
    current ??= version;
  }
  if (current === undefined) throw new Error('DATA_ENCRYPTION_KEYS is empty');
  return { current, keys };
}

export function encryptBytes(ring: KeyRing, plain: Uint8Array): Buffer {
  const key = ring.keys.get(ring.current);
  if (!key) throw new Error('Current encryption key missing');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from([ring.current]), iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptBytes(ring: KeyRing, payload: Uint8Array): Buffer {
  const buf = Buffer.from(payload);
  if (buf.length < 29) throw new Error('Encrypted payload too short');
  const version = buf.readUInt8(0);
  const key = ring.keys.get(version);
  if (!key) throw new Error(`No key for encryption version ${version}`);
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(1, 13));
  decipher.setAuthTag(buf.subarray(13, 29));
  return Buffer.concat([decipher.update(buf.subarray(29)), decipher.final()]);
}

export function encryptField(ring: KeyRing, plaintext: string): Buffer {
  return encryptBytes(ring, Buffer.from(plaintext, 'utf8'));
}

export function decryptField(ring: KeyRing, payload: Uint8Array): string {
  if (payload.length < 30) throw new Error('Encrypted payload too short');
  return decryptBytes(ring, payload).toString('utf8');
}

/** Normalises then hashes a value so that "GN 123-456" and "gn123456" match. */
export function blindIndex(hmacKeyB64: string, value: string): string {
  const normalised = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return createHmac('sha256', Buffer.from(hmacKeyB64, 'base64')).update(normalised).digest('hex');
}
