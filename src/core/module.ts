/**
 * Module contract — every feature area (authz today, routes/cron/… later)
 * ships as a BrchmsModule. `core/cli.ts::buildProgram()` registers each one.
 */

import { Command } from 'commander';

export interface BrchmsModule {
  /** Short identifier (e.g. "authz", "routes"). */
  name: string;
  /** Human-readable description. */
  description: string;
  /** Wire this module's commands onto the root program. */
  register(program: Command): void;
  /** Optional: extra lines to print in the REPL `help` output. */
  replHelp?(): string[];
  /**
   * Optional: provide REPL tab-completion extensions.
   * Returns a map: top-level command name → list of static subcommand names
   * this module owns, plus any semantic-flag value providers.
   */
  replCompletions?(): {
    /** Static completion for `<topCmd> <TAB>` → list of sub-command names. */
    subcommands?: Record<string, string[]>;
  };
  /** Optional: root path (absolute) for the module's bundled scenario files. */
  scenariosDir?: string;
}
