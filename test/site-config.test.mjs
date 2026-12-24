import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import handler from '../api/site-config.mjs';

const ENV_KEYS = [
  'SITE_CONFIG_PASSWORD',
  'SITE_CONFIG_LOCAL_FILE',
  'SITE_CONFIG_KEY',
  'SITE_DEFAULTS',
  'KV_REST_API_URL',
  'KV_REST_API_TOKEN',
  'UPSTASH_REDIS_REST_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'GITHUB_TOKEN',
  'GITHUB_REPO',
  'GITHUB_BRANCH',
  'GITHUB_CONFIG_PATH'
];
const savedEnv = {};
let dir;
let configFile;
let ipCounter = 0;

beforeEach(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  for (const k of ENV_KEYS) delete process.env[k];
  dir = await mkdtemp(path.join(tmpdir(), 'curling-config-'));
  configFile = path.join(dir, 'site-config.json');
  process.env.SITE_CONFIG_PASSWORD = 'test-secret';
  process.env.SITE_CONFIG_LOCAL_FILE = configFile;
});

afterEach(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  if (dir) await rm(dir, { recursive: true, force: true });
});

function nextIp() {
  ipCounter++;
  return '10.0.0.' + ipCounter;
}

async function get() {
  const res = await handler.fetch(new Request('https://example.com/api/site-config'));
  return { res, body: await res.json() };
}

async function post(config, password = 'test-secret') {
  const headers = { 'Content-Type': 'application/json', 'x-forwarded-for': nextIp() };
  if (password !== null) headers['x-admin-password'] = password;
  const res = await handler.fetch(new Request('https://example.com/api/site-config', {
    method: 'POST',
    headers,
    body: JSON.stringify({ config })
  }));
  return { res, body: await res.json() };
}

const VALID = {
  ad: true,
  msg: false,
  logos: false,
  theme: 'snow',
  pop: true,
  next: false,
  houses: false,
  place: 'top',
  hs: 50,
  letters: '0',
  sheets: null,
  times: true,
  timesSide: 'left',
  dark: true,
  adUrl: 'https://simcoecurlingclub.ca/index.php?option=com_content&view=article&id=448&tmpl=component',
  sidePos: 'left',
  sideW: 33,
  adFit: true,
  adZoom: 1.5,
  ccmUrl: 'https://simcoecurlingclub.ca/index.php?option=com_curling&view=tss&layout=screen&tmpl=component_only'
};

