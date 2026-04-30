# brchms-authz — BRCHMS Backend Testing CLI

A Node/TypeScript command-line tool for exercising and debugging the BRCHMS
backend end-to-end over HTTP. Today it ships one module, **authz**, which
covers the authorization engine (roles, assignments, impersonation, user
management, read/write tests, cross-org leakage, YAML scenario suites, and an
interactive REPL) plus CRUD wrappers for the core domain entities
(`person`, `group`, `event`, `group-member`, `org`) used in those tests.
The project is structured so that additional modules (routes, controllers,
cron jobs, …) can be added without touching the core.

## Install & build

```bash
cd brchms-authz-cli
npm install
npm run build
npm link              # optional — exposes `brchms-authz` globally
# or run in-place:
./dist/index.js --help
```

## Prerequisites on the backend

1. Apply the `impersonation` endpoint (already added to
   `brchms-backend/src/authorization/controllers/authorization.ts` +
   `routes/authorization.ts`).
2. Enable impersonation in your backend env:
   ```bash
   export AUTHORIZATION_ALLOW_IMPERSONATION=true
   ```

   Impersonation is **off by default** — never enable it in production
   without a separate review.
3. Start the backend: `cd brchms-backend && npm run dev`.

## Quickstart

```bash
# 1. Log in as a super-admin (its JWT is cached at ~/.brchms-authz/state.json)
brchms-authz login --email admin@example.com --url http://localhost:1337

# 2. Inspect state
brchms-authz whoami

# 3. See who has what
brchms-authz role list
brchms-authz assignments <userDocumentId>

# 4. Explain any authorization decision
brchms-authz self-test \
  --user <userDocumentId> \
  --entity api::person.person \
  --action find \
  --org <organizationDocumentId>

# 5. Impersonate another user, then test their access
brchms-authz impersonate <userDocumentId> --org <orgId> --reason "qa"
brchms-authz test read --as <userDocumentId> --entity api::person.person \
  --expect allow --expect-missing social_security_number

# 6. Cross-org leakage check
brchms-authz test cross-org \
  --as <userInOrgA> \
  --user-org <orgA> \
  --target-org <orgB> \
  --entity api::person.person \
  --expect deny

# 7. Run a full YAML scenario suite
brchms-authz scenario run scenarios/cascade-to-descendants.yaml

# 8. Interactive shell
brchms-authz repl
```

## Command reference

### Auth

- `login` — Interactive or flag-driven login via `/api/auth/local`. Caches the
  admin JWT plus `documentId`.
- `whoami` — Show base URL, admin user, active impersonation, default org.
- `logout` — Clear all cached state.

### Impersonation

- `impersonate <userId> [--org] [--ttl] [--reason]` — Mints a target-user JWT
  via `POST /api/authorization/impersonate`. Super-principal only. Audited.
- `unimpersonate` — Drop the impersonation session.

### Roles

- `role list | get <id> | create | update <id> | delete <id>`
- `role create` supports `--file role.json` for a full definition, or the flags
  `--id --name --description --parent --priority --aggregate --cascade`.

### User role assignments

- `assign <userId> <roleId> [-o <orgId>] [--expires <iso>]`
- `unassign <userId> <roleId> [-o <orgId>]`
- `assignments <userId>` — List all role bindings for the user.

### Users

Wraps the Strapi users-permissions `/api/users` endpoints using the admin JWT.
Identifiers accept a numeric id, `documentId`, email, or username interchangeably.

- `user list [-e <email>] [-u <username>] [-n <name>] [--confirmed true|false] [--blocked true|false] [--populate role] [--sort createdAt:desc] [--page N] [--page-size N]` — Paged, filterable table of users.
- `user get <identifier> [--populate role] [--with-roles]` — Full user details;
  `--with-roles` also fetches the user's authorization-role assignments.
- `user create -e <email> -u <username> -p <password> [--firstname] [--surname] [--role <pluginRoleId>] [--confirmed] [--blocked]` or `user create --file user.json`.
- `user update <identifier> [-e] [-u] [-p] [--firstname] [--surname] [--role <pluginRoleId>] [--confirmed true|false] [--blocked true|false]` or
  `--file patch.json`.
- `user delete <identifier> [-y|--yes]` — Prompts unless `--yes`.
- `user block <identifier>` / `user unblock <identifier>` — Shortcuts.
- `user search <term> [--page-size N]` — Contains-match across email, username,
  firstname, and surname.

> The admin JWT must come from a super-admin account (full users-permissions
> privileges). If you see `403 Forbidden`, grant the Authenticated role the
> `find / findOne / create / update / delete` permissions on the `User`
> collection in Strapi admin → Settings → Users & Permissions → Roles.

Examples:

