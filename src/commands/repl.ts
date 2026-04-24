/**
 * Interactive REPL: stateful shell that reuses the same command tree and
 * persists impersonation across prompts.
 */

import * as readline from 'readline';
import { Command } from 'commander';
import chalk from 'chalk';
import { loadState } from '../state';
import { pass, fail, info } from '../output';

class ReplExitSignal extends Error {
  constructor(public code: number) { super(`repl-exit-${code}`); }
}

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

      /**
       * Read a single line with a fresh readline interface so that we can
       * fully tear it down before running a command. This is required because
       * `@inquirer/prompts` (used by some commands for password entry) takes
       * over stdin — if a long-lived readline is still attached, keystrokes
       * are duplicated into the REPL buffer and treated as bogus commands,
       * and inquirer's teardown triggers our readline's 'close' handler.
       */
      function readOnce(): Promise<string | null> {
        return new Promise((resolve) => {
          const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
          let answered = false;
          rl.question(prompt(), (line) => {
            answered = true;
            rl.close();
            resolve(line);
          });
          rl.on('close', () => {
            if (!answered) resolve(null); // Ctrl-D
          });
        });
      }

      // Main loop
      for (;;) {
        const raw = await readOnce();
        if (raw === null) break; // EOF
        const line = raw.trim();
        if (!line) continue;
        if (line === 'exit' || line === 'quit') break;
        if (line === 'help') {
          console.log(chalk.bold('REPL commands:'));
          console.log('  whoami, logout, login [--email <e>], impersonate <user>, unimpersonate');
          console.log('  role list|get|create|update|delete');
          console.log('  assign <user> <role> [-o <org>], unassign, assignments <user>');
          console.log('  user list|get|create|update|delete|block|unblock|search');
          console.log('  self-test -e <entity> -a <action> [-u <user>] [-o <org>]');
          console.log('  test read|write|list|cross-org ...');
          console.log('  scenario run <file>');
          console.log('  audit, engine stats');
          console.log('  exit');
          continue;
        }

        const args = splitArgs(line);
        // Prevent command handlers from terminating the REPL via process.exit().
        const origExit = process.exit;
        (process as any).exit = (code?: number) => {
          if (code && code !== 0) fail(`(command exited with code ${code})`);
          throw new ReplExitSignal(code ?? 0);
        };
        try {
          const p = buildProgram();
          p.exitOverride();
          await p.parseAsync(args, { from: 'user' });
        } catch (e: any) {
          if (e instanceof ReplExitSignal) {
            // already reported
          } else if (e?.code === 'commander.helpDisplayed' || e?.code === 'commander.help' || e?.code === 'commander.version') {
            // swallow help/version output
          } else {
            fail(e.message || String(e));
          }
        } finally {
          process.exit = origExit;
        }
      }

      pass('bye');
      process.exit(0);
    });
}
