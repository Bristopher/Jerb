// SPDX-License-Identifier: AGPL-3.0-or-later

import {Logger} from '@app/features/platform/utils/AppLogger';
import styles from '@app/features/theme/jerb_themes/JerbThemeGallery.module.css';
import * as JerbThemes from '@app/features/theme/jerb_themes/JerbThemes';
import {remFromPx} from '@app/features/theme/layout/RemFromPx';
import type {ThemeTarget} from '@app/features/theme/state/ThemeEditTarget';
import {ColorPickerField} from '@app/features/ui/components/form/ColorPickerField';
import {msg} from '@lingui/core/macro';
import {useLingui} from '@lingui/react/macro';
import {CheckIcon} from '@phosphor-icons/react';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useId, useState} from 'react';

const LOOKS_DESCRIPTOR = msg({message: 'Looks', comment: 'Name of the group of ready-made color themes.'});
const PLAIN_DESCRIPTOR = msg({message: 'Plain', comment: 'Choice for no ready-made color theme, only the base theme.'});
const OWN_COLORS_DESCRIPTOR = msg({message: 'Your colors', comment: 'Choice to make a color theme from two colors.'});
const BACKGROUND_DESCRIPTOR = msg({
	message: 'Background',
	comment: 'Label of the color picker for the app background.',
});
const ACCENT_DESCRIPTOR = msg({
	message: 'Buttons and links',
	comment: 'Label of the color picker for buttons and links.',
});
const OWN_COLORS_HINT_DESCRIPTOR = msg({
	message: 'Text always stays readable. A medium-bright background gets a little lighter or darker.',
	comment: 'Hint below the two color pickers of a self-made color theme.',
});
const FAILED_DESCRIPTOR = msg({
	message: 'This look could not be saved. Try again.',
	comment: 'Shown when choosing a color theme failed.',
});

const logger = new Logger('JerbThemeGallery');

const toNumber = (hex: string) => Number.parseInt(hex.slice(1), 16);
const toHex = (value: number) => `#${value.toString(16).padStart(6, '0')}`;

type Preview = Pick<JerbThemes.JerbThemeCard, 'chat' | 'side' | 'rail' | 'header' | 'text' | 'brand' | 'accent'>;

const PLAIN_PREVIEW: Preview = {
	chat: 'var(--background-primary)',
	side: 'var(--background-secondary)',
	rail: 'var(--background-tertiary)',
	header: 'var(--background-secondary)',
	text: 'var(--text-primary)',
	brand: 'var(--brand-primary)',
	accent: 'var(--brand-primary)',
};

interface LookProps {
	readonly group: string;
	readonly name: string;
	readonly checked: boolean;
	readonly preview: Preview | null;
	readonly onPick: () => void;
}

function Look({group, name, checked, preview, onPick}: LookProps) {
	return (
		<label className={styles.look} data-flx="theme.jerb-themes.look">
			<input
				type="radio"
				className={styles.radio}
				name={group}
				checked={checked}
				onChange={onPick}
				data-flx="theme.jerb-themes.look.radio"
			/>
			<span className={styles.frame} aria-hidden={true} data-flx="theme.jerb-themes.look.frame">
				{preview ? (
					<span
						className={styles.app}
						style={{background: preview.chat, color: preview.text}}
						data-flx="theme.jerb-themes.look.app"
					>
						<i className={styles.rail} style={{background: preview.rail}} data-flx="theme.jerb-themes.look.rail">
							<i style={{background: preview.brand}} data-flx="theme.jerb-themes.look.server" />
							<i style={{background: preview.accent}} data-flx="theme.jerb-themes.look.server--2" />
						</i>
						<i className={styles.side} style={{background: preview.side}} data-flx="theme.jerb-themes.look.side" />
						<i
							className={styles.header}
							style={{background: preview.header}}
							data-flx="theme.jerb-themes.look.header"
						/>
						<i className={styles.line} data-flx="theme.jerb-themes.look.line" />
						<i className={styles.lineShort} data-flx="theme.jerb-themes.look.line--2" />
						<i className={styles.send} style={{background: preview.brand}} data-flx="theme.jerb-themes.look.send" />
					</span>
				) : (
					<span className={styles.wheel} data-flx="theme.jerb-themes.look.wheel" />
				)}
				{checked && (
					<span className={styles.check} data-flx="theme.jerb-themes.look.check">
						<CheckIcon weight="bold" size={remFromPx(12)} data-flx="theme.jerb-themes.look.check-icon" />
					</span>
				)}
			</span>
			<span className={styles.name} data-flx="theme.jerb-themes.look.name">
				{name}
			</span>
		</label>
	);
}

