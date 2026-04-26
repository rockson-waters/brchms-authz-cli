/**
 * Root program builder. Iterates the module registry and wires every
 * module's commands onto the commander program. REPL is attached last
 * so it can access every module's replHelp/replCompletions hooks.
 */

import { Command } from 'commander';
import { setVerbose, setOrgOverride } from './http';
import { setJsonMode } from './output';
import { BrchmsModule } from './module';
import { registerReplCommand } from '../repl';

export interface BuildProgramOptions {
  modules: BrchmsModule[];
}

export function makeBuildProgram(opts: BuildProgramOptions): () => Command {
  const buildProgram = (): Command => {
    const program = new Command();
    program
      .name('brchms-authz')
      .description('Test & debug the BRCHMS backend (authorization + future modules) without the frontend')
      .version('0.1.0')
      .option('-v, --verbose', 'Print HTTP requests/responses')
      .option('--json', 'Emit machine-readable JSON for every command')
      .option('-o, --org <documentId>', 'Send X-Organization-Id with every request (overrides defaultOrg). Use BRCHMS_AUTHZ_ORG to set via env.')
      .hook('preAction', (thisCommand) => {
        const o = thisCommand.opts() as any;
        if (o.verbose) setVerbose(true);
        if (o.json) setJsonMode(true);
        // Reset and (optionally) set per-invocation org override. This must run
        // every preAction so that REPL invocations don't leak from prior lines.
        setOrgOverride(o.org ?? null);
      });

    for (const mod of opts.modules) {
      mod.register(program);
    }

    // REPL is aware of every loaded module.
    registerReplCommand(program, buildProgram, opts.modules);

    program.configureOutput({
      writeErr: (s) => process.stderr.write(s),
    });

    return program;
  };
  return buildProgram;
}
