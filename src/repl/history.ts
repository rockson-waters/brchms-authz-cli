/**
 * Persistent REPL command history stored at ~/.brchms-authz/history
 * (mode 0600). Newest entry first, matching node's readline convention.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const HISTORY_DIR = path.join(os.homedir(), '.brchms-authz');
const HISTORY_FILE = path.join(HISTORY_DIR, 'history');
const MAX_ENTRIES = 1000;

export function loadHistory(): string[] {
  try {
    if (!fs.existsSync(HISTORY_FILE)) return [];
    const raw = fs.readFileSync(HISTORY_FILE, 'utf8');
    // File is stored oldest→newest (one line each); readline wants newest→oldest.
    const lines = raw.split('\n').filter(Boolean);
    return lines.reverse().slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

/**
 * Append `line` as the newest entry to the shared in-memory history array
 * and persist the full array back to disk. De-dupes against the most recent
 * entry.
 */
export function appendHistory(line: string, history: string[]): void {
  if (!line) return;
  if (history[0] === line) return;
  history.unshift(line);
  if (history.length > MAX_ENTRIES) history.length = MAX_ENTRIES;

  try {
    if (!fs.existsSync(HISTORY_DIR)) {
      fs.mkdirSync(HISTORY_DIR, { recursive: true, mode: 0o700 });
    }
    // Write oldest→newest for readability (reverse of in-memory order).
    const serialized = [...history].reverse().join('\n') + '\n';
    fs.writeFileSync(HISTORY_FILE, serialized, { mode: 0o600 });
  } catch {
    // History persistence is best-effort.
  }
}
