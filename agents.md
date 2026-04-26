# brchms-authz-cli — Agent Instructions

This package is a thin REST client over `brchms-backend`. Its primary job is
to make the authorization engine, plus other backend features, fully
testable from the terminal — manually via the REPL, or automated via YAML
scenarios.

## Project shape

```
src/
  core/                shared infra (http, state, output, assertions, module
                       contract, generic entity-command builder)
  schema/              loader for the backend's generated entity / route
                       schemas (used by the REPL for tab completion + `hint`)
  repl/                REPL entry, prompt, history, completer
  modules/
    authz/             authorization-engine module (commands + scenarios)
    _template/         skeleton for future modules
  index.ts             CLI entry (#!/usr/bin/env node)
```

Each domain area is a "module" implementing the `BrchmsModule` contract from
[src/core/module.ts](src/core/module.ts). Today there is one module
(`authz`); future ones (e.g. `routes`, `cron`) live under `src/modules/`.

## When to add a new entity command

If the backend exposes a Strapi v5 collection type and you want to manage it
from the REPL, add `src/modules/authz/commands/<name>.ts` using
`buildEntityCommand()` from [src/core/entity-command.ts](src/core/entity-command.ts).
This gives you list / get / create / update / delete for free. Then:

1. Register the command in [src/modules/authz/index.ts](src/modules/authz/index.ts).
2. Add a one-line summary to that module's `replHelp()`.
3. Add the new subcommand names to `replCompletions().subcommands`.

For custom routes on the entity (e.g. `/api/groups/:id/hierarchy`), append
extra `.command(...)` calls to the `Command` returned by `buildEntityCommand`.
See [src/modules/authz/commands/group.ts](src/modules/authz/commands/group.ts).

## Verification after changes

```bash
npm run build                                            # tsc + copy YAML scenarios into dist/
node ./dist/index.js <command> --help                    # smoke-test help
node ./dist/index.js <command> list --page-size 5        # smoke-test data path (requires backend + login)
```

## Conventions

- All new commands use admin JWT (`auth: 'admin'`) unless they specifically
  test impersonation behaviour.
- Identifier resolution should accept numeric id, `documentId`, and an
  optional lookup field (email/code/etc.). Use the `lookupField` config in
  `EntityCommandConfig` for the third option.
- Strapi v5 wraps responses in `{ data, meta }` for some routes and not
  others. Use `unwrapBody` from `entity-command.ts` to handle both.
- Output: prefer `printResult(rows, () => printTable(...))` over hand-rolled
  console output so `--json` mode keeps working.
- Errors: always `try/catch` and call `process.exit(EXIT.CLI_ERROR)` on
  failure — the REPL intercepts these so the shell stays alive.

## Scenarios

YAML scenarios live under
[src/modules/authz/scenarios/](src/modules/authz/scenarios/). They support
fixture roles + assignments and `selfTest / read / list / write / crossOrg`
steps. The schema is defined with `zod` in
[src/modules/authz/commands/scenario.ts](src/modules/authz/commands/scenario.ts).

When the backend's role schema or entity-schema changes, update the scenario
zod schema and any affected fixtures.
