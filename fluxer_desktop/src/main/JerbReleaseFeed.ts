// SPDX-License-Identifier: AGPL-3.0-or-later

import {compareShellVersions} from '@electron/main/ModuleVersion';

const PLAIN_VERSION_PATTERN = /^\d+\.\d+\.\d+$/u;

// Self-host patch (jerb): the newest full package in a Velopack releases.win.json, or null when it lists none.
export function newestFullRelease(feed: unknown, packageId: string): string | null {
	const assets = (feed as {Assets?: unknown} | null)?.Assets;
	if (!Array.isArray(assets)) {
		throw new Error('The release feed has no list of packages');
	}
	let newest: string | null = null;
	for (const asset of assets as Array<{PackageId?: unknown; Type?: unknown; Version?: unknown} | null>) {
		if (asset?.PackageId !== packageId || asset.Type !== 'Full') continue;
		const version = asset.Version;
		if (typeof version !== 'string' || !PLAIN_VERSION_PATTERN.test(version)) continue;
		if (newest === null || compareShellVersions(version, newest) > 0) newest = version;
	}
	return newest;
}
