// Lays the jerb commits on a newer Fluxer desktop version and reports how it went.
// Works inside git's object store only: no checkout, no change to the current branch or to any file.
//
//   node scripts/jerb-pipeline/fit.mjs                     newest fluxer-desktop-stable version
//   node scripts/jerb-pipeline/fit.mjs --onto <tag/commit> another one, for example upstream/main to look ahead
//   --branch <name>   also create this branch at the result when everything fits (it must not exist yet)
//   --json <file>     write the report there
//
// Exit codes: 0 fits or nothing new, 3 at least one patch does not fit, 1 the check itself failed.

import {execFileSync, spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';

const UPSTREAM = 'https://github.com/fluxerapp/fluxer.git';
const TAGS = 'fluxer-desktop-stable@';
const LIVE_TEST_FILES = /^fluxer_app\/(src\/features\/voice|pkgs\/livekit-client)\//u;
const BIG = {encoding: 'utf8', maxBuffer: 1 << 28};

const {values: options} = parseArgs({
	options: {onto: {type: 'string'}, branch: {type: 'string'}, json: {type: 'string'}},
});

function git(...args) {
	return execFileSync('git', args, {...BIG, stdio: ['ignore', 'pipe', 'pipe']}).trimEnd();
}

function lines(text) {
	return text.split('\n').filter(Boolean);
}

function versionOf(tag) {
	return tag.slice(TAGS.length).split('.').map(Number);
}

function newestUpstreamTag() {
	const tags = lines(git('ls-remote', '--tags', '--refs', UPSTREAM, `${TAGS}*`))
		.map((line) => line.split('refs/tags/')[1])
		.filter((tag) => /^\d+\.\d+\.\d+$/u.test(tag.slice(TAGS.length)));
	if (tags.length === 0) throw new Error('Fluxer has no desktop version tags, or their form changed');
	tags.sort((a, b) => {
		const [x, y] = [versionOf(a), versionOf(b)];
		return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
	});
	const newest = tags.at(-1);
	git('fetch', '--no-tags', UPSTREAM, `refs/tags/${newest}:refs/tags/${newest}`);
	return newest;
}

// A cherry-pick without files on disk: merge the commit's change into the tip and record it under the same author.
function applyCommit(commit, tip) {
	const merge = spawnSync(
		'git',
		['merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${commit}^`, tip, commit],
		BIG,
	);
	if (merge.status === 1) return {conflicts: [...new Set(lines(merge.stdout).slice(1))]};
	if (merge.status !== 0) throw new Error(`git merge-tree failed for ${commit}: ${merge.stderr}`);
	const tree = lines(merge.stdout)[0];
	if (tree === git('rev-parse', `${tip}^{tree}`)) return {tip, alreadyThere: true};
	const [name, email, date] = git('log', '-1', '--format=%an%n%ae%n%aI', commit).split('\n');
	const created = execFileSync('git', ['commit-tree', tree, '-p', tip, '-F', '-'], {
		...BIG,
		input: git('log', '-1', '--format=%B', commit),
		env: {
			...process.env,
			GIT_AUTHOR_NAME: name,
			GIT_AUTHOR_EMAIL: email,
			GIT_AUTHOR_DATE: date,
			GIT_COMMITTER_NAME: name,
			GIT_COMMITTER_EMAIL: email,
		},
	}).trim();
	return {tip: created};
}

function fluxerStillHas({file, text}, commit) {
	const shown = spawnSync('git', ['show', `${commit}:${file}`], BIG);
	return shown.status === 0 && shown.stdout.includes(text);
}

function check() {
	const {patches} = JSON.parse(readFileSync(new URL('./patches.json', import.meta.url), 'utf8'));
	const baseTag = git('describe', '--tags', '--abbrev=0', '--match', `${TAGS}*`);
	const base = git('rev-parse', `${baseTag}^{commit}`);
	const target = options.onto ?? newestUpstreamTag();
	const targetCommit = git('rev-parse', `${target}^{commit}`);
	const report = {base: baseTag, target, targetCommit, isNew: targetCommit !== base, fits: true, patches: [], other: []};
	if (!report.isNew) return report;

	const changed = new Set(lines(git('diff', '--name-only', base, targetCommit)));
	report.fluxerChanges = Number(git('rev-list', '--count', `${base}..${targetCommit}`));
	report.compare = `https://github.com/fluxerapp/fluxer/compare/${base.slice(0, 9)}...${targetCommit.slice(0, 9)}`;
	report.needsLiveTest = [...changed].some((file) => LIVE_TEST_FILES.test(file));
	report.patches = patches.map(({id, why, untilGone, liveTest}) => ({
		id,
		why,
		liveTest,
		maybeObsolete: untilGone !== undefined && !fluxerStillHas(untilGone, targetCommit),
		commits: [],
	}));

	let tip = targetCommit;
	for (const commit of lines(git('rev-list', '--reverse', '--no-merges', `${base}..HEAD`))) {
		const subject = git('log', '-1', '--format=%s', commit);
		const result = applyCommit(commit, tip);
		tip = result.tip ?? tip;
		if (result.conflicts) report.fits = false;
		const index = patches.findIndex((patch) => patch.commits.some((mark) => subject.includes(mark)));
		(index === -1 ? report.other : report.patches[index].commits).push({
			commit: commit.slice(0, 9),
			subject,
			state: result.conflicts ? 'conflict' : result.alreadyThere ? 'already in Fluxer' : 'fits',
			conflicts: result.conflicts ?? [],
			touchedByFluxer: lines(git('diff-tree', '--no-commit-id', '--name-only', '-r', commit)).filter((file) =>
				changed.has(file),
			),
		});
	}
	if (report.fits) {
		report.result = tip;
		if (options.branch) git('branch', options.branch, tip);
	}
	return report;
}

function summarize(report) {
	if (!report.isNew) return `Nothing new. jerb already sits on ${report.base}.`;
	const all = [...report.patches.flatMap((patch) => patch.commits), ...report.other];
	const conflicts = all.filter((commit) => commit.state === 'conflict');
	const out = [
		`${report.target}: ${report.fluxerChanges} Fluxer changes since ${report.base}`,
		report.fits ? `All ${all.length} jerb commits fit.` : `${conflicts.length} of ${all.length} jerb commits do not fit.`,
	];
	for (const commit of conflicts) {
		out.push(`- does not fit: ${commit.subject}`, ...commit.conflicts.map((file) => `    ${file}`));
	}
	for (const patch of report.patches) {
		if (patch.commits.length === 0) {
			out.push(`- ${patch.id}: no commit found for it, check patches.json`);
		} else if (patch.commits.every((commit) => commit.state === 'already in Fluxer')) {
			out.push(`- ${patch.id} is now part of Fluxer`);
		} else if (patch.maybeObsolete) {
			out.push(`- ${patch.id} may not be needed any more, Fluxer changed that spot (${patch.why})`);
		}
	}
	if (report.needsLiveTest) out.push('- Fluxer changed voice code: test a call and a screen share before a release.');
	out.push(report.compare);
	return out.join('\n');
}

const report = check();
report.summary = summarize(report);
if (options.json) writeFileSync(options.json, `${JSON.stringify(report, null, '\t')}\n`);
console.log(report.summary);
process.exitCode = report.fits ? 0 : 3;
