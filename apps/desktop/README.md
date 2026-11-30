# @wcs-rh/desktop

Electron app for remote sites. It reuses the web interface (built into `renderer/`) and adds:

- secure session: the refresh token is encrypted by Windows (DPAPI through `safeStorage`), never exposed to the interface;
- an encrypted local database (SQLCipher) with the operation queue used by offline mode;
- a connectivity monitor feeding the sync badge.

Configuration (`%APPDATA%/WCS-RH/config.json`, written by IT at install):

```json
{
  "serverUrl": "https://rh.example.gn",
  "healthCheckSeconds": 15,
  "updateUrl": "https://rh.example.gn/updates/",
  "offlineLoginDays": 14
}
```

`offlineLoginDays` [À CONFIRMER]: days a person may keep signing in without network after their last
online sign-in on this computer (0 disables offline sign-in). See ADR 0007 for what works offline.

Development: `pnpm --filter @wcs-rh/web dev` in one terminal, then `pnpm --filter @wcs-rh/desktop dev`
(set `WCS_RH_SERVER_URL=http://localhost:3000`). Before running Electron locally, rebuild the native
module for Electron with `pnpm --filter @wcs-rh/desktop rebuild-native`.
