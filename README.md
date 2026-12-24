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

## Global settings

Every viewer sees the same settings. Changing a toggle or field in **⚙ Customize** only previews it on that screen. Nothing changes for anyone else until an admin enters the password and clicks **Save for everyone**. Other open displays pick up saved changes within about a minute, and reloads always use the saved global settings.

The server defaults live near the top of `sheets-display.html` (`DEFAULT_TRYO` and `CCM_DEFAULT_URL`). These are used until a global configuration is saved, or whenever the storage endpoint is unavailable.

| Setting | Key | Default | What it controls |
| --- | --- | --- | --- |
| Dark mode | `dark` | `true` | Dark screen for signage / mobile. |
| Holiday theme | `theme` | `"snow"` | Seasonal theme (`snow`, `thanksgiving`, `halloween`, `remembrance`, `valentine`, `stpatricks`, `easter`, or empty). |
| Club communications | `ad` | `true` | Show the side communications panel beside the sheets. |
| Communications URL | `adUrl` | Simcoe club article URL | Page or image shown in the side panel. |
| Communications side | `sidePos` | `"left"` | `left` or `right`. |
| Communications width | `sideW` | `33` | Percent of screen width (`25`, `33`, or `50` from the UI). |
| Fit to panel | `adFit` | `true` | Fit the side content to the panel instead of cropping. |
| Communications zoom | `adZoom` | `1.5` | Scale factor for the side page (`0.3` to `5`). |
| Time and draw location | `place` | `"top"` | `top` bar or `box` in the middle. |
| Sheet count | `sheets` | `null` | `null` means auto (from CCM); or `1`–`8` for preview/source data. |
| Sheet labels | `letters` | `"0"` | `"0"` numbers or `"1"` letters. |
| Game times | `times` | `true` | Show the times column. |
| Times position | `timesSide` | `"left"` | `left` or `right`. |
| House amount | `hs` | `50` | How much of each house is shown (`50`, `75`, `100`). |
| House colors | `houses` | `false` | Show the colored house graphics. |
| Sheet logos | `logos` | `false` | Show sheet logos when available. |
| Characters | `pop` | `true` | Seasonal characters peeking out. |
| Ticker | `msg` | `false` | Scrolling safety ticker. |
| Next-draw preview | `next` | `false` | Preview mode toggle for the next draw. |
| CCM screen URL | `ccmUrl` | Simcoe `component_only` screen URL | Schedule source loaded through `/api/ccm-proxy`. |

### Enable saving (one-time Vercel setup)

Saving uses `api/site-config.mjs`. No database is required. The admin password is only an environment variable (`SITE_CONFIG_PASSWORD`); shared storage is needed only so the saved settings JSON is the same for every viewer. Pick one backend:

**Simplest — GitHub repository file (no database, commits `site-config.json`):**

1. Create a fine-grained GitHub token with **Contents: Read and write** access to this repository.
2. Add Vercel environment variables:
   - `SITE_CONFIG_PASSWORD` — admin password (not stored in the repo or database).
   - `GITHUB_TOKEN` — the fine-grained token.
   - Optional: `GITHUB_REPO` (default `jaydenrussell/curling-sheets-display`), `GITHUB_BRANCH` (default `main`), `GITHUB_CONFIG_PATH` (default `site-config.json`).
3. Redeploy. Each save commits the JSON config to the repo and triggers a Vercel deploy; reads use the GitHub API so viewers see the new config right away.

**Optional — Vercel KV / Upstash Redis (use this only if you'd rather store settings in a hosted key-value store instead of GitHub):**

1. In the Vercel project, open **Storage** and create/connect an Upstash Redis (KV) database to the project.
2. Add an environment variable `SITE_CONFIG_PASSWORD` with a password only admins know.
3. Redeploy. The endpoint uses `KV_REST_API_URL` + `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`) automatically.

For local testing, set `SITE_CONFIG_PASSWORD` and `SITE_CONFIG_LOCAL_FILE=.data/site-config.json` (not used on Vercel). Without a password/backend configured, Customize still previews locally, but Save reports that global saving is not set up.

## Tests

From this directory:

```powershell
node --test test/
```

The proxy tests mock the upstream fetch and cover the allowed host, blocked host, preflight, missing URL, non-GET request, HTTPS-only enforcement, and upstream failure. `test/site-config.test.mjs` covers global config save/load, password and rate-limit checks, validation, and disabled-saving behavior.

## Notes

- The schedule page is public. The proxy does not forward cookies.
- The display does not use public CORS proxies or analytics/tracking scripts. It calls only the configured `CCM_PROXY_URL`.
- Display settings are global: admins configure them in Customize and click **Save for everyone**; the settings are stored through `/api/site-config` and fetched by every device. Toggles that are not saved are only a temporary on-screen preview. `DEFAULT_TRYO` and `CCM_DEFAULT_URL` in `sheets-display.html` remain the fallback defaults.
- The proxy allowlist is intentionally narrow. If you point it at another club, add that host to `ALLOWED_HOSTS` in `api/ccm-proxy.mjs` or `worker/ccm-proxy.js`.
- This repository contains no secrets. Keep `esphome/secrets.yaml` and similar local secret files out of any repo that contains them.
- Check your Vercel plan for commercial-use terms if this is a commercial deployment. Hobby is intended for non-commercial/personal use.
- The page refreshes every five minutes and caches today's schedule locally.
