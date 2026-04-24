/**
 * Interactive REPL: stateful shell that reuses the same command tree and
 * persists impersonation across prompts.
 */

import * as readline from 'readline';
import { Command } from 'commander';
import chalk from 'chalk';
import { loadState } from '../state';
import { pass, fail, info } from '../output';

function prompt(): string {
  const s = loadState();
  const admin = s.adminUser?.email || 'anon';
  const host = (() => { try { return new URL(s.baseUrl).host; } catch { return s.baseUrl; } })();
  const imp = s.impersonation
    ? chalk.yellow(` [as:${s.impersonation.email || s.impersonation.userId}${s.impersonation.organizationId ? ` in ${s.impersonation.organizationId}` : ''}]`)
    : '';
  return chalk.green(`${admin}@${host}`) + imp + chalk.bold(' › ');
}

function splitArgs(line: string): string[] {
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

export function registerReplCommand(program: Command, buildProgram: () => Command): void {
  program
    .command('repl')
    .description('Interactive shell with stateful impersonation')
    .action(async () => {
      const state = loadState();
      if (!state.adminJwt) { fail('Run `brchms-authz login` first.'); process.exit(3); }

      info(`BRCHMS Authorization REPL  (type "help" for commands, "exit" to quit)`);
      info(`Base URL: ${state.baseUrl}`);

      const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: prompt() });
      rl.prompt();

      rl.on('line', async (raw) => {
        const line = raw.trim();
        if (!line) { rl.setPrompt(prompt()); rl.prompt(); return; }
        if (line === 'exit' || line === 'quit') { rl.close(); return; }
        if (line === 'help') {
          console.log(chalk.bold('REPL commands:'));
          console.log('  whoami, logout, impersonate <user>, unimpersonate');
          console.log('  role list|get|create|update|delete');
          console.log('  assign <user> <role> [-o <org>], unassign, assignments <user>');
          console.log('  self-test -e <entity> -a <action> [-u <user>] [-o <org>]');
          console.log('  test read|write|list|cross-org ...');
          console.log('  scenario run <file>');
          console.log('  audit, engine stats');
          console.log('  exit');
          rl.setPrompt(prompt()); rl.prompt(); return;
        }

        const args = splitArgs(line);
        // Build a fresh commander tree each invocation to avoid parse state leakage
        try {
          const p = buildProgram();
          // commander expects argv-style: node script ...args
          await p.parseAsync(['node', 'brchms-authz', ...args], { from: 'user' });
        } catch (e: any) {
          fail(e.message);
        }
        rl.setPrompt(prompt());
        rl.prompt();
      });

      rl.on('close', () => {
        pass('bye');
        process.exit(0);
      });
    });
}
