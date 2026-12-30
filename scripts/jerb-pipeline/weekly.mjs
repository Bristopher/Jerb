// The weekly look: do the jerb patches still fit the newest Fluxer desktop version? Hands the report to the server's bot,
// which posts it when there is something new. Changes nothing in the repo.
//
//   node scripts/jerb-pipeline/weekly.mjs              check and hand over
//   node scripts/jerb-pipeline/weekly.mjs --dry-run    check and only print what the bot would get
//   --onto <tag/commit>                                look at another Fluxer version, as in fit.mjs

import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

// Where the report goes stays out of the repo. A JSON file with host, port, key and target, for scp.
const CONFIG = join(homedir(), '.config', 'jerb', 'weekly.json');

const {values: options} = parseArgs({options: {'dry-run': {type: 'boolean'}, onto: {type: 'string'}}});
const box = options['dry-run'] ? null : JSON.parse(readFileSync(CONFIG, 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'jerb-weekly-'));
try {
	const file = join(work, 'fit.json');
	const repo = fileURLToPath(new URL('../..', import.meta.url));
	const args = [fileURLToPath(new URL('./fit.mjs', import.meta.url)), '--json', file];
	if (options.onto) args.push('--onto', options.onto);
	const run = spawnSync(process.execPath, args, {cwd: repo, encoding: 'utf8', timeout: 600_000});
	let report;
	try {
		const {target, isNew, fits, summary} = JSON.parse(readFileSync(file, 'utf8'));
		report = {target, isNew, fits, summary};
	} catch {
		report = {error: (run.stderr || run.error?.message || `ended with code ${run.status}`).trim().slice(-600)};
	}
	report.at = Math.floor(Date.now() / 1000);
	writeFileSync(file, JSON.stringify(report));
	console.log(JSON.stringify(report, null, 2));
	if (box) {
		const scp = ['-q', '-o', 'BatchMode=yes', '-i', box.key, '-P', String(box.port), file, `${box.host}:${box.target}`];
		const copy = spawnSync('scp', scp, {stdio: 'inherit', timeout: 60_000});
		if (copy.status !== 0) throw new Error('the report did not reach the server');
		console.log('handed to the bot');
	}
	if (report.error) process.exitCode = 1;
} finally {
	rmSync(work, {recursive: true, force: true});
}
