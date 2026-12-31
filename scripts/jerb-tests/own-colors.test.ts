import {contrast, fillTemplate, makeOwnPalette} from '@app/features/theme/jerb_themes/JerbPalette';
import {expect, test} from 'vitest';
import cards from '../../fluxer_app/src/features/theme/jerb_themes/JerbThemeCards.json';
import pack from '../../fluxer_app/src/features/theme/jerb_themes/JerbThemePack.json';

const steps = ['00', '33', '66', '99', 'cc', 'ff'];
const colors = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)));

test('text stays readable for every pair of colors', () => {
	const bad: Array<string> = [];
	for (const background of colors) {
		for (const accent of colors) {
			const {values: v} = makeOwnPalette({background, accent});
			for (const surface of [v.bg_primary, v.bg_secondary, v.bg_secondary_alt, v.bg_tertiary]) {
				for (const text of ['text_primary', 'text_secondary', 'text_tertiary', 'link']) {
					if (contrast(v[text], surface) < 4.45) bad.push(`${background} ${accent} ${text} on ${surface}`);
				}
			}
			for (const button of [v.brand, v.brand_light]) {
				if (contrast(v.brand_text, button) < 4.45) bad.push(`${background} ${accent} button`);
			}
		}
	}
	expect(bad.slice(0, 5)).toEqual([]);
}, 60_000);

test('the template gets every value it asks for', () => {
	const {base, values} = makeOwnPalette({background: '#1b1722', accent: '#b46bfa'});
	const css = fillTemplate(pack.template, values);
	expect(base).toBe('dark');
	expect(css).not.toContain('{{');
	expect(css).toContain('--brand-primary: #b46bfa;');
});

test('every look on a card has its CSS', () => {
	expect(cards.map((card) => card.slug).sort()).toEqual(Object.keys(pack.css).sort());
});
