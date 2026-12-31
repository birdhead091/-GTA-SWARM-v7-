#!/usr/bin/env python3
"""Quick smoke checks for GTA-SWARM-v7: JS syntax, core tests, CSS invariants, assets, local HTTP."""
import functools
import http.server
import re
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HDRI_REL = "assets/hdri/urban_street_01_1k.hdr"
TEXTURE_SETS = ("asphalt", "sidewalk", "bricks", "sand", "grass", "wood", "bark",
                "cotton", "denim", "leather", "fabric")
TEXTURE_MAPS = ("diff.jpg", "nor_gl.jpg", "rough.jpg", "ao.jpg")
UNIT_TESTS = (
    "core-bus.test.js",
    "union-engine.test.js",
    "union-actors.test.js",
    "union-story.test.js",
    "union-world-flight.test.js",
    "multiplayer.test.js",
    "audio-effects.test.js",
    "wanted-decay.test.js",
    "vehicle-durability.test.js",
    "char-rig.test.js",
)
failures: list[str] = []


def texture_rel_paths() -> list[str]:
    return [f"assets/textures/{tex_set}/{map_name}" for tex_set in TEXTURE_SETS for map_name in TEXTURE_MAPS]


def fail(msg: str) -> None:
    failures.append(msg)
    print(f"FAIL: {msg}")


def run(cmd: list[str], cwd: Path = ROOT) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True, encoding="utf-8", errors="replace")


def strip_css_noise(css: str) -> str:
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.DOTALL)
    css = re.sub(r'"(?:\\.|[^"\\])*"', '""', css)
    css = re.sub(r"'(?:\\.|[^'\\])*'", "''", css)
    return css


def check_js_syntax() -> None:
    targets = [ROOT / "server.js", ROOT / "lib" / "three.min.js", ROOT / "lib" / "RGBELoader.js"] + sorted((ROOT / "js").glob("*.js"))
    for path in targets:
        if not path.is_file():
            fail(f"missing JS file: {path.relative_to(ROOT)}")
            continue
        proc = run(["node", "--check", str(path)])
        if proc.returncode != 0:
            fail(f"node --check failed for {path.relative_to(ROOT)}: {proc.stderr.strip()}")


def check_core_test() -> None:
    for name in UNIT_TESTS:
        test = ROOT / "tests" / name
        if not test.is_file():
            fail(f"tests/{name} missing")
            continue
        proc = run(["node", str(test)])
        if proc.returncode != 0:
            fail(f"tests/{name} failed (exit {proc.returncode}): {(proc.stderr or proc.stdout).strip()}")
        else:
            print(f"PASS: node tests/{name}")


def check_assets() -> None:
    before = len(failures)
    attrib = ROOT / "assets" / "ATTRIBUTION.md"
    if not attrib.is_file() or attrib.stat().st_size == 0:
        fail("assets/ATTRIBUTION.md missing or empty")

    hdri = ROOT / HDRI_REL
    if not hdri.is_file() or hdri.stat().st_size == 0:
        fail(f"{HDRI_REL} missing or empty")
    else:
        with hdri.open("rb") as f:
            head = f.read(64)
        if b"#?RADIANCE" not in head:
            fail(f"{HDRI_REL} missing #?RADIANCE header in first 64 bytes")

    tex_rels = texture_rel_paths()
    for rel in tex_rels:
        path = ROOT / rel
        if not path.is_file() or path.stat().st_size == 0:
            fail(f"{rel} missing or empty")
            continue
        with path.open("rb") as f:
            soi = f.read(2)
        if soi != b"\xff\xd8":
            fail(f"{rel} does not start with JPEG SOI bytes (0xFFD8)")

    if len(failures) == before:
        print(f"PASS: assets (ATTRIBUTION.md, 1 HDRI, {len(tex_rels)} PBR JPGs)")


