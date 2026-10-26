#!/usr/bin/env bash
# Backup and restore drill (SDD 10, NFR-REL). Takes a real backup, restores it into a scratch database and proves the
# copy is usable: same data, balanced ledger, append-only guards still in force. Prints how long each step took.
#
#   ops/backup-restore-drill.sh                      # uses the local docker compose Postgres
#   PG_CONTAINER= PGURL=postgresql://... ops/backup-restore-drill.sh   # uses pg_dump/psql on this machine
#
# It never touches the source database except to read it, and always drops the scratch database at the end.
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash on Windows must not rewrite the /tmp paths passed to docker

CONTAINER="${PG_CONTAINER-sinolink-africa-postgres-1}"
USER_="${PGUSER_NAME:-sinolink}"
SRC_DB="${SRC_DB:-sinolink}"
SCRATCH_DB="drill_restore_$(date +%s)"
DUMP="/tmp/drill-$SCRATCH_DB.dump"

if [ -n "$CONTAINER" ]; then
  psql_()   { docker exec -i "$CONTAINER" psql -U "$USER_" -v ON_ERROR_STOP=1 -tA "$@"; }
  dump_()   { docker exec "$CONTAINER" pg_dump -U "$USER_" -Fc -f "$DUMP" "$SRC_DB"; }
  restore_(){ docker exec "$CONTAINER" pg_restore -U "$USER_" --no-owner -d "$SCRATCH_DB" "$DUMP"; }
  cleanup_(){ docker exec "$CONTAINER" rm -f "$DUMP"; }
  size_()   { docker exec "$CONTAINER" sh -c "wc -c < $DUMP"; }
else
  : "${PGURL:?set PGURL (admin connection string without a database name) when PG_CONTAINER is empty}"
  psql_()   { psql "$PGURL/postgres" -v ON_ERROR_STOP=1 -tA "$@"; }
  dump_()   { pg_dump "$PGURL/$SRC_DB" -Fc -f "$DUMP"; }
  restore_(){ pg_restore --no-owner -d "$PGURL/$SCRATCH_DB" "$DUMP"; }
  cleanup_(){ rm -f "$DUMP"; }
  size_()   { wc -c < "$DUMP"; }
fi
q_src()     { psql_ -d "$SRC_DB" -c "$1"; }
q_scratch() { psql_ -d "$SCRATCH_DB" -c "$1"; }

now() { date +%s.%N; }
elapsed() { awk -v a="$1" -v b="$(now)" 'BEGIN{printf "%.1fs", b-a}'; }
fail=0
check() { if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1  (source=$2 restored=$3)"; fail=1; fi; }
trap 'psql_ -c "DROP DATABASE IF EXISTS \"$SCRATCH_DB\"" >/dev/null 2>&1 || true; cleanup_ >/dev/null 2>&1 || true' EXIT

echo "== 1. Backup of $SRC_DB"
t=$(now); dump_; echo "   dump written, $(size_) bytes, took $(elapsed "$t")"

echo "== 2. Restore into a scratch database"
psql_ -c "CREATE DATABASE \"$SCRATCH_DB\"" >/dev/null
t=$(now); restore_ 2>&1 | grep -v "^$" | head -5 || true; RESTORE_TIME=$(elapsed "$t"); echo "   restore took $RESTORE_TIME"

echo "== 3. Verify the copy"
for table in User Profile SourcingRequest Quotation QuotationVersion "Order" OrderStatusEvent Payment WebhookEvent LedgerEntry Payout Dispute Notification Review Message AuditLog AuditInbox _prisma_migrations; do
  check "row count: $table" "$(q_src "SELECT count(*) FROM \"$table\"")" "$(q_scratch "SELECT count(*) FROM \"$table\"")"
done
check "ledger balances (debits - credits = 0)" "0" "$(q_scratch "SELECT COALESCE(SUM(CASE WHEN side='DEBIT' THEN \"amountMinor\" ELSE -\"amountMinor\" END),0) FROM \"LedgerEntry\"")"
check "ledger totals identical to the source" \
  "$(q_src "SELECT COALESCE(SUM(\"amountMinor\"),0) FROM \"LedgerEntry\"")" "$(q_scratch "SELECT COALESCE(SUM(\"amountMinor\"),0) FROM \"LedgerEntry\"")"
check "audit chain head identical" \
  "$(q_src "SELECT COALESCE(hash,'none') FROM \"AuditLog\" ORDER BY seq DESC LIMIT 1")" "$(q_scratch "SELECT COALESCE(hash,'none') FROM \"AuditLog\" ORDER BY seq DESC LIMIT 1")"
check "append-only triggers present" \
  "$(q_src "SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE '%append_only%' OR tgname IN ('ledger_balanced','quotation_version_immutable')")" \
  "$(q_scratch "SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE '%append_only%' OR tgname IN ('ledger_balanced','quotation_version_immutable')")"

# The restored copy must still refuse tampering, not only hold the same rows.
if q_scratch "UPDATE \"LedgerEntry\" SET memo='tampered' WHERE ctid IN (SELECT ctid FROM \"LedgerEntry\" LIMIT 1)" >/dev/null 2>&1; then
  echo "FAIL  restored ledger accepted an UPDATE"; fail=1
else echo "PASS  restored ledger rejects UPDATE"; fi
if q_scratch "DELETE FROM \"AuditLog\" WHERE seq IN (SELECT seq FROM \"AuditLog\" LIMIT 1)" >/dev/null 2>&1; then
  echo "FAIL  restored audit log accepted a DELETE"; fail=1
else echo "PASS  restored audit log rejects DELETE"; fi

echo "== Result"
echo "   restore time: $RESTORE_TIME (this is the database part of the recovery time objective)"
[ "$fail" = 0 ] && echo "DRILL PASSED" || { echo "DRILL FAILED"; exit 1; }
