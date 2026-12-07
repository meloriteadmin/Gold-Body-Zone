#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
DB_USER="${LOCAL_DB_USER:-$(id -un)}"
DB_NAME="${LOCAL_DB_NAME:-gold_body_zone}"
ENV_FILE="$HERE/.env"

if [ ! -f "$ENV_FILE" ]; then
  AUTH_SECRET="$(openssl rand -hex 32)"
  AADHAAR_KEY="$(openssl rand -hex 32)"
  cat > "$ENV_FILE" <<EOF
NODE_ENV=development
PORT=5001
CORS_ORIGIN=http://localhost:5173
PUBLIC_APP_URL=http://localhost:5173
PUBLIC_API_URL=http://localhost:5001
DATABASE_URL=postgresql://${DB_USER}@127.0.0.1:5432/${DB_NAME}?schema=public
DIRECT_URL=postgresql://${DB_USER}@127.0.0.1:5432/${DB_NAME}?schema=public
AUTH_SECRET=${AUTH_SECRET}
AADHAAR_ENCRYPTION_KEY=${AADHAAR_KEY}
UPLOAD_DIRECTORY=.local/uploads
EOF
  chmod 600 "$ENV_FILE"
  echo "Created backend/.env with local database settings and generated secrets."
fi

cd "$HERE"
npm run db:local:start
npm run prisma:generate
npm run prisma:deploy
npm run prisma:seed
echo "Local database setup complete. Provision an admin with: npm run admin:provision -- --email you@example.com --password 'Use-A-Strong-Password' --name 'Your Name'"
