"""Read a table out of a Google-Sheets-exported PDF, with no dependencies.

Each table row is drawn as one text-showing operation whose kerning array
jumps from column to column, so the columns come back by splitting the row
wherever the kern is a big negative number.

    from pdf_table import read_rows
    for row in read_rows("FD - TT.pdf"):
        print(row.page, row.y, row.cells)
"""

from dataclasses import dataclass, field
import re
import zlib

COLUMN_GAP = -200          # kern below this means "next column", not "next letter"


@dataclass
class Row:
    page: int
    x: float
    y: float
    cells: list = field(default_factory=list)


# ───────── object layer ─────────

def _load(path):
    data = open(path, "rb").read()
    objs = {}
    for m in re.finditer(rb"(\d+)\s+(\d+)\s+obj\b", data):
        end = data.find(b"endobj", m.end())
        objs[int(m.group(1))] = data[m.end():end]
    return objs


def _stream(body):
    m = re.search(rb"stream\r?\n", body)
    if not m:
        return None
    raw = body[m.end():body.rfind(b"endstream")]
    if b"/FlateDecode" not in body[:m.start()]:
        return raw
    try:
        return zlib.decompress(raw)
    except Exception:
        try:
            return zlib.decompressobj().decompress(raw)
        except Exception:
            return None


def _refs(text, key):
    """Object numbers behind /key, whether it holds one reference or an array."""
    out = []
    pattern = (r"/" + key + r"\s*(\[[^\]]*\]|\d+\s+\d+\s+R)").encode()
    for m in re.finditer(pattern, text):
        out += [int(r.group(1)) for r in re.finditer(rb"(\d+)\s+\d+\s+R", m.group(1))]
    return out


def _tounicode(stream):
    table = {}
    txt = stream.decode("latin-1")
    for block in re.findall(r"beginbfchar(.*?)endbfchar", txt, re.S):
        for src, dst in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", block):
            table[int(src, 16)] = "".join(chr(int(dst[i:i + 4], 16)) for i in range(0, len(dst), 4))
    for block in re.findall(r"beginbfrange(.*?)endbfrange", txt, re.S):
        for lo, hi, dst in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", block):
            base = int(dst, 16)
            lo_i, hi_i = int(lo, 16), int(hi, 16)
            if hi_i - lo_i > 0xFFFF:
                continue
            for i, code in enumerate(range(lo_i, hi_i + 1)):
                if 0 <= base + i < 0x110000:
                    table[code] = chr(base + i)
    return table


def _pages(objs):
    """Page objects in reading order, following the page tree where there is one."""
    leaves = {n for n, b in objs.items() if re.search(rb"/Type\s*/Page[^s]", b)}
    nodes = {n: _refs(b, "Kids") for n, b in objs.items() if re.search(rb"/Type\s*/Pages", b)}
    if nodes:
        children = {k for kids in nodes.values() for k in kids}
        roots = [n for n in nodes if n not in children]
        order, seen = [], set()

        def walk(num):
            if num in seen:
                return
            seen.add(num)
            if num in nodes:
                for kid in nodes[num]:
                    walk(kid)
            elif num in leaves:
                order.append(num)

        for r in roots:
            walk(r)
        if len(order) >= len(leaves) * 0.9:
            return [(n, objs[n]) for n in order]
    return [(n, objs[n]) for n in sorted(leaves)]


def _fonts(body, objs):
    res = body
    r = _refs(body, "Resources")
    if r:
        res = objs.get(r[0], b"")
    m = re.search(rb"/Font\s*<<(.*?)>>", res, re.S)
    inner = m.group(1) if m else b""
    if not inner:
        for fr in _refs(res, "Font"):
            fm = re.search(rb"<<(.*?)>>", objs.get(fr, b""), re.S)
            if fm:
                inner = fm.group(1)
                break

    fonts = {}
    for name, num in re.findall(rb"/(\w+)\s+(\d+)\s+\d+\s+R", inner):
        fobj = objs.get(int(num), b"")
        # Type0 fonts address glyphs with two bytes, simple fonts with one.
        width = 2 if (b"/Type0" in fobj or _refs(fobj, "DescendantFonts")) else 1
        table = {}
        targets = _refs(fobj, "ToUnicode") or [
            t for d in _refs(fobj, "DescendantFonts") for t in _refs(objs.get(d, b""), "ToUnicode")]
        for t in targets:
            st = _stream(objs.get(t, b""))
            if st:
                table = _tounicode(st)
                break
        fonts[name.decode()] = {"map": table, "width": width}
    return fonts


