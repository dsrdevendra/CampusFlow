#!/bin/sh
# Gather just the site into dist/, ready to upload.
#
# The project folder holds a lot that students must never download: a 33 MB bulletin,
# the prerequisite catalogue, the timetable PDFs, the Python importers, and a leftover
# course file the app does not read. Deploying the folder as it stands would ship all
# of it. So the build names what the site needs, file by file, and copies only that.
#
#     sh tools/build.sh
#
set -eu

cd "$(dirname "$0")/.."
OUT=dist

# Where the site will live. The link-preview tags must carry absolute URLs, so the
# host is baked into the page at build time; set SITE_URL to move it to another one.
SITE_URL="${SITE_URL:-https://bpdctt.pages.dev}"
SITE_URL="${SITE_URL%/}"
# The host written into index.html itself. Keep the two in step: the rewrite
# below looks for this exact string.
HOME_URL="https://bpdctt.pages.dev"

echo "== checking the data =="
python3 -I tools/validate.py

echo
echo "== drawing the preview card =="
python3 -I tools/make_preview.py

echo
echo "== stamping the build =="
python3 -I tools/stamp.py

echo
echo "== gathering $OUT =="
rm -rf "$OUT"
mkdir -p "$OUT/js/ui" "$OUT/css" "$OUT/data"

cp index.html "$OUT/"
cp og.png og.svg icon.svg apple-touch-icon.png "$OUT/"
cp css/app.css "$OUT/css/"

if [ "$SITE_URL" != "$HOME_URL" ]; then
  echo "   preview tags point at $SITE_URL"
  sed -i '' "s|$HOME_URL|$SITE_URL|g" "$OUT/index.html"
fi
cp js/*.js "$OUT/js/"
cp js/ui/*.js "$OUT/js/ui/"

# Only the files js/data.js actually fetches, and the list is read out of that file
# rather than written here. Naming them by hand meant a data file added to the app had
# to be remembered in two places; minors.json was added and missed, and since a data
# file that 404s stops the app from starting at all, that shipped a dead site. The
# build now fails loudly instead. courses.2026-27-sem1.json is a leftover from an
# older semester and is fetched by nothing, so it stays behind.
WANT=$(grep -oE "json\('data/[a-zA-Z0-9_.-]+\.json'" js/data.js | sed "s|.*data/||; s|'$||" | sort -u)
for f in $WANT; do
  if [ ! -f "data/$f" ]; then
    echo "   data/$f is fetched by js/data.js but is not in data/ -- stopping." >&2
    exit 1
  fi
  cp "data/$f" "$OUT/data/"
done

# Cloudflare Pages reads this. Everything but the page itself is fetched under
# ?v=<build id>, so a new build is a new URL and the old copy can be kept for ever;
# the page must never be held, or a student keeps asking for last week's build id.
# How long the browser may keep each thing.
#
# The page itself is never cached. It is the one file with no version in its name,
# and it carries the build id that every other URL is pinned to, so a student who
# held an old copy would go on loading an old timetable. Checking it costs one
# conditional request of a few hundred bytes, and the answer is almost always "not
# changed" -- cheap enough to pay on every visit for the certainty that the day a
# new semester is imported, everyone is on it at once. Both spellings are listed:
# students reach it at "/", and "/index.html" is what Cloudflare redirects from.
#
# Everything under js, css and data is the opposite case. tools/stamp.py hashes the
# bytes of all three folders into the build id and pins every one of those URLs to
# it, so a given URL can only ever mean one set of bytes. They are safe to keep for
# a year and never ask about again, which is what immutable says -- and with seven
# hundred students on the same few files during registration, that is the difference
# between one download each and one on every visit. Importing the next timetable
# changes the id, so the URLs change with it and nothing stale is reachable.
#
# The icons and preview image are the awkward middle: they carry no version, so they
# cannot be immutable, but they change about once a year and are not worth a round
# trip on every load. A day is long enough to stay out of the way and short enough
# that a new icon reaches everyone by tomorrow.
cat > "$OUT/_headers" <<'HEADERS'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: SAMEORIGIN

/
  Cache-Control: no-cache

/index.html
  Cache-Control: no-cache

/js/*
  Cache-Control: public, max-age=31536000, immutable

/css/*
  Cache-Control: public, max-age=31536000, immutable

/data/*
  Cache-Control: public, max-age=31536000, immutable

/og.png
  Cache-Control: public, max-age=86400

/og.svg
  Cache-Control: public, max-age=86400

/icon.svg
  Cache-Control: public, max-age=86400

/apple-touch-icon.png
  Cache-Control: public, max-age=86400
HEADERS

echo
echo "== what is going up =="
find "$OUT" -type f | sed "s|^$OUT/||" | sort | sed 's/^/  /'
echo
echo "  files: $(find "$OUT" -type f | wc -l | tr -d ' ')"
echo "  size:  $(du -sh "$OUT" | cut -f1)"
echo "  a visitor downloads about $(
  find "$OUT" -type f \( -name '*.html' -o -name '*.js' -o -name '*.css' -o -name '*.json' \) \
    ! -name 'courses.2026-27*' -exec cat {} + | gzip -9 | wc -c | awk '{printf "%.0f KB", $1/1024}'
) gzipped"
echo
echo "Ready. Upload $OUT/ to Cloudflare Pages."
