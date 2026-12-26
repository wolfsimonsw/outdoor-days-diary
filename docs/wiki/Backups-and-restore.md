# Backups and restore

## Built-in backups

Under **More → Admin → Backups** (admins only):
- **Switch backups on.** They are off until an admin does. Then one runs every
  night at `BACKUP_TIME` (default 03:30).
- **Back up now** (*Jetzt sichern*) makes one immediately.
- **Download backup** (*Backup herunterladen*) makes one and downloads it straight to your browser.
  Nothing is stored on the server, so this works even without a backup folder.

![Admin: accounts and backups](images/admin-backups.webp)

A backup is one `.tar` with a consistent snapshot of the database and all
original track files. Archives older than `BACKUP_KEEP_DAYS` (default 14) are
deleted, but the newest always stays. For protection against a dead disk,
put the backups on another drive with `BACKUP_HOST_DIR`, e.g. a USB drive.

## Restore

**On a fresh install (easiest):** start with an empty data folder, open the
app and choose **Restore backup** instead of creating an account. Pick the
`.tar`. Then sign in with an account from the backup. This only works while no
account exists, so it can never overwrite data.

**Into an existing installation:** stop the container, unpack the archive
into the data folder, and start it again. The commands are in
[DEPLOYMENT.md](../DEPLOYMENT.md#restore).

## Your data

**More → Your data** offers a CSV export (one row per activity, for Excel) and
a full JSON export with tracks. They are good for keeping or analysing your
data, but they are not a restore format.
