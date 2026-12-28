#!/usr/bin/env python3
"""Stamp index.html with a build id, so nobody is ever served half an old app.

    python3 tools/stamp.py

A browser caches js/data.js on its own, by URL. Publish a change and a student can end up
running yesterday's code against today's data -- which is how a third-year student once got
shown a second-year's core courses. So every file the page loads is given a ?v=<build> that
changes whenever any of them changes, and the import map rewires the modules' own imports to
the stamped URLs. Old build, new build: never a mix of the two.

Run it after any edit to js/, css/ or data/, before you publish. new_semester.sh does.
"""

import hashlib
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PAGE = ROOT / "index.html"
WATCH = ("js", "css", "data")

START = "<!-- build:start -->"
END = "<!-- build:end -->"


def served_files():
    for folder in WATCH:
        for path in sorted((ROOT / folder).rglob("*")):
            if path.is_file() and not path.name.startswith("."):
                yield path


def build_id():
    """One short hash over every file the page serves."""
    h = hashlib.sha256()
    for path in served_files():
        h.update(path.relative_to(ROOT).as_posix().encode())
        h.update(path.read_bytes())
    return h.hexdigest()[:10]


def block(build):
    """The head block: the build id, and an import map pinning each module to it."""
    modules = sorted(p.relative_to(ROOT).as_posix()
                     for p in (ROOT / "js").rglob("*.js"))
    imports = ",\n    ".join(f'"./{m}": "./{m}?v={build}"' for m in modules)
    return (f'{START}\n'
            f'<meta name="build" content="{build}">\n'
            f'<script type="importmap">\n'
            f'{{\n  "imports": {{\n    {imports}\n  }}\n}}\n'
            f'</script>\n'
            f'{END}')


def main():
    page = PAGE.read_text()
    build = build_id()

    stamped = re.sub(rf"{re.escape(START)}.*?{re.escape(END)}\n?", "", page, flags=re.S)
    stamped = stamped.replace("</head>", block(build) + "\n</head>")

    # The entry script, the stylesheet and the preload carry the build id too.
    stamped = re.sub(r'(<script type="module" src="js/main\.js)(\?v=[^"]*)?"',
                     rf'\1?v={build}"', stamped)
    stamped = re.sub(r'(<link rel="stylesheet" href="css/app\.css)(\?v=[^"]*)?"',
                     rf'\1?v={build}"', stamped)
    stamped = re.sub(r'(<link rel="preload" href="data/meta\.json)(\?v=[^"]*)?"',
                     rf'\1?v={build}"', stamped)

    if stamped == page:
        print(f"build {build} already stamped")
        return 0
    PAGE.write_text(stamped)
    print(f"stamped index.html with build {build}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
