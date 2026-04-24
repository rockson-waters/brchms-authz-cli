/**
 * Shared output helpers — JSON/text mode, tables, status coloring.
 */

import chalk from 'chalk';
import Table from 'cli-table3';

let jsonMode = false;
export function setJsonMode(v: boolean) { jsonMode = v; }
export function isJsonMode() { return jsonMode; }

export function printResult(data: any, humanFormatter?: () => void): void {
  if (jsonMode) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (humanFormatter) humanFormatter();
  else console.log(JSON.stringify(data, null, 2));
}

export function pass(msg: string): void {
  if (jsonMode) return;
  console.log(chalk.green('✔ ') + msg);
}
export function fail(msg: string): void {
  if (jsonMode) return;
  console.log(chalk.red('✘ ') + msg);
}
export function info(msg: string): void {
  if (jsonMode) return;
  console.log(chalk.cyan('ℹ ') + msg);
}
export function warn(msg: string): void {
  if (jsonMode) return;
  console.log(chalk.yellow('⚠ ') + msg);
}

export function printTable(head: string[], rows: (string | number | null | undefined)[][]): void {
  if (jsonMode) return;
  const t = new Table({ head: head.map(h => chalk.bold(h)), style: { head: [], border: [] } });
  for (const row of rows) t.push(row.map(c => c == null ? chalk.dim('—') : String(c)));
  console.log(t.toString());
}

export function exitWith(code: number, msg?: string): never {
  if (msg) {
    if (code === 0) pass(msg);
    else if (code === 1) fail(msg);
    else console.error(chalk.red(msg));
  }
  process.exit(code);
}

/** Exit codes */
export const EXIT = {
  OK: 0,
  TEST_FAILED: 1,
  CLI_ERROR: 2,
  AUTH_ERROR: 3,
} as const;
