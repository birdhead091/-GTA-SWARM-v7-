#!/usr/bin/env python3
"""Bundle index.html, css/style.css and all local <script src> files into dist/GTA-SWARM-v7.html."""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "index.html"
OUT = ROOT / "dist" / "GTA-SWARM-v7.html"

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


def is_local(url: str) -> bool:
    return not re.match(r"^(?:[a-z]+:)?//", url, re.IGNORECASE) and not url.startswith("data:")


def safe_js(code: str, name: str) -> str:
    if re.search(r"</script", code, re.IGNORECASE):
        print(f"  escaping </script sequences in {name}")
        code = re.sub(r"</script", r"<\/script", code, flags=re.IGNORECASE)
    return code


def main() -> int:
    html = read_text(SRC)
    assets = 0

    def inline_css(match: re.Match) -> str:
        nonlocal assets
        href = match.group(1)
        if not is_local(href):
            return match.group(0)
        path = ROOT / href
        if not path.is_file():
            raise FileNotFoundError(f"CSS asset not found: {href}")
        css = read_text(path)
        assets += 1
        print(f"  inlined CSS: {href}")
        return f"<style>\n{css}\n</style>"

    html = LINK_CSS_RE.sub(inline_css, html)

    def inline_js(match: re.Match) -> str:
        nonlocal assets
        src = match.group(2)
        if not is_local(src):
            return match.group(0)
        path = ROOT / src
        if not path.is_file():
            raise FileNotFoundError(f"JS asset not found: {src}")
        js = safe_js(read_text(path), src)
        assets += 1
        print(f"  inlined JS: {src}")
        return f"<script>\n{js}\n</script>"

    html = SCRIPT_SRC_RE.sub(inline_js, html)

    for marker in ('id="game-canvas"', 'id="ui-root"', 'id="file-proto-warn"'):
        if marker not in html:
            raise RuntimeError(f"Required marker missing from output: {marker}")
    if FORBIDDEN_RE.search(html):
        raise RuntimeError("Output contains forbidden '#ui-root * { pointer-events: auto }' rule")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(html, encoding="utf-8", newline="\n")
    size = OUT.stat().st_size
    print(f"Wrote {OUT.relative_to(ROOT)} ({size:,} bytes) with {assets} inlined assets.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"build-singlefile failed: {exc}", file=sys.stderr)
        sys.exit(1)
