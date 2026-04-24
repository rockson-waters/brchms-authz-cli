/**
 * Tab-completion for the REPL.
 *
 * Completion is context-aware by token position:
 *   - Empty or first token → top-level commands + REPL builtins
 *   - `<cmd> <TAB>` → declared sub-commands for that command
 *   - Token starting with `-` → flags of the currently-selected commander node
 *   - After a semantic flag like `--entity|--expect-fields|--populate` → values
 *     drawn from the entity schema
 *
 * Node's readline `completer(line)` contract: return `[matches, substring]`
 * where `substring` is the partial being completed. We operate on the tail
 * of the line only, so the matches don't clobber prior tokens.
 */

import { Command } from 'commander';
import { BrchmsModule } from '../core/module';
import { splitArgs } from './prompt';
import { getEntityUids, getEntityFields } from '../schema/loader';

const REPL_BUILTINS = ['help', 'exit', 'quit', 'hint'];

type CompleterFn = (line: string) => [string[], string];

/** Flags whose value should be completed with entity UIDs. */
const ENTITY_FLAGS = new Set(['--entity', '-e']);
/** Flags whose value should be completed with field names of the preceding --entity. */
const FIELD_FLAGS = new Set(['--expect-fields', '--expect-missing', '--populate']);
/** Flags whose value is boolean. */
const BOOLEAN_FLAGS = new Set(['--confirmed', '--blocked', '--keep', '--bail']);

export function makeCompleter(buildProgram: () => Command, modules: BrchmsModule[]): CompleterFn {
  // Aggregate subcommand hints declared by each module.
  const moduleSubcommands: Record<string, string[]> = {};
  for (const mod of modules) {
    const comp = mod.replCompletions?.();
    if (comp?.subcommands) {
      for (const [k, v] of Object.entries(comp.subcommands)) {
        moduleSubcommands[k] = (moduleSubcommands[k] || []).concat(v);
      }
    }
  }

  function topLevelCommands(): string[] {
    const p = buildProgram();
    const names = p.commands.map((c: Command) => c.name());
    return Array.from(new Set([...names, ...REPL_BUILTINS])).sort();
  }

  /** Walk the commander tree to find the subcommand matching argv tokens. */
  function resolveCommand(tokens: string[]): Command | null {
    let cur: Command = buildProgram();
    for (const tok of tokens) {
      if (!tok || tok.startsWith('-')) break;
      const next: Command | undefined = cur.commands.find((c: Command) =>
        c.name() === tok || (c.aliases && c.aliases().includes(tok))
      );
      if (!next) break;
      cur = next;
    }
    return cur;
  }

  function filter(prefix: string, candidates: string[]): [string[], string] {
    const hits = candidates.filter((c) => c.startsWith(prefix));
    return [hits.length ? hits : candidates, prefix];
  }

  return (line: string): [string[], string] => {
    const endsInSpace = /\s$/.test(line);
    const tokens = splitArgs(line);
    const partial = endsInSpace ? '' : (tokens.pop() ?? '');
    // Now `tokens` is the list of "committed" tokens before the partial.

    // 1. Top-level command position
    if (tokens.length === 0) {
      return filter(partial, topLevelCommands());
    }

    const head = tokens[0];

    // 2. `hint <entity>` — complete entity UIDs
    if (head === 'hint' && tokens.length === 1) {
      return filter(partial, getEntityUids());
    }

    // 3. Flag value completion (previous token is a flag expecting a value)
    const prev = tokens[tokens.length - 1];
    if (prev && prev.startsWith('-')) {
      if (ENTITY_FLAGS.has(prev)) return filter(partial, getEntityUids());
      if (FIELD_FLAGS.has(prev)) {
        const entity = findFlagValue(tokens, ENTITY_FLAGS);
        if (entity) return filter(partial, getEntityFields(entity));
      }
      if (BOOLEAN_FLAGS.has(prev)) return filter(partial, ['true', 'false']);
    }

    // 4. Flag name completion
    if (partial.startsWith('-')) {
      const cmd = resolveCommand(tokens);
      if (cmd) {
        const flagNames: string[] = [];
        for (const opt of (cmd as any).options as any[]) {
          if (opt.long) flagNames.push(opt.long);
          if (opt.short) flagNames.push(opt.short);
        }
        return filter(partial, flagNames.sort());
      }
    }

    // 5. Sub-command completion (declared by modules)
    if (tokens.length === 1 && moduleSubcommands[head]) {
      return filter(partial, moduleSubcommands[head]);
    }

    // 6. Fall through to sub-commands of the resolved commander node
    const cmd = resolveCommand(tokens);
    if (cmd && cmd.commands.length) {
      return filter(partial, cmd.commands.map((c: Command) => c.name()));
    }

    return [[], partial];
  };
}

function findFlagValue(tokens: string[], flags: Set<string>): string | null {
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (flags.has(tokens[i]) && i + 1 < tokens.length) return tokens[i + 1];
  }
  return null;
}
