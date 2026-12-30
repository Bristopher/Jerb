// SPDX-License-Identifier: AGPL-3.0-or-later

import {newestFullRelease} from '@electron/main/JerbReleaseFeed';
import {describe, expect, it} from 'vitest';

const asset = (Version: string, Type = 'Full', PackageId = 'jerb_desktop') => ({
	PackageId,
	Version,
	Type,
	FileName: 'x',
});

describe('newestFullRelease', () => {
	it('compares versions as numbers', () => {
		expect(newestFullRelease({Assets: [asset('2026.1230.900'), asset('2026.1230.2356')]}, 'jerb_desktop')).toBe(
			'2026.1230.2356',
		);
	});
	it('sees any dated version as newer than the old 0.x releases', () => {
		expect(newestFullRelease({Assets: [asset('0.3.0'), asset('2026.101.0')]}, 'jerb_desktop')).toBe('2026.101.0');
	});
	it('ignores deltas, other packages and odd versions', () => {
		const Assets = [asset('9.0.0', 'Delta'), asset('9.0.0', 'Full', 'fluxer_desktop'), asset('9.0.0-beta.1'), null];
		expect(newestFullRelease({Assets}, 'jerb_desktop')).toBeNull();
	});
	it('refuses an answer that is no feed', () => {
		expect(() => newestFullRelease({message: 'Not Found'}, 'jerb_desktop')).toThrow('no list of packages');
	});
});
