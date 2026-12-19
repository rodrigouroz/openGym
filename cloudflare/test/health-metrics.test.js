import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const localOrigin = 'http://localhost:8787';
const path = '/api/health-metrics';
const summary = { ok: true, status: 'ok', days: 90, daily: [] };

function startWorker(t, { bindings = {}, janus, outboundService } = {}) {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: resolve('build/worker.js'),
    compatibilityDate: '2026-10-12', compatibilityFlags: ['nodejs_compat'],
    bindings: { ORIGIN: localOrigin, ...bindings },
    serviceBindings: janus ? { JANUS: janus } : {},
    outboundService
  }));
  t.after(() => mf.dispose());
  return mf;
}

function assertNoStore(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
}

async function assertUnavailable(response) {
  assertNoStore(response, 200);
  const body = await response.json();
  assert.equal(new Date(body.generatedAt).toISOString(), body.generatedAt);
  assert.deepEqual(body, { ok: false, status: 'unavailable', generatedAt: body.generatedAt });
}

test('health metrics only calls Janus with a fresh GET after Access and the owner check', async t => {
  const origin = 'https://gym.example.com';
  const team = 'test-team.cloudflareaccess.com';
  const audience = 'gym-audience';
  const owner = 'owner@example.com';
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'owner-test-key', alg: 'RS256' };
  const token = email => {
    const claims = email === undefined ? {} : { email };
    return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
      .setSubject('test-user').setIssuer(`https://${team}`).setAudience(audience)
      .setExpirationTime('5m').sign(privateKey);
  };
  const upstreamRequests = [];
  const mf = startWorker(t, {
    bindings: { ORIGIN: origin, ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: audience, AI_OWNER_EMAIL: owner },
    outboundService: request => {
      assert.equal(request.url, `https://${team}/cdn-cgi/access/certs`);
      return Response.json({ keys: [jwk] });
    },
    janus: request => {
      upstreamRequests.push(request);
      return Response.json(summary, { headers: { 'Set-Cookie': 'upstream=test' } });
    }
  });
  assertNoStore(await mf.dispatchFetch('https://other.example.com' + path), 403);
  assertNoStore(await mf.dispatchFetch(origin + path), 403);
  for (const email of [undefined, 'Owner@example.com']) {
    const response = await mf.dispatchFetch(origin + path, {
      headers: { 'Cf-Access-Jwt-Assertion': await token(email) }
    });
    assertNoStore(response, 403);
  }
  assert.equal(upstreamRequests.length, 0);

  // No Gym Durable Object binding is configured for this runtime.
  const response = await mf.dispatchFetch(origin + path, { headers: {
    'Cf-Access-Jwt-Assertion': await token(owner),
    Cookie: 'synthetic_session=test',
    Authorization: 'Bearer synthetic'
  } });
  assertNoStore(response, 200);
  assert.match(response.headers.get('Content-Type'), /^application\/json\b/);
  assert.equal(response.headers.get('Set-Cookie'), null);
  assert.deepEqual(await response.json(), summary);
  assert.equal(upstreamRequests.length, 1);
  const [upstream] = upstreamRequests;
  assert.equal(upstream.url, 'https://janus.internal/internal/opengym/health-summary?days=90');
  assert.equal(upstream.method, 'GET');
  for (const header of ['Cf-Access-Jwt-Assertion', 'Cookie', 'Authorization']) {
    assert.equal(upstream.headers.has(header), false, header);
  }
});

test('local health metrics accepts GET only and normalizes days as Janus does', async t => {
  const upstreamDays = [];
  const mf = startWorker(t, { janus: request => {
    upstreamDays.push(new URL(request.url).searchParams.get('days'));
    return Response.json(summary);
  } });
  for (const method of ['HEAD', 'POST', 'OPTIONS']) {
    const response = await mf.dispatchFetch(localOrigin + path, { method });
    assertNoStore(response, 405);
    assert.equal(response.headers.get('Allow'), 'GET');
  }
  assert.deepEqual(upstreamDays, []);

  const cases = [
    ['', '90'], ['?days=ten', '90'], ['?days=6.5', '90'], ['?days=-5', '1'],
    ['?days=0', '1'], ['?days=181', '180'], ['?days=9007199254740992', '90'],
    ['?days=14', '14'], ['?days=%20%2B30%20', '30']
  ];
  for (const [query, days] of cases) {
    assertNoStore(await mf.dispatchFetch(localOrigin + path + query), 200);
    assert.equal(upstreamDays.at(-1), days, query);
  }
});

test('local health metrics requires verified Access when the owner is configured', async t => {
  const mf = startWorker(t, { bindings: { AI_OWNER_EMAIL: 'owner@example.com' } });
  assertNoStore(await mf.dispatchFetch(localOrigin + path), 403);
});

test('health metrics degrades gracefully when Janus is unbound', async t => {
  const mf = startWorker(t);
  await assertUnavailable(await mf.dispatchFetch(localOrigin + path));
});

test('health metrics normalizes Janus errors without exposing upstream responses', async t => {
  const failures = {
    1: () => { throw new Error('upstream exception'); },
    2: () => new Response('upstream error', { status: 404 }),
    3: () => new Response('upstream error', { status: 500 }),
    4: () => new Response('invalid JSON'),
    5: () => Response.json({ ok: false, status: 'unavailable', generatedAt: 'upstream value' }),
    6: () => Response.json(null)
  };
  const mf = startWorker(t, { janus: request => failures[new URL(request.url).searchParams.get('days')]() });
  for (const days of Object.keys(failures)) {
    await assertUnavailable(await mf.dispatchFetch(`${localOrigin}${path}?days=${days}`));
  }
});
