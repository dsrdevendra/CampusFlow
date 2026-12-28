#!/usr/bin/env python3
"""Draw the link preview card and the favicon.

    python3 -I tools/make_preview.py

The card is what WhatsApp, Telegram and the rest show beside a shared link. It is the
timetable and nothing else: no app name, no logo, none of the background doodles. A
student scrolling a group chat should see a week of classes and know what the link is.

It cannot be the sender's own week. A share link carries the picks in the part after
the '#', and that part is never sent to a server, so nothing serving the preview can
read it -- a per-student card would need the picks in the path or query, where they
would reach the server and every link shortener and chat log on the way. So the card
is one fixed week, drawn here, and the same for everyone.

Writes og.svg and icon.svg. tools/png_from_svg.js turns the first into og.png, which
is what the chat apps actually read.
"""
import pathlib

BG       = "#2e3142"   # --bg
PANEL    = "#3b3f54"   # --panel, the grid's own ground
LINE     = "#4a4f68"   # --line
TEXT     = "#eef0f7"   # --text
MUTED    = "#a3a9c0"   # --muted
ACCENT   = "#f2df85"   # --accent, the day names

W, H = 1200, 630
PAD = 36
GUTTER = 104           # the time column
HEAD = 58              # the day-name row
DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]
TIMES = ["07:30", "08:25", "09:20", "10:15", "11:10",
         "12:05", "13:00", "13:55", "14:50"]

# One believable week. (day, first period, how many periods, code, colour) with the
# palette js/ui/timetable.js uses, so the card and the app agree.
CLASSES = [
    (0, 0, 2, "CS F363", "#4dabf7"),
    (0, 7, 2, "CS F364", "#ffd43b"),
    (1, 2, 2, "CS F303", "#9775fa"),
    (1, 5, 1, "BITS F311", "#69db7c"),
    (2, 0, 2, "CS F363", "#4dabf7"),
    (2, 2, 2, "CS F303", "#9775fa"),
    (3, 0, 2, "CS F303", "#9775fa"),
    (3, 4, 2, "CS F364", "#ffd43b"),
    (3, 7, 1, "BITS F311", "#69db7c"),
    (4, 1, 1, "CS F364", "#ffd43b"),
    (4, 3, 2, "CS F363", "#4dabf7"),
]

FONT = ("system-ui,-apple-system,'SF Pro Rounded','Segoe UI',"
        "Roboto,'Helvetica Neue',Arial,sans-serif")


def card():
    grid_x, grid_y = PAD, PAD
    grid_w, grid_h = W - PAD * 2, H - PAD * 2
    col = (grid_w - GUTTER) / len(DAYS)
    row = (grid_h - HEAD) / len(TIMES)
    o = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" '
        f'viewBox="0 0 {W} {H}" font-family="{FONT}">',
        f'<rect width="{W}" height="{H}" fill="{BG}"/>',
        f'<rect x="{grid_x}" y="{grid_y}" width="{grid_w}" height="{grid_h}" '
        f'rx="18" fill="{PANEL}"/>',
        f'<rect x="{grid_x}" y="{grid_y}" width="{grid_w}" height="{HEAD}" '
        f'rx="18" fill="#434862"/>',
        f'<rect x="{grid_x}" y="{grid_y + HEAD - 18}" width="{grid_w}" height="18" '
        f'fill="#434862"/>',
    ]

    for i, d in enumerate(DAYS):
        cx = grid_x + GUTTER + col * (i + 0.5)
        o.append(f'<text x="{cx:.1f}" y="{grid_y + HEAD / 2 + 6:.1f}" fill="{ACCENT}" '
                 f'font-size="19" font-weight="700" letter-spacing="1.6" '
                 f'text-anchor="middle">{d}</text>')
        if i:
            lx = grid_x + GUTTER + col * i
            o.append(f'<line x1="{lx:.1f}" y1="{grid_y + HEAD}" x2="{lx:.1f}" '
                     f'y2="{grid_y + grid_h}" stroke="{LINE}" stroke-width="1"/>')

    for r, t in enumerate(TIMES):
        ry = grid_y + HEAD + row * r
        o.append(f'<text x="{grid_x + GUTTER - 18:.1f}" y="{ry + row / 2 + 6:.1f}" '
                 f'fill="{MUTED}" font-size="17" text-anchor="end">{t}</text>')
        if r:
            o.append(f'<line x1="{grid_x}" y1="{ry:.1f}" x2="{grid_x + grid_w}" '
                     f'y2="{ry:.1f}" stroke="{LINE}" stroke-width="1"/>')

    for day, start, span, code, colour in CLASSES:
        x = grid_x + GUTTER + col * day + 7
        y = grid_y + HEAD + row * start + 5
        w = col - 14
        h = row * span - 10
        o.append(f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" '
                 f'rx="11" fill="{colour}"/>')
        o.append(f'<text x="{x + w / 2:.1f}" y="{y + h / 2 + 7:.1f}" fill="#20222e" '
                 f'font-size="20" font-weight="700" text-anchor="middle">{code}</text>')

    o.append('</svg>')
    return "\n".join(o)


def icon():
    """The tab icon: the same grid, boiled down to one square of coloured hours."""
    cells = [(0, 0, "#4dabf7"), (1, 0, "#9775fa"), (2, 1, "#ffd43b"),
             (0, 2, "#69db7c"), (2, 2, "#4dabf7"), (1, 3, "#ffd43b")]
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
         f'<rect width="64" height="64" rx="14" fill="{BG}"/>']
    for cx, cy, colour in cells:
        o.append(f'<rect x="{10 + cx * 16}" y="{9 + cy * 12}" width="12" height="9" '
                 f'rx="3" fill="{colour}"/>')
    o.append('</svg>')
    return "\n".join(o)


root = pathlib.Path(__file__).resolve().parent.parent
(root / "og.svg").write_text(card())
(root / "icon.svg").write_text(icon())
print(f"og.svg   {len(card()):>6} B  {W}x{H}")
print(f"icon.svg {len(icon()):>6} B  64x64")
