#!/usr/bin/env python3
"""Bundle index.html, css/style.css, local <script src> files, and compact PBR assets into dist/GTA-SWARM-v7.html."""
import base64
import io
import json
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "index.html"
OUT = ROOT / "dist" / "GTA-SWARM-v7.html"

HDRI_REL = "assets/hdri/urban_street_01_1k.hdr"
TEXTURE_SETS = ("asphalt", "sidewalk", "bricks", "sand", "grass", "wood", "bark",
                "cotton", "denim", "leather", "fabric")
TEXTURE_MAPS = {
    "diff.jpg": (512, {"quality": 84, "optimize": True}),
    # 4:4:4 chroma subsampling prevents RG normal channel distortion.
    "nor_gl.jpg": (512, {"quality": 86, "subsampling": 0, "optimize": True}),
    "rough.jpg": (256, {"quality": 78, "optimize": True}),
    "ao.jpg": (256, {"quality": 78, "optimize": True}),
}

FORBIDDEN_RE = re.compile(
    r"#ui-root\s*\*\s*\{[^{}]*pointer-events\s*:\s*auto", re.IGNORECASE
)
SCRIPT_SRC_RE = re.compile(
    r"<script\b([^>]*?)\bsrc\s*=\s*[\"']([^\"']+)[\"']([^>]*)>\s*</script>",
    re.IGNORECASE,
)
LINK_CSS_RE = re.compile(
    r"<link\b[^>]*?rel\s*=\s*[\"']stylesheet[\"'][^>]*?href\s*=\s*[\"']([^\"']+)[\"'][^>]*>",
    re.IGNORECASE,
)


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8-sig")


def safe_js(code: str, name: str) -> str:
    if re.search(r"</script", code, re.IGNORECASE):
        print(f"  escaping </script sequences in {name}")
        code = re.sub(r"<(/script)", r"<\\\1", code, flags=re.IGNORECASE)
    return code


def build_embedded_assets() -> dict[str, str]:
    embedded: dict[str, str] = {}

    hdri_path = ROOT / HDRI_REL
    if not hdri_path.is_file():
        raise FileNotFoundError(f"HDRI asset not found: {HDRI_REL}")
    hdri_b64 = base64.b64encode(hdri_path.read_bytes()).decode("ascii")
    embedded[HDRI_REL] = f"data:application/octet-stream;base64,{hdri_b64}"

    for tex_set in TEXTURE_SETS:
        for map_name, (max_dim, save_opts) in TEXTURE_MAPS.items():
            rel = f"assets/textures/{tex_set}/{map_name}"
            path = ROOT / rel
            if not path.is_file():
                raise FileNotFoundError(f"Texture asset not found: {rel}")
            with Image.open(path) as img:
                rgb = img.convert("RGB")
                rgb.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                rgb.save(buf, format="JPEG", **save_opts)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            embedded[rel] = f"data:image/jpeg;base64,{b64}"

    return embedded


def main() -> int:
    html = read_text(SRC)
    # Match the HTTP entry point. A missing or repeated module breaks initialization.
    scripts = [m.group(2) for m in SCRIPT_SRC_RE.finditer(html)]
    if len(set(scripts)) != len(scripts):
        raise ValueError("Duplicate script in index.html")
    required = ["js/core.js", "lib/three.min.js", "lib/RGBELoader.js",
                "js/world.js", "js/char-rig.js", "js/vehicle.js", "js/player.js",
                "js/ai.js", "js/story.js", "js/cutscene.js", "js/room.js",
                "js/net.js", "js/ui.js", "js/audio.js", "js/main.js"]
    if scripts != required:
        raise ValueError(f"Unexpected scripts or dependency order in index.html: {scripts}")
    assets = 0

    def inline_css(match: re.Match) -> str:
        nonlocal assets
        href = match.group(1)
        if href != 'css/style.css':
            raise ValueError(f'Unexpected stylesheet: {href}')
        path = ROOT / href
        if not path.is_file():
            raise FileNotFoundError(f"CSS asset not found: {href}")
        css = read_text(path)
        assets += 1
        print(f"  inlined CSS: {href}")
        return f"<style>\n{css}\n</style>"

    html = LINK_CSS_RE.sub(inline_css, html)

    embedded = build_embedded_assets()
    embedded_json = json.dumps(embedded, sort_keys=True, separators=(",", ":"))
    embedded_js = safe_js(f"window.__GTA_EMBEDDED_ASSETS__ = {embedded_json};", "__GTA_EMBEDDED_ASSETS__")
    embedded_injected = False

    def inline_js(match: re.Match) -> str:
        nonlocal assets, embedded_injected
        src = match.group(2)
        path = ROOT / src
        if not path.is_file():
            raise FileNotFoundError(f"JS asset not found: {src}")
        js = safe_js(read_text(path), src)
        assets += 1
        print(f"  inlined JS: {src}")
        tag = f"<script>\n{js}\n</script>"
        if src == "js/core.js" and not embedded_injected:
            embedded_injected = True
            return f"<script>\n{embedded_js}\n</script>\n{tag}"
        return tag

    html = SCRIPT_SRC_RE.sub(inline_js, html)

    if not embedded_injected:
        raise RuntimeError("Could not inject window.__GTA_EMBEDDED_ASSETS__: js/core.js script tag not found")

    if assets != len(required) + 1:
        raise RuntimeError("Expected one stylesheet and every entry script")
    for marker in ('id="boot-splash"', 'id="game-canvas"', 'id="ui-root"', 'id="file-proto-warn"'):
        if marker not in html:
            raise RuntimeError(f"Required marker missing from output: {marker}")
    if FORBIDDEN_RE.search(html):
        raise RuntimeError("Output contains forbidden '#ui-root * { pointer-events: auto }' rule")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(html, encoding="utf-8", newline="\n")
    size = OUT.stat().st_size
    print(
        f"Wrote {OUT.relative_to(ROOT)} ({size:,} bytes) with {assets} inlined scripts/styles "
        f"and {len(embedded)} embedded assets."
    )
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"build-singlefile failed: {exc}", file=sys.stderr)
        sys.exit(1)
