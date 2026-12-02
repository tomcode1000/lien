#!/usr/bin/env bash
# Adds the Lien website to the existing Lightsail server (the one already running other sites
# behind Caddy). Run on the server (Lightsail "Connect using SSH"):
#   curl -fsSL https://raw.githubusercontent.com/tomcode1000/lien/master/deploy/lightsail-lien.sh | bash
#
# What it does, without touching the other sites:
#   - clones the built site (branch `site` of github.com/tomcode1000/lien) to /opt/lien, or pulls it
#   - static files only, so Caddy serves them directly: no Node service to run
#   - APPENDS one site to the Caddyfile (HTTPS via Let's Encrypt), validates it, reloads Caddy,
#     and restores the previous Caddyfile if validation fails
set -euo pipefail
APP=/opt/lien
IP_DASHED="$(curl -fsS https://checkip.amazonaws.com | tr -d '\n' | tr . -)"
SITE="${LIEN_SITE:-lien.${IP_DASHED}.sslip.io}"
echo "site: https://$SITE"
command -v caddy >/dev/null || { echo "Caddy is not installed on this server."; exit 1; }
command -v git >/dev/null || sudo apt-get install -y git
if [ ! -d "$APP/.git" ]; then
  sudo git clone --depth 1 --branch site https://github.com/tomcode1000/lien.git "$APP"
  sudo chown -R "$USER":"$USER" "$APP"
else
  git -C "$APP" fetch --depth 1 origin site && git -C "$APP" reset --hard origin/site
fi
sudo chmod -R o+rX "$APP"
sudo chmod o+x /opt
CF=/etc/caddy/Caddyfile
if ! grep -q "$SITE" "$CF"; then
  BACKUP="$CF.bak-lien-$(date +%s)"
  sudo cp "$CF" "$BACKUP"
  sudo tee -a "$CF" >/dev/null <<CADDY

# --- Lien (added by deploy/lightsail-lien.sh) ---
$SITE {
  root * $APP
  encode gzip
  file_server
  @assets path /assets/*
  header @assets Cache-Control "public, max-age=31536000, immutable"
  header /index.html Cache-Control "no-cache"
  header {
    X-Content-Type-Options nosniff
    Referrer-Policy strict-origin-when-cross-origin
  }
}
CADDY
  if ! sudo caddy validate --config "$CF" --adapter caddyfile; then
    echo "Caddyfile did not validate; restoring the previous one."
    sudo cp "$BACKUP" "$CF"
    exit 1
  fi
fi
sudo systemctl reload caddy
echo
echo "Done. Lien is at https://$SITE"
echo "Update later with: bash <(curl -fsSL https://raw.githubusercontent.com/tomcode1000/lien/master/deploy/update-lien.sh)"
