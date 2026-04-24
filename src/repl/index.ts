/**
 * Interactive REPL: stateful shell that reuses the same command tree, persists
 * impersonation across prompts, and supports tab completion + command history.
 *
 * A fresh `readline` interface is created per input line so that commands
 * invoking `@inquirer/prompts` (for password entry) can temporarily take over
 * stdin without the REPL's own reader consuming keystrokes.
 */

import * as readline from 'readline';
import { Command } from 'commander';
import chalk from 'chalk';
import { loadState } from '../core/state';
import { pass, fail, info } from '../core/output';
import { BrchmsModule } from '../core/module';
import { renderPrompt, splitArgs } from './prompt';
import { loadHistory, appendHistory } from './history';
import { makeCompleter } from './completer';
import { getEntity, getEntityUids } from '../schema/loader';

class ReplExitSignal extends Error {
  constructor(public code: number) { super(`repl-exit-${code}`); }
}

export function registerReplCommand(
  program: Command,
  buildProgram: () => Command,
  modules: BrchmsModule[] = [],
): void {
  program
    .command('repl')
    .description('Interactive shell with stateful impersonation, tab completion, and history')
    .action(async () => {
      const state = loadState();
      if (!state.adminJwt) { fail('Run `brchms-authz login` first.'); process.exit(3); }

      info(`BRCHMS CLI REPL  (type "help" for commands, "exit" to quit, Tab to complete, ↑/↓ for history)`);
      info(`Base URL: ${state.baseUrl}`);

      // Shared history array — mutated in place so each readline interface
      // created per read cycle sees the full history.
      const history: string[] = loadHistory();
      const completer = makeCompleter(buildProgram, modules);

      function readOnce(): Promise<string | null> {
        return new Promise((resolve) => {
          const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
            completer,
            history,
            historySize: 1000,
            removeHistoryDuplicates: true,
            terminal: true,
          });
          let answered = false;
          rl.question(renderPrompt(), (line) => {
            answered = true;
            // readline mutated `history` in-place; keep the top entry in sync.
            // (node's readline prepends most-recent, so history[0] is newest.)
            rl.close();
            resolve(line);
          });
          rl.on('close', () => {
            if (!answered) resolve(null);
          });
        });
      }

      for (;;) {
        const raw = await readOnce();
        if (raw === null) break;
        const line = raw.trim();
        if (!line) continue;
        if (line !== 'exit' && line !== 'quit') {
          appendHistory(line, history);
        }
        if (line === 'exit' || line === 'quit') break;
        if (line === 'help') {
          console.log(chalk.bold('REPL commands:'));
          for (const mod of modules) {
            if (mod.replHelp) {
              for (const ln of mod.replHelp()) console.log(ln);
            }
          }
          console.log('  hint <entity>                    show entity fields/relations');
          console.log('  help, exit');
          continue;
        }

        if (line.startsWith('hint')) {
          const parts = splitArgs(line);
          const uid = parts[1];
          if (!uid) {
            console.log(chalk.bold('Available entities:'));
            const uids = getEntityUids();
            if (uids.length === 0) console.log(chalk.dim('  (entity schema not found — set BRCHMS_BACKEND_PATH)'));
            else for (const u of uids) console.log('  ' + u);
            continue;
          }
          const entity = getEntity(uid);
          if (!entity) { fail(`Unknown entity: ${uid}`); continue; }
          console.log(chalk.bold(`${uid}  ${entity.displayName ? `(${entity.displayName})` : ''}`));
          console.log(chalk.dim(`  kind: ${entity.kind || 'collectionType'}`));
          const fields = Object.entries(entity.fields);
          for (const [name, def] of fields) {
            const flags = [
              def.readable === false ? 'hidden' : null,
              def.writable === false ? 'readonly' : null,
              def.required ? 'required' : null,
              def.unique ? 'unique' : null,
            ].filter(Boolean).join(',');
            const target = def.target ? ` → ${def.target}` : '';
            console.log(`  ${name.padEnd(32)} ${chalk.cyan(def.type)}${target}${flags ? chalk.dim(`  [${flags}]`) : ''}`);
          }
          continue;
        }

        const args = splitArgs(line);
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
          } else if (
            e?.code === 'commander.helpDisplayed' ||
            e?.code === 'commander.help' ||
            e?.code === 'commander.version'
          ) {
            // swallow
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