```bash
brchms-authz user list -e @example.com --page-size 50
brchms-authz user get alice@example.com --with-roles
brchms-authz user create -e bob@example.com -u bob -p 'Secret123!' --confirmed
brchms-authz user update bob --blocked true
brchms-authz user search smith
brchms-authz user delete 42 --yes
```

### Organizations

Wraps `/api/organizations*` and the membership endpoints. Identifiers accept
numeric id, documentId, or `org_code` interchangeably.

- `org list [-n <name>] [-c <code>] [--parent <documentId>] [--level N] [--active true|false] [--populate parent,organization_type] [--sort spec] [--page N] [--page-size N]` — Paged, filterable table.
- `org get <identifier> [--populate parent,children,organization_type]`
- `org tree <identifier>` — Indented descendant tree.
- `org ancestors <identifier>` — Root → parent chain.
- `org descendants <identifier>` — Flat list of all descendants.
- `org accessible` — Organizations the active token (admin or impersonated user)
  can access (`/api/organizations/accessible`).
- `org use <identifier>` — Resolve and persist an organization as the default
  context. Every subsequent request sends `X-Organization-Id` automatically.
- `org clear` — Remove the persistent organization context.
- `org current` — Show the effective context (override > env > impersonation > defaultOrg).
- `org create -c <code> -n <name> [-d <desc>] [--parent <documentId>] [--type <nameOrDocumentId>] [--level N] [--inactive]` or `--file org.json`.
- `org update <identifier> [-c] [-n] [-d] [--parent] [--type <nameOrDocumentId>] [--active true|false]` or `--file patch.json`.
- `org delete <identifier> [-y|--yes]`.

`--type` accepts either an organization-type `documentId` or an existing
`org_type_name` (case-insensitive, e.g. `region`, `district`, `church`). Names
are resolved via `/api/organization-types`; ambiguous matches error out and
ask for the documentId.

Organization types (catalogue used by `--type`):

- `org types list [--page N] [--page-size N]`
- `org types create -n <name> [-d <description>]` — e.g. `region`, `district`, `church`.
- `org types delete <nameOrDocumentId> [-y]`

Seed the type catalogue once before creating organizations with `--type`:

```bash
brchms-authz org types create -n region   -d "Top-level region"
brchms-authz org types create -n district -d "District under a region"
brchms-authz org types create -n church   -d "Local church"
```

Members:

- `org members list <orgIdentifier>`
- `org members add <orgIdentifier> <userId> [--notes "..."] [--joined YYYY-MM-DD]`
- `org members remove <orgIdentifier> <userId> [-y]`
- `org members check <orgIdentifier> <userId>` — Boolean membership probe.

Examples:

```bash
brchms-authz org list --level 1 --populate parent
brchms-authz org get HQ --populate children
brchms-authz org tree HQ
brchms-authz org accessible
brchms-authz org create -c "BRANCH-01" -n "Branch 01" --parent <hqDocumentId>
brchms-authz org members add HQ 42 --notes "Onboarded by CLI"
```

### People

Wraps `/api/people` (`api::person.person`). Identifiers accept numeric id,
documentId, or email interchangeably.

- `person list [--firstname <s>] [--surname <s>] [--email <s>] [--phone <s>] [--sort spec] [--page N] [--page-size N]`
- `person get <identifier> [--populate spec]`
- `person create --firstname <s> --surname <s> [--othernames] [--preferred-name] [--email] [--phone] [--address] [--dob YYYY-MM-DD] [--gender male|female]` or `--file person.json`
- `person update <identifier> [<same flags as create>]` or `--file patch.json`
- `person delete <identifier> [-y|--yes]`

```bash
brchms-authz person list --surname Smith --page-size 50
brchms-authz person get alice@example.test
brchms-authz person create --firstname Alice --surname Smith --email alice@example.test
```

### Groups

Wraps `/api/groups` (`api::group.group`). Identifiers accept numeric id,
documentId, or `group_name` interchangeably.

- `group list [--name <s>] [--type <eq>] [--day <eq>] [--active true|false] [--page N] [--page-size N]`
- `group get <identifier> [--populate spec]`
- `group create --name <s> [--type] [--description] [--email] [--phone] [--day] [--start HH:MM] [--end HH:MM] [--location] [--capacity N] [--active true|false] [--parent <documentId>]` or `--file group.json`
- `group update <identifier> [<same flags>]` or `--file patch.json`
- `group delete <identifier> [-y|--yes]`
- `group hierarchy <identifier>` — `GET /api/groups/:documentId/hierarchy`
- `group statistics <identifier>` — `GET /api/groups/:documentId/statistics`
- `group generate-id <identifier>` — `POST /api/groups/:documentId/generate-group-id`

```bash
brchms-authz group list --type ministry
brchms-authz group hierarchy "Choir N1A"
brchms-authz group create --name "Choir N1A" --type ministry --day Sunday --start 09:00 --end 11:00
```

