import type { ChangePasswordRequest, SessionUser } from '@wcs-rh/shared';

export type Query = Record<string, string | number | boolean | undefined | null>;

/**
 * Everything the interface needs from the back end. The web app talks HTTP to the API;
 * the desktop app goes through its main process (IPC), which adds secure token storage now
 * and the offline local database and synchronisation in sprint 1.
 */
export interface DataGateway {
  readonly kind: 'web' | 'desktop';
  login(login: string, password: string): Promise<SessionUser>;
  /** Restores a session after a reload (refresh cookie or stored desktop token). */
  restoreSession(): Promise<SessionUser | null>;
  logout(): Promise<void>;
  changePassword(request: ChangePasswordRequest): Promise<SessionUser>;
  get<T>(path: string, query?: Query): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  /** Downloads a file (Excel export) and hands it to the user: browser download or save dialog. */
  download(path: string, query: Query | undefined, fileName: string): Promise<void>;
  /** Sends a file (Word template, signed copy) as the raw body of a POST. */
  upload<T>(path: string, file: File): Promise<T>;
  /** Called when the session can no longer be refreshed. */
  onSessionExpired(listener: () => void): () => void;
}

export function toQueryString(query?: Query): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** File name the desktop app accepts: letters, digits, spaces, dots, dashes and underscores. */
export function safeFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const base = (dot > 0 ? name.slice(0, dot) : name)
    .replace(/[^\p{L}\p{N} ._-]/gu, '_')
    .replace(/^\.+/, '')
    .slice(0, 100);
  return `${base || 'fichier'}.${ext}`;
}
