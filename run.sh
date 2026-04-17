#!/usr/bin/env bash
# Menjalankan backend + frontend dalam mode PRODUKSI (Linux / macOS / WSL).
# Build lalu start — bukan next dev / tsx watch.
# Klik dua kali atau: ./run.sh   (jika belum bisa dijalankan: chmod +x run.sh)

set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

export NODE_ENV=production

die() {
  echo ""
  echo "Error: $*" >&2
  exit 1
}

if ! command -v node >/dev/null 2>&1; then
  die "Node.js belum terpasang. Pasang dari https://nodejs.org/ lalu coba lagi."
fi

if ! command -v npm >/dev/null 2>&1; then
  die "npm tidak ditemukan (biasanya ikut dengan Node.js)."
fi

install_if_needed() {
  local dir="$1"
  local label="$2"
  if [[ ! -d "$dir/node_modules" ]]; then
    echo ""
    echo "[$label] folder node_modules belum ada — menjalankan npm install..."
    (cd "$dir" && npm install)
  else
    echo "[$label] node_modules sudah ada — melewati npm install."
  fi
}

echo "=========================================="
echo " Simulasi Chat Encrypted — mode PRODUKSI"
echo "=========================================="

install_if_needed "$ROOT/backend" "Backend"
install_if_needed "$ROOT/frontend" "Frontend"

echo ""
echo "[Backend] npm run build..."
(cd "$ROOT/backend" && npm run build)

echo ""
echo "[Frontend] npm run build..."
(cd "$ROOT/frontend" && npm run build)

echo ""
echo "Menjalankan (production):"
echo "  • Backend  → http://localhost:3001"
echo "  • Frontend → http://localhost:3000"
echo ""
echo "Tekan Ctrl+C di terminal ini untuk menghentikan frontend dan backend."
echo ""

(cd "$ROOT/backend" && npm start) &
BACKEND_PID=$!

cleanup() {
  echo ""
  echo "Menghentikan backend (pid $BACKEND_PID)..."
  kill "$BACKEND_PID" 2>/dev/null || true
  wait "$BACKEND_PID" 2>/dev/null || true
}

trap cleanup EXIT INT TERM

(cd "$ROOT/frontend" && npm start)