### Events

Wraps `/api/group-events` (`api::group-event.group-event`). Exposed under the
short alias `event`.

- `event list [--name <s>] [--group <documentId>] [--populate group] [--page N] [--page-size N]`
- `event get <identifier> [--populate group]`
- `event create --name <s> --group <groupDocumentId> [--description] [--start-date YYYY-MM-DD] [--end-date] [--start-time HH:MM] [--track-attendance true|false] [--collect-donations true|false] [--allow-pledges true|false] [--capacity N]` or `--file event.json`
- `event update <identifier> [<same flags>]` or `--file patch.json`
- `event delete <identifier> [-y|--yes]`

```bash
brchms-authz event list --group <choirDocumentId>
brchms-authz event create --name "Choir rehearsal" --group <choirDocumentId> --start-date 2026-05-01 --start-time 19:00
```

### Group memberships

Wraps `/api/group-memberships` (`api::group-membership.group-membership`).
Exposed under the short alias `group-member`.

- `group-member list [--group <documentId>] [--person <documentId>] [--status <eq>] [--type <eq>] [--populate person,group]`
- `group-member get <identifier>`
- `group-member create --person <documentId> --group <documentId> [--status active|inactive|...] [--type] [--role] [--joined <iso>]` or `--file membership.json`
- `group-member update <identifier> [<same flags>]` or `--file patch.json`
- `group-member delete <identifier> [-y|--yes]`

```bash
brchms-authz group-member list --group <choirDocumentId>
brchms-authz group-member create --person <aliceDocumentId> --group <choirDocumentId> --status active --role leader
```

### Diagnostic

- `self-test` — Full decision explanation: allowed/reason/applied roles/
  resolved fields/super-principal status.
- `check` — Thin allow-deny wrapper over `/api/authorization/check`.
- `audit` — Tail the authorization audit log.
- `engine stats` — Role & rule counts.

### Assertion tests

All `test *` subcommands mint a short-lived impersonation token for
`--as <userId>`, run the operation, and assert on the response.

- `test read --as --entity [--id] [-o] [--expect allow|deny] [--expect-status N] [--expect-fields a,b] [--expect-missing c,d] [--populate *]`
- `test list --as --entity [-o] [--expect-count N] [--expect-min N] [--expect-max N] [--expect-only-orgs a,b]`
- `test write --as --entity --op create|update|delete [--id] [--body file.json]`
- `test cross-org --as --user-org --target-org --entity [--expect]` — Convenience
  wrapper that sends `X-Organization-Id` and a foreign-org filter to detect leaks.

Exit code is 1 on assertion failure, so these integrate cleanly with CI.

### Scenario runner

- `scenario run <files...> [--keep] [--bail]` — Run YAML suites. Validates
  schema with `zod`. Fixtures (roles + assignments) are auto-torn-down
  unless `--keep` is passed.
- `scenario validate <file>` — Schema-check only.

#### Scenario schema

```yaml
name: "My scenario"
description: optional prose
fixtures:
  roles:
    - id: my-role
      name: My Role
      priority: 150
      cascade_to_descendants: true
      entityPermissions:
        - { entityType: "api::person.person", action: "*", level: "allow" }
  assignments:
    - { user: "<userDocId>", role: my-role, org: "<orgDocId>" }
steps:
  # -- self-test step --
  - name: admin can find people in home org
    selfTest:
      user: "<userDocId>"
      entity: api::person.person
      action: find
      org: "<orgDocId>"
    expect:
      allowed: true
      reasonContains: ancestor-cascade

  # -- HTTP read/list/write step (requires `as`) --
  - name: user can list in home org
    as: "<userDocId>"
    org: "<orgDocId>"
    list:
      entity: api::person.person
    expect:
      allowed: true
      minCount: 1
      onlyOrgs: ["<orgDocId>"]
      fieldsMissing: [social_security_number]

  # -- cross-org leakage check --
  - name: user cannot access foreign org
    as: "<userDocId>"
    crossOrg:
      entity: api::person.person
      userOrg: "<homeOrgId>"
      targetOrg: "<foreignOrgId>"
    expect:
      allowed: false
teardown: auto    # or 'none'
```

Shipped scenarios (under `scenarios/`):

- `super-admin-bypass.yaml` — Verifies the Phase 2 super-principal short-circuit.
- `org-scoped-admin.yaml` — Basic org-bound admin behavior.
- `cascade-to-descendants.yaml` — Regression guard for the Phase 3 ancestor-cascade resolver.
- `field-filtering-leak.yaml` — Regression guard for the Phase 1 cache-key/field-filter fixes.
- `populate-relation-leak.yaml` — Regression guard for the Phase 1 recursive populate filter.
- `cross-org-denial.yaml` — Core cross-org leakage denial.