/** jerb's own color themes as small pictures of the app, and one made from two colors. A click changes the whole app at once. */
export const JerbThemeGallery: React.FC<{readonly target: ThemeTarget}> = observer(({target}) => {
	const {i18n} = useLingui();
	const group = useId();
	const [picked, setPicked] = useState<string | null>(null);
	const [draft, setDraft] = useState<ReturnType<typeof JerbThemes.ownColors> | null>(null);
	const [failed, setFailed] = useState(false);
	const active = picked ?? JerbThemes.activeLook(target);
	const colors = draft ?? JerbThemes.ownColors();

	const pick = (slug: string, work: Promise<void>) => {
		setPicked(slug);
		setFailed(false);
		work
			.catch((error: unknown) => {
				logger.error('Failed to change the look', error);
				setFailed(true);
			})
			.finally(() => setPicked((current) => (current === slug ? null : current)));
	};
	const pickColors = (next: typeof colors) => {
		setDraft(next);
		pick(JerbThemes.OWN_COLORS, JerbThemes.setOwnColors(next, target));
	};

	return (
		<div className={styles.gallery} data-flx="theme.jerb-themes.gallery">
			<div
				className={styles.looks}
				role="radiogroup"
				aria-label={i18n._(LOOKS_DESCRIPTOR)}
				data-flx="theme.jerb-themes.gallery.looks"
			>
				<Look
					group={group}
					name={i18n._(PLAIN_DESCRIPTOR)}
					checked={active === JerbThemes.PLAIN}
					preview={active === JerbThemes.PLAIN ? PLAIN_PREVIEW : JerbThemes.PLAIN_CARD}
					onPick={() => pick(JerbThemes.PLAIN, JerbThemes.setPlain(target))}
					data-flx="theme.jerb-themes.gallery.plain"
				/>
				{JerbThemes.JERB_THEME_CARDS.map((card) => (
					<Look
						key={card.slug}
						group={group}
						name={card.name}
						checked={active === card.slug}
						preview={card}
						onPick={() => pick(card.slug, JerbThemes.setLook(card, target))}
						data-flx="theme.jerb-themes.gallery.look"
					/>
				))}
				<Look
					group={group}
					name={i18n._(OWN_COLORS_DESCRIPTOR)}
					checked={active === JerbThemes.OWN_COLORS}
					preview={null}
					onPick={() => pickColors(colors)}
					data-flx="theme.jerb-themes.gallery.own-colors"
				/>
			</div>
			{active === JerbThemes.OWN_COLORS && (
				<div className={styles.own} data-flx="theme.jerb-themes.gallery.own">
					<ColorPickerField
						label={i18n._(BACKGROUND_DESCRIPTOR)}
						description={i18n._(OWN_COLORS_HINT_DESCRIPTOR)}
						value={toNumber(colors.background)}
						defaultValue={toNumber(JerbThemes.START_COLORS.background)}
						onChange={(value) => pickColors({...colors, background: toHex(value)})}
						onReset={() => pickColors({...colors, background: JerbThemes.START_COLORS.background})}
						data-flx="theme.jerb-themes.gallery.background"
					/>
					<ColorPickerField
						label={i18n._(ACCENT_DESCRIPTOR)}
						description=""
						value={toNumber(colors.accent)}
						defaultValue={toNumber(JerbThemes.START_COLORS.accent)}
						onChange={(value) => pickColors({...colors, accent: toHex(value)})}
						onReset={() => pickColors({...colors, accent: JerbThemes.START_COLORS.accent})}
						data-flx="theme.jerb-themes.gallery.accent"
					/>
				</div>
			)}
			{failed && (
				<p className={styles.failed} role="alert" data-flx="theme.jerb-themes.gallery.failed">
					{i18n._(FAILED_DESCRIPTOR)}
				</p>
			)}
		</div>
	);
});