# ───────── content layer ─────────

_BT = re.compile(rb"BT(.*?)ET", re.S)
_TF = re.compile(rb"/(\w+)\s+[\d.]+\s+Tf")
_TM = re.compile(rb"([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm")
_TJ = re.compile(rb"\[(.*?)\]\s*TJ|(\((?:[^()\\]|\\.)*\))\s*Tj|(<[0-9A-Fa-f\s]*>)\s*Tj", re.S)
_ITEM = re.compile(rb"<([0-9A-Fa-f\s]*)>|\(((?:[^()\\]|\\.)*)\)|(-?(?:\d+\.?\d*|\.\d+))")


def _bytes_to_text(raw, font):
    """Glyph codes to characters, through the font's ToUnicode table."""
    table, width = font["map"], font["width"]
    out = []
    for i in range(0, len(raw) - width + 1, width):
        code = int.from_bytes(raw[i:i + width], "big")
        out.append(table.get(code, chr(code) if not table and code < 0x110000 else ""))
    return "".join(out)


_ESCAPE = re.compile(rb"\\([nrtbf()\\])")


def _row_cells(blob, font):
    cells, cur = [], ""
    for m in _ITEM.finditer(blob):
        if m.group(1) is not None:                       # <hex> string
            digits = re.sub(rb"\s", b"", m.group(1))
            if len(digits) % 2:
                digits += b"0"
            cur += _bytes_to_text(bytes.fromhex(digits.decode("latin-1")), font)
        elif m.group(2) is not None:                     # (literal) string
            cur += _bytes_to_text(_ESCAPE.sub(lambda e: e.group(1), m.group(2)), font)
        elif float(m.group(3)) < COLUMN_GAP:             # big kern: next column
            cells.append(cur.strip())
            cur = ""
    cells.append(cur.strip())
    return cells


def read_table(path, tol=2.0, pages=None):
    """read_rows, but blocks printed on the same line are merged into one row."""
    merged = []
    for r in read_rows(path, pages):
        if merged and merged[-1].page == r.page and abs(merged[-1].y - r.y) <= tol:
            merged[-1].cells += r.cells
        else:
            merged.append(Row(page=r.page, x=r.x, y=r.y, cells=list(r.cells)))
    for row in merged:
        row.cells = [c for c in row.cells if c]
    return merged


def read_rows(path, pages=None):
    """Every text row of every page, top of the page first. pages: 1-based filter."""
    objs = _load(path)
    want = set(pages) if pages else None
    rows = []
    for pageno, (_num, body) in enumerate(_pages(objs), 1):
        if want and pageno not in want:
            continue
        fonts = _fonts(body, objs)
        content = b"".join((_stream(objs.get(c, b"")) or b"") for c in _refs(body, "Contents"))
        for block in _BT.findall(content):
            fm = _TF.search(block)
            font = fonts.get(fm.group(1).decode()) if fm else None
            font = font or {"map": {}, "width": 1}
            tm = _TM.search(block)
            if not tm:
                continue
            x, y = float(tm.group(5)), float(tm.group(6))
            cells = []
            for array, literal, hexstr in _TJ.findall(block):
                cells += _row_cells(array or literal or hexstr, font)
            cells = [c.strip() for c in cells if c.strip()]
            if cells:
                rows.append(Row(page=pageno, x=x, y=y, cells=cells))
    rows.sort(key=lambda r: (r.page, r.y, r.x))
    return rows


if __name__ == "__main__":
    import sys
    want = int(sys.argv[2]) if len(sys.argv) > 2 else None
    for r in read_rows(sys.argv[1]):
        if want and r.page != want:
            continue
        print(f"p{r.page} y={r.y:7.1f} x={r.x:6.1f}  " + " | ".join(r.cells))
