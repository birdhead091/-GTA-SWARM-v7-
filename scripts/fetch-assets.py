#!/usr/bin/env python3
"""Idempotently fetch and verify CC0 PBR assets and Three.js r128 RGBELoader."""
from __future__ import annotations

import io
import json
import subprocess
import sys
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
USER_AGENT = "GTA-SWARM-v7-AssetFetcher/1.0"
TIMEOUT = 60

RGBE_URL = "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/RGBELoader.js"
RGBE_PATH = ROOT / "lib" / "RGBELoader.js"

HDRI_URL = "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/urban_street_01_1k.hdr"
HDRI_PATH = ROOT / "assets" / "hdri" / "urban_street_01_1k.hdr"
HDRI_MIN_BYTES = 100 * 1024

POLYHAVEN_SETS = [
    ("asphalt_02", "asphalt"),
    ("coast_sand_01", "sand"),
    ("brown_planks_03", "wood"),
    ("bark_brown_01", "bark"),
    ("cotton_jersey", "cotton"),
    ("denim_fabric_03", "denim"),
    ("brown_leather", "leather"),
]
POLYHAVEN_MAPS = [
    ("Diffuse", "diff.jpg"),
    ("nor_gl", "nor_gl.jpg"),
    ("Rough", "rough.jpg"),
    ("AO", "ao.jpg"),
]

AMBIENTCG_SETS = [
    ("PavingStones036", "sidewalk"),
    ("Bricks059", "bricks"),
    ("Grass001", "grass"),
    ("Fabric048", "fabric"),
]
AMBIENTCG_MAPS = [
    ("Color.jpg", "diff.jpg"),
    ("NormalGL.jpg", "nor_gl.jpg"),
    ("Roughness.jpg", "rough.jpg"),
    ("AmbientOcclusion.jpg", "ao.jpg"),
]

EXPECTED_MAP_FILES = ("diff.jpg", "nor_gl.jpg", "rough.jpg", "ao.jpg")
CHARACTER_SETS = {"cotton", "denim", "leather", "fabric"}
CHARACTER_SIZE = (1024, 1024)


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            if resp.status != 200:
                raise RuntimeError(f"HTTP {resp.status} for {url}")
            return resp.read()
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"HTTP {exc.code} fetching {url}: {exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Network error fetching {url}: {exc.reason}") from exc


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)


