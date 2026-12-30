// SPDX-License-Identifier: AGPL-3.0-or-later

// Self-host patch (jerb P19): which Windows 11 blur, if any, goes behind the window. It needs see-through pages like the
// transparent window does, but on a normal window, so snapping and shadows keep working.

import os from 'node:os';
import type {DesktopWindowBehaviorSettings, DesktopWindowMaterial} from '@electron/common/Types';

const FIRST_WINDOWS_BUILD_WITH_MATERIALS = 22621;

export function resolveWindowMaterial(
	settings: Pick<DesktopWindowBehaviorSettings, 'allowTransparency' | 'windowMaterial'>,
	platform: NodeJS.Platform = process.platform,
	osRelease: string = os.release(),
): DesktopWindowMaterial {
	const build = Number.parseInt(osRelease.split('.')[2] ?? '', 10);
	if (platform !== 'win32' || !(build >= FIRST_WINDOWS_BUILD_WITH_MATERIALS)) return 'none';
	return settings.allowTransparency ? 'none' : settings.windowMaterial;
}