def check_css() -> None:
    before = len(failures)
    path = ROOT / "css" / "style.css"
    if not path.is_file():
        fail("css/style.css missing")
        return
    raw = path.read_text(encoding="utf-8-sig")
    cleaned = strip_css_noise(raw)

    opens, closes = cleaned.count("{"), cleaned.count("}")
    if opens != closes:
        fail(f"css/style.css unbalanced braces: {opens} '{{' vs {closes} '}}'")

    bad_root = re.search(r"#ui-root\s*\*\s*\{[^{}]*pointer-events\s*:\s*auto", cleaned, re.IGNORECASE)
    if bad_root:
        fail(f"css/style.css has forbidden #ui-root * pointer-events:auto rule: {bad_root.group(0)[:60]}")

    for pattern, label in (
        (r"@media\s*\(\s*max-width\s*:\s*760px\s*\)", "@media (max-width:760px)"),
        (r"@media\s*\(\s*max-height\s*:\s*600px\s*\)", "@media (max-height:600px)"),
    ):
        count = len(re.findall(pattern, cleaned))
        if count != 1:
            fail(f"css/style.css expected exactly 1 {label} block, found {count}")

    kf = re.search(r"@keyframes\s+uiwipe\b\s*\{", cleaned)
    if not kf:
        fail("@keyframes uiwipe missing")
    else:
        start = kf.end() - 1
        depth = 0
        end = None
        for i in range(start, len(cleaned)):
            if cleaned[i] == "{":
                depth += 1
            elif cleaned[i] == "}":
                depth -= 1
                if depth == 0:
                    end = i
                    break
        if end is None:
            fail("@keyframes uiwipe brace block not closed")
        else:
            body = cleaned[start + 1:end]
            if re.search(r"(?:^|[;{\s])left\s*:", body):
                fail("@keyframes uiwipe still contains a left: declaration")
    if len(failures) == before:
        print("PASS: CSS invariants")


def check_html() -> None:
    path = ROOT / "index.html"
    if not path.is_file():
        fail("index.html missing")
        return
    html = path.read_text(encoding="utf-8-sig")
    if re.search(r"<style\b", html, re.IGNORECASE):
        fail("index.html contains a <style> tag")
    links = re.findall(r"<link\b[^>]*?href\s*=\s*[\"']([^\"']+)[\"']", html, re.IGNORECASE)
    scripts = re.findall(r"<script\b[^>]*?src\s*=\s*[\"']([^\"']+)[\"']", html, re.IGNORECASE)
    for ref in links + scripts:
        if re.match(r"^(?:[a-z]+:)?//", ref, re.IGNORECASE) or ref.startswith("data:"):
            continue
        if not (ROOT / ref).is_file():
            fail(f"index.html references missing local asset: {ref}")
    print("PASS: index.html references")


def check_http() -> None:
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

    handler = functools.partial(QuietHandler, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        paths = (
            ["/index.html", "/css/style.css", "/lib/three.min.js", "/lib/RGBELoader.js"]
            + [f"/js/{p.name}" for p in sorted((ROOT / "js").glob("*.js"))]
            + [f"/{HDRI_REL}"]
            + [f"/{rel}" for rel in texture_rel_paths()]
        )
        for path in paths:
            url = f"http://127.0.0.1:{port}{path}"
            try:
                with urllib.request.urlopen(url, timeout=10) as resp:
                    body = resp.read()
                    if resp.status != 200:
                        fail(f"HTTP {resp.status} for {path}")
                    elif len(body) == 0:
                        fail(f"empty HTTP body for {path}")
            except urllib.error.HTTPError as exc:
                fail(f"HTTP {exc.code} for {path}")
            except Exception as exc:
                fail(f"HTTP fetch failed for {path}: {exc}")
        print(f"PASS: HTTP checks ({len(paths)} resources on 127.0.0.1:{port})")
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def main() -> int:
    check_js_syntax()
    check_core_test()
    check_css()
    check_html()
    check_assets()
    check_http()
    if failures:
        print(f"\nSMOKE CHECK FAILED ({len(failures)} failure(s)):", file=sys.stderr)
        for item in failures:
            print(f"  - {item}", file=sys.stderr)
        return 1
    print("\nALL SMOKE CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
