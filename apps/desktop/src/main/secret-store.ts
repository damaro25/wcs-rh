import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Encrypts small secrets with a key the operating system protects (DPAPI on Windows). */
export interface Cipher {
  isAvailable(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

/** Stores one secret per file, encrypted by the operating system for the current Windows user. */
export class SecretStore {
  constructor(
    private readonly cipher: Cipher,
    private readonly pathFor: (name: string) => string,
  ) {}

  get(name: string): string | null {
    const file = this.pathFor(name);
    if (!existsSync(file)) return null;
    try {
      return this.cipher.decrypt(readFileSync(file));
    } catch {
      // Unreadable (other Windows user, damaged file): behave as if absent.
      return null;
    }
  }

  set(name: string, value: string): void {
    if (!this.cipher.isAvailable()) {
      throw new Error(
        'Operating system encryption is not available: refusing to store a secret in clear text.',
      );
    }
    const file = this.pathFor(name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, this.cipher.encrypt(value), { mode: 0o600 });
  }

  delete(name: string): void {
    rmSync(this.pathFor(name), { force: true });
  }
}
