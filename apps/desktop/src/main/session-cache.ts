import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { SessionUser } from '@wcs-rh/shared';
import { type LocalDatabase, getMeta, setMeta } from './local-db';

const USER_KEY = 'session_user';
const VERIFIER_KEY = 'offline_verifier';
const MAX_OFFLINE_FAILURES = 5;
const DAY_MS = 86_400_000;

interface Verifier {
  login: string;
  salt: string;
  hash: string;
  user: SessionUser;
  verifiedAt: string;
  failures: number;
}

function derive(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

/**
 * Lets someone keep working when the site has no network (story T-06): after an online sign-in
 * the profile and a scrypt verifier of the password are kept in the encrypted local database.
 * The password itself is never stored. Offline sign-in is limited in time and in failed attempts.
 */
export class SessionCache {
  constructor(
    private readonly db: LocalDatabase,
    private readonly offlineLoginDays: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Called after every successful online sign-in or session restore. */
  remember(user: SessionUser, credentials?: { login: string; password: string }): void {
    setMeta(this.db, USER_KEY, JSON.stringify(user));
    if (!credentials) {
      const verifier = this.verifier();
      if (verifier && verifier.user.id === user.id)
        this.saveVerifier({ ...verifier, user, verifiedAt: this.now().toISOString() });
      return;
    }
    if (this.offlineLoginDays === 0 || user.mustChangePassword) return;
    const salt = randomBytes(16);
    this.saveVerifier({
      login: credentials.login.trim().toLowerCase(),
      salt: salt.toString('hex'),
      hash: derive(credentials.password, salt).toString('hex'),
      user,
      verifiedAt: this.now().toISOString(),
      failures: 0,
    });
  }

  /** Profile of the session in use, kept across restarts. */
  user(): SessionUser | null {
    const raw = getMeta(this.db, USER_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  }

  /** Signing out ends the session; the verifier stays so the person can sign in again offline. */
  forgetSession(): void {
    this.db.prepare('DELETE FROM meta WHERE key = ?').run(USER_KEY);
  }

  /** Checks a password without the server. Returns the profile, or null if refused. */
  verifyOffline(login: string, password: string): SessionUser | null {
    const verifier = this.verifier();
    if (!verifier || this.offlineLoginDays === 0) return null;
    const age = this.now().getTime() - new Date(verifier.verifiedAt).getTime();
    if (age > this.offlineLoginDays * DAY_MS) return null;
    const hash = derive(password, Buffer.from(verifier.salt, 'hex'));
    const ok =
      verifier.login === login.trim().toLowerCase() &&
      timingSafeEqual(hash, Buffer.from(verifier.hash, 'hex'));
    if (!ok) {
      if (verifier.failures + 1 >= MAX_OFFLINE_FAILURES) this.clearVerifier();
      else this.saveVerifier({ ...verifier, failures: verifier.failures + 1 });
      return null;
    }
    this.saveVerifier({ ...verifier, failures: 0 });
    setMeta(this.db, USER_KEY, JSON.stringify(verifier.user));
    return verifier.user;
  }

  clearVerifier(): void {
    this.db.prepare('DELETE FROM meta WHERE key = ?').run(VERIFIER_KEY);
  }

  private verifier(): Verifier | null {
    const raw = getMeta(this.db, VERIFIER_KEY);
    return raw ? (JSON.parse(raw) as Verifier) : null;
  }

  private saveVerifier(verifier: Verifier): void {
    setMeta(this.db, VERIFIER_KEY, JSON.stringify(verifier));
  }
}
