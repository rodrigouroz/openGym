import { DurableObject } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import { createApiServer } from '../api/app.js';
import { createFiles } from './files.js';
import { checkAccess } from './access.js';
import { createCoach } from './coach.js';
import * as pushTransport from './push.js';
import { createAIBudget } from './budget.js';
import { createValidation } from './validation.js';
import { observeDecision } from './decision.js';
import { decodeJwt } from 'jose';
import { createCadence } from '../api/coach/cadence-service.js';

// One existing openGym installation is the coordination unit: account creation,
// session revocation, and admin operations span all its profiles. Do not shard it
// by user without first changing those invariants in the API.
export class Gym extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const fs = createFiles(ctx.storage, () => ctx.abort('Persistent storage failed; reload the account database'));
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS rest_timers (id TEXT PRIMARY KEY, uid TEXT, device TEXT, at INTEGER, lang TEXT)');
    const durableRestTimers = {
      schedule: (uid, device = '', sec, lang = 'en') => this.sql.exec('INSERT OR REPLACE INTO rest_timers VALUES (?, ?, ?, ?, ?)', uid + ':' + device, uid, device, Date.now() + sec * 1000, lang),
      cancel: (uid, device) => device ? this.sql.exec('DELETE FROM rest_timers WHERE uid = ? AND device = ?', uid, device) : this.sql.exec('DELETE FROM rest_timers WHERE uid = ?', uid)
    };
    const noop = () => {};
    const budget = createAIBudget(fs, env, Date.now, () => ctx.storage.sync());
    this.coach = createCoach({ fs, budget, env: { ...env, DATA_DIR: '/data' }, defer: () => { this.queued = true; } });
    const cadence = createCadence({ jobs: this.coach.jobs, cfgStore: this.coach.cfgStore,
      setInterval: fn => { this.cadenceTick = fn; return { unref() {} }; } });
    this.server = createApiServer({
      fs, durableWrite: fs.writeFileSync,
      env: { ...env, DATA_DIR: '/data' },
      background: false, durableRestTimers, pushTransport, checkPushEndpoint: pushTransport.pushEndpointError,
      mediaStorage: { fs, syncDir: noop, syncFile: noop },
      coachConfig: this.coach.cfgStore, coachJobs: this.coach.jobs,
      coachRoutes: this.coach.coachRoutes, startCadence: cadence.startCadence, startWarmup: noop
    });
    this.env = env;
    this.validation = env.AI_VALIDATION === '1' && env.AI ? createValidation({ fs, env, budget, decision: env.AI_DECISION_OBSERVE === '1' ? observeDecision(env.AI, budget) : null, defer: () => { this.queued = true; } }) : null;
    this.http = httpServerHandler(this.server);
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/cloudflare/')) {
      // The outer Worker has verified the JWT; additionally restrict diagnostics
      // to the deployment owner rather than all users of an Access application.
      let email; try { email = decodeJwt(request.headers.get('Cf-Access-Jwt-Assertion')).email; } catch {}
      if (!this.env.AI_OWNER_EMAIL || email !== this.env.AI_OWNER_EMAIL) return new Response('Forbidden', { status: 403 });
      if (url.pathname === '/api/cloudflare/budget' && request.method === 'GET') {
        const status = this.coach.budget.status();
        if (request.headers.get('Accept')?.includes('text/html')) return new Response('<!doctype html><meta charset=utf-8><title>openGym AI allowance</title><h1>openGym AI allowance</h1><p>No automatic top-up. This page contains only budget metadata.</p><pre>' + JSON.stringify(status, null, 2).replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</pre>', { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" } });
        return Response.json(status, { headers: { 'Cache-Control': 'no-store' } });
      }
      if (url.pathname !== '/api/cloudflare/validation' || !this.validation) return new Response('Not found', { status: 404 });
      if (request.method === 'POST') {
        if (request.headers.get('Origin') !== this.env.ORIGIN) return new Response('Forbidden', { status: 403 });
        this.validation.start(); await this.schedule();
        return Response.redirect(url.href, 303);
      }
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      const status = this.validation.status();
      const escaped = JSON.stringify(status, null, 2).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
      return new Response('<!doctype html><meta charset=utf-8><title>openGym synthetic validation</title><h1>openGym synthetic validation</h1><p>Uses only synthetic data and the installation’s shared AI budget. Refresh to read progress.</p><form method=post><button>Start once</button></form><pre>' + escaped + '</pre>', { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'" } });
    }
    const response = await this.http.fetch(request);
    await this.server.drainPushes();
    await this.schedule();
    return response;
  }
  async schedule() {
    const enabled = this.coach.cfgStore.isEnabled() && this.coach.cfgStore.isConnected();
    const media = this.sql.exec("SELECT name FROM documents WHERE name LIKE '/data/uploads/%' LIMIT 1").toArray().length > 0;
    const rest = this.sql.exec('SELECT MIN(at) at FROM rest_timers').toArray()[0].at;
    const delay = this.queued || this.validation?.pending() ? 1 : this.server.hasSubscriptions() ? 10000 : enabled ? 60000 : media ? 3600000 : Infinity;
    const next = Math.min(Date.now() + delay, rest ?? Infinity);
    this.queued = false;
    if (!Number.isFinite(next)) { await this.ctx.storage.deleteAlarm(); return; }
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > next) await this.ctx.storage.setAlarm(next);
  }
  async alarm() {
    for (const timer of this.sql.exec('SELECT * FROM rest_timers WHERE at <= ?', Date.now()).toArray()) {
      // Claim before sending: an alarm retry must not duplicate a rest alert.
      this.sql.exec('DELETE FROM rest_timers WHERE id = ?', timer.id);
      await this.server.sendRestAlert(timer.uid, timer.device, timer.lang);
    }
    await this.server.backgroundTick();
    this.cadenceTick?.();
    await this.coach.jobs.runQueued();
    await this.validation?.tick();
    await this.server.drainPushes();
    await this.schedule();
  }
}

