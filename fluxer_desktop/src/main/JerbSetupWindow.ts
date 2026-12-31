// SPDX-License-Identifier: AGPL-3.0-or-later
// jerb: an update shows jerb's own window (jerb_setup/) while the files are replaced, instead of the app just being gone
// for some seconds. Whenever that is not possible the caller falls back to Velopack's update without a window.

import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HELPER = 'jerb-setup.exe';

interface JerbUpdate {
	readonly pid: number;
	/** The running jerb.exe, in <root>\current. */
	readonly execPath: string;
	readonly resourcesPath: string;
	readonly from: string;
	readonly to: string;
	readonly packageFile: string;
	readonly restartArgs: ReadonlyArray<string>;
}

const rootOf = (update: JerbUpdate) => path.dirname(path.dirname(update.execPath));
const packageOf = (update: JerbUpdate) => path.join(rootOf(update), 'packages', path.basename(update.packageFile));

/** What jerb_setup/src/job.rs reads, in that order. */
export function jerbUpdateArgs(update: JerbUpdate): Array<string> {
	return [
		'--update',
		String(update.pid),
		rootOf(update),
		update.from,
		update.to,
		packageOf(update),
		...update.restartArgs,
	];
}

/** False: nothing was started, and the update still has to be applied some other way. */
export function openJerbUpdateWindow(update: JerbUpdate, temp = os.tmpdir()): boolean {
	const source = path.join(update.resourcesPath, HELPER);
	const needed = [path.join(rootOf(update), 'Update.exe'), packageOf(update), source];
	if (!needed.every((file) => fs.existsSync(file))) return false;
	// A copy, because the folder of the app is replaced while the window is open.
	const folder = path.join(temp, 'jerb-update');
	const helper = path.join(folder, HELPER);
	fs.mkdirSync(folder, {recursive: true});
	fs.copyFileSync(source, helper);
	const child = spawn(helper, jerbUpdateArgs(update), {cwd: folder, detached: true, stdio: 'ignore'});
	// Without a listener a failed start would end the app with an error.
	child.on('error', () => {});
	child.unref();
	return child.pid !== undefined;
}
