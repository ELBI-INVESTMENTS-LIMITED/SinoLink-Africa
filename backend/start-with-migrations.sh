#!/bin/sh
# For hosts that have no separate migration step (Render's free plan): apply pending migrations, then start the API.
# `migrate deploy` only applies what is missing, so running it on every start is safe.
set -e
node_modules/.bin/prisma migrate deploy
exec node dist/main.js
