import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type HttpMethod } from '../common/channels';

/**
 * The only door between the interface and the system. The renderer has no Node access and never
 * sees tokens: it can only call these named operations, each checked again in the main process.
 */
contextBridge.exposeInMainWorld('wcsDesktop', {
  appInfo: () => ipcRenderer.invoke(IPC.appInfo),
  auth: {
    login: (login: string, password: string) => ipcRenderer.invoke(IPC.authLogin, login, password),
    restore: () => ipcRenderer.invoke(IPC.authRestore),
    logout: () => ipcRenderer.invoke(IPC.authLogout),
    changePassword: (request: unknown) => ipcRenderer.invoke(IPC.authChangePassword, request),
  },
  api: {
    request: (method: HttpMethod, path: string, body?: unknown) =>
      ipcRenderer.invoke(IPC.apiRequest, method, path, body),
    download: (path: string, fileName: string) =>
      ipcRenderer.invoke(IPC.apiDownload, path, fileName),
    upload: (path: string, fileName: string, data: ArrayBuffer) =>
      ipcRenderer.invoke(IPC.apiUpload, path, fileName, data),
  },
  sync: {
    status: () => ipcRenderer.invoke(IPC.syncStatus),
    syncNow: () => ipcRenderer.invoke(IPC.syncNow),
    acknowledge: (opId: string) => ipcRenderer.invoke(IPC.syncAcknowledge, opId),
  },
  onSessionExpired: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on(IPC.sessionExpired, handler);
    return () => ipcRenderer.removeListener(IPC.sessionExpired, handler);
  },
});
