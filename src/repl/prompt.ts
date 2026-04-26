/**
 * REPL prompt rendering and argv tokenizer.
 */

import chalk from 'chalk';
import { loadState } from '../core/state';

export function renderPrompt(): string {
  const s = loadState();
  const admin = s.adminUser?.email || 'anon';
  const host = (() => { try { return new URL(s.baseUrl).host; } catch { return s.baseUrl; } })();
  const imp = s.impersonation
    ? chalk.yellow(` [as:${s.impersonation.email || s.impersonation.userId}${s.impersonation.organizationId ? ` in ${s.impersonation.organizationId}` : ''}]`)
    : '';
  const orgCtx = !s.impersonation && s.defaultOrg
    ? chalk.cyan(` [org:${s.defaultOrg}]`)
    : '';
  return chalk.green(`${admin}@${host}`) + imp + orgCtx + chalk.bold(' › ');
}

/** Simple quote-aware argv tokenizer. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  let buf = '';
  let quote: string | null = null;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) { quote = null; continue; }
      buf += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ' ' || ch === '\t') {
      if (buf) { out.push(buf); buf = ''; }
    } else {
      buf += ch;
    }
  }
  if (buf) out.push(buf);
  return out;
}
