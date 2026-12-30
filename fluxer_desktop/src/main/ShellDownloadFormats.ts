// SPDX-License-Identifier: AGPL-3.0-or-later

import {BUILD_CHANNEL, type BuildChannel} from '@electron/common/BuildChannel';
import {JERB_REPO_URL} from '@electron/common/Constants';

type DesktopDownloadArch = 'x64' | 'arm64';

function getDesktopDownloadArch(arch: NodeJS.Architecture): DesktopDownloadArch {
	return arch === 'arm64' ? 'arm64' : 'x64';
}

const DESKTOP_DOWNLOAD_ARCH = getDesktopDownloadArch(process.arch);
const PACKAGE_ORIGIN_ENV = 'FLUXER_DESKTOP_PACKAGE_ORIGIN';
const CHANNEL_PACKAGE_ORIGINS: Record<BuildChannel, string> = {
	stable: 'https://pkgs.fluxer.com',
	canary: 'https://pkgs.fluxer.com',
	development: 'http://127.0.0.1:48780',
};

export const DESKTOP_PACKAGE_LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

function isUsablePackageOrigin(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	return url.protocol === 'https:' || (url.protocol === 'http:' && DESKTOP_PACKAGE_LOOPBACK_HOSTS.has(url.hostname));
}

function packageOriginOverride(): string | null {
	const trimmed = process.env?.[PACKAGE_ORIGIN_ENV]?.trim() ?? '';
	return trimmed.length === 0 || !isUsablePackageOrigin(trimmed) ? null : trimmed.replace(/\/+$/u, '');
}

export function resolveDesktopPackageOrigin(): string {
	return packageOriginOverride() ?? CHANNEL_PACKAGE_ORIGINS[BUILD_CHANNEL];
}

export function getUpdateBaseUrl(platform: NodeJS.Platform = process.platform): string {
	// Self-host patch (jerb): update from our GitHub Releases, never from Fluxer's package server. Velopack
	// reads releases.win.json and the full nupkg that are attached to the newest release.
	if (BUILD_CHANNEL === 'stable' && packageOriginOverride() === null) {
		return `${JERB_REPO_URL}/releases/latest/download`;
	}
	return `${resolveDesktopPackageOrigin()}/desktop/${BUILD_CHANNEL}/${platform}/${DESKTOP_DOWNLOAD_ARCH}`;
}

export const MANUAL_DESKTOP_FORMATS = ['setup', 'portable', 'dmg', 'zip', 'appimage', 'deb', 'rpm', 'tar_gz'] as const;

export type ManualDesktopFormat = (typeof MANUAL_DESKTOP_FORMATS)[number];
