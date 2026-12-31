# jerb changelog

What jerb changes on top of the official [Fluxer](https://github.com/fluxerapp/fluxer) code, newest first.
Each jerb version is built on one official Fluxer desktop version. The branch `jerb-<fluxer version>` holds the exact source:
the official code first, then one commit per change.

Only the **Windows desktop app** is changed. The jerb server runs the official, unmodified Fluxer server image, so the web app and
the official phone apps are Fluxer's own.

**Version numbers:** `jerb-2026.1231.1419-214704` is a jerb build of 2026-12-31 14:19 UTC, on the Fluxer version of 21:47:04 UTC
(`2026.1230.214704`). The text at the top of each release page comes from [WHATS-NEW.md](WHATS-NEW.md).

## Next version (not released yet)

- Built on Fluxer `fluxer-desktop-stable@2026.1230.214704` (commit `a10038999`)
- Source: branch `jerb-2026.1230.214704`
- Changes made on 2026-12-30 and 2026-12-31

| Id | Change on top of official Fluxer | Why |
|---|---|---|
| Rebrand | Own name, icons, logo text, app id and profile folder. Connects to the jerb server first. | It is a fork with functional changes, so it must not look like the official app |
| Rebrand | Setup and the start-up window show the jerb logo writing itself (drawn by `scripts/jerb-pipeline/make-setup-art.py`) | Setup only showed a plain Windows progress window |
| P14 | Screen sharing no longer sets a hard frame rate cap on the capture | 100 Hz and 144 Hz screens were shared at 50 and 48 fps |
| P16 | Raising the resolution during a share restarts the capture when the new size is not reached | The picture stayed at the old size |
| P17 | Screen shares above 720p also send a smaller 720p stream (H.264 and VP8) | Phones and slow connections had to take the full stream |
| P18 | Viewers can pick Auto, High or Data saver for a share they watch | Lets a weak PC or connection use the smaller stream |
| P19 | Windows 11 glass effect as a choice in Settings > Themes | Not in the official app |
| P22 | Setup and updates have their own window (`jerb_setup/`): a pen writes the name while it works. Velopack still does the installing | Setup was a plain progress window, and during an update the app was just gone for some seconds |
| P21 | The first page and Settings > Themes offer nine ready-made looks and "Your colors", a whole theme made from two colors | Themes were only found deep in Settings, as files to import |
| P21 | The first page and the sign-in screens take on the chosen look, also their backdrop | The official app shows a theme only after sign-in |
| P20 | The app updates itself from the releases of this repo | The official update service only serves official builds |
| P20 | The update button also says "Restart to update" when the window is wide enough | A small icon alone is easy to miss |

Also added: tests for these changes, the build script, the GitHub build job, and a check that shows which changes still fit a newer
Fluxer version (`scripts/jerb-pipeline`).

Dropped since 0.3.0: the raised screen share bitrate (P15), because Fluxer now has a server setting for it.

## 0.3.0 (2026-10-05)

- Source: tag `v0.3.0-source`
- Renamed from Modo to jerb, with a new logo
- Moved to the new jerb server address
- Rebased on the Fluxer code of that time, including its reworked screen sharing

## 0.1.0 and 0.2.0 (June 2026)

- The first builds, under the name Modo