async function healthMetrics(request, env) {
  const url = new URL(request.url);
  const headers = { 'Cache-Control': 'no-store' };
  if (request.method !== 'GET') {
    return new Response('Method not allowed', { status: 405, headers: { ...headers, Allow: 'GET' } });
  }
  if (env.AI_OWNER_EMAIL) {
    // Access does not verify assertions on the local development origin.
    if (url.origin === 'http://localhost:8787') return new Response('Forbidden', { status: 403, headers });
    let email;
    try { email = decodeJwt(request.headers.get('Cf-Access-Jwt-Assertion')).email; } catch {}
    if (email !== env.AI_OWNER_EMAIL) return new Response('Forbidden', { status: 403, headers });
  }

  const rawDays = url.searchParams.get('days')?.trim() ?? '';
  const parsedDays = /^[+-]?\d+$/.test(rawDays) ? Number(rawDays) : NaN;
  const days = Number.isSafeInteger(parsedDays) ? Math.max(1, Math.min(180, parsedDays)) : 90;
  try {
    const upstream = await env.JANUS?.fetch(new Request(
      `https://janus.internal/internal/opengym/health-summary?days=${days}`,
      { method: 'GET' }
    ));
    if (upstream?.status === 200) {
      const summary = await upstream.json();
      if (summary?.ok === true && summary.status === 'ok') {
        return Response.json(summary, { headers });
      }
    }
  } catch {}
  return Response.json({ ok: false, status: 'unavailable', generatedAt: new Date().toISOString() }, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // No alternate hostname may reach the application, even through a future route.
    const denied = await checkAccess(request, env);
    if (url.pathname === '/api/health-metrics') {
      if (!denied) return healthMetrics(request, env);
      const response = new Response(denied.body, denied);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }
    if (denied) return denied;
    if (url.pathname.startsWith('/api/')) return env.GYM.getByName('installation').fetch(request);
    return env.ASSETS.fetch(request);
  }
};
