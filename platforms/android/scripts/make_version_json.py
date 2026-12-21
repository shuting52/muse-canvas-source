#!/usr/bin/env python3
"""Generate version.json for the in-app updater.

Usage: make_version_json.py <apk> <versionCode> <versionName> <tag> <notes-file> <out>
The apkUrl points at this release's direct asset link; the app fetches
releases/latest/download/version.json, so every release MUST upload both
muse-canvas.apk and version.json or old versions cannot detect it.
"""
import hashlib
import json
import os
import sys
from pathlib import Path

apk, code, name, tag, notes, out = sys.argv[1:7]
repo = os.environ.get("UPDATE_REPO", "shuting52/muse-canvas-source")
data = Path(apk).read_bytes()
notes_text = Path(notes).read_text(encoding="utf-8").strip()
manifest = {
    "versionCode": int(code),
    "versionName": name,
    "apkUrl": f"https://github.com/{repo}/releases/download/{tag}/muse-canvas.apk",
    "size": len(data),
    "sha256": hashlib.sha256(data).hexdigest(),
    "releaseNotes": notes_text,
    # Kept for older builds (<= v0.6.0) that still read `changelog`.
    "changelog": notes_text,
}
Path(out).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps(manifest, ensure_ascii=False))
