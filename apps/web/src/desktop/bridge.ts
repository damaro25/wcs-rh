import type { ChangePasswordRequest, SessionUser } from '@wcs-rh/shared';

/** API exposed by the desktop preload script (apps/desktop/src/preload). Absent in a browser. */
export interface DesktopBridge {
  appInfo(): Promise<{
    version: string;
    serverUrl: string;
    localDbReady: boolean;
    deviceId: string;
  }>;
  auth: {
    login(login: string, password: string): Promise<SessionUser>;
    restore(): Promise<SessionUser | null>;
    logout(): Promise<void>;
    changePassword(request: ChangePasswordRequest): Promise<SessionUser>;
  };
  api: {
    request(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<unknown>;
  };
  sync: {
    status(): Promise<{
      state: 'synced' | 'pending' | 'offline';
      pending: number;
      lastSyncAt: string | null;
    }>;
  };
  onSessionExpired(listener: () => void): () => void;
}

declare global {
  interface Window {
    wcsDesktop?: DesktopBridge;
  }
}

export function desktopBridge(): DesktopBridge | null {
  return typeof window !== 'undefined' && window.wcsDesktop ? window.wcsDesktop : null;
}
