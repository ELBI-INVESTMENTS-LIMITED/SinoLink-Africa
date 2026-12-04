#!/bin/sh
# For hosts that have no separate migration step (Render's free plan): apply pending migrations, then start the API.
# `migrate deploy` only applies what is missing, so running it on every start is safe.
set -e
node_modules/.bin/prisma migrate deploy

# Hosts with no shell (Render's free plan) cannot run the seed by hand. While SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD
# are set, create the first administrator here. It does nothing if the account already exists, and a problem with it
# never stops the API from starting. Remove both variables once you have signed in.
echo "seed-admin: email set=$([ -n "$SEED_ADMIN_EMAIL" ] && echo yes || echo no), password length=${#SEED_ADMIN_PASSWORD}"
if [ -n "$SEED_ADMIN_EMAIL" ] && [ -n "$SEED_ADMIN_PASSWORD" ]; then
  node dist/seed-admin.js || echo "Could not create the administrator; the API is starting anyway."
fi

exec node dist/main.js
