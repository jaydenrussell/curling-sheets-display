import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import handler from '../api/site-config.mjs';

const ENV_KEYS = [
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

beforeEach(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  for (const k of ENV_KEYS) delete process.env[k];
  dir = await mkdtemp(path.join(tmpdir(), 'curling-config-'));
  configFile = path.join(dir, 'site-config.json');
  process.env.SITE_CONFIG_LOCAL_FILE = configFile;
});

afterEach(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  if (dir) await rm(dir, { recursive: true, force: true });
});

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
  sheets: 4,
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

async function get() {
  const res = await handler.fetch(new Request('https://example.com/api/site-config'));
  return { res, body: await res.json() };
}

async function setFile(config, updatedAt = '2026-01-01T00:00:00.000Z') {
  await writeFile(configFile, JSON.stringify({ config, updatedAt }, null, 2) + '\n', 'utf8');
  return readFile(configFile, 'utf8');
}

test('GET is cross-origin and preflight only allows GET/OPTIONS', async () => {
  await setFile({ dark: false });

  const read = await get();
  assert.equal(read.res.status, 200);
  assert.equal(read.res.headers.get('access-control-allow-origin'), '*');

  const preflight = await handler.fetch(new Request('https://example.com/api/site-config', { method: 'OPTIONS' }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-methods'), /GET/);
  assert.doesNotMatch(preflight.headers.get('access-control-allow-methods'), /POST/);
  assert.doesNotMatch(preflight.headers.get('access-control-allow-headers') || '', /x-admin-password/i);
});

test('GET returns no config when no storage backend is configured', async () => {
  delete process.env.SITE_CONFIG_LOCAL_FILE;
  const { res, body } = await get();
  assert.equal(res.status, 200);
  assert.equal(body.config, null);
  assert.equal(body.configured, false);
  assert.equal(body.backend, null);
});

test('GET returns SITE_DEFAULTS from the environment with source env', async () => {
  process.env.SITE_DEFAULTS = JSON.stringify({ dark: false, sideW: 25, ccmUrl: VALID.ccmUrl });
  const { res, body } = await get();
  assert.equal(res.status, 200);
  assert.equal(body.source, 'env');
  assert.equal(body.config.dark, false);
  assert.equal(body.config.sideW, 25);
  assert.equal(body.config.ccmUrl, VALID.ccmUrl);
});

test('GET reads and sanitizes the local file', async () => {
  await setFile({
    dark: false,
    adUrl: 'javascript:alert(1)',
    ccmUrl: 'http://simcoecurlingclub.ca/not-https',
    sheets: 99,
    unknown: 'ignored',
    letters: '1'
  });

  const { res, body } = await get();
  assert.equal(res.status, 200);
  assert.equal(body.backend, 'local-file');
  assert.equal(body.configured, true);
  assert.equal(body.config.dark, false);
  assert.equal(body.config.letters, '1');
  assert.equal(body.config.sheets, undefined); // out of range, dropped
  assert.equal(body.config.adUrl, undefined); // unsafe scheme, dropped
  assert.equal(body.config.ccmUrl, undefined); // not HTTPS, dropped
  assert.equal(body.config.unknown, undefined); // not a display key, dropped
});

test('GET keeps a valid HTTPS communications URL from the local file', async () => {
  await setFile({ ...VALID, dark: false });
  const { body } = await get();
  assert.equal(body.config.dark, false);
  assert.equal(body.config.ccmUrl, VALID.ccmUrl);
  assert.equal(body.config.adUrl, VALID.adUrl);
});

test('GET reads through the Upstash/Vercel KV REST API without writing', async () => {
  process.env.KV_REST_API_URL = 'https://kv.example.test/';
  process.env.KV_REST_API_TOKEN = 'kv-token';
  const originalFetch = globalThis.fetch;
  const calls = [];
  const stored = JSON.stringify({ config: { ...VALID, dark: false }, updatedAt: '2026-02-02T00:00:00.000Z' });
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET' });
    if (String(url).includes('/get/')) {
      return new Response(JSON.stringify({ result: stored }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('unexpected write', { status: 500 });
  };
  try {
    const { res, body } = await get();
    assert.equal(res.status, 200);
    assert.equal(body.backend, 'kv');
    assert.equal(body.config.dark, false);
    assert.equal(body.config.ccmUrl, VALID.ccmUrl);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GET');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GET reads through the GitHub Contents API without writing', async () => {
  process.env.GITHUB_TOKEN = 'gh-token';
  process.env.GITHUB_REPO = 'owner/repo';
  process.env.GITHUB_BRANCH = 'main';
  process.env.GITHUB_CONFIG_PATH = 'site-config.json';
  const originalFetch = globalThis.fetch;
  const calls = [];
  const content = JSON.stringify({ config: { ...VALID, theme: '' }, updatedAt: '2026-03-03T00:00:00.000Z' });
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url: String(url), method });
    if (method === 'GET') {
      return new Response(JSON.stringify({
        sha: 'old-sha',
        content: Buffer.from(content, 'utf8').toString('base64')
      }), { status: 200 });
    }
    return new Response('unexpected write', { status: 500 });
  };
  try {
    const { res, body } = await get();
    assert.equal(res.status, 200);
    assert.equal(body.backend, 'github');
    assert.equal(body.config.theme, '');
    assert.equal(body.config.ccmUrl, VALID.ccmUrl);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'GET');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('write methods are rejected and never modify stored settings', async () => {
  const original = await setFile({ dark: false, ccmUrl: VALID.ccmUrl });
  process.env.SITE_CONFIG_PASSWORD = 'test-secret'; // must be irrelevant now

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = await handler.fetch(new Request('https://example.com/api/site-config', {
      method,
      headers: { 'Content-Type': 'application/json', 'x-admin-password': 'test-secret' },
      body: JSON.stringify({ config: VALID })
    }));
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get('allow'), 'GET, OPTIONS');
    assert.equal(await readFile(configFile, 'utf8'), original, method + ' changed the file');
  }
});