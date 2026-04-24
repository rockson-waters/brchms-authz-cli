#!/usr/bin/env node
/**
 * brchms-authz — CLI entry. Registers all modules and parses argv.
 */

import { makeBuildProgram } from './core/cli';
import { EXIT } from './core/output';
import { authzModule } from './modules/authz';

const buildProgram = makeBuildProgram({
  modules: [authzModule],
});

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