Each ships with `REPLACE_*` placeholders — copy, substitute real documentIds,
and commit to your QA suite.

## Interactive REPL

```bash
brchms-authz repl
admin@localhost:1337 › impersonate <userId>
admin@localhost:1337 [as:alice in regionA] › self-test -e api::person.person -a find
admin@localhost:1337 [as:alice in regionA] › test list --as <userId> --entity api::person.person --expect allow
admin@localhost:1337 [as:alice in regionA] › unimpersonate
admin@localhost:1337 › exit
```

The REPL supports:

- **Tab completion** — top-level commands, sub-commands, flag names, and
  value completion for semantic flags (`--entity` → entity UIDs,
  `--expect-fields|--expect-missing|--populate` → field names of the
  preceding `--entity`, booleans → `true|false`). Press `Tab` once to
  complete or twice to list choices.
- **Command history** — arrow `↑` / `↓` cycles past commands; persisted to
  `~/.brchms-authz/history` (mode 0600, dedup, max 1000 entries).
- **`hint <entity>`** — Prints the fields and relations of a given entity
  from the backend's generated schema (e.g. `hint api::person.person`).
  With no argument, lists all known entity UIDs.

Type `help` for the full command list. All subcommands accept the same flags
as the non-interactive versions.

### Schema-driven completion

Tab completion pulls entity UIDs and field names from the backend's
`gen-files/generated/entity-schema.json`. The loader searches in this order:

1. `$BRCHMS_BACKEND_PATH/gen-files/generated/entity-schema.json`
2. `<repo-root>/brchms-backend/gen-files/generated/entity-schema.json` (auto-detected when the CLI lives in the standard monorepo)
3. No schema — completion silently degrades.

Rebuild the schema in the backend (`npm run build` in brchms-backend) to pick
up newly added entities/fields.

## Project layout

```
src/
  core/         shared infra (http, state, output, assertions, cli, module contract)
  schema/       loader + types for the backend's generated entity/route schemas
  repl/         REPL entry, prompt rendering, history, tab completer
  modules/
    authz/      authorization-engine module (commands + scenarios)
    _template/  skeleton for future modules (future work)
  index.ts      CLI entry point (#!/usr/bin/env node)
```

**Adding a new module** (e.g. a `routes` module that tests backend route
definitions): create `src/modules/<name>/` with an `index.ts` that exports a
`BrchmsModule` (see `src/core/module.ts`) registering its own commands.
Then list it in `src/index.ts` next to `authzModule`. Modules may declare
`replHelp()` to add lines to the REPL `help` output and `replCompletions()`
to surface tab-completion hints for their sub-commands.

## Flags

Global:

- `-v, --verbose` — Print every HTTP request/response.
- `--json` — Emit JSON on stdout instead of human-readable tables (ideal for
  piping to `jq` or scripting).
- `-o, --org <documentId>` — Send `X-Organization-Id` with every request for
  this invocation. Overrides `defaultOrg` and the impersonation org. Useful
  for super-admins who want to see what users in a specific church see.

## Organization context

The BRCHMS backend resolves the active organization from the
`X-Organization-Id` header (also from query filters or impersonation org).
The CLI auto-attaches this header for every request based on the following
precedence:

1. Per-call header set by the calling command (highest).
2. `--org <documentId>` global flag (per-invocation override).
3. `BRCHMS_AUTHZ_ORG` environment variable.
4. The active impersonation session's `organizationId`.
5. The persistent `defaultOrg` set via `org use`.
6. None — request goes without the header.

This lets a super-admin run e.g. `person list -o <churchDocumentId>` and see
the people scoped to that church even though their own home org has none.
The auth engine still short-circuits for super-principals, so this is purely
a context selector — the request will succeed regardless of membership.

```bash
# One-shot override:
brchms-authz person list --org <churchDocumentId>

# Persist for the whole REPL session:
brchms-authz org use <churchDocumentId>     # accepts id, documentId or org_code
brchms-authz person list                    # now scoped to that org
brchms-authz org current                    # show effective context
brchms-authz org clear                      # remove the persistent context
```

In the REPL, the prompt shows the active context:

```
admin@localhost:1337 [org:abc123def456] › person list
```

## Exit codes

| Code | Meaning                                                        |
| ---: | -------------------------------------------------------------- |
|    0 | OK / all tests passed                                          |
|    1 | Assertion failure in a `test *` or `scenario run` command  |
|    2 | CLI error (bad arguments, HTTP error, filesystem error)        |
|    3 | Authentication error (not logged in, bad credentials, 401/403) |

## State file

`~/.brchms-authz/state.json` (mode 0600) holds the base URL, the admin JWT
and the active impersonation token. Delete it to fully reset.
`~/.brchms-authz/history` (mode 0600) holds the REPL command history.
