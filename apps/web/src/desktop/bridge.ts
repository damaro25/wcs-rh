import type { ChangePasswordRequest, SessionUser } from '@wcs-rh/shared';

/** Mirrors SyncStatus in apps/desktop/src/common/channels.ts. */
export interface DesktopSyncStatus {
  state: 'synced' | 'pending' | 'offline';
  pending: number;
  lastSyncAt: string | null;
  attention: Array<{
    opId: string;
    result: 'rejected' | 'conflict';
    label: string;
    fields: string[];
    error: string | null;
    createdAt: string;
  }>;
}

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
    /** Downloads a file through the main process, which asks where to save it. */
    download(path: string, fileName: string): Promise<{ saved: boolean }>;
    /** Sends a file through the main process (online only). */
    upload(path: string, fileName: string, data: ArrayBuffer): Promise<unknown>;
  };
  sync: {
    status(): Promise<DesktopSyncStatus>;
    /** Checks the connection and synchronises at once. */
    syncNow(): Promise<DesktopSyncStatus>;
    /** Marks a refused offline entry as read. */
    acknowledge(opId: string): Promise<boolean>;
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
