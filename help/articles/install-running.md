---
id: install-running
title: Running your installation
summary: Status, the doctor, backups and restoring them, updates, optional parts, logs, and stopping and starting: the deepdive command day to day.
area: install
industries: all
keywords: deepdive command, status, doctor, backup, restore, update, upgrade, logs, stop, start, restart, optional parts, ai, language model, photogrammetry, setup code, troubleshooting, rollback, go back, previous version, undo update, disk space, data conversion, skip versions, deepdive is updating, couldn't finish updating
public: true
order: 30
---
## What this is for
The `deepdive` command in deepdive's folder runs the installation after it is installed ([Installing deepdive on a Linux server](help:install-linux)). Run it on the server, in deepdive's folder (on Windows, in WSL).

## What you can do
- **See what runs:** `./deepdive status` lists each part and its state, and the address.
- **Find what's wrong:** `./deepdive doctor` checks the machine (Docker, memory, disk, the GPU) and the installation: every part running, the app, sign-in and the API answering, sign-in's set-up done, which mail server is in use, and how full the disk is. It ends with **Nothing to fix**, or the lines marked ✗ with what to do. The Operator page's [installation check](help:operator-installation) checks the services and email from inside.
- **Back up:** `./deepdive backup` saves the database, sign-in's accounts, the stored files, the certificates and the settings (`deploy/.env`, with its secrets) into one encrypted file in `backups/deepdive-<date>/`, with a checksum of each part, or into a folder you name: `./deepdive backup /mnt/backups/today`. deepdive pauses for the minute it takes, so the backup is consistent (`./deepdive backup --live` doesn't pause it); a failed step stops the backup and says which. It is encrypted with the backups' own key, `deploy/backup.key`, made at the first backup: **keep a copy of that key somewhere else** (a password manager, a safe), because no backup can be restored without it. Copy the backups off the server too. Backups in the default folder older than 30 days are removed (`BACKUP_KEEP_DAYS`).
- **Restore a backup:** `./deepdive restore backups/deepdive-<date>` (add the key file's path when it isn't `deploy/backup.key`: `./deepdive restore <folder> <key>`) checks the backup whole first (its key, each part's checksum, both databases), keeps the installation as it is now in `backups/before-restore-<date>` (so a restore can be undone), then replaces this installation's data, accounts, files and settings with the backup's (type `restore` to confirm). Use it on a new server too: install deepdive's files there, then restore instead of installing.
- **Update:** `./deepdive update` gets the newest version and checks it before changing anything; says what it will convert in your data, if anything; checks there is enough disk; takes a backup; keeps the current version's files; then puts the new version in place and restarts. Installed with the one-line installer, it downloads from `get.oceansai.tech`, or GitHub's release if that doesn't answer; from a copy of the source, it gets the newest files (a git copy without local changes) and rebuilds. People signed in see the new version when they reload. You can update from any older version straight to the newest: the data conversions of every version in between run in order. Only the newest version gets fixes, so keep up with updates. When a new version changes how data is stored, it converts the existing data when it starts: for those minutes nobody can use the app, which says **deepdive is updating** with the step it's on and carries on by itself, so update at a quiet time. A long conversion that is stopped (a restart, a power cut) carries on where it stopped at the next start. If one stops with an error, the app says **deepdive couldn't finish updating**: `./deepdive logs api` says why; fix it (often disk space) and `./deepdive restart` to try again, or go back with `./deepdive rollback` and tell your support contact. If an older version is started on data a newer one has already converted, it refuses to start and says which version to run again, or to restore the backup taken before that update; it never changes the data.
- **Go back after an update:** `./deepdive rollback` puts back the version before the last update and the data as the backup taken before it had it. Anything saved since that backup is lost: it says so and asks you to type `rollback` first.
- **Optional parts:** `./deepdive parts` says which run; `./deepdive parts ai,llm,photogrammetry` (or `none`) changes them. AI is the detector and trainer, llm is the language model, and photogrammetry makes 3D models from photos.
- **Read a part's log:** `./deepdive logs api` (or `web`, `keycloak`, `jobs`, `thermal` …).
- **Stop, start, restart:** `./deepdive stop`, `./deepdive start`, `./deepdive restart`. `restart` makes the containers again from `deploy/.env`, so a setting you changed there applies. Data stays.
- **The setup code again:** `./deepdive setup-code` prints the address of the first run and its code.

## Good to know
- Back up on a schedule, for example nightly with cron: `0 2 * * * cd /opt/deepdive && ./deepdive backup >> backups/backup.log 2>&1`.
- A backup is taken while deepdive runs. A file uploaded during the backup may be missing from it, but the backup is never broken.
- The settings file and its secrets go with the data: a database restored without its `deploy/.env` can't read the keys sealed in it (such as the mail server's password and AI engines' keys).
- The doctor's **Not running** names the part; `./deepdive logs <part>` says why, and `./deepdive start` starts it again.

## Related
- [Installing deepdive on a Linux server](help:install-linux)
- [Running the installation](help:operator-installation)
- [Email](help:operator-email)
