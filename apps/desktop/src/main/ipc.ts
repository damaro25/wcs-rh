import { type IpcMainInvokeEvent, ipcMain } from 'electron';
import { changePasswordRequestSchema, loginRequestSchema } from '@wcs-rh/shared';
import { type AppInfo, type HttpMethod, IPC } from '../common/channels';
import { type ApiClient, BridgeError } from './api-client';
import type { SyncMonitor } from './sync-monitor';

const METHODS: ReadonlySet<HttpMethod> = new Set(['GET', 'POST', 'PATCH']);

/** Registers the IPC handlers. Every argument from the renderer is validated again here. */
export function registerIpc(deps: {
  api: ApiClient;
  sync: SyncMonitor;
  appInfo: () => AppInfo;
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean;
}): void {
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!deps.isTrustedSender(event))
        throw new BridgeError(403, { code: 'FORBIDDEN', message: 'errors.forbidden' });
      return fn(...args);
    });
  };

  handle(IPC.appInfo, () => deps.appInfo());
  handle(IPC.authLogin, (login, password) => {
    const parsed = loginRequestSchema.safeParse({ login, password });
    if (!parsed.success)
      throw new BridgeError(400, { code: 'VALIDATION_ERROR', message: 'errors.validation' });
    return deps.api.login(parsed.data.login, parsed.data.password);
  });
  handle(IPC.authRestore, () => deps.api.restore().catch(() => null));
  handle(IPC.authLogout, () => deps.api.logout());
  handle(IPC.authChangePassword, (request) => {
    const parsed = changePasswordRequestSchema.safeParse(request);
    if (!parsed.success)
      throw new BridgeError(400, { code: 'VALIDATION_ERROR', message: 'errors.validation' });
    return deps.api.changePassword(parsed.data);
  });
  handle(IPC.apiRequest, (method, path, body) => {
    if (!METHODS.has(method as HttpMethod))
      throw new BridgeError(400, { code: 'INVALID_METHOD', message: 'errors.unexpected' });
    return deps.api.request(method as HttpMethod, path as string, body);
  });
  handle(IPC.syncStatus, () => deps.sync.status());
}
