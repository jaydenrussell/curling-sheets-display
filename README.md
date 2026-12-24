# Curling Sheets Display

A full-screen, mobile-friendly curling sheet display that pulls the Simcoe Curling Club schedule from its public page and shows the current and next draw, times, and the day's games.

The display is a plain static HTML page with no build step or framework. It can be hosted on any static or flat website: GitHub Pages, Netlify, Cloudflare Pages, S3, nginx, cPanel, Vercel, or a plain folder behind any web server.

## Files

| Path | Purpose |
| --- | --- |
| `sheets-display.html` | The display. Schedule parser, current/next draw, times column, layout, settings, caching, and refresh are inline. |
| `index.html` | Optional redirect to `sheets-display.html`. |
| `static/` | Supporting CSS/JS, fonts, and brand assets used by the display. |
| `site-config.json` | Optional shared settings file beside the page. Edit it directly on a flat static host. |
| `api/ccm-proxy.mjs` | Optional Fetch API handler that fetches the public CCM page server-side with CORS. Works as a Vercel function or in any runtime that calls `default.fetch(request)`. |
| `api/site-config.mjs` | Optional read-only Fetch API handler for reading shared defaults. Also works as a Vercel function or in any Fetch-compatible runtime. |
| `worker/ccm-proxy.js` | Optional Cloudflare Worker version of the schedule proxy. |
| `test/` | Local tests for the proxy and settings handlers. |

## Hosting on any static or flat site

Copy these files into any folder served over HTTP:

- `sheets-display.html`
- `static/`
- `index.html` (optional)
- `site-config.json` (optional; defaults are built into the HTML if it is missing)

No build step is required. The deployment references are relative by default, so the display works at a domain root or in any subfolder.

Two server-side capabilities are optional:

1. **Schedule fetching:** The club site does not send CORS headers, so browsers cannot usually read it directly. Point `CCM_PROXY_URL` at a proxy you control (for example the included Cloudflare Worker or a serverless function). Without one, the page still loads and you can use **Choose saved page** or paste the schedule HTML.
2. **Shared defaults:** There is no page save. Edit `site-config.json` beside the page, set `SITE_DEFAULTS` on a serverless host, or bake the built-in defaults into `sheets-display.html`. The page reads shared defaults and applies them; it never writes them. Every visitor can still customize and save settings for their own browser without a server.

### Deployment URLs

These constants near the top of the main script in `sheets-display.html` control where the optional helpers live:

```js
var CCM_PROXY_URL = 'api/ccm-proxy?url=';
var SITE_CONFIG_URL = 'api/site-config';
var SITE_CONFIG_STATIC_URL = 'site-config.json';
```

| Constant | Default | Notes |
| --- | --- | --- |
| `CCM_PROXY_URL` | `api/ccm-proxy?url=` | Relative to the page, so it resolves next to the HTML. Use an absolute URL if your proxy is on another host. Leave empty to skip proxying. |
| `SITE_CONFIG_URL` | `api/site-config` | Read-only GET endpoint for shared defaults. Use an absolute URL when the endpoint is on another host; CORS is allowed. There is no POST/save. |
| `SITE_CONFIG_STATIC_URL` | `site-config.json` | Shared JSON file read when the API has no saved config or does not exist. |

When the HTML and helper are on different domains, use absolute URLs, for example:

```js
var CCM_PROXY_URL = 'https://<worker-name>.<subdomain>.workers.dev/?url=';
var SITE_CONFIG_URL = 'https://<your-project>.vercel.app/api/site-config';
```

The schedule proxy and settings endpoints both return `Access-Control-Allow-Origin: *`, so cross-origin use works. Keep the HTML on HTTPS and the helper on HTTPS.

## Deploying on Vercel (or any Fetch API host)

The repository is ready to import into Vercel as-is:

1. Push the repository to GitHub and import it in Vercel.
2. Use the repository root as the Root Directory with no build command. `api/` and `sheets-display.html` must stay beside each other.
3. Deploy. Open `https://<your-project>.vercel.app/` (redirects to `sheets-display.html`) or `https://<your-project>.vercel.app/sheets-display.html`.

The default relative URLs above point at `api/ccm-proxy` and `api/site-config` on the same host. For another platform, mount or adapt the files in `api/` to your runtime's Fetch handler. They use only standard `Request`/`Response`/`fetch` APIs and `node:fs/promises` for read-only file storage.

