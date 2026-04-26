/**
 * HTTP client for the BRCHMS authorization API.
 * Automatically attaches the most-specific active token (impersonation > admin).
 */

import { request } from 'undici';
import chalk from 'chalk';
import { loadState, getActiveJwt } from './state';

export interface RequestOptions {
  /**
   * 'admin' forces using the admin JWT even when an impersonation is active
   * (needed for privileged operations like assign/role-create).
   * 'auto' (default) uses impersonation if present, otherwise admin.
   * 'anonymous' sends no Authorization header.
   */
  auth?: 'auto' | 'admin' | 'anonymous';
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** Override base URL for a single request. */
  baseUrl?: string;
}

export interface HttpResponse<T = any> {
  status: number;
  headers: Record<string, any>;
  body: T;
  raw: string;
}

let verbose = false;
export function setVerbose(v: boolean) { verbose = v; }

/**
 * Per-process organization override. Set by the global `--org` flag (or
 * the `BRCHMS_AUTHZ_ORG` env var) and consumed as the `X-Organization-Id`
 * request header. Takes priority over `state.defaultOrg` and the
 * impersonation session's organizationId.
 */
let orgOverride: string | null = null;
export function setOrgOverride(v: string | null | undefined): void {
  orgOverride = v && v.length > 0 ? v : null;
}
export function getOrgOverride(): string | null { return orgOverride; }

/** Resolve the X-Organization-Id header value for the current request. */
function resolveOrgHeader(opts: RequestOptions): string | null {
  // Explicit per-call override via headers wins (including empty-string to suppress).
  const explicit = opts.headers && Object.keys(opts.headers).find((k) => k.toLowerCase() === 'x-organization-id');
  if (explicit) {
    const v = opts.headers![explicit];
    return v && v.length > 0 ? v : null;
  }
  if (orgOverride) return orgOverride;
  const envOrg = process.env.BRCHMS_AUTHZ_ORG;
  if (envOrg) return envOrg;
  const s = loadState();
  if (s.impersonation?.organizationId) return s.impersonation.organizationId;
  if (s.defaultOrg) return s.defaultOrg;
  return null;
}

function buildUrl(baseUrl: string, path: string, query?: RequestOptions['query']): string {
  const url = new URL(path.startsWith('http') ? path : `${baseUrl.replace(/\/$/, '')}${path.startsWith('/') ? '' : '/'}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

function resolveToken(auth: RequestOptions['auth']): string | null {
  const state = loadState();
  if (auth === 'anonymous') return null;
  if (auth === 'admin') return state.adminJwt;
  return getActiveJwt();
}

export async function httpRequest<T = any>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
  path: string,
  body?: any,
  opts: RequestOptions = {}
): Promise<HttpResponse<T>> {
  const state = loadState();
  const url = buildUrl(opts.baseUrl || state.baseUrl, path, opts.query);
  const token = resolveToken(opts.auth ?? 'auto');

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(opts.headers || {}),
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;

  // Auto-attach X-Organization-Id from the configured context unless the
  // caller already set one (case-insensitive). Empty value suppresses.
  const hasExplicitOrgHeader = Object.keys(headers).some((k) => k.toLowerCase() === 'x-organization-id');
  if (!hasExplicitOrgHeader) {
    const orgHeader = resolveOrgHeader(opts);
    if (orgHeader) headers['X-Organization-Id'] = orgHeader;
  }

  if (verbose) {
    console.error(chalk.gray(`→ ${method} ${url}`));
    if (body !== undefined) console.error(chalk.gray(`  body: ${JSON.stringify(body)}`));
    if (token) console.error(chalk.gray(`  auth: ${opts.auth === 'admin' ? 'admin' : (loadState().impersonation ? 'impersonation' : 'admin')}`));
    if (headers['X-Organization-Id']) console.error(chalk.gray(`  org:  ${headers['X-Organization-Id']}`));
  }

  const res = await request(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const raw = await res.body.text();
  let parsed: any = raw;
  if (raw) {
    try { parsed = JSON.parse(raw); } catch { /* keep raw */ }
  }

  if (verbose) {
    console.error(chalk.gray(`← ${res.statusCode}`));
  }

  return {
    status: res.statusCode,
    headers: res.headers as Record<string, any>,
    body: parsed,
    raw,
  };
}

export const http = {
  get: <T = any>(p: string, o?: RequestOptions) => httpRequest<T>('GET', p, undefined, o),
  post: <T = any>(p: string, b?: any, o?: RequestOptions) => httpRequest<T>('POST', p, b, o),
  put: <T = any>(p: string, b?: any, o?: RequestOptions) => httpRequest<T>('PUT', p, b, o),
  del: <T = any>(p: string, o?: RequestOptions) => httpRequest<T>('DELETE', p, undefined, o),
};

/** Abort CLI on non-2xx with a friendly message. */
export function expectOk(res: HttpResponse, context?: string): void {
  if (res.status >= 200 && res.status < 300) return;
  const msg = typeof res.body === 'object'
    ? (res.body?.error?.message || res.body?.message || JSON.stringify(res.body))
    : res.raw;
  const prefix = context ? `${context}: ` : '';
  throw new HttpError(`${prefix}HTTP ${res.status} — ${msg}`, res.status);
}

export class HttpError extends Error {
  constructor(msg: string, public status: number) {
    super(msg);
  }
}
