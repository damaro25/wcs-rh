/** IPC channel names shared by the main process and the preload script. */
export const IPC = {
  appInfo: 'wcs:app-info',
  authLogin: 'wcs:auth-login',
  authRestore: 'wcs:auth-restore',
  authLogout: 'wcs:auth-logout',
  authChangePassword: 'wcs:auth-change-password',
  apiRequest: 'wcs:api-request',
  syncStatus: 'wcs:sync-status',
  sessionExpired: 'wcs:session-expired',
} as const;

export type HttpMethod = 'GET' | 'POST' | 'PATCH';

export interface SyncStatus {
  state: 'synced' | 'pending' | 'offline';
  pending: number;
  lastSyncAt: string | null;
}

export interface AppInfo {
  version: string;
  serverUrl: string;
  localDbReady: boolean;
  deviceId: string;
}