### Test the CCM proxy directly

Open this in a browser, replacing the hostname if needed:

```text
https://<your-project>.vercel.app/api/ccm-proxy?url=https%3A%2F%2Fsimcoecurlingclub.ca%2Findex.php%3Foption%3Dcom_curling%26view%3Dtss%26layout%3Dscreen%26tmpl%3Dcomponent_only
```

You should get the club page HTML. JSON errors mean:

- `{"error":"Host not allowed"}` — the target is not in `ALLOWED_HOSTS`.
- `{"error":"Missing url"}` / `Invalid url` — the URL or encoding is wrong.
- `{"error":"Upstream fetch failed"}` — the upstream fetch failed.
- `404` — wrong path or the handler was not deployed.
- `405` — wrong HTTP method.

In DevTools → Network, confirm the schedule request goes to your `CCM_PROXY_URL` and returns HTML. Hard-reload or clear the page cache if an old schedule is shown; today's schedule is cached for up to five minutes.

## Global defaults vs. personal settings

Shared defaults are the starting layout for every viewer. Each visitor can also personalize the display for their own browser without changing what anyone else sees:

- **Global/shared defaults** come from `site-config.json` beside the page, a read-only settings endpoint (`SITE_CONFIG_URL`, such as `api/site-config.mjs`), `SITE_DEFAULTS` on the server, or `HTML_DEFAULTS_TRYO` / `HTML_DEFAULTS_CCM_URL` baked into `sheets-display.html`.
- **Personal settings** are previewed in **⚙ Customize** and saved per browser with **Save my settings** (stored in `localStorage`). They override the shared defaults only on that browser. **Discard** reverts unsaved previews, and **Reset to shared defaults** clears the browser's saved settings.
- With no saved personal settings, a browser always shows only the shared defaults (or the built-in starter layout while no shared defaults exist).
- **URLs are global-only.** The schedule/communications URL (`ccmUrl`) and the communications panel URL (`adUrl`) are never part of a browser's personal settings and are not editable in Customize. They are set in `site-config.json`, `SITE_DEFAULTS`, the HTML defaults, or the starter constants. A personal save therefore stores layout choices only.

Note: `site-config.json` is a static file, so most static hosts serve it publicly. If the schedule/communications URLs must not be public, keep the JSON outside the web root and point `SITE_CONFIG_URL` at a read-only endpoint that returns the config; the page uses the API first and only falls back to the JSON when the API has no config.

Shared defaults are resolved in this order:

1. `SITE_CONFIG_URL` (read-only API), if deployed.
2. `site-config.json` beside `sheets-display.html`.
3. `HTML_DEFAULTS_TRYO` / `HTML_DEFAULTS_CCM_URL` in `sheets-display.html`.
4. The built-in starter layout (`STARTER_TRYO` / `STARTER_CCM_URL`).

`SITE_DEFAULTS` is read by the optional API/host environment when it is deployed; on a flat static host, edit `site-config.json` instead.

### First run (no shared defaults yet)

If none of the sources above provides shared defaults, the first visit opens **Customize** with a prompt to set them up:

- Customize explains how to set defaults by editing `site-config.json`, the HTML variables, or the server environment. Personal **Save my settings** still works in that browser.
- The shared URL fields are not shown for editing; set `ccmUrl`/`adUrl` in one of the global sources above.

The settings endpoint (if deployed) is polled about once a minute. New shared defaults apply to open displays that have no personal saved settings and no unsaved preview in progress; unsaved previews are never overwritten.

The checked-in `site-config.json` contains the default values so a flat static host has one file to edit. It uses this shape:

```json
{
  "config": {
    "dark": true,
    "theme": "snow"
  }
}
```

Any omitted keys fall back to the built-in defaults. A partial file is fine.

| Setting | Key | Default | What it controls |
| --- | --- | --- | --- |
| Dark mode | `dark` | `true` | Dark screen for signage / mobile. |
| Holiday theme | `theme` | `"snow"` | Seasonal theme (`snow`, `thanksgiving`, `halloween`, `remembrance`, `valentine`, `stpatricks`, `easter`, or empty). |
| Club communications | `ad` | `true` | Show the club communications panel beside the sheets. |
| Communications URL | `adUrl` | Simcoe club article URL | Page or image shown in the communications panel. **Global-only; not editable per browser.** |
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
| CCM screen URL | `ccmUrl` | Simcoe `component_only` screen URL | Schedule source loaded through `CCM_PROXY_URL`. **Global-only; not editable per browser.** |

