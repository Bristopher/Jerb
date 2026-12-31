// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {jerbUpdateArgs, openJerbUpdateWindow} from '@electron/main/JerbSetupWindow';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';

let home: string;
const at = (...parts: Array<string>) => path.join(home, ...parts);
const write = (file: string) => {
	fs.mkdirSync(path.dirname(file), {recursive: true});
	fs.writeFileSync(file, 'not a real program');
};
const update = () => ({
	pid: 42,
	execPath: at('app', 'current', 'jerb.exe'),
	resourcesPath: at('app', 'current', 'resources'),
	from: '2026.1231.1438',
	to: '2027.103.905',
	packageFile: 'jerb_desktop-2027.103.905-full.nupkg',
	restartArgs: ['jerb://join/a b'],
});

beforeEach(() => {
	home = fs.mkdtempSync(path.join(os.tmpdir(), 'jerb-window-'));
});
afterEach(() => fs.rmSync(home, {recursive: true, force: true}));

describe('the update window', () => {
	it('gets the folder of the app, not the one that is replaced', () => {
		expect(jerbUpdateArgs(update())).toEqual([
			'--update',
			'42',
			at('app'),
			'2026.1231.1438',
			'2027.103.905',
			at('app', 'packages', 'jerb_desktop-2027.103.905-full.nupkg'),
			'jerb://join/a b',
		]);
	});
	it('leaves the update to Velopack when anything it needs is missing or broken', () => {
		expect(openJerbUpdateWindow(update(), at('temp'))).toBe(false);
		write(at('app', 'Update.exe'));
		expect(openJerbUpdateWindow(update(), at('temp'))).toBe(false);
		write(at('app', 'packages', 'jerb_desktop-2027.103.905-full.nupkg'));
		expect(openJerbUpdateWindow(update(), at('temp'))).toBe(false);
		expect(fs.existsSync(at('temp'))).toBe(false);
		// The helper is there but is no program Windows can start. Node may throw or give no process id: both mean
		// "not started" to the caller.
		write(at('app', 'current', 'resources', 'jerb-setup.exe'));
		let started = false;
		try {
			started = openJerbUpdateWindow(update(), at('temp'));
		} catch {}
		expect(started).toBe(false);
	});
});
