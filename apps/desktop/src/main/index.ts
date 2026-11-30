import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, app, dialog, net, protocol, safeStorage, session, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { IPC } from '../common/channels';
import { ApiClient } from './api-client';
import { type DesktopConfig, loadConfig } from './config';
import { DataService, type OfflineParts } from './data-service';
import { HybridClock } from './hlc';
import { registerIpc } from './ipc';
import {
  type LocalDatabase,
  getMeta,
  loadOrCreateDbKey,
  openLocalDatabase,
  setMeta,
} from './local-db';
import { LocalStore } from './local-store';
import { OfflineApi } from './offline-api';
import { SecretStore } from './secret-store';
import { SessionCache } from './session-cache';
import { SyncEngine } from './sync-engine';
import { SyncMonitor } from './sync-monitor';

const APP_SCHEME = 'wcs-rh';
const APP_ORIGIN = `${APP_SCHEME}://app`;
const devServerUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;

// The interface is served from a private scheme rather than file://, so it gets a real origin
// and the Content-Security-Policy applies normally.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: false } },
]);

let mainWindow: BrowserWindow | null = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  void app.whenReady().then(start);
}

async function start(): Promise<void> {
  let config: DesktopConfig;
  try {
    config = loadConfig(app.getPath('userData'));
  } catch (error) {
    dialog.showErrorBox('WCS-RH', `Configuration invalide : ${(error as Error).message}`);
    app.quit();
    return;
  }

  const secrets = new SecretStore(
    {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (data) => safeStorage.decryptString(data),
    },
    (name) => join(app.getPath('userData'), 'secrets', `${name}.bin`),
  );

  let db: LocalDatabase | null = null;
  try {
    db = openLocalDatabase(join(app.getPath('userData'), 'wcs-rh.db'), loadOrCreateDbKey(secrets));
  } catch (error) {
    // Online work stays possible; offline mode is disabled and IT is told why.
    dialog.showErrorBox(
      'WCS-RH',
      `La base locale chiffrée n'a pas pu être ouverte. Le mode hors ligne est désactivé.\n\n${(error as Error).message}`,
    );
  }

  let deviceId = db ? getMeta(db, 'device_id') : null;
  if (!deviceId) {
    deviceId = randomUUID();
    if (db) setMeta(db, 'device_id', deviceId);
  }

  const api = new ApiClient(config.serverUrl, secrets, deviceId, () =>
    mainWindow?.webContents.send(IPC.sessionExpired),
  );
  let offline: OfflineParts | null = null;
  if (db) {
    const store = new LocalStore(db);
    offline = {
      store,
      session: new SessionCache(db, config.offlineLoginDays),
      engine: new SyncEngine(db, store, api, deviceId),
      api: new OfflineApi(store, new HybridClock(db, deviceId)),
    };
  }
  // The monitor reads the signed-in person through the data service, created just after it.
  let data: DataService | null = null;
  const sync = new SyncMonitor(
    offline?.store ?? null,
    offline?.engine ?? null,
    () => api.ping(),
    () => data?.currentUser() ?? null,
  );
  data = new DataService(api, sync, offline);
  sync.start(config.healthCheckSeconds);

  registerIpc({
    data,
    sync,
    saveFile: async (fileName, content) => {
      const options = {
        defaultPath: join(app.getPath('downloads'), fileName),
        filters: [
          {
            name: fileName.split('.').pop()!.toUpperCase(),
            extensions: [fileName.split('.').pop()!],
          },
        ],
      };
      const choice = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options);
      if (choice.canceled || !choice.filePath) return false;
      await writeFile(choice.filePath, await content());
      return true;
    },
    appInfo: () => ({
      version: app.getVersion(),
      serverUrl: config.serverUrl,
      localDbReady: db !== null,
      deviceId,
    }),
    isTrustedSender: (event) => {
      const url = event.senderFrame?.url ?? '';
      return (
        url.startsWith(`${APP_ORIGIN}/`) ||
        (devServerUrl !== undefined && url.startsWith(devServerUrl))
      );
    },
  });

  const rendererDir = join(__dirname, '..', '..', 'renderer');
  protocol.handle(APP_SCHEME, (request) => {
    const { pathname } = new URL(request.url);
    const relative = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html';
    const target = join(rendererDir, relative);
    if (!target.startsWith(rendererDir + sep)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(target).toString());
  });

  // The renderer never needs to reach the network itself: everything goes through IPC.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );

  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
  app.on('window-all-closed', () => {
    sync.stop();
    db?.close();
    app.quit();
  });

  if (app.isPackaged && config.updateUrl) {
    autoUpdater.setFeedURL({ provider: 'generic', url: config.updateUrl });
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.checkForUpdatesAndNotify().catch(() => undefined);
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 640,
    title: 'WCS-RH',
    show: false,
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // No navigation away from the app; external links open in the system browser.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(APP_ORIGIN) && !(devServerUrl && url.startsWith(devServerUrl)))
      event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  void mainWindow.loadURL(devServerUrl ?? `${APP_ORIGIN}/index.html`);
}
