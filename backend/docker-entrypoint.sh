#!/bin/sh
set -e
# Started as root only to make sure the data volume belongs to `node`, then
# drop privileges for the server process. The same goes for the backup
# folder (BACKUP_DIR), which may be a freshly created host folder — unless
# BACKUP_SKIP_CHOWN=true: exFAT/FAT/NTFS can't change owners (chown fails
# and, with set -e, would stop the container), so there the host mount itself
# must let uid 1000 (`node`) write, e.g. uid=1000,gid=1000 in fstab.
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  chown -R node:node "$DATA_DIR"
  if [ -n "${BACKUP_DIR:-}" ]; then
    mkdir -p "$BACKUP_DIR"
    case "${BACKUP_SKIP_CHOWN:-}" in
      true|TRUE|True|1|yes) ;;
      *) chown -R node:node "$BACKUP_DIR" ;;
    esac
  fi
  exec su-exec node "$@"
fi
exec "$@"
