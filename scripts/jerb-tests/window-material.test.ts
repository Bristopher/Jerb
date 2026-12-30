import {resolveWindowMaterial} from '@electron/main/WindowMaterial';
import {describe, expect, test} from 'vitest';

const acrylic = {allowTransparency: false, windowMaterial: 'acrylic'} as const;

describe('P19: blur behind the window', () => {
	test('is used on Windows 11 22H2 and newer', () => {
		expect(resolveWindowMaterial(acrylic, 'win32', '10.0.22621')).toBe('acrylic');
		expect(resolveWindowMaterial(acrylic, 'win32', '10.0.26300')).toBe('acrylic');
	});
	test('stays off where Windows cannot draw it', () => {
		expect(resolveWindowMaterial(acrylic, 'win32', '10.0.19045')).toBe('none');
		expect(resolveWindowMaterial(acrylic, 'win32', '10.0.22000')).toBe('none');
		expect(resolveWindowMaterial(acrylic, 'linux', '6.8.0')).toBe('none');
		expect(resolveWindowMaterial(acrylic, 'win32', '')).toBe('none');
	});
	test("gives way to Fluxer's own transparent window", () => {
		expect(resolveWindowMaterial({...acrylic, allowTransparency: true}, 'win32', '10.0.26300')).toBe('none');
	});
});
