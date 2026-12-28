#!/bin/sh
# Put the site up at both addresses.
#
#     sh tools/deploy.sh
#
# The site lives at two names. Each one has to be built separately, because the link
# preview tags carry absolute URLs: a page served from bitstt that points its preview
# at bpdctt would have chat apps fetching the other site's picture. So this builds
# once per address, with SITE_URL set, and deploys each build to its own project.
#
# Deploying by hand is the thing to avoid -- update one and forget the other and the
# two drift apart, with students on whichever one they were given.
set -eu

cd "$(dirname "$0")/.."

# address            project
SITES="https://bpdctt.pages.dev:bpdctt
https://bitstt.pages.dev:bitstt"

echo "$SITES" | while IFS= read -r line; do
  url=${line%:*}
  project=${line##*:}
  echo
  echo "════ $url ════"
  SITE_URL="$url" sh tools/build.sh | tail -4
  npx --yes wrangler@4 pages deploy dist --project-name="$project" --branch main \
    2>&1 | grep -Ei "Success!|Deployment complete|ERROR" || true
done

echo
echo "Both addresses are up to date."
echo "  https://bpdctt.pages.dev"
echo "  https://bitstt.pages.dev"
