#!/usr/bin/env bash
# OWASP ZAP active scan of the API from its OpenAPI description, signed in as an ordinary user.
#
#   API_URL=https://api.staging.example.com  TOKEN=<access token>  ops/zap-scan.sh
#   API_URL=http://host.docker.internal:3100 TOKEN=...             ops/zap-scan.sh     # local API from Docker Desktop
#
# Run it against a local or STAGING environment only. An active scan sends attack payloads and creates junk data.
# Before pointing it at anything that can send real email or SMS, switch those adapters to their console stubs
# (an unset SMTP_USER / SMTP_PASS does that), or the scan will mail whatever addresses it makes up.
#
# Reports are written to ./zap-report (zap.html, zap.json, zap.md). Exit code 0 means no failing alerts; warnings do
# not fail the run. Tokens last 15 minutes, so sign in right before starting.
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash on Windows must not rewrite the container paths

: "${API_URL:?set API_URL, for example https://api.staging.example.com}"
: "${TOKEN:?set TOKEN to an access token of a normal (non-admin) account}"
OUT="${OUT:-$PWD/zap-report}"
mkdir -p "$OUT"

# Adds "Authorization: Bearer <token>" to every request ZAP makes.
ZOPTS=(
  -config "replacer.full_list(0).description=auth"
  -config "replacer.full_list(0).enabled=true"
  -config "replacer.full_list(0).matchtype=REQ_HEADER"
  -config "replacer.full_list(0).matchstr=Authorization"
  -config "replacer.full_list(0).regex=false"
  -config "replacer.full_list(0).replacement=Bearer ${TOKEN}"
)

docker run --rm -v "$OUT:/zap/wrk:rw" zaproxy/zap-stable \
  zap-api-scan.py -t "${API_URL%/}/api/docs-json" -f openapi \
  -J zap.json -r zap.html -w zap.md -I -T 20 -z "${ZOPTS[*]}"
