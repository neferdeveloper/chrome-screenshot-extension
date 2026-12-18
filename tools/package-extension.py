"""Build a Chrome extension ZIP from an explicit list of release files."""

import argparse
import json
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent.parent
RELEASE_FILES = (
    "manifest.json",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "PERMISSIONS.md",
    "_locales/tr/messages.json",
    "background/service_worker.js",
    "content/content.js",
    "fonts/manrope.ttf",
    "fonts/OFL.txt",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "icons/icon128.png",
    "icons/logo.png",
    "lib/jspdf.umd.min.js",
    "lib/jszip.min.js",
    "licenses/babel-helpers.txt",
    "licenses/fast-png.txt",
    "licenses/fflate.txt",
    "licenses/immediate.txt",
    "licenses/iobuffer.txt",
    "licenses/jspdf.txt",
    "licenses/jszip.txt",
    "licenses/lie.txt",
    "licenses/pako-zlib.txt",
    "licenses/pako.txt",
    "licenses/setimmediate.txt",
    "offscreen/offscreen.html",
    "offscreen/offscreen.js",
    "popup/popup.css",
    "popup/popup.html",
    "popup/popup.js",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="path to the output ZIP")
    args = parser.parse_args()

    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,3}", version):
        parser.error("manifest.json has an invalid version")
    output = args.output or ROOT / "dist" / f"ekran-goruntusu-araci-{version}.zip"

    if output.suffix.lower() != ".zip":
        parser.error("output must be a .zip file")

    # Read and validate all inputs before opening the output ZIP.
    payload = {}
    for name in RELEASE_FILES:
        source = ROOT / name
        if source.resolve() != source or not source.is_file():
            parser.error(f"missing or non-regular release file: {name}")
        payload[name] = source.read_bytes()
        if not payload[name]:
            parser.error(f"empty release file: {name}")

    if output.resolve() in (ROOT / name for name in RELEASE_FILES):
        parser.error("output would overwrite a release input")
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, "w") as archive:
        for name in sorted(payload):
            entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, payload[name], compress_type=ZIP_DEFLATED, compresslevel=9)
    print(output)


if __name__ == "__main__":
    main()
