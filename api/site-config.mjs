// Portable Fetch API handler: /api/site-config
// Can be called as a Vercel function or mounted by any serverless/Node adapter
// that forwards a Request to default.fetch(request).
//
// GET  -> returns the saved global display configuration for every viewer.
// POST -> saves a new global configuration. Requires the admin password in the
//         x-admin-password header.
//
// Optional storage is selected from environment variables:
//   - Upstash Redis / Vercel KV REST:
//       KV_REST_API_URL + KV_REST_API_TOKEN
//       (or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
//   - GitHub repository file (for example site-config.json):
//       GITHUB_TOKEN (+ optional GITHUB_REPO, GITHUB_BRANCH, GITHUB_CONFIG_PATH)
//   - Server-local file (disabled on Vercel):
//       SITE_CONFIG_LOCAL_FILE
//
// Shared defaults can also be locked from the environment with SITE_DEFAULTS
// (a JSON object of display settings, or {"config": {...}}). When set, GET
// returns those defaults and saving from the page is disabled.
//
// Saving also requires SITE_CONFIG_PASSWORD to be set. Without a storage backend
// or password, GET still works (returns config: null) and POST is disabled. On a
// flat static host that has no server at all, edit site-config.json beside the
// HTML instead; the page reads that file directly.

import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const CONFIG_KEY = process.env.SITE_CONFIG_KEY || 'curling-sheets-display:site-config';
const MAX_BODY_BYTES = 32768;
const FAIL_WINDOW_MS = 60_000;
const MAX_FAILS_PER_WINDOW = 12;
const failures = new Map();

const BOOL_KEYS = new Set(['ad', 'adFit', 'dark', 'houses', 'logos', 'msg', 'next', 'pop', 'times']);
const CHOICE_KEYS = {
  place: new Set(['box', 'top']),
  sidePos: new Set(['left', 'right']),
  timesSide: new Set(['left', 'right'])
};
const NUMBER_KEYS = {
  adZoom: [0.3, 5],
  hs: [1, 100],
  sideW: [5, 80]
};
const ALLOWED_KEYS = new Set([
  ...BOOL_KEYS,
  ...Object.keys(CHOICE_KEYS),
  ...Object.keys(NUMBER_KEYS),
  'adUrl', 'ccmUrl', 'letters', 'sheets', 'theme'
]);

export default {
  async fetch(request) {
    try {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', ...corsHeaders() } });
      }
      if (request.method === 'GET') return await handleGet();
      if (request.method === 'POST') return await handlePost(request);
      return json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST, OPTIONS' });
    } catch (e) {
      console.error('site-config error:', e && e.message);
      return json({ error: 'Global settings storage error', detail: e && e.message }, 502);
    }
  }
};

async function handleGet() {
  const envDefaults = siteDefaultsFromEnv();
  if (envDefaults) {
    return json({ config: envDefaults, updatedAt: null, backend: null, configured: true, saveEnabled: false, source: 'env' }, 200);
  }
  const backend = storageBackend();
  const saveEnabled = Boolean(adminPassword() && backend);
  if (!backend) {
    return json({ config: null, updatedAt: null, backend: null, configured: false, saveEnabled: false }, 200);
  }

  let payload;
  try {
    payload = await backend.get();
  } catch (e) {
    console.error('site-config read error:', e && e.message);
    return json({ error: 'Could not read global settings', detail: e && e.message }, 502);
  }

  if (!payload) {
    return json({ config: null, updatedAt: null, backend: backend.name, configured: true, saveEnabled }, 200);
  }

  const clean = sanitizeConfig(payload.config);
  const config = Object.keys(clean.config).length ? clean.config : null;
  return json({
    config,
    updatedAt: payload.updatedAt || null,
    backend: backend.name,
    configured: true,
    saveEnabled
  }, 200);
}

async function handlePost(request) {
  if (siteDefaultsFromEnv()) {
    return json({ error: 'Defaults are set by the SITE_DEFAULTS environment variable. Remove it to save from the page.' }, 409);
  }
  const password = adminPassword();
  if (!password) {
    return json({ error: 'Saving is disabled. Set SITE_CONFIG_PASSWORD on the server and redeploy.' }, 503);
  }

  const client = clientKey(request);
  if (isRateLimited(client)) {
    return json({ error: 'Too many attempts. Try again in a minute.' }, 429, { 'Retry-After': '60' });
  }

  const given = request.headers.get('x-admin-password') || '';
  if (!passwordMatches(given, password)) {
    recordFailure(client);
    return json({ error: 'Incorrect admin password.' }, 401);
  }
  clearFailures(client);

  const backend = storageBackend();
  if (!backend) {
    return json({ error: 'No global storage configured. Set GITHUB_TOKEN, KV_REST_API_URL/KV_REST_API_TOKEN, or SITE_CONFIG_LOCAL_FILE on the server.' }, 503);
  }

  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    return json({ error: 'Request too large' }, 413);
  }

  let body;
  try {
    body = JSON.parse(text);
  } catch (e) {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const { config, errors } = sanitizeConfig(body && body.config);
  if (errors.length) return json({ error: errors.join('; ') }, 400);

  const payload = { config, updatedAt: new Date().toISOString() };
  try {
    await backend.set(payload);
  } catch (e) {
    console.error('site-config write error:', e && e.message);
    return json({ error: 'Could not save global settings', detail: e && e.message }, 502);
  }

  return json({ ok: true, config, updatedAt: payload.updatedAt, backend: backend.name }, 200);
}

