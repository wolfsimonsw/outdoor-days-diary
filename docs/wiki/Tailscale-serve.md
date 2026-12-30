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
internet. There are two ways:

- **On the machine's name** (`https://nas.tail1234.ts.net/`): one command,
  nothing else to set up. See [On the server](#on-the-server).
- **As a Tailscale Service** (`https://outdoor.tail1234.ts.net/`): the app
  gets a name of its own, on a tagged host. The address stays the same if
  the app moves to another machine, and several apps on one host can each
  have port 443. See [As a Tailscale Service](#as-a-tailscale-service).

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
| another HTTPS port | `sudo tailscale serve --bg --https=8443 3010` |

**Only through HTTPS:** set `HOST_BIND=127.0.0.1` in the `.env` next to the
compose file (or the Portainer stack's environment) and redeploy. The
plain port then answers only on the server itself, which is all `tailscale
serve` needs. If you bound it to the Tailscale address (`HOST_BIND=100.x.y.z`)
instead, serve that: `sudo tailscale serve --bg http://100.x.y.z:3010`.

**Another app already on 443?** If the same host serves another app over
`tailscale serve`, give this one another HTTPS port as in the last line of
the table. It is then at `https://<host>.<tailnet>.ts.net:8443/`. A
[Tailscale Service](#as-a-tailscale-service) per app avoids the port
numbers.

## As a Tailscale Service

[Tailscale Services](https://tailscale.com/kb/1552/tailscale-services)
give the app its own name in the tailnet, e.g.
`https://outdoor.<tailnet>.ts.net/`, with its own Tailscale address. The
machine that runs it is just a *service host*:

- the address doesn't change when you move the app to another machine, so
  the app installed on the phones keeps working;
- every app on the host can have its own service on port 443 – no `:8443`;
- who may open it can be set per service in the access policy.

What it needs:

- **Tailscale 1.86 or newer** on the host;
- **a tagged host:** a service host must have a tag-based identity, not a
  user's. Tagging a machine replaces its owner – rules that allowed *you*
  onto it (Tailscale SSH, for instance) then have to allow the tag;
- **admin rights** in the tailnet (Owner, Admin, Network admin or IT admin);
- MagicDNS and HTTPS certificates switched on, as [above](#once-switch-on-https-for-the-tailnet).

The examples use the service name `outdoor` and the tag `tag:outdoor`; any
names work (a host serving several apps might share one `tag:server`).

### 1. The access policy

Admin console → **Access controls**. Declare the tag, let hosts with it
offer the service without asking each time, and – if your policy doesn't
allow everything anyway – let your tailnet's members open it:

```jsonc
{
  "tagOwners": {
    "tag:outdoor": ["autogroup:admin"]
  },
  "autoApprovers": {
    "services": {
      "svc:outdoor": ["tag:outdoor"]
    }
  },
  "grants": [
    // … your other grants …
    { "src": ["autogroup:member"], "dst": ["svc:outdoor"], "ip": ["443"] }
  ]
}
```

Without the `autoApprovers` entry it works too; you then approve the host
by hand in step 4.

### 2. Define the service

Admin console → **Services** → **Advertise** → **Define a Service**:

- **Name:** `outdoor` (becomes `svc:outdoor` and `outdoor.<tailnet>.ts.net`)
- **Port:** `tcp:443`
- **Add service**

### 3. Tag the server

Admin console → **Machines** → the Docker host → **⋯** → **Edit ACL tags**
→ add `tag:outdoor`. Or on the host itself:

```sh
sudo tailscale up --advertise-tags=tag:outdoor
```

(`tailscale up` expects all non-default settings you used before again –
the admin console is the simpler way.)

### 4. Serve the app as the service

On the Docker host:

```sh
sudo tailscale serve --service=svc:outdoor --https=443 127.0.0.1:3010
```

`3010` is the app's port on the host (`HOST_PORT`). With `--service` it runs
in the background by itself and comes back after a reboot. Without an
auto-approval it answers *"approval from an admin is required"*: admin
console → **Services** → `outdoor` → **Service hosts** → **Approve**.

The app is now at `https://outdoor.<tailnet>.ts.net/` from every device the
policy lets in. `HOST_BIND=127.0.0.1` (see [above](#on-the-server)) works
here too.

| | |
|---|---|
| show the configuration | `tailscale serve get-config --all` |
| the services a device can reach | `tailscale service list` |
| stop serving (first drain, then remove) | `sudo tailscale serve drain svc:outdoor`<br>`sudo tailscale serve clear svc:outdoor` |

To get rid of the service altogether, delete it under **Services** in the
admin console as well.

**Linux clients on Tailscale 1.93 or older** reach services only with
`sudo tailscale set --accept-routes`; newer clients, phones included, need
nothing.

**Switching from the machine's name:** the installed phone app is tied to
its address – remove the icon and install it again from
`https://outdoor.<tailnet>.ts.net/`. Turn the old address off with
`sudo tailscale serve --https=443 off`.

## Not on the internet

Don't use `tailscale funnel` for this: it would put the app on the public
internet, and the app has no rate limiting of its own. (Funnel works on the
machine's name only, not for a Tailscale Service.)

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
