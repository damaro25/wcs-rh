import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface DesktopConfig {
  /** Base URL of the WCS-RH server, without the /api/v1 suffix. */
  serverUrl: string;
  /** How often the app checks that the server is reachable, in seconds. */
  healthCheckSeconds: number;
  /** Update feed (generic provider). Empty disables automatic updates. */
  updateUrl: string;
  /**
   * [À CONFIRMER] Days a person may keep signing in without network after their last online
   * sign-in on this computer. 0 disables offline sign-in.
   */
  offlineLoginDays: number;
}

/**
 * [À CONFIRMER] Production server and update URLs are not known yet. They are read, in order,
 * from environment variables, then `config.json` in the user data folder (set by IT at install),
 * then these defaults.
 */
export const DEFAULT_CONFIG: DesktopConfig = {
  serverUrl: 'https://rh.wcs.local',
  healthCheckSeconds: 15,
  updateUrl: '',
  offlineLoginDays: 14,
};

export function loadConfig(
  userDataDir: string,
  env: NodeJS.ProcessEnv = process.env,
): DesktopConfig {
  let fileConfig: Partial<DesktopConfig> = {};
  const file = join(userDataDir, 'config.json');
  if (existsSync(file)) {
    try {
      fileConfig = JSON.parse(readFileSync(file, 'utf8')) as Partial<DesktopConfig>;
    } catch {
      // A broken file must not prevent the app from starting: defaults apply.
      fileConfig = {};
    }
  }
  const merged: DesktopConfig = {
    serverUrl: env.WCS_RH_SERVER_URL ?? fileConfig.serverUrl ?? DEFAULT_CONFIG.serverUrl,
    healthCheckSeconds: Number(fileConfig.healthCheckSeconds ?? DEFAULT_CONFIG.healthCheckSeconds),
    updateUrl: env.WCS_RH_UPDATE_URL ?? fileConfig.updateUrl ?? DEFAULT_CONFIG.updateUrl,
    offlineLoginDays: Number(fileConfig.offlineLoginDays ?? DEFAULT_CONFIG.offlineLoginDays),
  };
  const url = new URL(merged.serverUrl);
  const isLocalhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !isLocalhost) {
    throw new Error(`The server URL must use HTTPS: ${merged.serverUrl}`);
  }
  merged.serverUrl = merged.serverUrl.replace(/\/+$/, '');
  if (!Number.isFinite(merged.healthCheckSeconds) || merged.healthCheckSeconds < 5)
    merged.healthCheckSeconds = 15;
  if (!Number.isFinite(merged.offlineLoginDays) || merged.offlineLoginDays < 0)
    merged.offlineLoginDays = DEFAULT_CONFIG.offlineLoginDays;
  return merged;
}
