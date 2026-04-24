/**
 * Persistent CLI state stored at ~/.brchms-authz/state.json (mode 0600).
 * Tracks base URL, admin JWT, and active impersonation session.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export interface ImpersonationState {
  jwt: string;
  userId: string;
  documentId: string | null;
  email: string | null;
  expiresAt: string; // ISO
  organizationId: string | null;
}

export interface CliState {
  baseUrl: string;
  adminJwt: string | null;
  adminUser: { id: number; documentId: string; email: string } | null;
  impersonation: ImpersonationState | null;
  defaultOrg: string | null;
}

const STATE_DIR = path.join(os.homedir(), '.brchms-authz');
const STATE_FILE = path.join(STATE_DIR, 'state.json');

const DEFAULT_STATE: CliState = {
  baseUrl: process.env.BRCHMS_AUTHZ_URL || 'http://localhost:1337',
  adminJwt: null,
  adminUser: null,
  impersonation: null,
  defaultOrg: null,
};

let cached: CliState | null = null;

export function loadState(): CliState {
  if (cached) return cached;
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<CliState>;
      cached = { ...DEFAULT_STATE, ...parsed };
    } else {
      cached = { ...DEFAULT_STATE };
    }
  } catch {
    cached = { ...DEFAULT_STATE };
  }
  // Expire impersonation on load if TTL elapsed
  if (cached.impersonation && new Date(cached.impersonation.expiresAt).getTime() < Date.now()) {
    cached.impersonation = null;
  }
  return cached;
}

export function saveState(state: CliState): void {
  cached = state;
  if (!fs.existsSync(STATE_DIR)) {
    fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  }
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
}

export function updateState(patch: Partial<CliState>): CliState {
  const next = { ...loadState(), ...patch };
  saveState(next);
  return next;
}

export function clearImpersonation(): void {
  updateState({ impersonation: null });
}

export function clearAll(): void {
  saveState({ ...DEFAULT_STATE });
}

export function getActiveJwt(): string | null {
  const s = loadState();
  if (s.impersonation && new Date(s.impersonation.expiresAt).getTime() > Date.now()) {
    return s.impersonation.jwt;
  }
  return s.adminJwt;
}

export function isImpersonating(): boolean {
  const s = loadState();
  return !!s.impersonation && new Date(s.impersonation.expiresAt).getTime() > Date.now();
}
