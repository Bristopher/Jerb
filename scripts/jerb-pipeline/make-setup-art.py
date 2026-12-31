# SPDX-License-Identifier: AGPL-3.0-or-later
"""Draws the moving jerb logo: a pen writes the name, then the letters hop one after the other.

    uv run --no-project --with resvg-py --with pillow --with fonttools --with brotli python scripts/jerb-pipeline/make-setup-art.py

Writes two files that share one drawing, so Setup and the app's start-up window look like one thing:
    fluxer_desktop/build_resources/jerb-setup.gif   what Setup shows while it installs (vpk pack --splashImage)
    fluxer_desktop/src/splash/symbol.svg            the logo in the start-up window

Velopack keeps every frame in memory, plays all frames with the average delay and draws a 12 pixel progress bar along the
bottom edge. So: few frames, all with the same delay, no two equal neighbours (Pillow would merge them), nothing down there.
"""

import io
import math
import re
import tempfile
from pathlib import Path

import resvg_py
from fontTools.ttLib import TTFont
from PIL import Image, ImageChops

REPO = Path(__file__).resolve().parents[2]
LOGO = REPO / 'fluxer_desktop/build_resources/icons-stable/512x512.png'
SPLASH = REPO / 'fluxer_desktop/src/splash'
GIF = REPO / 'fluxer_desktop/build_resources/jerb-setup.gif'

PURPLE, WHITE, PANEL, EDGE, MUTED = '#b46bfa', '#ffffff', '#1a1a1a', '#333333', '#a4a7ac'
WIDTH, HEIGHT, FRAMES, DELAY_MS = 440, 300, 96, 40
PEN = 50

# Each letter: which parts of the logo path belong to it, and the pen strokes that write it (512 x 512 logo pixels) with
# the time each stroke starts and ends, in seconds.
LETTERS = [
    ('j', (0, 1), [('M124 208C132 250 136 300 128 326C120 346 92 340 70 314', 0.10, 0.42), ('M112 187L142 187', 0.46, 0.54)]),
    ('e', (2, 3), [('M156 260L250 246C256 214 218 204 192 226C162 254 170 292 210 298C236 301 254 290 272 272', 0.56, 0.90)]),
    ('r', (4,), [('M282 208C292 240 298 270 300 314', 0.92, 1.06), ('M300 262C302 226 326 204 362 214', 1.06, 1.18)]),
    ('b', (5, 6), [('M350 158C354 200 358 240 362 284', 1.18, 1.30), ('M358 262C372 222 414 212 432 244C444 282 392 290 354 266', 1.30, 1.50)]),
]
HOP_START, HOP_GAP, HOP_TIME, HOP_HEIGHT = 1.75, 0.13, 0.52, 30
ERASE_START, ERASE_TIME, ERASE_GAP = 3.05, 0.34, 0.09


def logo_parts() -> tuple[str, list[str]]:
    """The logo's own outline, from the committed icon drawing, cut into its closed shapes."""
    text = (REPO / 'scripts/jerb-pipeline/jerb-logo.svg').read_text(encoding='utf-8')
    transform = re.search(r'<path transform="([^"]+)"', text).group(1)
    return transform, re.findall(r'M[^M]+', re.search(r' d="([^"]+)"', text).group(1))


def ease(x: float) -> float:
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def lift(index: int, t: float) -> float:
    x = (t - HOP_START - index * HOP_GAP) / HOP_TIME
    if not 0 < x < 1:
        return 0.0
    return -HOP_HEIGHT * math.sin(math.pi * ease(x))


def clips(transform: str, parts: list[str]) -> str:
    return ''.join(
        f'<clipPath id="{name}"><path transform="{transform}" clip-rule="evenodd" d="{"".join(parts[i] for i in owned)}"/></clipPath>'
        for name, owned, _ in LETTERS
    )


def logo_at(t: float) -> str:
    """The disc and the letters at second t, as SVG elements in the 512 x 512 logo space."""
    out = [f'<circle cx="256" cy="256" r="256" fill="{PURPLE}"/>']
    for index, (name, _, strokes) in enumerate(LETTERS):
        pens = []
        gone = ease((t - ERASE_START - index * ERASE_GAP) / ERASE_TIME)
        for path, start, end in strokes:
            written = ease((t - start) / (end - start))
            if written <= 0 or gone >= 1:
                continue
            # pathLength is not read by every renderer, so the dash is given in real pixels
            length = path_length(path)
            shown = max(0.01, (written - gone) * length)
            pens.append(f'<path d="{path}" stroke-dasharray="{shown:.2f} 4000" stroke-dashoffset="{-gone * length:.2f}"/>')
        out.append(
            f'<g transform="translate(0 {lift(index, t):.2f})"><g clip-path="url(#{name})" fill="none" stroke="{WHITE}" '
            f'stroke-width="{PEN}">{"".join(pens)}</g></g>'
        )
    return ''.join(out)


