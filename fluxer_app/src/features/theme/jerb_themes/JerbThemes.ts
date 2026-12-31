// SPDX-License-Identifier: AGPL-3.0-or-later

import * as ThemeProfileCommands from '@app/features/theme/commands/ThemeProfileCommands';
import {fillTemplate, makeOwnPalette, type OwnColors} from '@app/features/theme/jerb_themes/JerbPalette';
import cards from '@app/features/theme/jerb_themes/JerbThemeCards.json';
import type {ThemeTarget} from '@app/features/theme/state/ThemeEditTarget';
import ThemeLibrary from '@app/features/theme/state/ThemeLibrary';
import type {ThemeType} from '@fluxer/constants/src/UserConstants';
import {ThemeTypes} from '@fluxer/constants/src/UserConstants';

export type JerbThemeCard = (typeof cards)[number];

export const JERB_THEME_CARDS: ReadonlyArray<JerbThemeCard> = cards;
export const PLAIN = 'plain';
export const OWN_COLORS = 'own-colors';

/** What the app looks like without a look, for the picture on the first card while another look is on. */
export const PLAIN_CARD = {
	chat: '#1c1b22',
	side: '#211f28',
	rail: '#17161c',
	header: '#211f28',
	text: '#f1f0f5',
	brand: '#b46bfa',
	accent: '#b46bfa',
};

const ID_PREFIX = 'jerb-look-';
export const START_COLORS: OwnColors = {background: '#1b1722', accent: '#b46bfa'};
const loadPack = async () => (await import('@app/features/theme/jerb_themes/JerbThemePack.json')).default;

let turn = 0;
let queue: Promise<void> = Promise.resolve();

/** One change at a time. While one runs, only the newest wish is kept, so dragging a color picker does not pile up work. */
function change(work: () => Promise<void>): Promise<void> {
	turn += 1;
	const mine = turn;
	const result = queue.then(() => (mine === turn ? work() : undefined));
	queue = result.catch(() => undefined);
	return result;
}

export function activeLook(target: ThemeTarget): string {
	const id = ThemeLibrary.enabledIdsFor(target)
		.filter((enabled) => enabled.startsWith(ID_PREFIX))
		.at(-1);
	return id ? id.slice(ID_PREFIX.length) : PLAIN;
}

/** The CSS of the look that is on, for the screens before sign-in. */
export function activeLookCss(target: ThemeTarget): string {
	const looks = ThemeLibrary.enabledIdsFor(target).filter((id) => id.startsWith(ID_PREFIX));
	return ThemeLibrary.themeCssFor(looks, null);
}

export function ownColors(): OwnColors {
	const css = ThemeLibrary.themes.find((theme) => theme.id === ID_PREFIX + OWN_COLORS)?.css ?? '';
	const read = (token: string) => css.match(new RegExp(`${token}: (#[0-9a-f]{6});`))?.[1];
	return {
		background: read('--background-primary') ?? START_COLORS.background,
		accent: read('--brand-primary') ?? START_COLORS.accent,
	};
}

async function switchTo(slug: string, target: ThemeTarget): Promise<void> {
	const pack: Record<string, string> = (await loadPack()).css;
	const wanted = ID_PREFIX + slug;
	const others = ThemeLibrary.enabledIdsFor(target).filter((id) => id.startsWith(ID_PREFIX) && id !== wanted);
	if (slug !== PLAIN && !ThemeLibrary.enabledIdsFor(target).includes(wanted)) {
		await ThemeLibrary.setThemeEnabled(wanted, true, target);
	}
	for (const id of others) {
		await ThemeLibrary.setThemeEnabled(id, false, target);
		// Looks somebody only tried do not pile up in "Your themes". One with changes in it stays.
		const tried = ThemeLibrary.themes.find((theme) => theme.id === id);
		const inUse = ThemeLibrary.enabledIdsFor(target === 'desktop' ? 'account' : 'desktop').includes(id);
		if (tried && !inUse && tried.css === pack[id.slice(ID_PREFIX.length)]) await ThemeLibrary.deleteTheme(id);
	}
}

async function store(slug: string, name: string, description: string, css: string): Promise<void> {
	const id = ID_PREFIX + slug;
	const before = ThemeLibrary.themes.find((theme) => theme.id === id);
	const now = Date.now();
	await ThemeLibrary.saveTheme({
		id,
		name,
		description,
		author: 'jerb',
		version: '1.0.0',
		tags: [],
		css,
		fileName: `jerb-${slug}.css`,
		source: 'import',
		createdAt: before?.createdAt ?? now,
		updatedAt: now,
	});
}

export function setPlain(target: ThemeTarget, base?: ThemeType): Promise<void> {
	if (base) ThemeProfileCommands.setThemePreference(base, target);
	return change(async () => {
		await ThemeLibrary.init();
		await switchTo(PLAIN, target);
	});
}

export function setLook(card: JerbThemeCard, target: ThemeTarget): Promise<void> {
	return change(async () => {
		await ThemeLibrary.init();
		// A copy that is already there may hold somebody's own changes.
		if (!ThemeLibrary.has(ID_PREFIX + card.slug)) {
			const css: Record<string, string> = (await loadPack()).css;
			await store(card.slug, card.name, card.description, css[card.slug]);
		}
		ThemeProfileCommands.setThemePreference(card.base === 'light' ? ThemeTypes.LIGHT : ThemeTypes.DARK, target);
		await switchTo(card.slug, target);
	});
}

export function setOwnColors(colors: OwnColors, target: ThemeTarget): Promise<void> {
	return change(async () => {
		await ThemeLibrary.init();
		const {base, values} = makeOwnPalette(colors);
		await store(OWN_COLORS, values.name, values.description, fillTemplate((await loadPack()).template, values));
		ThemeProfileCommands.setThemePreference(base === 'light' ? ThemeTypes.LIGHT : ThemeTypes.DARK, target);
		await switchTo(OWN_COLORS, target);
	});
}