function adminPassword() {
  return String(process.env.SITE_CONFIG_PASSWORD || '').trim();
}

function siteDefaultsFromEnv() {
  const raw = String(process.env.SITE_DEFAULTS || '').trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    console.error('SITE_DEFAULTS is not valid JSON:', e && e.message);
    return null;
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.config && typeof parsed.config === 'object') {
    parsed = parsed.config;
  }
  const { config, errors } = sanitizeConfig(parsed);
  if (errors.length) {
    console.error('SITE_DEFAULTS is invalid:', errors.join('; '));
    return null;
  }
  return Object.keys(config).length ? config : null;
}

function passwordMatches(given, expected) {
  const a = createHash('sha256').update(String(given || '')).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function clientKey(request) {
  const fwd = request.headers.get('x-forwarded-for') || '';
  const ip = fwd.split(',')[0].trim() || (request.headers.get('x-real-ip') || 'local').trim();
  return ip || 'local';
}

function isRateLimited(key) {
  const entry = failures.get(key);
  if (!entry) return false;
  if (Date.now() - entry.start > FAIL_WINDOW_MS) {
    failures.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILS_PER_WINDOW;
}

function recordFailure(key) {
  const now = Date.now();
  const entry = failures.get(key);
  if (!entry || now - entry.start > FAIL_WINDOW_MS) {
    failures.set(key, { start: now, count: 1 });
  } else {
    entry.count++;
  }
  if (failures.size > 500) {
    for (const [k, v] of failures) {
      if (now - v.start > FAIL_WINDOW_MS) failures.delete(k);
    }
  }
}

function clearFailures(key) {
  failures.delete(key);
}

function storageBackend() {
  const kvUrl = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const kvToken = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (kvUrl && kvToken) {
    return {
      name: 'kv',
      get: () => kvGet(kvUrl, kvToken),
      set: (payload) => kvSet(kvUrl, kvToken, payload)
    };
  }

  const ghToken = String(process.env.GITHUB_TOKEN || '').trim();
  if (ghToken) {
    const cfg = {
      token: ghToken,
      repo: String(process.env.GITHUB_REPO || 'jaydenrussell/curling-sheets-display').trim(),
      branch: String(process.env.GITHUB_BRANCH || 'main').trim(),
      path: String(process.env.GITHUB_CONFIG_PATH || 'site-config.json').trim()
    };
    return {
      name: 'github',
      get: () => ghGet(cfg),
      set: (payload) => ghSet(cfg, payload)
    };
  }

  const localFile = String(process.env.SITE_CONFIG_LOCAL_FILE || '').trim();
  if (localFile && !process.env.VERCEL) {
    return {
      name: 'local-file',
      get: () => localGet(localFile),
      set: (payload) => localSet(localFile, payload)
    };
  }

  return null;
}

async function kvGet(baseUrl, token) {
  const url = baseUrl.replace(/\/+$/, '') + '/get/' + encodeURIComponent(CONFIG_KEY);
  const res = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token },
    cache: 'no-store'
  });
  if (!res.ok) throw new Error('KV HTTP ' + res.status);
  const data = await res.json().catch(() => null);
  if (!data) return null;
  if (data.error) throw new Error('KV: ' + data.error);
  if (data.result == null) return null;
  return parseStored(data.result);
}

async function kvSet(baseUrl, token, payload) {
  const url = baseUrl.replace(/\/+$/, '') + '/set/' + encodeURIComponent(CONFIG_KEY);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'text/plain'
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error('KV HTTP ' + res.status);
  const data = await res.json().catch(() => null);
  if (data && data.error) throw new Error('KV: ' + data.error);
}

function ghHeaders(token) {
  return {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'curling-sheets-display'
  };
}

function ghContentsUrl(cfg) {
  const encodedPath = cfg.path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return 'https://api.github.com/repos/' + cfg.repo + '/contents/' + encodedPath + '?ref=' + encodeURIComponent(cfg.branch);
}

