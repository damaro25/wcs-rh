/** IPC channel names shared by the main process and the preload script. */
export const IPC = {
  appInfo: 'wcs:app-info',
  authLogin: 'wcs:auth-login',
  authRestore: 'wcs:auth-restore',
  authLogout: 'wcs:auth-logout',
  authChangePassword: 'wcs:auth-change-password',
  apiRequest: 'wcs:api-request',
  apiDownload: 'wcs:api-download',
  apiUpload: 'wcs:api-upload',
  syncStatus: 'wcs:sync-status',
  syncNow: 'wcs:sync-now',
  syncAcknowledge: 'wcs:sync-acknowledge',
  sessionExpired: 'wcs:session-expired',
} as const;

export type HttpMethod = 'GET' | 'POST' | 'PATCH';

/** A change made offline that the server refused or sent to arbitration. */
export interface SyncAttention {
  opId: string;
  result: 'rejected' | 'conflict';
  /** Who or what the change was about, e.g. "WCS-0001 · CAMARA Aïssatou". */
  label: string;
  fields: string[];
  /** i18n key of the reason, for a rejection. */
  error: string | null;
  createdAt: string;
}

export interface SyncStatus {
  state: 'synced' | 'pending' | 'offline';
  pending: number;
  lastSyncAt: string | null;
  attention: SyncAttention[];
}

export interface AppInfo {
  version: string;
  serverUrl: string;
  localDbReady: boolean;
  deviceId: string;
}