def is_valid_js(path: Path) -> bool:
    if not path.is_file() or path.stat().st_size == 0:
        return False
    proc = subprocess.run(
        ["node", "--check", str(path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    return proc.returncode == 0


def is_valid_hdr(path: Path) -> bool:
    if not path.is_file() or path.stat().st_size <= HDRI_MIN_BYTES:
        return False
    with path.open("rb") as f:
        head = f.read(1024)
    return b"#?RADIANCE" in head


def is_valid_jpg(path: Path) -> bool:
    if not path.is_file() or path.stat().st_size < 4:
        return False
    data = path.read_bytes()
    if not (data.startswith(b"\xff\xd8") and data.endswith(b"\xff\xd9")):
        return False
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as img:
            if path.parent.name in CHARACTER_SETS:
                if img.size != CHARACTER_SIZE:
                    return False
                img.load()
            img.verify()
    except Exception:
        return False
    return True


def save_texture(dest: Path, data: bytes) -> None:
    if dest.parent.name in CHARACTER_SETS:
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as img:
            if img.size != CHARACTER_SIZE:
                resized = img.convert("RGB").resize(CHARACTER_SIZE, Image.Resampling.LANCZOS)
                options = {"quality": 92, "subsampling": 0} if dest.name == "nor_gl.jpg" else {"quality": 88}
                buf = io.BytesIO()
                resized.save(buf, "JPEG", optimize=True, **options)
                data = buf.getvalue()
    write_atomic(dest, data)
    if not is_valid_jpg(dest):
        raise RuntimeError(f"JPEG failed verification: {dest.relative_to(ROOT)}")
    print(f"OK  : {dest.relative_to(ROOT)} ({len(data):,} bytes)")


def fetch_rgbe_loader() -> None:
    if is_valid_js(RGBE_PATH):
        print(f"SKIP: {RGBE_PATH.relative_to(ROOT)} (already valid)")
        return
    print(f"GET : {RGBE_URL}")
    data = fetch_bytes(RGBE_URL)
    write_atomic(RGBE_PATH, data)
    if not is_valid_js(RGBE_PATH):
        raise RuntimeError(f"{RGBE_PATH.relative_to(ROOT)} failed non-empty / node --check verification")
    print(f"OK  : {RGBE_PATH.relative_to(ROOT)} ({len(data):,} bytes)")


def fetch_hdri() -> None:
    if is_valid_hdr(HDRI_PATH):
        print(f"SKIP: {HDRI_PATH.relative_to(ROOT)} (already valid)")
        return
    print(f"GET : {HDRI_URL}")
    data = fetch_bytes(HDRI_URL)
    write_atomic(HDRI_PATH, data)
    if not is_valid_hdr(HDRI_PATH):
        raise RuntimeError(
            f"{HDRI_PATH.relative_to(ROOT)} failed HDRI verification (#?RADIANCE header and > {HDRI_MIN_BYTES} bytes)"
        )
    print(f"OK  : {HDRI_PATH.relative_to(ROOT)} ({len(data):,} bytes)")


def fetch_polyhaven() -> None:
    for asset_id, folder in POLYHAVEN_SETS:
        out_dir = ROOT / "assets" / "textures" / folder
        missing = [(api_key, fname) for api_key, fname in POLYHAVEN_MAPS if not is_valid_jpg(out_dir / fname)]
        if not missing:
            print(f"SKIP: assets/textures/{folder}/ (4/4 valid)")
            continue
        meta_url = f"https://api.polyhaven.com/files/{asset_id}"
        print(f"META: {meta_url}")
        meta = json.loads(fetch_bytes(meta_url).decode("utf-8"))
        for api_key, fname in missing:
            try:
                tex_url = meta[api_key]["1k"]["jpg"]["url"]
            except (KeyError, TypeError) as exc:
                raise RuntimeError(
                    f"Poly Haven {asset_id} missing {api_key}.1k.jpg.url (keys: {list(meta.keys())})"
                ) from exc
            print(f"GET : {tex_url}")
            save_texture(out_dir / fname, fetch_bytes(tex_url))


def fetch_ambientcg() -> None:
    for asset_id, folder in AMBIENTCG_SETS:
        out_dir = ROOT / "assets" / "textures" / folder
        missing = [(suffix, fname) for suffix, fname in AMBIENTCG_MAPS if not is_valid_jpg(out_dir / fname)]
        if not missing:
            print(f"SKIP: assets/textures/{folder}/ (4/4 valid)")
            continue
        zip_url = f"https://ambientcg.com/get?file={asset_id}_1K-JPG.zip"
        print(f"GET : {zip_url}")
        raw_zip = fetch_bytes(zip_url)
        with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
            bad_member = zf.testzip()
            if bad_member is not None:
                raise RuntimeError(f"Corrupt ZIP entry '{bad_member}' in {asset_id}_1K-JPG.zip")
            members_by_name = {Path(name).name: name for name in zf.namelist()}
            for suffix, fname in missing:
                expected_name = f"{asset_id}_1K-JPG_{suffix}"
                if expected_name not in members_by_name:
                    raise RuntimeError(
                        f"Missing '{expected_name}' in {asset_id}_1K-JPG.zip (entries: {sorted(members_by_name)})"
                    )
                save_texture(out_dir / fname, zf.read(members_by_name[expected_name]))


def verify_all() -> None:
    if not is_valid_js(RGBE_PATH):
        raise RuntimeError(f"Verification failed: {RGBE_PATH.relative_to(ROOT)}")
    if not is_valid_hdr(HDRI_PATH):
        raise RuntimeError(f"Verification failed: {HDRI_PATH.relative_to(ROOT)}")

    folders = [folder for _, folder in POLYHAVEN_SETS] + [folder for _, folder in AMBIENTCG_SETS]
    jpg_paths: list[Path] = []
    for folder in folders:
        for fname in EXPECTED_MAP_FILES:
            p = ROOT / "assets" / "textures" / folder / fname
            if not is_valid_jpg(p):
                raise RuntimeError(f"JPEG verification failed: {p.relative_to(ROOT)}")
            jpg_paths.append(p)

    rgbe_bytes = RGBE_PATH.stat().st_size
    hdr_bytes = HDRI_PATH.stat().st_size
    jpg_bytes = sum(p.stat().st_size for p in jpg_paths)
    total_bytes = rgbe_bytes + hdr_bytes + jpg_bytes
    pil_note = "SOI/EOI + Pillow"

    print("\n=== Asset Verification Summary ===")
    print(f"RGBELoader.js : 1 file,  {rgbe_bytes:>10,} bytes (node --check OK)")
    print(f"HDRI (.hdr)   : 1 file,  {hdr_bytes:>10,} bytes (#?RADIANCE OK)")
    print(f"Textures (.jpg): {len(jpg_paths)} files, {jpg_bytes:>10,} bytes ({pil_note} OK)")
    print(f"Total         : {len(jpg_paths) + 2} files, {total_bytes:>10,} bytes ({total_bytes / (1024 * 1024):.2f} MiB)")


def main() -> int:
    try:
        fetch_rgbe_loader()
        fetch_hdri()
        fetch_polyhaven()
        fetch_ambientcg()
        verify_all()
        return 0
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