async function ghGet(cfg) {
  const res = await fetch(ghContentsUrl(cfg), { headers: ghHeaders(cfg.token), cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('GitHub read failed HTTP ' + res.status);
  const data = await res.json();
  const text = Buffer.from(String(data.content || '').replace(/\n/g, ''), 'base64').toString('utf8');
  return parseStored(text);
}

async function ghSet(cfg, payload) {
  const url = ghContentsUrl(cfg);
  let sha = null;
  const current = await fetch(url, { headers: ghHeaders(cfg.token), cache: 'no-store' });
  if (current.ok) {
    const meta = await current.json();
    sha = meta.sha || null;
  } else if (current.status !== 404) {
    throw new Error('GitHub read failed HTTP ' + current.status);
  }

  const body = {
    message: 'Update global display settings',
    content: Buffer.from(JSON.stringify(payload, null, 2) + '\n', 'utf8').toString('base64'),
    branch: cfg.branch
  };
  if (sha) body.sha = sha;

  const res = await fetch(`https://api.github.com/repos/${cfg.repo}/contents/${cfg.path.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    headers: { ...ghHeaders(cfg.token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    let detail = '';
    try {
      const data = await res.json();
      if (data && data.message) detail = ': ' + data.message;
    } catch (e) {}
    throw new Error('GitHub write failed HTTP ' + res.status + detail);
  }
}

async function localGet(file) {
  try {
    return parseStored(await readFile(file, 'utf8'));
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}

async function localSet(file, payload) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
}

function parseStored(value) {
  let parsed;
  try {
    parsed = typeof value === 'string' ? JSON.parse(value) : value;
  } catch (e) {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.config || typeof parsed.config !== 'object') return null;
  return { config: parsed.config, updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null };
}

function sanitizeConfig(input) {
  const out = {};
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { config: out, errors: ['config must be a JSON object'] };
  }

  for (const key of Object.keys(input)) {
    if (!ALLOWED_KEYS.has(key)) continue;
    const value = input[key];

    if (BOOL_KEYS.has(key)) {
      if (typeof value !== 'boolean') {
        errors.push(key + ' must be true or false');
        continue;
      }
      out[key] = value;
      continue;
    }

    if (CHOICE_KEYS[key]) {
      if (!CHOICE_KEYS[key].has(value)) {
        errors.push(key + ' must be one of: ' + Array.from(CHOICE_KEYS[key]).join(', '));
        continue;
      }
      out[key] = value;
      continue;
    }

    if (NUMBER_KEYS[key]) {
      const n = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
      const [min, max] = NUMBER_KEYS[key];
      if (!Number.isFinite(n) || n < min || n > max) {
        errors.push(key + ' must be a number between ' + min + ' and ' + max);
        continue;
      }
      out[key] = n;
      continue;
    }

    if (key === 'sheets') {
      if (value === null) {
        out[key] = null;
        continue;
      }
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 8) {
        errors.push('sheets must be null or an integer from 1 to 8');
        continue;
      }
      out[key] = n;
      continue;
    }

    if (key === 'letters') {
      const v = String(value);
      if (v !== '0' && v !== '1') {
        errors.push('letters must be "0" or "1"');
        continue;
      }
      out[key] = v;
      continue;
    }

    if (key === 'theme') {
      if (typeof value !== 'string' || (value !== '' && !/^[a-z0-9_-]{1,24}$/.test(value))) {
        errors.push('theme must be a short theme name or empty');
        continue;
      }
      out[key] = value;
      continue;
    }

    if (key === 'adUrl') {
      const v = stringValue(value);
      if (!isAllowedUrl(v, { allowEmpty: true, allowRelative: true })) {
        errors.push('adUrl must be an http(s) URL, a path starting with /, or empty');
        continue;
      }
      out[key] = v;
      continue;
    }

    if (key === 'ccmUrl') {
      const v = stringValue(value);
      if (!isAllowedUrl(v, { allowEmpty: false, allowRelative: false, httpsOnly: true })) {
        errors.push('ccmUrl must be an https URL');
        continue;
      }
      out[key] = v;
      continue;
    }
  }

  if (!Object.keys(out).length && !errors.length) {
    errors.push('No display settings were provided');
  }
  return { config: out, errors };
}

function stringValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isAllowedUrl(value, opts) {
  if (value === '') return Boolean(opts.allowEmpty);
  if (value.length > 2048) return false;
  if (/[\u0000-\u0020\u007f]/.test(value)) return false;

  if (value.startsWith('/')) {
    return Boolean(opts.allowRelative) && !value.startsWith('//');
  }

  let url;
  try {
    url = new URL(value);
  } catch (e) {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  if (!opts.httpsOnly && url.protocol === 'http:') return true;
  return false;
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-admin-password',
    'Access-Control-Max-Age': '600'
  };
}

function json(obj, status, extraHeaders) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(),
      ...(extraHeaders || {})
    }
  });
}
