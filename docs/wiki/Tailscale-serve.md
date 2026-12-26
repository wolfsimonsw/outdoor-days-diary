# HTTPS with Tailscale serve

The app has no HTTPS of its own, and it doesn't need it on a private
network. But phones only treat it as a real app over HTTPS:

- **Android** installs the web app (own icon, full screen, offline copy of
  your data) only from an HTTPS address. Over plain HTTP it adds a
  bookmark shortcut at most.
- **iPhone/iPad** add it to the home screen either way, but the offline
  copy needs HTTPS too.

If the server is on a [Tailscale](https://tailscale.com/) tailnet,
`tailscale serve` gives the app an HTTPS address with a real certificate,
reachable only from your tailnet's devices. Nothing is opened to the
internet.

## Once: switch on HTTPS for the tailnet

In the Tailscale admin console → **DNS**:

1. **MagicDNS** on (usually already is).
2. **HTTPS Certificates** → *Enable HTTPS*.

Your devices then have names like `nas.tail1234.ts.net`.

## On the server

On the machine that runs the app (the Docker host), with Tailscale
installed and logged in:

```sh
sudo tailscale serve --bg 3010
```

`3010` is the app's port on the host (`HOST_PORT`; `3000` when run from
source). `--bg` keeps it running in the background and after a reboot.
The first request may take a few seconds while Tailscale fetches the
certificate.

The app is now at `https://<host>.<tailnet>.ts.net/` – open it on any
device in the tailnet.

| | |
|---|---|
| show what is served | `tailscale serve status` |
| stop serving | `sudo tailscale serve --https=443 off` |
| another port | `sudo tailscale serve --bg 8080` |

**Only through HTTPS:** set `HOST_BIND=127.0.0.1` in the `.env` next to the
compose file (or the Portainer stack's environment) and redeploy. The
plain port then answers only on the server itself, which is all `tailscale
serve` needs. If you bound it to the Tailscale address (`HOST_BIND=100.x.y.z`)
instead, serve that: `sudo tailscale serve --bg http://100.x.y.z:3010`.

Don't use `tailscale funnel` for this: it would put the app on the public
internet, and the app has no rate limiting of its own.

## On the phone

Open `https://<host>.<tailnet>.ts.net/` with Tailscale connected on the phone,
log in, then:

- **Android (Chrome):** menu ⋮ → *Install app*, or **Install app**
  (*App installieren*) under **More** (*Mehr*).
- **iPhone/iPad (Safari):** Share → *Add to Home Screen* → *Add*.

<img src="images/phone-overview.webp" width="300" alt="The app on a phone">

The installed app opens full screen with the last data readable offline;
new entries need the connection. If the address changes (a new host name),
remove the icon and install it again from the new address.

## Other ways

Any reverse proxy you already run (Caddy, nginx, Traefik …) with a
certificate works the same way: point it at the app's port. See also
[Installation](Installation.md) and
[the deployment notes](../DEPLOYMENT.md#https-and-the-app-on-the-phones-home-screen).
