// SPDX-License-Identifier: AGPL-3.0-or-later

type Rgb = readonly [number, number, number];

export interface OwnColors {
	readonly background: string;
	readonly accent: string;
}

export interface OwnPalette {
	readonly base: 'light' | 'dark';
	readonly values: Readonly<Record<string, string>>;
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const READABLE = 4.5;

function parse(hex: string): Rgb {
	const value = Number.parseInt(hex.slice(1), 16);
	return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex(color: Rgb): string {
	return `#${color.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
}

function mix(from: Rgb, to: Rgb, share: number): Rgb {
	return [
		from[0] + (to[0] - from[0]) * share,
		from[1] + (to[1] - from[1]) * share,
		from[2] + (to[2] - from[2]) * share,
	];
}

function luminance(color: Rgb): number {
	const [r, g, b] = color.map((channel) => {
		const value = channel / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
	const [low, high] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => x - y);
	return (high + 0.05) / (low + 0.05);
}

function moveUntil(color: Rgb, toward: Rgb, done: (candidate: Rgb) => boolean): Rgb {
	for (let share = 0; share < 1; share += 0.02) {
		const candidate = mix(color, toward, share);
		if (done(candidate)) return candidate;
	}
	return toward;
}

/**
 * Makes a whole theme from two colors. Text always stays readable: a middle-bright background moves a little lighter or darker,
 * and a color used for text moves toward black or white until it stands out.
 */
export function makeOwnPalette({background, accent}: OwnColors): OwnPalette {
	const picked = parse(background);
	const brand = parse(accent);
	const light = luminance(picked) >= 0.2;
	const chat = light
		? moveUntil(picked, WHITE, (color) => luminance(color) >= 0.36)
		: moveUntil(picked, BLACK, (color) => luminance(color) <= 0.1);
	const away = light ? BLACK : WHITE;
	const depth = light ? 1 : 1.6;
	const surface = (share: number) => mix(mix(chat, brand, share * 0.35), BLACK, share * depth);
	const side = surface(0.04);
	const sideAlt = surface(0.07);
	const rail = surface(0.12);
	const readable = (color: Rgb, on: Rgb) => {
		const ground = toHex(on);
		return moveUntil(color, away, (candidate) => contrast(toHex(candidate), ground) >= READABLE);
	};
	const alpha = (color: Rgb, share: number) =>
		`rgba(${color.map((channel) => Math.round(channel)).join(', ')}, ${share})`;
	// Text must be readable on the surface where it stands out least.
	const hardest = [chat, side, sideAlt, rail].sort(
		(a, b) => contrast(toHex(a), toHex(away)) - contrast(toHex(b), toHex(away)),
	)[0];
	const text = mix(away, chat, 0.06);
	const brandText = contrast(accent, '#ffffff') >= READABLE ? WHITE : BLACK;
	const values: Record<string, string> = {
		name: 'My colors',
		description: 'Made from two colors',
		tags: light ? 'light' : 'dark',
		bg_primary: toHex(chat),
		bg_secondary: toHex(side),
		bg_secondary_alt: toHex(sideAlt),
		bg_tertiary: toHex(rail),
		bg_header: toHex(sideAlt),
		bg_textarea: toHex(mix(chat, WHITE, light ? 0.6 : 0.06)),
		text_primary: toHex(text),
		text_secondary: toHex(readable(mix(text, chat, 0.22), hardest)),
		text_tertiary: toHex(readable(mix(text, chat, 0.4), hardest)),
		brand: toHex(brand),
		brand_light: toHex(mix(brand, brandText === WHITE ? BLACK : WHITE, 0.14)),
		brand_text: toHex(brandText),
		accent2: toHex(brand),
		link: toHex(readable(brand, hardest)),
		mention_fill: alpha(brand, 0.14),
		mention_text: toHex(readable(brand, mix(hardest, brand, 0.14))),
		border: alpha(away, 0.14),
		hover: alpha(away, 0.07),
		selected: alpha(away, 0.13),
		scroll: toHex(mix(chat, away, 0.3)),
		selection: alpha(brand, 0.35),
		theme_border: alpha(away, 0.14),
		theme_border_width: '0px',
	};
	return {base: light ? 'light' : 'dark', values};
}

export function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
		const value = values[key];
		if (value === undefined) throw new Error(`The theme template needs ${key}`);
		return value;
	});
}
