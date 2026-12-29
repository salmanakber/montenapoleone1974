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

if [[ ! -f data/montenapoleone.db ]]; then
  echo "[safe-deploy] ERROR: live database missing at data/montenapoleone.db" >&2
  exit 1
fi

echo "[safe-deploy] recording live fingerprints before writers stop"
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
MEDIA_ROWS_BEFORE="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
process.stdout.write(String(db.prepare('SELECT COUNT(*) AS c FROM media').get().c));
")"
ORDERS_BEFORE="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
process.stdout.write(String(db.prepare('SELECT COUNT(*) AS c FROM orders').get().c));
")"
PRICE_FINGERPRINT_BEFORE="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
const rows = db.prepare(\"SELECT p.sku, p.primary_image, l.price FROM products p JOIN product_localizations l ON l.product_id = p.id AND l.region_code = 'en' ORDER BY p.id DESC LIMIT 5\").all();
process.stdout.write(JSON.stringify(rows));
")"
UPLOADS_BEFORE="$(find uploads -type f | wc -l | tr -d ' ')"
MEDIA_BEFORE="$(find public/media -type f | wc -l | tr -d ' ')"
ENV_HASH_BEFORE=""
if [[ -f .env ]]; then
  ENV_HASH_BEFORE="$(sha256sum .env | awk '{print $1}')"
fi
echo "[safe-deploy] live snapshot: products=${PRODUCTS_BEFORE} media_rows=${MEDIA_ROWS_BEFORE} orders=${ORDERS_BEFORE} uploads=${UPLOADS_BEFORE} public/media=${MEDIA_BEFORE}"

echo "[safe-deploy] stopping ${PM2_NAME} so SQLite WAL can be snapshotted consistently"
pm2 stop "$PM2_NAME" >/dev/null || true
sleep 2

echo "[safe-deploy] preserving live data -> ${PRESERVE}"
cp -a data/montenapoleone.db "data/montenapoleone.db.bak-${STAMP}"
[[ -f data/montenapoleone.db-wal ]] && cp -a data/montenapoleone.db-wal "${PRESERVE}/montenapoleone.db-wal.live"
[[ -f data/montenapoleone.db-shm ]] && cp -a data/montenapoleone.db-shm "${PRESERVE}/montenapoleone.db-shm.live"

node -e "
const Database = require('better-sqlite3');
const src = process.argv[1];
const dest = process.argv[2];
const db = new Database(src, { fileMustExist: true });
db.backup(dest).then(() => {
  db.close();
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
" "$(pwd)/data/montenapoleone.db" "${PRESERVE}/montenapoleone.db"

[[ -f .env ]] && cp -a .env "${PRESERVE}/.env"
rsync -a uploads/ "${PRESERVE}/uploads/"
rsync -a public/media/ "${PRESERVE}/public-media/"

PRESERVE_UPLOADS="$(find "${PRESERVE}/uploads" -type f | wc -l | tr -d ' ')"
PRESERVE_MEDIA="$(find "${PRESERVE}/public-media" -type f | wc -l | tr -d ' ')"
if [[ "$PRESERVE_UPLOADS" -lt "$UPLOADS_BEFORE" || "$PRESERVE_MEDIA" -lt "$MEDIA_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: preserve copy incomplete uploads ${PRESERVE_UPLOADS}/${UPLOADS_BEFORE} media ${PRESERVE_MEDIA}/${MEDIA_BEFORE}" >&2
  pm2 restart "$PM2_NAME" --update-env >/dev/null || true
  exit 1
fi

restore_live_data() {
  echo "[safe-deploy] restoring live DB, uploads, media, and .env"
  mkdir -p data uploads public/media
  cp -a "${PRESERVE}/montenapoleone.db" data/montenapoleone.db
  rm -f data/montenapoleone.db-wal data/montenapoleone.db-shm
  [[ -f "${PRESERVE}/.env" ]] && cp -a "${PRESERVE}/.env" .env
  rsync -a "${PRESERVE}/uploads/" uploads/
  rsync -a "${PRESERVE}/public-media/" public/media/
}

fail_and_restore() {
  echo "[safe-deploy] failure detected; restoring live data and restarting ${PM2_NAME}" >&2
  restore_live_data
  pm2 restart "$PM2_NAME" --update-env >/dev/null || pm2 start "$PM2_NAME" --update-env >/dev/null || true
}
trap fail_and_restore EXIT

echo "[safe-deploy] updating code from origin/main"
GIT_TERMINAL_PROMPT=0 git fetch origin
git reset --hard origin/main

restore_live_data
trap - EXIT
trap fail_and_restore EXIT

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
MEDIA_ROWS_AFTER="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
process.stdout.write(String(db.prepare('SELECT COUNT(*) AS c FROM media').get().c));
")"
ORDERS_AFTER="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
process.stdout.write(String(db.prepare('SELECT COUNT(*) AS c FROM orders').get().c));
")"
PRICE_FINGERPRINT_AFTER="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
const rows = db.prepare(\"SELECT p.sku, p.primary_image, l.price FROM products p JOIN product_localizations l ON l.product_id = p.id AND l.region_code = 'en' ORDER BY p.id DESC LIMIT 5\").all();
process.stdout.write(JSON.stringify(rows));
")"
UPLOADS_AFTER="$(find uploads -type f | wc -l | tr -d ' ')"
MEDIA_AFTER="$(find public/media -type f | wc -l | tr -d ' ')"

if [[ "$PRODUCTS_AFTER" != "$PRODUCTS_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: product count changed ${PRODUCTS_BEFORE} -> ${PRODUCTS_AFTER}" >&2
  exit 1
fi
if [[ "$MEDIA_ROWS_AFTER" != "$MEDIA_ROWS_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: media row count changed ${MEDIA_ROWS_BEFORE} -> ${MEDIA_ROWS_AFTER}" >&2
  exit 1
fi
if [[ "$ORDERS_AFTER" != "$ORDERS_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: order count changed ${ORDERS_BEFORE} -> ${ORDERS_AFTER}" >&2
  exit 1
fi
if [[ "$PRICE_FINGERPRINT_AFTER" != "$PRICE_FINGERPRINT_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: product price/image fingerprint changed" >&2
  echo "before ${PRICE_FINGERPRINT_BEFORE}" >&2
  echo "after  ${PRICE_FINGERPRINT_AFTER}" >&2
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
if [[ -n "$ENV_HASH_BEFORE" ]]; then
  ENV_HASH_AFTER="$(sha256sum .env | awk '{print $1}')"
  if [[ "$ENV_HASH_AFTER" != "$ENV_HASH_BEFORE" ]]; then
    echo "[safe-deploy] ERROR: .env changed during deploy" >&2
    exit 1
  fi
fi

echo "[safe-deploy] installing and building code only"
npm install --legacy-peer-deps
NODE_ENV=production npm run build

# App boot may add columns, but must not drop live catalog rows or files.
trap fail_and_restore EXIT
pm2 restart "$PM2_NAME" --update-env
sleep 8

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

PRODUCTS_BOOT="$(node -e "
const Database = require('better-sqlite3');
const db = new Database('data/montenapoleone.db', { readonly: true, fileMustExist: true });
const integrity = db.pragma('integrity_check', { simple: true });
if (integrity !== 'ok') {
  console.error('DB integrity failed after boot:', integrity);
  process.exit(1);
}
process.stdout.write(String(db.prepare('SELECT COUNT(*) AS c FROM products').get().c));
")"
UPLOADS_BOOT="$(find uploads -type f | wc -l | tr -d ' ')"
MEDIA_BOOT="$(find public/media -type f | wc -l | tr -d ' ')"
if [[ "$PRODUCTS_BOOT" != "$PRODUCTS_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: product count after boot ${PRODUCTS_BEFORE} -> ${PRODUCTS_BOOT}" >&2
  exit 1
fi
if [[ "$UPLOADS_BOOT" -lt "$UPLOADS_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: uploads shrank after boot ${UPLOADS_BEFORE} -> ${UPLOADS_BOOT}" >&2
  exit 1
fi
if [[ "$MEDIA_BOOT" -lt "$MEDIA_BEFORE" ]]; then
  echo "[safe-deploy] ERROR: public/media shrank after boot ${MEDIA_BEFORE} -> ${MEDIA_BOOT}" >&2
  exit 1
fi

trap - EXIT
pm2 status "$PM2_NAME"
echo "[safe-deploy] done. live data preserved in ${PRESERVE} and data/montenapoleone.db.bak-${STAMP}"
echo "[safe-deploy] kept products=${PRODUCTS_BOOT} uploads=${UPLOADS_BOOT} public/media=${MEDIA_BOOT}"
