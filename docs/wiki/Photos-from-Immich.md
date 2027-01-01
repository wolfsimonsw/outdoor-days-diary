# Photos from Immich

If you run [Immich](https://immich.app) for your photos, the day view shows the
pictures and videos you took during an activity – right under it, without
copying anything.

![Photos from Immich under an activity](images/phone-immich.webp)

## Set it up

**More → Immich** (a fold-out card under *Bring in data*). Each account has its
own connection:

1. In Immich: **Account settings → API keys → New API key**. It needs the
   permissions **asset.read** (search) and **asset.view** (thumbnails and
   videos) – or simply "all".
2. In the app: the Immich address and the key, then **Save**. The key is stored
   on your server and never shown again (only its last four characters).

The address can be plain **http://** – the app's server talks to Immich itself,
so inside your home network or your tailnet that's fine:
`http://192.168.1.20:2283`, `http://immich:2283` (Tailscale MagicDNS) or
`https://immich.your-tailnet.ts.net`. Without `http://` the app adds it.

## What shows up

- **Activities with a start and end** (typed in, or from a track): photos taken
  between 15 minutes before the start and 15 minutes after the end, **and**
  within the radius (default 5 km, set it in the card) of the activity's pin or
  track. Pictures without a position – action cams, some cameras – count
  too, by time alone.
- **Days without times** (e.g. a ski day with no track): photos of the whole
  day, taken within the radius of the place – here a photo needs a position.
- Entries with only a month (older logs) get no photos.

Tap a picture for the full-screen view: swipe or use the arrows, videos play
right there, **Open in Immich** jumps to it.

## When Immich is offline

Immich (or the machine it runs on) may be switched off – the app doesn't mind:

- photos you looked at before still show, marked **offline – last loaded …**
  (kept for up to two weeks);
- otherwise a quiet line says Immich can't be reached right now – no error
  pop-ups, and the rest of the day view works as always;
- after a failed try the app leaves Immich alone for a minute instead of
  waiting on it with every page;
- the card's head under More shows **offline – last contact …**;
- you can save the address and key while Immich is down (**Save anyway**):
  it connects as soon as Immich is back. A wrong key on a running Immich is
  still refused.

Self-signed certificates (https without a proper certificate) aren't
supported; use http inside your network or tailnet, or Tailscale's own
https certificate.
