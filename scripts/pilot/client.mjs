/**
 * Minimal API client for the pilot runner (no dependencies). Talks to the web app's
 * same-origin proxy (/api/v1/*) exactly as the browser does: session cookie, Origin header.
 */
import { randomUUID } from 'node:crypto';

let ipSeq = 0;

export class Client {
  constructor(base, label = 'user') {
    this.base = base;
    this.label = label;
    this.cookies = new Map();
    // Each client gets its own address so sign-up limits apply per user (TRUST_PROXY=1).
    ipSeq += 1;
    this.ip = `10.88.${Math.floor(ipSeq / 250) % 250}.${(ipSeq % 250) + 1}`;
  }

  async req(method, path, body, { contentType } = {}) {
    const headers = {
      'X-Forwarded-For': this.ip,
      Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    };
    if (method !== 'GET') headers.Origin = this.base;
    let payload;
    if (body !== undefined && body !== null) {
      if (typeof body === 'string') {
        headers['Content-Type'] = contentType ?? 'text/csv';
        payload = body;
      } else {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
    }
    const url = path.startsWith('http') ? path : `${this.base}/api/v1${path}`;
    const res = await fetch(url, { method, headers, body: payload, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      this.cookies.set(kv.slice(0, i), kv.slice(i + 1));
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON (CSV, iCal) */
    }
    return { status: res.status, json, text, headers: res.headers };
  }

  get(p) {
    return this.req('GET', p);
  }
  post(p, b = {}, o) {
    return this.req('POST', p, b, o);
  }
  patch(p, b) {
    return this.req('PATCH', p, b);
  }
  put(p, b) {
    return this.req('PUT', p, b);
  }
  del(p) {
    return this.req('DELETE', p);
  }

  /** Sign up a fresh user. Addresses use the reserved .test domain: no real people. */
  async signUp(name) {
    this.email = `pilot-${randomUUID().slice(0, 8)}@example.test`;
    const r = await this.post('/auth/sign-up/email', {
      name,
      email: this.email,
      password: 'pilot-test-password-1',
    });
    if (r.status !== 200) throw new Error(`sign-up failed: ${r.status} ${r.text.slice(0, 200)}`);
    return r;
  }

  async createWorkspace(name) {
    const r = await this.post('/workspaces', { name });
    if (r.status !== 201) throw new Error(`workspace failed: ${r.status} ${r.text.slice(0, 200)}`);
    this.workspace = r.json;
    return r.json;
  }
}