### Flat static host: edit `site-config.json`

1. Open `site-config.json` beside `sheets-display.html`.
2. Change the values inside `"config"`.
3. Upload/commit the file. Every viewer without personal saved settings gets the new values on reload (or within about a minute if already open).

Customize previews changes on the current screen, **Save my settings** keeps them for that browser (layout only — never the URLs), **Discard** reverts the preview, and **Reset to shared defaults** removes the browser's personal copy. Shared defaults are edited in `site-config.json` or the server/HTML defaults; the page never writes them.

### Optional read-only settings endpoint

`api/site-config.mjs` is a GET-only handler for shared defaults. It does not save anything and does not use a password. Configure one storage backend (read-only) if you want the page to fetch defaults from a backend instead of `site-config.json`:

- `GITHUB_TOKEN` — read access to the repository; optional `GITHUB_REPO`, `GITHUB_BRANCH`, `GITHUB_CONFIG_PATH`.
- Upstash Redis / Vercel KV REST — `KV_REST_API_URL` + `KV_REST_API_TOKEN` (or the Upstash names). The handler reads the configured key.
- `SITE_CONFIG_LOCAL_FILE` — a readable server file for local testing; disabled when `VERCEL` is set.

Optionally set `SITE_DEFAULTS` to a JSON object of shared defaults (for example `{"dark":true,"theme":"snow"}` or `{"config":{...}}`) to lock defaults from the environment. `SITE_CONFIG_KEY` overrides the storage key for local tests.

If no backend is configured, GET returns `config: null` and `configured: false`; the page falls back to `site-config.json` and then the built-in defaults. Personal customization/saving still works in each browser.

API contract (read-only):

- `GET <SITE_CONFIG_URL>` → `{ "config": { ... } | null, "configured": true|false, "backend": "..." | null, "source": "env"|... }`.
- `OPTIONS` returns CORS preflight headers (`Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, OPTIONS`).
- `POST`, `PUT`, `PATCH`, and `DELETE` return `405` with `Allow: GET, OPTIONS` and never modify storage. Errors return `{ "error": "..." }` with a non-2xx status. Config is validated/sanitized on read.

## Running locally

Serve the folder over HTTP rather than opening `sheets-display.html` as a `file://` URL:

```powershell
npx serve .
```

Then open `http://localhost:3000/sheets-display.html`. This is a flat static setup: `site-config.json` is read, `api/` handlers are not running, personal **Save my settings** works in the browser, and shared defaults are read-only (edit `site-config.json` directly). Use “Choose saved page” or paste the HTML if no proxy is running, or run the handlers through a Fetch-capable dev server/adapter and set the constants to their URLs.

## Tests

From this directory:

```powershell
node --test test/
```

`test/ccm-proxy.test.mjs` covers the allowed host, blocked host, preflight, missing URL, non-GET request, HTTPS enforcement, and upstream failure. `test/site-config.test.mjs` covers GET-only reads from the local file, KV, GitHub, and `SITE_DEFAULTS`, sanitization/URL validation, CORS/preflight, 405 rejection of write methods, and that writes never modify storage.

## Notes

- The schedule page is public. The proxy does not forward cookies.
- The display does not use public CORS proxies or analytics/tracking scripts. It calls only the configured `CCM_PROXY_URL`.
- The proxy allowlist is intentionally narrow. To use another club, add its host to `ALLOWED_HOSTS` in `api/ccm-proxy.mjs` or `worker/ccm-proxy.js`.
- `STARTER_TRYO` and `STARTER_CCM_URL` in `sheets-display.html` are the built-in starter layout. `HTML_DEFAULTS_TRYO` / `HTML_DEFAULTS_CCM_URL` are unset (`null` / `""`) by default; fill them in to bake shared defaults into the HTML.
- Never commit tokens or credentials. Environment variables belong in your host's settings, not in this repository. There are no admin passwords: shared defaults are edited directly in `site-config.json`, the environment, or the HTML defaults.
- Check your hosting plan's terms, including Vercel plan limits, if this is a commercial deployment.
