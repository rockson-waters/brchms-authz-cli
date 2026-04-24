#!/usr/bin/env node
/**
 * brchms-authz — CLI for testing and debugging the BRCHMS authorization system.
 */

import { Command } from 'commander';
import { setVerbose } from './http';
import { setJsonMode, EXIT } from './output';
import { registerAuthCommands } from './commands/auth';
import { registerImpersonateCommands } from './commands/impersonate';
import { registerRoleCommands } from './commands/role';
import { registerAssignCommands } from './commands/assign';
import { registerDiagCommands } from './commands/diag';
import { registerTestCommands } from './commands/test';
import { registerScenarioCommands } from './commands/scenario';
import { registerUserCommands } from './commands/user';
import { registerReplCommand } from './commands/repl';

function buildProgram(): Command {
  const program = new Command();
  program
    .name('brchms-authz')
    .description('Test & debug the BRCHMS authorization system without the frontend')
    .version('0.1.0')
    .option('-v, --verbose', 'Print HTTP requests/responses')
    .option('--json', 'Emit machine-readable JSON for every command')
    .hook('preAction', (thisCommand) => {
      const opts = thisCommand.opts() as any;
      if (opts.verbose) setVerbose(true);
      if (opts.json) setJsonMode(true);
    });

  registerAuthCommands(program);
  registerImpersonateCommands(program);
  registerRoleCommands(program);
  registerAssignCommands(program);
  registerDiagCommands(program);
  registerTestCommands(program);
  registerScenarioCommands(program);
  registerUserCommands(program);
  registerReplCommand(program, buildProgram);

  program.configureOutput({
    writeErr: (s) => process.stderr.write(s),
  });

  return program;
}

async function main() {
  const program = buildProgram();
  try {
    await program.parseAsync(process.argv);
  } catch (e: any) {
    console.error(e.message || e);
    process.exit(EXIT.CLI_ERROR);
  }
}

main();
