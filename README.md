# Curling Sheets Display

A full-screen, mobile-friendly curling sheet display that pulls the Simcoe Curling Club schedule from its public page and shows the current and next draw, times, and the day's games.

The page works around the fact that the club site does not send CORS headers by fetching the schedule through a same-origin or self-hosted proxy instead of the browser reading the club site directly.

## Files

| Path | Purpose |
| --- | --- |
| `sheets-display.html` | The display. Schedule parser, current/next draw, times column, caching, refresh, and paste/file fallback are inline. |
| `static/` | Supporting CSS/JS and the club logo. |
| `api/ccm-proxy.mjs` | Vercel serverless function that fetches the CCM page server-side and returns it with CORS permission. |
| `worker/ccm-proxy.js` | Optional Cloudflare Worker equivalent, if you ever need another host. |
| `test/vercel-proxy.test.mjs` | Local tests for the Vercel proxy behavior. |

## Quick start: Vercel

1. Push this repository to GitHub.
2. In Vercel, create a new project and import the repository.
3. Use the repository root as the Vercel Root Directory. The `api/` folder must be directly under that root, alongside `sheets-display.html`.
4. If Vercel asks for a framework preset, choose the plain/Other option or let it detect the static site plus `api/` function. There is no build step.
5. Deploy.
6. Open either `https://<your-project>.vercel.app/` or `https://<your-project>.vercel.app/sheets-display.html`. The root `index.html` redirects to the display.
7. The display is already configured to call `/api/ccm-proxy?url=` and nothing else. If it is not, edit this line near the CCM code in `sheets-display.html`:

```js
var CCM_PROXY_URL = '/api/ccm-proxy?url=';
```

That same-origin path means the browser request does not need CORS. If the display and the function end up on different domains, use the absolute Vercel URL instead:

```js
var CCM_PROXY_URL = 'https://<your-project>.vercel.app/api/ccm-proxy?url=';
```

The function also returns `Access-Control-Allow-Origin: *`, so a cross-origin setup still works.

### Test the function directly

Open this in a browser, replacing the project hostname:

```text
https://<your-project>.vercel.app/api/ccm-proxy?url=https%3A%2F%2Fsimcoecurlingclub.ca%2Findex.php%3Foption%3Dcom_curling%26view%3Dtss%26layout%3Dscreen%26tmpl%3Dcomponent_only
```

You should get the club page HTML. JSON errors mean:

- `{"error":"Host not allowed"}` — the target is not in `ALLOWED_HOSTS`.
- `{"error":"Missing url"}` / `Invalid url` — the URL or encoding is wrong.
- `{"error":"Upstream fetch failed"}` — the upstream fetch failed.
- `404` — wrong path, wrong Vercel root, or the function was not deployed.
- `405` — wrong HTTP method.

In the display, open DevTools → Network and confirm the first schedule request is `/api/ccm-proxy?url=...` and returns HTML. The display should load four games and the times column. Hard-reload or clear the page cache if it still shows an old schedule; the page caches today's schedule for up to five minutes.

## Cloudflare Worker alternative

The `worker/ccm-proxy.js` file is included as an alternative if you ever host outside Vercel.

1. Deploy it as a Cloudflare Worker.
2. Set `CCM_PROXY_URL` in `sheets-display.html` to the worker URL, including the query marker:

```js
var CCM_PROXY_URL = 'https://<worker-name>.<subdomain>.workers.dev/?url=';
```

The Worker allowlists `simcoecurlingclub.ca` and `www.simcoecurlingclub.ca` and is not an open proxy.

## Same-origin custom proxy

If you run a small server or serverless platform yourself, you can implement the same `/proxy?url=...` endpoint and set:

```js
var CCM_PROXY_URL = '/proxy?url=';
```

Then the browser request is same-origin and CORS does not apply. Keep an allowlist on the server so it is not an open proxy.

## Running locally

Serve the folder over HTTP rather than opening `sheets-display.html` as a `file://` URL:

```powershell
npx serve .
```

Then open `http://localhost:3000/sheets-display.html`. The display uses only the configured proxy and does not fall back to public CORS proxies. If the proxy is not running, use “Choose saved page” or paste the HTML, or deploy the Vercel function/another proxy you control.

## Tests

From this directory:

```powershell
node --test test/
```

The tests mock the upstream fetch and cover the allowed host, blocked host, preflight, missing URL, non-GET request, HTTPS-only enforcement, and upstream failure.

## Notes

- The schedule page is public. The proxy does not forward cookies.
- The display does not use public CORS proxies or analytics/tracking scripts. It calls only the configured `CCM_PROXY_URL`.
- All display settings (theme/dark mode, communications URL, side panel layout, CCM URL) are global constants at the top of `sheets-display.html` (`TRYO` and `CCM_DEFAULT_URL`), so every viewer on every device gets the same experience. The Customize panel is a temporary session preview only; to change the deployed experience, edit those constants and redeploy.
- The proxy allowlist is intentionally narrow. If you point it at another club, add that host to `ALLOWED_HOSTS` in `api/ccm-proxy.mjs` or `worker/ccm-proxy.js`.
- This repository contains no secrets. Keep `esphome/secrets.yaml` and similar local secret files out of any repo that contains them.
- Check your Vercel plan for commercial-use terms if this is a commercial deployment. Hobby is intended for non-commercial/personal use.
- The page refreshes every five minutes and caches today's schedule locally.
