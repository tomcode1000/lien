#!/usr/bin/env bash
# Pull the latest built site. Static files: Caddy serves the new version immediately.
set -euo pipefail
git -C /opt/lien fetch --depth 1 origin site && git -C /opt/lien reset --hard origin/site
sudo chmod -R o+rX /opt/lien
echo "Updated to $(git -C /opt/lien log -1 --format='%h %s')"
