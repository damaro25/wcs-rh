import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  blindIndex,
  decryptField,
  encryptField,
  parseKeyRing,
} from '../../src/common/crypto/field-crypto';

const k1 = randomBytes(32).toString('base64');
const k2 = randomBytes(32).toString('base64');

describe('field encryption', () => {
  it('round-trips and never produces the same ciphertext twice', () => {
    const ring = parseKeyRing(`1:${k1}`);
    const a = encryptField(ring, '12 500 000');
    const b = encryptField(ring, '12 500 000');
    expect(a.equals(b)).toBe(false);
    expect(decryptField(ring, a)).toBe('12 500 000');
  });

  it('keeps decrypting old data after a key rotation', () => {
    const oldRing = parseKeyRing(`1:${k1}`);
    const legacy = encryptField(oldRing, 'GN123456789');
    const rotated = parseKeyRing(`2:${k2},1:${k1}`);
    expect(decryptField(rotated, legacy)).toBe('GN123456789');
    expect(encryptField(rotated, 'x')[0]).toBe(2);
  });

  it('detects tampering', () => {
    const ring = parseKeyRing(`1:${k1}`);
    const payload = encryptField(ring, 'secret');
    payload.writeUInt8(payload.readUInt8(payload.length - 1) ^ 0xff, payload.length - 1);
    expect(() => decryptField(ring, payload)).toThrow();
  });

  it('rejects malformed keys', () => {
    expect(() => parseKeyRing('1:tooshort')).toThrow(/32 bytes/);
    expect(() => parseKeyRing('x:abc')).toThrow();
    expect(() => parseKeyRing('')).toThrow();
  });

  it('builds a blind index that ignores spacing and case', () => {
    const key = randomBytes(32).toString('base64');
    expect(blindIndex(key, 'gn 123-456')).toBe(blindIndex(key, 'GN123456'));
    expect(blindIndex(key, 'GN123456')).not.toBe(blindIndex(key, 'GN123457'));
  });
});
