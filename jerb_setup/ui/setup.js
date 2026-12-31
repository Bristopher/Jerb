// SPDX-License-Identifier: AGPL-3.0-or-later
// The window that installs and updates jerb. It asks one question at most, then the pen shows that something happens.
import {createScene} from './scene.js';

const $ = (id) => document.getElementById(id);
const invoke = window.__TAURI__?.core.invoke ?? (await import('./preview.js')).invoke;
const scene = createScene(document.querySelector('.scene'));

const compare = (a, b) => a.localeCompare(b, undefined, {numeric: true});

function wordsFor({update, version, installed}) {
	if (installed === null) {
		return {
			title: 'Meet jerb',
			text: 'Chat, calls and screen sharing with your friends.',
			button: 'Install',
			busy: 'Installing',
		};
	}
	if (installed === version && !update) {
		return {
			title: 'jerb is here already',
			text: 'Installing it again repairs it. Your chats and settings stay.',
			button: 'Install again',
			busy: 'Installing',
		};
	}
	const back = compare(installed, version) > 0;
	return {
		title: back ? 'Go back a version?' : 'A new jerb',
		text: `From ${installed} to ${version}. Your chats and settings stay.`,
		button: back ? 'Go back' : 'Update',
		busy: back ? 'Going back' : 'Updating',
	};
}

const info = await invoke('setup_info');
const words = wordsFor(info);
const go = $('go');
const tick = $('shortcut');
let busy = false;
let failed = false;

$('title').textContent = words.title;
$('text').textContent = words.text;
$('version').textContent = `Version ${info.version}. Only for your Windows account.`;
go.textContent = words.button;
tick.hidden = info.installed !== null;
document.body.removeAttribute('aria-busy');

function setBusy(next) {
	busy = next;
	go.disabled = next;
	go.textContent = next ? words.busy : words.button;
	tick.querySelector('input').disabled = next;
	$('close').disabled = next;
}

function say(text) {
	$('error').textContent = String(text);
	$('error').hidden = false;
}

async function run() {
	if (busy) return;
	$('error').hidden = true;
	setBusy(true);
	scene.write();
	try {
		const missing = await invoke('setup_run', {desktop: !tick.hidden && tick.querySelector('input').checked});
		if (missing) say(missing);
		await Promise.all([scene.finish(), missing && new Promise((done) => setTimeout(done, 6000))]);
	} catch (error) {
		scene.fail();
		say(error);
		setBusy(false);
		// After a failed update the old jerb is open again, and it has to be closed for another try.
		failed = info.update;
		go.textContent = failed ? 'Close' : 'Try again';
		return;
	}
	// If jerb does not open now, the program tries again and says so itself.
	await invoke('setup_open').catch(() => {});
}

go.addEventListener('click', () => (failed ? invoke('setup_close') : run()));
for (const [start, stop] of [
	['pointerenter', 'pointerleave'],
	['focus', 'blur'],
]) {
	go.addEventListener(start, () => scene.ready());
	go.addEventListener(stop, () => scene.rest());
}
$('close').addEventListener('click', () => invoke('setup_close'));
addEventListener('keydown', (event) => {
	if (event.key === 'Escape' && !busy) void invoke('setup_close');
});

// Started by the Update button in jerb: the question was answered there.
if (info.update) void run();
