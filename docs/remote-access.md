# Opening Anima Studio from a phone and over the internet

[Русский](remote-access.ru.md)

## Safety first

Neither ComfyUI nor the studio has a **login**. Whoever opens the page can start runs, see and
delete your pictures, and through installed nodes reach files on the computer. Treat access to
the port of ComfyUI as access to the computer.

| Where you come from | What to use |
| --- | --- |
| The same Wi-Fi at home | `--listen` |
| Anywhere, only you | Tailscale |
| A domain of your own | a reverse proxy with a password, or Cloudflare Access |

**Do not forward port 8188 on your router** and do not expose it to the internet as it is.

## 1. From a phone on the home network

### Start ComfyUI with `--listen`

Without it ComfyUI answers only the computer itself.

- **Windows portable:** open `run_nvidia_gpu.bat` in a text editor and add `--listen` to the end
  of the line with `main.py`.
- **By hand:** `python main.py --listen`
- **ComfyUI Desktop:** in the settings find the server configuration (Server Config, the Network
  section), set the listen address to `0.0.0.0` and restart the app. The wording may differ
  between versions.

### Find the address of the computer

On Windows run `ipconfig` and look for "IPv4 Address" of your network, such as `192.168.0.100`.
On Linux and macOS use `ip addr` or `ifconfig`.

### Open it on the phone

```
http://192.168.0.100:8188/anima-studio
```

Take the port ComfyUI prints when it starts: in Desktop it may not be 8188. The page is handy to
add to the home screen of the phone.

### If it does not open

- The phone has to be on the same network (not a guest one, not mobile data).
- Turn off a VPN on the phone while you check.
- Allow the port in the Windows firewall. In PowerShell **as administrator**:

  ```powershell
  New-NetFirewallRule -DisplayName "ComfyUI" -Direction Inbound -Protocol TCP -LocalPort 8188 -Action Allow -Profile Private
  ```

  The rule applies only to networks marked as private.

## 2. From anywhere: Tailscale (recommended)

[Tailscale](https://tailscale.com) joins your devices into a private network. Nothing is opened
to the outside; only devices of your account see the computer.

1. Install Tailscale on the computer and the phone and sign in to the same account.
2. Pick one of the two ways.

**With HTTPS, without `--listen`** — ComfyUI stays closed to the home network:

```
tailscale serve --bg 8188
```

It prints an address like `https://computer-name.your-net.ts.net`. Open it on the phone and add
`/anima-studio`. The first time Tailscale may ask you to enable HTTPS certificates; follow the
link it shows. To turn it off: `tailscale serve --https=443 off`. See the
[Serve documentation](https://tailscale.com/docs/reference/tailscale-cli/serve).

**By address** — start ComfyUI with `--listen` and open
`http://<Tailscale address of the computer>:8188/anima-studio` (the `100.x.y.z` address is shown
in the Tailscale app).

Do not mix it up with `tailscale funnel`: that publishes the page to the whole internet, and
there is no password.

## 3. A domain of your own: a proxy with a password

For when Tailscale cannot be installed on the device. ComfyUI runs **without** `--listen`, only
the proxy faces outward, and it asks for a password.

An example with [Caddy](https://caddyserver.com), which gets an HTTPS certificate by itself. The
domain has to point to your address, and ports 80 and 443 of the router go to the computer with
Caddy.

```
caddy hash-password
```

Type a password, take the hash it prints and put it into a file named `Caddyfile`:

```
comfy.example.com {
    basic_auth {
        your-name THE_HASH
    }
    reverse_proxy 127.0.0.1:8188
}
```

Run `caddy run` in the folder of the file. The directive is `basic_auth` from Caddy 2.8 on
(`basicauth` before). Make the password long: it can be guessed at. Some phone browsers do not
send such a password with a web socket; the page then opens but the progress does not move. Use
Tailscale or the way below.

### Without open ports: Cloudflare Tunnel + Access

With a domain on Cloudflare: make a tunnel to `http://127.0.0.1:8188` and, **without fail**, an
[Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)
application whose policy lets in only your e-mail. A tunnel without Access is open to everyone.

A temporary `trycloudflare.com` address without e-mail protection is open to anyone who has the
link as well.

## Needed for a domain of your own: `ANIMA_STUDIO_HOSTS`

The studio answers to an IP address, `localhost`, and `.local` and `.ts.net` names. For a domain
of your own it returns **403** until you allow it. Several names are separated by commas.

On Windows:

```
setx ANIMA_STUDIO_HOSTS comfy.example.com
```

then restart ComfyUI, together with the window or app that starts it. On Linux and macOS:

```
ANIMA_STUDIO_HOSTS=comfy.example.com python main.py
```

The reason: otherwise another site could point its own name at your computer and reach the
studio from your own browser.
