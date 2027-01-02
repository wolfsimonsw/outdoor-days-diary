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

### Address for links in the browser (Adresse für Links im Browser)

**Open in Immich** opens the picture in Immich's own web app
(`<address>/photos/<id>`) – that is your **browser** going there, not the
app's server. So the link needs an address your browser can reach, with its
port. The app picks, in this order:

1. **Address for links in the browser** (optional field in the card), e.g.
   `http://192.168.1.20:2283` or `https://photos.example.org`;
2. Immich's own **External domain** (in Immich: *Administration → Settings →
   Server → External domain*), if you set one there;
3. the **Immich address** above.

Fill in the field when the Immich address only works for the app's server –
typically when both run in Docker: `http://immich-server:2283` (a container
name) or `http://localhost:2283` mean nothing to your phone's browser. The
card warns you when the links would go to such an address.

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
right there, **Open in Immich** jumps to it (see the link address above).

## Videos stutter?

Videos come through the app's server (your API key must never reach the
browser), streamed piece by piece as the player asks for them – seeking works,
nothing is kept in memory. Measured on a PC, this costs under 2 CPU seconds
per GB passed through and answers a seek in about a millisecond more than
Immich itself. A Raspberry Pi 4 is several times slower – roughly estimated a
few percent of one core for a 1080p video, 15–20 % for a 100 Mbit/s 4K
original. So stutter almost always comes from the **video file itself**:

- **Immich plays the original when it made no copy of its own.** With Immich's
  default transcode policy (*Only videos not in an accepted format*) a 4K or
  high-bitrate H.264 video from a phone or action cam is *not* converted – the
  browser gets the full 50–100 Mbit/s file. In Immich: *Administration →
  Settings → Video Transcoding Settings*:
  1. **Transcode policy:** *Videos higher than target resolution or not in an
     accepted format* (called `optimal` in Immich's config file).
  2. **Target resolution:** 1080p is a good middle (default 720p).
  3. Save, then run *Administration → Jobs → Transcode videos → Missing*.

  The other choices: *Don't transcode any videos*, *Videos higher than max
  bitrate or not in an accepted format* (also fine if you set a max bitrate),
  *All videos*.

  After that every video plays from Immich's smaller copy – in Immich's own
  app too. The exact wording can differ a little between Immich versions.
- **Immich on a Raspberry Pi** converts slowly (no hardware encoder Immich can
  use) – the job takes long, but it runs once per video.
- **The device playing it:** a browser on a Raspberry Pi can't decode 4K
  H.264 smoothly (the Pi 5 has no H.264 hardware decoder at all); the
  converted copy fixes that too.
- **The network:** a video travels Immich → app server → browser. On a Pi 3
  (network and USB share one bus) or over Wi-Fi, a 100 Mbit/s original can be
  more than the link carries; a converted copy is about 5–10 Mbit/s.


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
