// SPDX-License-Identifier: AGPL-3.0-or-later

import {describe, expect, it} from 'vitest';
import {fromRepo, readableVersion, readWhatsNew, releaseNotes} from '../jerb-pipeline/release-notes.mjs';

const input = {
	version: '2027.103.905',
	base: 'fluxer-desktop-stable@2026.1230.4704',
	baseCommit: 'a'.repeat(40),
	repo: 'o/r',
	head: 'b'.repeat(40),
	whatsNew: [{text: 'Voice | chat', date: new Date('2027-01-02T10:00:00Z')}],
	patches: [
		{id: 'A', group: 'Sharing', text: 'First', commits: ['(A)', 'also A']},
		{id: 'B', group: 'Look', text: 'Second', commits: ['(B)']},
		{id: 'C', group: 'Sharing', text: 'Third', commits: ['(C)']},
	],
	commits: [
		{hash: '1'.repeat(40), date: new Date('2027-01-02T08:00:00Z'), subject: 'Fix also A'},
		{hash: '2'.repeat(40), date: new Date('2027-01-01T08:00:00Z'), subject: 'Add (A)'},
		{hash: '3'.repeat(40), date: new Date('2027-01-01T07:00:00Z'), subject: 'Add (B)'},
		{hash: '4'.repeat(40), date: new Date('2027-01-01T06:00:00Z'), subject: 'Add (C)'},
	],
};

describe('release notes', () => {
	it('puts the hand-written news first, then the groups with the newest date of each patch', () => {
		const text = releaseNotes(input);
		const order = [
			"## What's new",
			'Voice \\| chat',
			'### Sharing',
			'| First | 2027-01-02 08:00 UTC | A |',
			'| Third |',
			'### Look',
			'<details>',
			'## About',
		];
		const places = order.map((part) => text.indexOf(part));
		expect(places).not.toContain(-1);
		expect(places).toEqual([...places].sort((a, b) => a - b));
	});
	it('says when jerb was built and when Fluxer made its version', () => {
		const text = releaseNotes(input);
		expect(text).toContain('built 2027-01-03 09:05 UTC');
		expect(text).toContain('00:47:04 UTC');
		expect(readableVersion('2027.103.5')).toBe('2027.0103.0005');
	});
	it('refuses a patch without a commit', () => {
		expect(() => releaseNotes({...input, commits: input.commits.slice(0, 3)})).toThrow('C: no commit');
	});
	it('reads only the list lines of the hand-written file', () => {
		const blame = 'author-time 60\n\t# News\nauthor-time 120\n\t- One thing\nauthor-time 180\n\ttext\n';
		expect(readWhatsNew(blame)).toEqual([{text: 'One thing', date: new Date(120_000)}]);
	});
	it('works on this branch, so a build does not fail at its last step', () => {
		expect(fromRepo('2026.1231.1419')).toContain('Screen sharing');
	});
});
