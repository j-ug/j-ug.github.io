"""Verify the checked-in static SafeLink release before GitHub Pages packages it."""

from pathlib import Path
import re


def main():
    root = Path(__file__).resolve().parent.parent
    page = (root / "index.html").read_text(encoding="utf-8")
    if 'id="pixel-city"' not in page:
        raise SystemExit("SafeLink pixel city is missing from the release homepage.")

    # The service worker preloads these files, so one missing asset prevents offline setup.
    worker = (root / "sw.js").read_text(encoding="utf-8")
    manifest = re.search(r"const FILES = \[(.*?)\];", worker, re.DOTALL)
    if manifest is None:
        raise SystemExit("SafeLink offline asset list is missing.")
    for relative in re.findall(r'"([^"]+)"', manifest.group(1)):
        path = root / relative
        if not path.is_file() or not path.stat().st_size:
            raise SystemExit(f"Missing or empty SafeLink asset: {relative}")


if __name__ == "__main__":
    main()
