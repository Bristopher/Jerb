// SPDX-License-Identifier: AGPL-3.0-or-later

import type {ScreenShareViewerQualityChoice} from '@app/features/voice/utils/ScreenShareSubscriptionPolicy';
import {makeAutoObservable} from 'mobx';

// Self-host patch (jerb P18): the viewer's Auto / High / Data saver pick per remote share. Held for the session only,
// never persisted, so it resets on reload and when the room changes.
class ScreenShareViewerQuality {
	choices: Record<string, ScreenShareViewerQualityChoice> = {};

	constructor() {
		makeAutoObservable(this, {}, {autoBind: true});
	}

	getChoice(participantIdentity: string): ScreenShareViewerQualityChoice {
		return this.choices[participantIdentity] ?? 'auto';
	}

	setChoice(participantIdentity: string, choice: ScreenShareViewerQualityChoice): void {
		if (choice === 'auto') {
			const {[participantIdentity]: _removed, ...rest} = this.choices;
			this.choices = rest;
			return;
		}
		this.choices = {...this.choices, [participantIdentity]: choice};
	}

	reset(): void {
		this.choices = {};
	}
}

export default new ScreenShareViewerQuality();
