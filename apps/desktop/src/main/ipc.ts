import { type IpcMainInvokeEvent, ipcMain } from 'electron';
import { MAX_UPLOAD_BYTES, changePasswordRequestSchema, loginRequestSchema } from '@wcs-rh/shared';
import { type AppInfo, type HttpMethod, IPC } from '../common/channels';
import { BridgeError, assertSafePath } from './api-client';
import type { DataService } from './data-service';
import { isSafeFileName } from './file-names';
import type { SyncMonitor } from './sync-monitor';

const METHODS: ReadonlySet<HttpMethod> = new Set(['GET', 'POST', 'PATCH']);

const invalid = () =>
  new BridgeError(400, { code: 'VALIDATION_ERROR', message: 'errors.validation' });

/** Registers the IPC handlers. Every argument from the renderer is validated again here. */
export function registerIpc(deps: {
  data: DataService;
  sync: SyncMonitor;
  appInfo: () => AppInfo;
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean;
  /** Asks where to save a file, writes it, and returns false when the person cancels. */
  saveFile: (fileName: string, content: () => Promise<Buffer>) => Promise<boolean>;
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
    if (!parsed.success) throw invalid();
    return deps.data.login(parsed.data.login, parsed.data.password);
  });
  handle(IPC.authRestore, () => deps.data.restore().catch(() => null));
  handle(IPC.authLogout, () => deps.data.logout());
  handle(IPC.authChangePassword, (request) => {
    const parsed = changePasswordRequestSchema.safeParse(request);
    if (!parsed.success) throw invalid();
    return deps.data.changePassword(parsed.data);
  });
  handle(IPC.apiRequest, (method, path, body) => {
    if (!METHODS.has(method as HttpMethod))
      throw new BridgeError(400, { code: 'INVALID_METHOD', message: 'errors.unexpected' });
    assertSafePath(path as string);
    return deps.data.request(method as HttpMethod, path as string, body);
  });
  handle(IPC.apiDownload, async (path, fileName) => {
    assertSafePath(path as string);
    if (!isSafeFileName(fileName)) throw invalid();
    const saved = await deps.saveFile(fileName, () => deps.data.download(path as string));
    return { saved };
  });
  handle(IPC.apiUpload, (path, fileName, data) => {
    assertSafePath(path as string);
    if (!isSafeFileName(fileName)) throw invalid();
    const bytes =
      data instanceof ArrayBuffer ? new Uint8Array(data) : data instanceof Uint8Array ? data : null;
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) throw invalid();
    return deps.data.upload(path as string, fileName, Buffer.from(bytes));
  });
  handle(IPC.syncStatus, () => deps.sync.status());
  handle(IPC.syncNow, async () => {
    await deps.sync.check();
    return deps.sync.status();
  });
  handle(IPC.syncAcknowledge, (opId) => {
    if (typeof opId !== 'string' || opId.length > 64) throw invalid();
    return deps.data.acknowledge(opId);
  });
}
