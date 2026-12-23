import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/ccm-proxy.mjs';

const TARGET = 'https://simcoecurlingclub.ca/index.php?option=com_curling&view=tss&layout=screen&tmpl=component_only';
const BASE = 'https://example.com/api/ccm-proxy?url=';
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockUpstream(body, status = 200, contentType = 'text/html; charset=utf-8') {
  globalThis.fetch = async () => new Response(body, { status, headers: { 'content-type': contentType } });
}

test('proxies an allowed host with CORS and the upstream body', async () => {
  mockUpstream('<html><body>Collie test</body></html>');
  const res = await handler.fetch(new Request(BASE + encodeURIComponent(TARGET)));

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.match(await res.text(), /Collie/);
});

test('blocks hosts outside the allowlist without fetching upstream', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return new Response('should not happen');
  };

  const res = await handler.fetch(new Request(BASE + encodeURIComponent('https://example.com/')));

  assert.equal(res.status, 403);
  assert.equal(called, false);
});

test('handles preflight with 204 and CORS headers', async () => {
  const res = await handler.fetch(new Request('https://example.com/api/ccm-proxy', { method: 'OPTIONS' }));

  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});

test('rejects a missing url with 400', async () => {
  const res = await handler.fetch(new Request('https://example.com/api/ccm-proxy'));

  assert.equal(res.status, 400);
});

test('rejects non-GET requests with 405', async () => {
  const res = await handler.fetch(new Request(BASE + encodeURIComponent(TARGET), { method: 'POST' }));

  assert.equal(res.status, 405);
});

test('rejects non-https targets with 400', async () => {
  const res = await handler.fetch(new Request(BASE + encodeURIComponent('http://simcoecurlingclub.ca/')));

  assert.equal(res.status, 400);
});

test('returns 502 when the upstream fetch fails', async () => {
  globalThis.fetch = async () => {
    throw new Error('boom');
  };

  const res = await handler.fetch(new Request(BASE + encodeURIComponent(TARGET)));

  assert.equal(res.status, 502);
});
