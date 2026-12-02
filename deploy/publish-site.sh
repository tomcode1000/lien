#!/usr/bin/env bash
# Build apps/web and push the built files to the `site` branch (what the server serves).
set -euo pipefail
cd "$(dirname "$0")/../apps/web"
npm run build
TMP="$(mktemp -d)"
cp -r dist/. "$TMP/"
cd "$TMP"
git init -q -b site
git add -A
git -c user.name="Tom Code" -c user.email="39234014+tomcode1000@users.noreply.github.com" commit -qm "Built site $(date -u +%Y-%m-%dT%H:%MZ)"
git push -qf https://github.com/tomcode1000/lien.git site
echo "published $(git rev-parse --short HEAD) to branch site"
