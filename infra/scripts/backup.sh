#!/bin/sh
# Nightly PostgreSQL dump, run by the "backup" service. Keeps BACKUP_RETENTION_DAYS days.
# Copy /backups off the server (another site or encrypted cloud storage): a backup kept on the
# same machine does not survive a disk failure.
set -eu
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
HOUR="${BACKUP_HOUR:-2}"
while true; do
  if [ "$(date +%H)" -eq "$HOUR" ]; then
    FILE="/backups/wcs_rh_$(date +%Y%m%d_%H%M).dump"
    pg_dump --format=custom --file="$FILE.part" && mv "$FILE.part" "$FILE" && echo "backup ok: $FILE"
    find /backups -name 'wcs_rh_*.dump' -mtime "+$RETENTION" -delete
    sleep 3600
  fi
  sleep 300
done
