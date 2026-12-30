// SPDX-License-Identifier: AGPL-3.0-or-later

import {useDocumentClassToggle} from '@app/features/app/hooks/useDocumentClassToggle';
import {
	getCachedDesktopWindowBehaviorSettings,
	getDesktopWindowBehaviorSettings,
} from '@app/features/ui/utils/DesktopWindowBehaviorUtils';
import type {DesktopWindowBehaviorSettings} from '@app/types/electron.d';
import {useEffect, useState} from 'react';

function resolveActiveAllowTransparency(settings: DesktopWindowBehaviorSettings | null): boolean {
	return settings?.activeAllowTransparency ?? settings?.allowTransparency ?? false;
}

export function useDesktopAllowTransparency(isNative: boolean): void {
	const [allowTransparency, setAllowTransparency] = useState(() =>
		document.documentElement.classList.contains('allow-transparency'),
	);
	// Self-host patch (jerb P19): lets globals.css thin out the big surfaces while the blur is on
	const [hasMaterial, setHasMaterial] = useState(false);
	useEffect(() => {
		if (!isNative) {
			setAllowTransparency(false);
			return;
		}
		const cached = getCachedDesktopWindowBehaviorSettings();
		if (cached) {
			setAllowTransparency(resolveActiveAllowTransparency(cached));
			setHasMaterial((cached.activeWindowMaterial ?? 'none') !== 'none');
		}
		void getDesktopWindowBehaviorSettings().then((settings) => {
			setAllowTransparency(resolveActiveAllowTransparency(settings));
			setHasMaterial((settings?.activeWindowMaterial ?? 'none') !== 'none');
		});
	}, [isNative]);
	useDocumentClassToggle('allow-transparency', allowTransparency);
	useDocumentClassToggle('jerb-window-material', isNative && hasMaterial);
}
