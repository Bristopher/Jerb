// SPDX-License-Identifier: AGPL-3.0-or-later

// Self-host patch (Jerb): brand, default server and release repo. Users can still switch servers
// in-app. The fluxer.com "migrated origin" constants below stay upstream so that flow never fires
// against our instance.
export const JERB_INSTANCE_URL = 'https://modo.bigweld.duckdns.org';
export const JERB_REPO_URL = 'https://github.com/Bristopher/Jerb';
export const APP_PROTOCOL = 'jerb';
export const STABLE_APP_URL = JERB_INSTANCE_URL;
export const CANARY_APP_URL = JERB_INSTANCE_URL;
export const STABLE_MIGRATED_APP_ORIGIN = 'https://fluxer.com';
export const CANARY_MIGRATED_APP_ORIGIN = 'https://canary.fluxer.com';
export const MIGRATED_APP_ENTRY_PATH = '/app';
export const PASSKEY_RP_IDS = ['fluxer.app', 'fluxer.com', new URL(JERB_INSTANCE_URL).hostname] as const;
export const STATIC_CDN_URL = 'https://fluxerstatic.com';
export const DEFAULT_WINDOW_WIDTH = 1280;
export const DEFAULT_WINDOW_HEIGHT = 800;
export const MIN_WINDOW_WIDTH = 800;
export const MIN_WINDOW_HEIGHT = 600;
