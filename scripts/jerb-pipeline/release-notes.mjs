// SPDX-License-Identifier: AGPL-3.0-or-later

// Writes the text of a jerb release page: node scripts/jerb-pipeline/release-notes.mjs <jerb version>
//
//   What's new         the lines written by hand in WHATS-NEW.md
//   What jerb changes  the patches in patches.json, in groups
//   All changes        every commit on top of Fluxer, folded in
//
// Every line shows when it last changed, taken from git.

import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 1 << 26}).trimEnd();

const time = (date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const cell = (text) => text.replaceAll('|', '\\|');

/** The hand-written lines ("- ...") with the time each was last changed. Everything else in the file is a comment. */
export function readWhatsNew(blame) {
	const lines = [];
	let date;
	for (const line of blame.split(/\r?\n/)) {
		if (line.startsWith('author-time ')) date = new Date(Number(line.slice(12)) * 1000);
		else if (line.startsWith('\t- ')) lines.push({text: line.slice(3).trim(), date});
	}
	return lines;
}

/** The version as people read it, 2027.103.905 as 2027.0103.0905. */
export function readableVersion(version) {
	const [year, day, clock] = version.split('.');
	return `${year}.${day.padStart(4, '0')}.${clock.padStart(4, '0')}`;
}

/** commits: [{hash, date, subject}], the newest first. */
export function releaseNotes({version, base, baseCommit, repo, head, whatsNew, patches, commits}) {
	const fluxer = base.split('@')[1];
	const clock = fluxer.split('.')[2].padStart(6, '0');
	const out = ["## What's new", ''];
	if (whatsNew.length) {
		out.push('| New | Last changed |', '|---|---|');
		for (const {text, date} of whatsNew) out.push(`| ${cell(text)} | ${time(date)} |`);
	} else {
		out.push('Nothing written for this version yet.');
	}

	out.push('', '## What jerb changes in Fluxer', '');
	const groups = new Map();
	for (const patch of patches) {
		const mine = commits.filter(({subject}) => patch.commits.some((mark) => subject.includes(mark)));
		if (!mine.length) throw new Error(`${patch.id}: no commit found for it, check patches.json`);
		const date = new Date(Math.max(...mine.map((commit) => commit.date.getTime())));
		groups.set(patch.group, [...(groups.get(patch.group) ?? []), {...patch, date}]);
	}
	for (const [group, list] of groups) {
		out.push(`### ${group}`, '', '| Change | Last changed | Id |', '|---|---|---|');
		for (const {text, date, id} of list) out.push(`| ${cell(text)} | ${time(date)} | ${id} |`);
		out.push('');
	}

	out.push(`<details><summary>All ${commits.length} code changes, newest first</summary>`, '');
	out.push('| Change | Date | Commit |', '|---|---|---|');
	for (const {hash, date, subject} of commits) {
		out.push(`| ${cell(subject)} | ${time(date)} | [${hash.slice(0, 9)}](https://github.com/${repo}/commit/${hash}) |`);
	}
	out.push('', '</details>', '', '## About this build', '');
	const [year, day, minute] = readableVersion(version).split('.');
	const built = `${year}-${day.slice(0, 2)}-${day.slice(2)} ${minute.slice(0, 2)}:${minute.slice(2)} UTC`;
	const made = `${clock.slice(0, 2)}:${clock.slice(2, 4)}:${clock.slice(4)} UTC`;
	out.push(
		`- **jerb** ${version}, built ${built}`,
		`- **Fluxer** ${fluxer} ([${baseCommit.slice(0, 9)}](https://github.com/fluxerapp/fluxer/commit/${baseCommit})). The last number is the time Fluxer made that version, ${made}`,
		`- [Compare this build with official Fluxer](https://github.com/${repo}/compare/${base}...${head})`,
		'- jerb is an unofficial fork, not made or supported by Fluxer',
	);
	return out.join('\n');
}

export function fromRepo(version) {
	const base = git('describe', '--tags', '--abbrev=0', '--match', 'fluxer-desktop-stable@*');
	const commits = git('log', '--no-merges', '--format=%H%x09%at%x09%s', `${base}..HEAD`)
		.split('\n')
		.map((line) => line.split('\t'))
		.map(([hash, seconds, ...subject]) => ({
			hash,
			date: new Date(Number(seconds) * 1000),
			subject: subject.join('\t'),
		}))
		.sort((a, b) => b.date.getTime() - a.date.getTime());
	return releaseNotes({
		version,
		base,
		baseCommit: git('rev-parse', `${base}^{commit}`),
		repo: 'Bristopher/Jerb',
		head: git('rev-parse', 'HEAD'),
		whatsNew: readWhatsNew(git('blame', '--line-porcelain', '--', 'WHATS-NEW.md')),
		patches: JSON.parse(readFileSync(new URL('./patches.json', import.meta.url), 'utf8')).patches,
		commits,
	});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	if (!/^\d+\.\d+\.\d+$/.test(process.argv[2] ?? '')) throw new Error('Usage: release-notes.mjs <jerb version>');
	console.log(fromRepo(process.argv[2]));
}
