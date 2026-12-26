# Garmin Connect sync

The app can fetch your new Garmin activities on its own, with their original
FIT files, names and descriptions.

## Setting it up

1. In Garmin Connect: **Settings → Personal API Token**. Create a key. It is
   read-only and covers only your own data. Choose how long it is valid (30
   days to a year).
2. In the app: **More → Garmin Connect**. Paste the key and choose from which
   date activities should be fetched. Indoor sessions can be left out.
3. **Sync now** (*Jetzt synchronisieren*) runs it at once. After that it runs every few hours
   (`GARMIN_SYNC_HOURS`, default 6).

![More: the Import, Garmin Connect, Gear and Tour log cards](images/more.webp)

## What it does

- Each Garmin activity is looked at only once and never downloaded twice.
- New activities join the day of their date. They are not added when the same
  recording is already there, e.g. from Strava or a file import.
- They get your default gear (see [Gear tracker](Gear-tracker.md)) and,
  where empty, a place and summit from the track.
- The card shows the last run and what it brought.

## When it stops

When the key expires, or you delete it in Garmin Connect, the card says Garmin
refused the key: enter a new one. **Disconnect** (*Trennen*) removes the key from the app. The
server needs outgoing HTTPS to `personal.connectapi.garmin.com`.
