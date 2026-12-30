// SPDX-License-Identifier: AGPL-3.0-or-later

import {createChildLogger} from '@electron/common/Logger';
import {armDesktopUpdate, checkDesktopUpdateNow} from '@electron/main/DesktopUpdateGate';
import {armDesktopUpdatePoll, stopDesktopUpdatePoll} from '@electron/main/DesktopUpdatePoll';
import {type DesktopUpdateProbe, DesktopUpdateRun} from '@electron/main/DesktopUpdateRun';
import {newestFullRelease} from '@electron/main/JerbReleaseFeed';
import {onMainWindowReady} from '@electron/main/ModuleBootHandoff';
import {moduleNetworkFetch} from '@electron/main/ModuleNetworkFetch';
import {compareShellVersions} from '@electron/main/ModuleVersion';
import {getUpdateBaseUrl} from '@electron/main/ShellDownloadFormats';
import {resolveShellUpdatePlan} from '@electron/main/ShellUpdateCapability';
import {app, shell} from 'electron';

const VELOPACK_PACKAGE_ID = 'jerb_desktop';
const FEED_TIMEOUT_MS = 30_000;
const POLL_PLAN = {intervalMs: 30 * 60_000, hiddenIntervalMs: 2 * 60 * 60_000, jitterRatio: 0.15};

async function probeReleaseFeed(): Promise<DesktopUpdateProbe> {
	const response = await moduleNetworkFetch(`${getUpdateBaseUrl()}/releases.win.json`, {
		signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`The release feed answered ${response.status}`);
	}
	const installed = app.getVersion();
	const newest = newestFullRelease(await response.json(), VELOPACK_PACKAGE_ID);
	return {
		shellLatestVersion: newest ?? installed,
		shellNewer: newest !== null && compareShellVersions(newest, installed) > 0,
		modulesChanged: false,
	};
}

// Self-host patch (jerb): upstream starts its update checks from the module system, which jerb builds leave off. This
// starts the same checks, download and "update ready" button for the installed app alone.
export function startUpdatesWithoutModules(isWindowShown: () => boolean): void {
	const logger = createChildLogger('JerbUpdates');
	const shellUpdatePlan = resolveShellUpdatePlan();
	if (!('updater' in shellUpdatePlan) || shellUpdatePlan.updater !== 'velopack') {
		logger.info('This copy of the app does not update itself', shellUpdatePlan);
		return;
	}
	const run = new DesktopUpdateRun({
		probe: probeReleaseFeed,
		stageModules: async () => false,
		activateStagedModules: async () => null,
		shellUpdatePlan,
		takeover: {reloadInPlace: async () => {}},
		reportFailure: (failure) => {
			void import('@electron/main/DesktopUpdatePrompt')
				.then(({reportDesktopUpdateFailure}) => reportDesktopUpdateFailure(failure))
				.catch((error: unknown) => {
					logger.error('Failed to report the desktop update failure', error);
				});
		},
		openDownloadsPage: async () => {
			const {DOWNLOAD_PAGE_URL} = await import('@electron/main/UpdaterDownloads');
			await shell.openExternal(DOWNLOAD_PAGE_URL);
		},
		logger,
	});
	armDesktopUpdate({
		check: (manual) => run.check({manual}),
		start: () => run.start(),
	});
	onMainWindowReady(() => {
		run.markLaunchSettled();
		armDesktopUpdatePoll({plan: POLL_PLAN, check: () => checkDesktopUpdateNow(), isWindowShown, logger});
	});
	app.once('before-quit', () => stopDesktopUpdatePoll());
}
