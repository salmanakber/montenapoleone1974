#!/usr/bin/env bash
# Safe stage deploy for Monte Napoleone.
# Run on the VPS from /var/www/montenapoleone.
# Never replaces live SQLite, uploads, public/media, or .env with laptop/git copies.
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/montenapoleone}"
PM2_NAME="${PM2_NAME:-montenapoleone-stage}"
cd "$APP_DIR"

STAMP="$(date +%Y%m%d-%H%M%S)"
PRESERVE="/root/mn-live-preserve-${STAMP}"
mkdir -p "$PRESERVE" data uploads public/media

echo "[safe-deploy] preserving live data -> ${PRESERVE}"

if [[ -f data/montenapoleone.db ]]; then
  cp -a data/montenapoleone.db "data/montenapoleone.db.bak-${STAMP}"
  cp -a data/montenapoleone.db "${PRESERVE}/montenapoleone.db"
  [[ -f data/montenapoleone.db-wal ]] && cp -a data/montenapoleone.db-wal "${PRESERVE}/"
  [[ -f data/montenapoleone.db-shm ]] && cp -a data/montenapoleone.db-shm "${PRESERVE}/"
else
  echo "[safe-deploy] ERROR: live database missing at data/montenapoleone.db" >&2
  exit 1
fi

[[ -f .env ]] && cp -a .env "${PRESERVE}/.env"
rsync -a uploads/ "${PRESERVE}/uploads/"
rsync -a public/media/ "${PRESERVE}/public-media/"

PRODUCTS_BEFORE="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
const integrity = db.pragma('integrity_check', { simple: true });
if (integrity !== 'ok') {
  console.error('integrity', integrity);
  process.exit(1);
}
process.stdout.write(String(db.prepare('SELECT COUNT(*) AS c FROM products').get().c));
")"
UPLOADS_BEFORE="$(find uploads -type f | wc -l | tr -d ' ')"
MEDIA_BEFORE="$(find public/media -type f | wc -l | tr -d ' ')"
echo "[safe-deploy] live snapshot: products=${PRODUCTS_BEFORE} uploads=${UPLOADS_BEFORE} public/media=${MEDIA_BEFORE}"

echo "[safe-deploy] stopping ${PM2_NAME} before git update"
pm2 stop "$PM2_NAME" >/dev/null || true

restore_live_data() {
  echo "[safe-deploy] restoring live DB, uploads, media, and .env"
  mkdir -p data uploads public/media
  cp -a "${PRESERVE}/montenapoleone.db" data/montenapoleone.db
  [[ -f "${PRESERVE}/montenapoleone.db-wal" ]] && cp -a "${PRESERVE}/montenapoleone.db-wal" data/montenapoleone.db-wal
  [[ -f "${PRESERVE}/montenapoleone.db-shm" ]] && cp -a "${PRESERVE}/montenapoleone.db-shm" data/montenapoleone.db-shm
  [[ -f "${PRESERVE}/.env" ]] && cp -a "${PRESERVE}/.env" .env
  rsync -a "${PRESERVE}/uploads/" uploads/
  rsync -a "${PRESERVE}/public-media/" public/media/
}
trap restore_live_data EXIT

echo "[safe-deploy] updating code from origin/main"
git fetch origin
git reset --hard origin/main

restore_live_data
trap - EXIT

node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
const integrity = db.pragma('integrity_check', { simple: true });
if (integrity !== 'ok') {
  console.error('DB integrity failed:', integrity);
  process.exit(1);
}
const products = db.prepare('SELECT COUNT(*) AS c FROM products').get().c;
if (products < 1) {
  console.error('Refusing to continue: live product count is', products);
  process.exit(1);
}
console.log('[safe-deploy] db integrity ok, products', products);
"

PRODUCTS_AFTER="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
process.stdout.write(String(db.prepare('SELECT COUNT(*) AS c FROM products').get().c));
")"
UPLOADS_AFTER="$(find uploads -type f | wc -l | tr -d ' ')"
MEDIA_AFTER="$(find public/media -type f | wc -l | tr -d ' ')"

if [[ "$PRODUCTS_AFTER" != "$PRODUCTS_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: product count changed ${PRODUCTS_BEFORE} -> ${PRODUCTS_AFTER}" >&2
  exit 1
fi
if [[ "$UPLOADS_AFTER" -lt "$UPLOADS_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: uploads shrank ${UPLOADS_BEFORE} -> ${UPLOADS_AFTER}" >&2
  exit 1
fi
if [[ "$MEDIA_AFTER" -lt "$MEDIA_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: public/media shrank ${MEDIA_BEFORE} -> ${MEDIA_AFTER}" >&2
  exit 1
fi

echo "[safe-deploy] installing and building code only"
npm install --legacy-peer-deps
NODE_ENV=production npm run build

pm2 restart "$PM2_NAME" --update-env
sleep 6

BOOTSTRAP="$(curl -sS -o /tmp/mn-bootstrap.json -w '%{http_code}' http://127.0.0.1:3000/api/storefront/bootstrap?region=en || true)"
if [[ "$BOOTSTRAP" != "200" ]]; then
  echo "[safe-deploy] ERROR: bootstrap HTTP ${BOOTSTRAP}" >&2
  pm2 status "$PM2_NAME" || true
  exit 1
fi
node -e "
const data = require('/tmp/mn-bootstrap.json');
const n = Array.isArray(data.products) ? data.products.length : 0;
if (n < 1) {
  console.error('bootstrap returned no products');
  process.exit(1);
}
console.log('[safe-deploy] bootstrap products', n);
"

pm2 status "$PM2_NAME"
echo "[safe-deploy] done. live data preserved in ${PRESERVE} and data/montenapoleone.db.bak-${STAMP}"
