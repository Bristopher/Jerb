// SPDX-License-Identifier: AGPL-3.0-or-later
// The pen and the name it writes. One clock drives everything, so the pen is always exactly where the ink ends.

const ORIGIN = {x: -3, y: 14, scale: 0.6};
// When each stroke starts and ends while the pen writes, in milliseconds. In the order the strokes stand in the page.
const STROKES = [
	[0, 420],
	[500, 580],
	[680, 1100],
	[1180, 1340],
	[1360, 1540],
	[1640, 1800],
	[1820, 2100],
];
const WRITTEN = 2100;
const HOP = {gap: 110, time: 460, height: 34};
/** One wave through the four letters. */
const WAVE = 3 * HOP.gap + HOP.time;
const REST_BETWEEN_WAVES = 500;

const REST = {x: 92, y: 372, turn: 84};
const READY = {x: ORIGIN.x + 124 * ORIGIN.scale, y: ORIGIN.y + 196 * ORIGIN.scale, turn: 14};

const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => x * x * (3 - 2 * x);

export function createScene(root) {
	const strokes = [...root.querySelectorAll('.ink')].map((path, i) => {
		const length = path.getTotalLength();
		path.style.strokeDasharray = `${length} 4000`;
		return {path, length, from: STROKES[i][0], to: STROKES[i][1]};
	});
	const letters = [...root.querySelectorAll('.letter')];
	const pen = root.querySelector('#pen');
	const shadow = root.querySelector('#shadow');
	const still = matchMedia('(prefers-reduced-motion: reduce)');

	let mode = 'rest';
	let since = 0;
	let finishing = null;
	const at = {...REST};
	let last = performance.now();

	const pointOn = (stroke, share) => {
		const point = stroke.path.getPointAtLength(stroke.length * share);
		return {x: ORIGIN.x + point.x * ORIGIN.scale, y: ORIGIN.y + point.y * ORIGIN.scale, turn: 14};
	};

	const drawInk = (ms) => {
		for (const stroke of strokes) {
			const share = smooth(clamp((ms - stroke.from) / (stroke.to - stroke.from)));
			// A round or square end would show before the pen gets there, so an unwritten stroke is not drawn at all.
			stroke.path.style.visibility = share > 0 ? 'visible' : 'hidden';
			stroke.path.style.strokeDashoffset = stroke.length * (1 - share);
		}
	};

	/** Where the pen is `ms` after it started writing: on the ink, or in a small jump to the next stroke. */
	const writing = (ms) => {
		const next = strokes.findIndex((stroke) => ms < stroke.to);
		if (next === -1) return pointOn(strokes.at(-1), 1);
		const stroke = strokes[next];
		if (ms >= stroke.from) return pointOn(stroke, smooth(clamp((ms - stroke.from) / (stroke.to - stroke.from))));
		const before = strokes[next - 1];
		const share = smooth(clamp((ms - before.to) / (stroke.from - before.to)));
		const a = pointOn(before, 1);
		const b = pointOn(stroke, 0);
		return {x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share - 9 * Math.sin(Math.PI * share), turn: 14};
	};

	const hop = (ms) => {
		letters.forEach((letter, i) => {
			const share = (ms - i * HOP.gap) / HOP.time;
			const up = share > 0 && share < 1 ? Math.sin(Math.PI * smooth(share)) * HOP.height : 0;
			letter.style.transform = `translateY(${-up}px)`;
		});
	};

	const frame = (now) => {
		const step = Math.min(50, now - last);
		last = now;
		const ms = now - since;
		let goal = REST;
		let speed = 0.011;
		if (mode === 'ready') {
			goal = {...READY, y: READY.y - 4 - 3 * Math.sin(ms / 170)};
			speed = 0.013;
		} else if (mode === 'write') {
			const written = ms - 260;
			drawInk(written);
			if (written < 0) {
				goal = READY;
				speed = 0.02;
			} else if (written < WRITTEN) {
				goal = writing(written);
				speed = 1;
			} else {
				// Done writing: the pen lies down again and the name takes over.
				goal = REST;
				speed = 0.008;
				root.classList.add('written');
				const idle = written - WRITTEN - 180;
				const wave = idle % (WAVE + REST_BETWEEN_WAVES);
				hop(idle < 0 ? 0 : wave);
				if (finishing && idle > 0 && wave >= WAVE) {
					finishing();
					finishing = null;
				}
			}
		}
		const share = 1 - Math.exp(-speed * step * (speed === 1 ? 1000 : 1));
		at.x += (goal.x - at.x) * share;
		at.y += (goal.y - at.y) * share;
		at.turn += (goal.turn - at.turn) * share;
		place();
		requestAnimationFrame(frame);
	};

	const place = () => {
		pen.setAttribute('transform', `translate(${at.x} ${at.y}) rotate(${at.turn})`);
		// The shadow stays on the desk and gets smaller and paler the higher the pen is.
		const high = clamp((REST.y - at.y) / 260);
		const lean = Math.sin((at.turn * Math.PI) / 180);
		shadow.setAttribute(
			'transform',
			`translate(${at.x + 48 * lean} ${REST.y + 12}) scale(${(0.25 + 0.75 * lean) * (1 - 0.35 * high)} ${1 - 0.4 * high})`,
		);
		shadow.style.opacity = 0.28 * (1 - 0.6 * high);
	};

	const switchTo = (next) => {
		if (mode === next) return;
		mode = next;
		since = performance.now();
		if (next !== 'write') {
			drawInk(0);
			hop(0);
			root.classList.remove('written');
		}
		if (still.matches && next === 'write') drawInk(WRITTEN);
	};

	drawInk(0);
	place();
	if (!still.matches) requestAnimationFrame(frame);

	return {
		rest: () => mode !== 'write' && switchTo('rest'),
		ready: () => mode !== 'write' && switchTo('ready'),
		write: () => switchTo('write'),
		/** The work is done: resolves when the name is written and the letters have hopped once. */
		finish: () =>
			still.matches
				? new Promise((done) => setTimeout(done, 400))
				: new Promise((done) => {
						finishing = done;
					}),
		fail: () => {
			finishing = null;
			switchTo('rest');
		},
	};
}
