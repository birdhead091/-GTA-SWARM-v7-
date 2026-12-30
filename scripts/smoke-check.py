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
failures: list[str] = []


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
    targets = [ROOT / "lib" / "three.min.js"] + sorted((ROOT / "js").glob("*.js"))
    if not targets[0].is_file():
        fail("lib/three.min.js missing")
    for path in targets:
        if not path.is_file():
            fail(f"missing JS file: {path.relative_to(ROOT)}")
            continue
        proc = run(["node", "--check", str(path)])
        if proc.returncode != 0:
            fail(f"node --check failed for {path.relative_to(ROOT)}: {proc.stderr.strip()}")


def check_core_test() -> None:
    test = ROOT / "tests" / "core-bus.test.js"
    if not test.is_file():
        fail("tests/core-bus.test.js missing")
        return
    proc = run(["node", str(test)])
    if proc.returncode != 0:
        fail(f"tests/core-bus.test.js failed (exit {proc.returncode}): {(proc.stderr or proc.stdout).strip()}")
    else:
        print("PASS: node tests/core-bus.test.js")
    wanted = ROOT / "tests" / "wanted-decay.test.js"
    if not wanted.is_file():
        fail("tests/wanted-decay.test.js missing")
        return
    proc = run(["node", str(wanted)])
    if proc.returncode != 0:
        fail(f"tests/wanted-decay.test.js failed (exit {proc.returncode}): {(proc.stderr or proc.stdout).strip()}")
    else:
        print("PASS: node tests/wanted-decay.test.js")


def check_css() -> None:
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
        paths = ["/index.html", "/css/style.css", "/lib/three.min.js"] + [
            f"/js/{p.name}" for p in sorted((ROOT / "js").glob("*.js"))
        ]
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
