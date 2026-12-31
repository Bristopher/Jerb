"""Puts the jerb looks into the app: small previews (JerbThemeCards.json) and the full CSS (JerbThemePack.json).

Run: uv run --no-project python scripts/jerb-pipeline/make-theme-pack.py <folder with build_themes.py>
"""

import json
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
source = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(source))
import build_themes as pack  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "fluxer_app/src/features/theme/jerb_themes"

# Own names: the app is public, so it carries no company's product name.
LOOKS = {
    "discord-classic": ("Blurple", "Charcoal and blurple"),
    "graffiti-city": ("Graffiti", "Concrete, hot pink and acid green"),
    "grunge-alt": ("Grunge", "Worn charcoal and dark red, typewriter letters"),
    "ps2-system-menu": ("Console", "Deep blue fog and glass towers"),
    "windows-xp-luna": ("Luna", "Glossy blue title bars and a green button"),
    "windows-vista": ("Aurora", "Glass frames over northern lights"),
    "y2k-aqua-candy": ("Aqua candy", "See-through blue plastic and gel buttons"),
    "y2k-chrome-bubble": ("Chrome", "Ice blue, lilac and cyan"),
    "hello-kitty-pink": ("Bubblegum", "Soft pink with a red accent"),
}


def main() -> None:
    themes = {t["file"].removesuffix(".css"): t for t in pack.THEMES}
    cards, css = [], {}
    for slug, (name, description) in LOOKS.items():
        t = themes[slug]
        text = (source / t["file"]).read_text(encoding="utf-8")
        text = re.sub(r"@name .*", f"@name {name}", text, count=1)
        text = re.sub(r"@description .*", f"@description {description}", text, count=1)
        text = re.sub(r"@tags .*", f"@tags {t['base']}", text, count=1)
        text = re.sub(r"/\* Base: pick the .*?\*/\n", "", text, count=1)
        css[slug] = text
        cards.append({
            "slug": slug, "name": name, "description": description, "base": t["base"],
            "chat": t["bg_primary"], "side": t["bg_secondary"], "rail": t["bg_tertiary"], "header": t["bg_header"],
            "text": t["text_primary"], "brand": t["brand"], "accent": t["accent2"],
        })
    keys = {k for k in re.findall(r"(?<!\{)\{(\w+)\}(?!\})", pack.TEMPLATE)}
    template = pack.TEMPLATE.format(**{k: "{{" + k + "}}" for k in keys})
    # Your own colors keep the app's own font.
    template = template.replace("\t--font-sans: {{font}};\n{{extra}}\n", "").replace("{{font_import_line}}\n", "")
    template = re.sub(r"/\* Base: pick the .*?\*/\n", "", template, count=1)
    for name, data in (("JerbThemeCards", cards), ("JerbThemePack", {"template": template, "css": css})):
        (OUT / f"{name}.json").write_text(json.dumps(data, indent="\t", ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
        print("wrote", name, (OUT / f"{name}.json").stat().st_size)
    print("own colors need:", sorted(set(re.findall(r"\{\{(\w+)\}\}", template))))


main()