def path_length(path: str) -> float:
    numbers = [float(n) for n in re.findall(r'-?\d+\.?\d*', path)]
    points = list(zip(numbers[::2], numbers[1::2]))
    if 'L' in path and 'C' not in path:
        return math.dist(points[0], points[1])
    total, at, rest = 0.0, points[0], points[1:]
    if 'L' in path:
        total, at, rest = math.dist(at, rest[0]), rest[0], rest[1:]
    for i in range(0, len(rest), 3):
        a, b, c = rest[i : i + 3]
        previous = at
        for step in range(1, 65):
            u = step / 64
            v = 1 - u
            here = tuple(v**3 * at[k] + 3 * v * v * u * a[k] + 3 * v * u * u * b[k] + u**3 * c[k] for k in (0, 1))
            total += math.dist(previous, here)
            previous = here
        at = c
    return total


def render(svg: str, width: int, fonts: list[str] | None = None) -> Image.Image:
    data = resvg_py.svg_to_bytes(svg_string=svg, width=width, font_files=fonts, skip_system_fonts=True)
    return Image.open(io.BytesIO(bytes(data))).convert('RGBA')


def check_strokes(defs: str) -> None:
    """The finished writing has to be the logo itself, not nearly the logo."""
    ours = render(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>{defs}</defs>{logo_at(1.6)}</svg>', 512)
    difference = ImageChops.difference(ours.convert('RGB'), Image.open(LOGO).convert('RGBA').convert('RGB')).convert('L')
    wrong = sum(difference.histogram()[70:])
    print('pixels that differ from the logo:', wrong)
    if wrong > 150:
        difference.save(Path(tempfile.gettempdir()) / 'jerb-logo-difference.png')
        raise SystemExit('The pen strokes do not cover the letters')


def make_gif(defs: str, fonts: list[str]) -> None:
    mark = 136
    left, top = (WIDTH - mark) / 2, 40
    frames = []
    for i in range(FRAMES):
        body = (
            f'<rect width="{WIDTH}" height="{HEIGHT}" fill="{EDGE}"/>'
            f'<rect x="1" y="1" width="{WIDTH - 2}" height="{HEIGHT - 2}" fill="{PANEL}"/>'
            f'<g transform="translate({left} {top}) scale({mark / 512})">{logo_at(i * DELAY_MS / 1000)}</g>'
            f'<g font-family="Fluxer Sans" text-anchor="middle"><text x="{WIDTH / 2}" y="222" font-size="19" font-weight="500" '
            f'fill="{WHITE}">Setting up jerb</text><text x="{WIDTH / 2}" y="246" font-size="13.5" fill="{MUTED}">'
            f'It opens by itself when it is ready</text></g>'
        )
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}"><defs>{defs}</defs>{body}</svg>'
        frames.append(render(svg, WIDTH * 2, fonts).convert('RGB').resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS))
    # One palette for all frames, or the still parts would flicker.
    palette = frames[45].quantize(128)
    frames = [frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in frames]
    edge = frames[0].getpixel((0, 0))
    panel = frames[0].getpixel((4, 4))
    for i, frame in enumerate(frames):
        frame.putpixel((0, 0), edge if i % 2 else panel)
    frames[0].save(GIF, save_all=True, append_images=frames[1:], duration=DELAY_MS, loop=0, disposal=1)
    with Image.open(GIF) as made:
        if made.n_frames != FRAMES:
            raise SystemExit(f'{made.n_frames} frames instead of {FRAMES}')
    print(GIF.name, GIF.stat().st_size // 1024, 'KB')


def make_symbol(defs: str) -> None:
    """The start-up window writes the name once and then lets the letters hop. With reduced motion it only writes."""
    rules = [
        '.p{fill:none;stroke:#fff;stroke-width:%d}' % PEN,
        '@keyframes w{to{stroke-dashoffset:0}}',
        '@keyframes h{0%%,21%%,to{transform:translateY(0)}10%%{transform:translateY(-%dpx)}}' % HOP_HEIGHT,
    ]
    body = [f'<circle cx="256" cy="256" r="256" fill="{PURPLE}"/>']
    for index, (name, _, strokes) in enumerate(LETTERS):
        pens = ''
        for path, start, end in strokes:
            length = math.ceil(path_length(path)) + 1
            pens += (
                f'<path class="p" d="{path}" style="stroke-dasharray:{length} 4000;stroke-dashoffset:{length};'
                f'animation:w {end - start:.2f}s {start:.2f}s cubic-bezier(.45,0,.3,1) both"/>'
            )
        delay = HOP_START + index * HOP_GAP
        body.append(f'<g class="l" style="animation-delay:{delay:.2f}s"><g clip-path="url(#{name})">{pens}</g></g>')
    rules.append('@media (prefers-reduced-motion:no-preference){.l{animation:h 2.6s cubic-bezier(.45,0,.55,1) infinite}}')
    svg = (
        '<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
        f'<style>{"".join(rules)}</style><defs>{defs}</defs>{"".join(body)}</svg>\n'
    )
    (SPLASH / 'symbol.svg').write_text(svg, encoding='utf-8', newline='\n')
    print('symbol.svg', len(svg) // 1024, 'KB')


def main() -> None:
    transform, parts = logo_parts()
    defs = clips(transform, parts)
    check_strokes(defs)
    with tempfile.TemporaryDirectory() as folder:
        fonts = []
        for name in ('Regular', 'Medium'):
            font = TTFont(SPLASH / f'fonts/FluxerSans-{name}.woff2')
            font.flavor = None
            fonts.append(str(Path(folder) / f'{name}.ttf'))
            font.save(fonts[-1])
        make_gif(defs, fonts)
    make_symbol(defs)


if __name__ == '__main__':
    main()
