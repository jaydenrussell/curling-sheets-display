// Portable Fetch API handler: /api/site-config
// Can be called as a Vercel function or mounted by any serverless/Node adapter
// that forwards a Request to default.fetch(request).
//
// GET  -> returns the saved global display configuration for every viewer.
//        This handler is read-only: shared defaults are set by editing
//        site-config.json, the SITE_DEFAULTS environment variable, or the
//        HTML_DEFAULTS_TRYO / HTML_DEFAULTS_CCM_URL constants in sheets-display.html.
//        (No password or save endpoint is required or supported.)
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
// returns those defaults.
//
// On a flat static host that has no server at all, edit site-config.json beside
// the HTML instead; the page reads that file directly.

import { readFile } from 'node:fs/promises';

const CONFIG_KEY = process.env.SITE_CONFIG_KEY || 'curling-sheets-display:site-config';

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
      return json({ error: 'Method not allowed' }, 405, { Allow: 'GET, OPTIONS' });
    } catch (e) {
      console.error('site-config error:', e && e.message);
      return json({ error: 'Global settings storage error', detail: e && e.message }, 502);
    }
  }
};

async function handleGet() {
  const envDefaults = siteDefaultsFromEnv();
  if (envDefaults) {
    return json({ config: envDefaults, updatedAt: null, backend: null, configured: true, source: 'env' }, 200);
  }
  const backend = storageBackend();
  if (!backend) {
    return json({ config: null, updatedAt: null, backend: null, configured: false }, 200);
  }

  let payload;
  try {
    payload = await backend.get();
  } catch (e) {
    console.error('site-config read error:', e && e.message);
    return json({ error: 'Could not read global settings', detail: e && e.message }, 502);
  }

  if (!payload) {
    return json({ config: null, updatedAt: null, backend: backend.name, configured: true }, 200);
  }

  const clean = sanitizeConfig(payload.config);
  const config = Object.keys(clean.config).length ? clean.config : null;
  return json({
    config,
    updatedAt: payload.updatedAt || null,
    backend: backend.name,
    configured: true
  }, 200);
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


function storageBackend() {
  const kvUrl = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const kvToken = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (kvUrl && kvToken) {
    return {
      name: 'kv',
      get: () => kvGet(kvUrl, kvToken)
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
      get: () => ghGet(cfg)
    };
  }

  const localFile = String(process.env.SITE_CONFIG_LOCAL_FILE || '').trim();
  if (localFile && !process.env.VERCEL) {
    return {
      name: 'local-file',
      get: () => localGet(localFile)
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


async function localGet(file) {
  try {
    return parseStored(await readFile(file, 'utf8'));
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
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
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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