test('allows cross-origin reads and preflight for saves', async () => {
  const read = await get();
  assert.equal(read.res.headers.get('access-control-allow-origin'), '*');

  const preflight = await handler.fetch(new Request('https://example.com/api/site-config', { method: 'OPTIONS' }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /x-admin-password/i);
});

test('GET returns no config before anything is saved', async () => {
  const { res, body } = await get();
  assert.equal(res.status, 200);
  assert.equal(body.config, null);
  assert.equal(body.configured, true);
  assert.equal(body.saveEnabled, true);
  assert.equal(body.backend, 'local-file');
});

test('POST saves the config and GET returns it to every viewer', async () => {
  const changed = { ...VALID, dark: false, sideW: 50, sidePos: 'right', ccmUrl: VALID.ccmUrl };
  const saved = await post(changed);
  assert.equal(saved.res.status, 200);
  assert.equal(saved.body.ok, true);
  assert.equal(saved.body.config.dark, false);
  assert.equal(saved.body.config.sideW, 50);

  const stored = JSON.parse(await readFile(configFile, 'utf8'));
  assert.equal(stored.config.sidePos, 'right');
  assert.match(stored.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

  const read = await get();
  assert.equal(read.res.status, 200);
  assert.deepEqual(read.body.config, changed);
  assert.equal(read.body.updatedAt, stored.updatedAt);
});

test('POST rejects a wrong or missing admin password', async () => {
  const wrong = await post(VALID, 'nope');
  assert.equal(wrong.res.status, 401);
  assert.match(wrong.body.error, /password/i);

  const missing = await post(VALID, null);
  assert.equal(missing.res.status, 401);

  const read = await get();
  assert.equal(read.body.config, null);
});

test('POST is disabled when no password is configured', async () => {
  delete process.env.SITE_CONFIG_PASSWORD;
  const result = await post(VALID);
  assert.equal(result.res.status, 503);
  assert.match(result.body.error, /SITE_CONFIG_PASSWORD/);

  const read = await get();
  assert.equal(read.body.saveEnabled, false);
});

test('POST is disabled when no storage backend is configured', async () => {
  delete process.env.SITE_CONFIG_LOCAL_FILE;
  const result = await post(VALID);
  assert.equal(result.res.status, 503);
  assert.match(result.body.error, /No global storage configured/);

  const read = await get();
  assert.equal(read.body.configured, false);
  assert.equal(read.body.config, null);
  assert.equal(read.body.saveEnabled, false);
});

test('SITE_DEFAULTS environment variable sets shared defaults and disables saving', async () => {
  process.env.SITE_DEFAULTS = JSON.stringify({ dark: false, sideW: 25, ccmUrl: VALID.ccmUrl });
  const read = await get();
  assert.equal(read.res.status, 200);
  assert.equal(read.body.source, 'env');
  assert.equal(read.body.config.dark, false);
  assert.equal(read.body.config.sideW, 25);
  assert.equal(read.body.saveEnabled, false);

  const saved = await post(VALID);
  assert.equal(saved.res.status, 409);
  assert.match(saved.body.error, /SITE_DEFAULTS/);
});

test('rejects invalid settings and unsafe URLs', async () => {
  const badTheme = await post({ ...VALID, theme: 'bad theme!' });
  assert.equal(badTheme.res.status, 400);
  assert.match(badTheme.body.error, /theme/);

  const badAd = await post({ ...VALID, adUrl: 'javascript:alert(1)' });
  assert.equal(badAd.res.status, 400);
  assert.match(badAd.body.error, /adUrl/);

  const badCcm = await post({ ...VALID, ccmUrl: 'http://simcoecurlingclub.ca/not-https' });
  assert.equal(badCcm.res.status, 400);
  assert.match(badCcm.body.error, /ccmUrl/);

  const badRange = await post({ ...VALID, adZoom: 99 });
  assert.equal(badRange.res.status, 400);
  assert.match(badRange.body.error, /adZoom/);
});

test('accepts partial config and ignores unknown keys', async () => {
  const result = await post({ dark: false, bogus: 'ignored', ccmUrl: VALID.ccmUrl });
  assert.equal(result.res.status, 200);
  assert.deepEqual(result.body.config, { dark: false, ccmUrl: VALID.ccmUrl });
});

test('rates limits repeated password failures', async () => {
  const headers = { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.9.9' };
  let last;
  for (let i = 0; i < 13; i++) {
    const res = await handler.fetch(new Request('https://example.com/api/site-config', {
      method: 'POST',
      headers: { ...headers, 'x-admin-password': 'wrong' },
      body: JSON.stringify({ config: VALID })
    }));
    last = res;
  }
  assert.equal(last.status, 429);
  assert.equal(last.headers.get('retry-after'), '60');
});

test('stores and reads through the Upstash/Vercel KV REST API', async () => {
  delete process.env.SITE_CONFIG_LOCAL_FILE;
  process.env.KV_REST_API_URL = 'https://kv.example.test/';
  process.env.KV_REST_API_TOKEN = 'kv-token';
  const originalFetch = globalThis.fetch;
  let stored = null;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', auth: init.headers && init.headers.Authorization, body: init.body });
    if (String(url).includes('/get/')) {
      return new Response(JSON.stringify({ result: stored }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).includes('/set/')) {
      stored = String(init.body);
      return new Response(JSON.stringify({ result: 'OK' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
  try {
    const before = await get();
    assert.equal(before.body.config, null);
    assert.equal(before.body.backend, 'kv');

    const saved = await post({ ...VALID, dark: false });
    assert.equal(saved.res.status, 200);
    assert.equal(saved.body.backend, 'kv');
    assert.match(calls.at(-1).url, /^https:\/\/kv\.example\.test\/set\/curling-sheets-display%3Asite-config$/);
    assert.equal(calls.at(-1).method, 'POST');
    assert.equal(calls.at(-1).auth, 'Bearer kv-token');

    const after = await get();
    assert.equal(after.res.status, 200);
    assert.equal(after.body.config.dark, false);
    assert.equal(after.body.config.ccmUrl, VALID.ccmUrl);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('stores and reads through the GitHub Contents API', async () => {
  delete process.env.SITE_CONFIG_LOCAL_FILE;
  process.env.GITHUB_TOKEN = 'gh-token';
  process.env.GITHUB_REPO = 'owner/repo';
  process.env.GITHUB_BRANCH = 'main';
  process.env.GITHUB_CONFIG_PATH = 'site-config.json';
  const originalFetch = globalThis.fetch;
  let content = null;
  let sha = 'old-sha';
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url: String(url), method, auth: init.headers && init.headers.Authorization, body: init.body });
    if (String(url).startsWith('https://api.github.com/repos/owner/repo/contents/site-config.json')) {
      if (method === 'GET') {
        if (content == null) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        return new Response(JSON.stringify({ sha, content: Buffer.from(content, 'utf8').toString('base64') }), { status: 200 });
      }
      if (method === 'PUT') {
        const body = JSON.parse(init.body);
        assert.equal(body.sha, sha);
        assert.equal(body.branch, 'main');
        content = Buffer.from(body.content, 'base64').toString('utf8');
        sha = 'new-sha';
        return new Response(JSON.stringify({ content: { sha } }), { status: 200 });
      }
    }
    return new Response('not found', { status: 404 });
  };
  try {
    content = JSON.stringify({ config: { ...VALID, theme: '' }, updatedAt: '2026-01-01T00:00:00.000Z' });
    sha = 'old-sha';
    const saved = await post({ ...VALID, theme: 'snow' });
    assert.equal(saved.res.status, 200);
    assert.equal(saved.body.backend, 'github');
    assert.equal(saved.body.config.theme, 'snow');

    const put = calls.filter(c => c.method === 'PUT').at(-1);
    assert.equal(put.auth, 'Bearer gh-token');
    assert.equal(JSON.parse(put.body).sha, 'old-sha');

    const after = await get();
    assert.equal(after.res.status, 200);
    assert.equal(after.body.config.theme, 'snow');
    assert.equal(after.body.updatedAt, saved.body.updatedAt);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
