#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-start}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="$HERE/.local/postgres"
LOG_FILE="$HERE/.local/postgres.log"
DB_NAME="${LOCAL_DB_NAME:-gold_body_zone}"
DB_USER="${LOCAL_DB_USER:-$(id -un)}"
PG_BIN=""

if command -v brew >/dev/null 2>&1; then
  for formula in postgresql@18 postgresql@17 postgresql@16 postgresql@15 postgresql@14 postgresql; do
    prefix="$(brew --prefix "$formula" 2>/dev/null || true)"
    if [ -n "$prefix" ] && [ -x "$prefix/bin/pg_ctl" ]; then PG_BIN="$prefix/bin"; break; fi
  done
fi
if [ -z "$PG_BIN" ] && command -v pg_ctl >/dev/null 2>&1; then PG_BIN="$(dirname "$(command -v pg_ctl)")"; fi
if [ -z "$PG_BIN" ]; then
  echo "PostgreSQL command-line tools were not found. Install PostgreSQL 14 or newer first." >&2
  exit 1
fi

PG_CTL="$PG_BIN/pg_ctl"
INITDB="$PG_BIN/initdb"
CREATEDB="$PG_BIN/createdb"
PSQL="$PG_BIN/psql"
mkdir -p "$HERE/.local"

if [ "$ACTION" = "stop" ]; then
  if [ -f "$DATA_DIR/PG_VERSION" ]; then "$PG_CTL" -D "$DATA_DIR" -m fast -w stop || true; fi
  exit 0
fi

EXTERNAL_PG_READY=0
if pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then EXTERNAL_PG_READY=1; fi

if [ ! -f "$DATA_DIR/PG_VERSION" ] && [ "$EXTERNAL_PG_READY" = "0" ]; then
  if [ -d "$DATA_DIR" ] && [ -n "$(ls -A "$DATA_DIR" 2>/dev/null || true)" ]; then
    echo "Local data directory exists but is not initialized: $DATA_DIR" >&2
    exit 1
  fi
  mkdir -p "$DATA_DIR"
  PGOPTIONS="-c dynamic_shared_memory_type=mmap" "$INITDB" -D "$DATA_DIR" -U "$DB_USER" --auth-local=trust --auth-host=trust --encoding=UTF8 --locale=C
  printf '\ndynamic_shared_memory_type = mmap\n' >> "$DATA_DIR/postgresql.conf"
fi

if [ "$EXTERNAL_PG_READY" = "0" ] && ! "$PG_CTL" -D "$DATA_DIR" status >/dev/null 2>&1; then
  "$PG_CTL" -D "$DATA_DIR" -l "$LOG_FILE" -o "-h 127.0.0.1 -p 5432" -w start
fi

DATABASE_EXISTS="$("$PSQL" -h 127.0.0.1 -p 5432 -U "$DB_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'")"
if [ "$DATABASE_EXISTS" != "1" ]; then
  "$CREATEDB" -h 127.0.0.1 -p 5432 -U "$DB_USER" "$DB_NAME"
fi
echo "Local PostgreSQL is ready: 127.0.0.1:5432/$DB_NAME (user $DB_USER)."
