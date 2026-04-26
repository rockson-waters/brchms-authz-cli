/**
 * Generic entity CRUD command builder for Strapi v5 collection types.
 *
 * Given an entity descriptor it returns a `commander.Command` exposing
 * `list`, `get`, `create`, `update`, `delete`. Caller can attach extra
 * subcommands (e.g. group hierarchy) afterwards.
 *
 * All requests use the admin JWT. Identifiers accept numeric id or
 * documentId; fall back to a configurable lookup field (e.g. `org_code`).
 */

import * as fs from 'fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { http, expectOk } from './http';
import { pass, fail, info, printResult, printTable, EXIT } from './output';

export interface EntityCommandConfig {
  /** Top-level command name (e.g. "person"). */
  name: string;
  /** One-line description. */
  description: string;
  /** Strapi REST collection path (e.g. "/api/people"). */
  basePath: string;
  /** Columns shown in `list` table: [headerLabel, fieldKey]. */
  listColumns: Array<[string, string]>;
  /** Filter flags supported by `list` (Strapi $containsi). */
  filterFlags?: Array<{ flag: string; field: string; description?: string; mode?: 'eq' | 'containsi' }>;
  /** Sort key or default sort. */
  defaultSort?: string;
  /** Default populate spec. */
  defaultPopulate?: string;
  /** Lookup field used as alternative identifier (e.g. "org_code", "email"). */
  lookupField?: string;
  /** Build a payload from `--flag` options (without --file). */
  flagsToCreate?: Array<{ flag: string; field: string; description?: string; type?: 'string' | 'number' | 'boolean' }>;
  /** Optional: print extra detail in `get` formatter. */
  formatGet?: (entity: any) => void;
}

function unwrap(body: any): any {
  if (body && typeof body === 'object' && 'data' in body) return body.data;
  return body;
}

function val(obj: any, path: string): any {
  return path.split('.').reduce((a, k) => (a == null ? a : a[k]), obj);
}

function attachOptions(cmd: Command, flags: EntityCommandConfig['flagsToCreate'] = []) {
  for (const f of flags) {
    const desc = f.description || f.field;
    if (f.type === 'number') cmd.option(`${f.flag} <n>`, desc, (v: string) => parseInt(v, 10));
    else if (f.type === 'boolean') cmd.option(`${f.flag} <true|false>`, desc);
    else cmd.option(`${f.flag} <value>`, desc);
  }
  cmd.option('--file <file>', 'Path to JSON payload (overrides flags)');
  return cmd;
}

function flagsToBody(opts: any, flags: EntityCommandConfig['flagsToCreate'] = []): any {
  const data: any = {};
  for (const f of flags) {
    const key = f.flag.replace(/^-+/, '').replace(/^--/, '').replace(/^-/, '');
    const camel = key.replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
    if (opts[camel] === undefined) continue;
    let v: any = opts[camel];
    if (f.type === 'boolean') v = v === 'true' || v === true;
    if (f.type === 'number' && typeof v === 'string') v = parseInt(v, 10);
    data[f.field] = v;
  }
  return data;
}

async function resolveByIdentifier(
  basePath: string,
  identifier: string,
  lookupField?: string,
): Promise<{ documentId: string; entity: any }> {
  // Numeric id → fetch via filter
  if (/^\d+$/.test(identifier)) {
    const r = await http.get<any>(basePath, {
      auth: 'admin',
      query: { 'filters[id][$eq]': identifier, 'pagination[pageSize]': 1 },
    });
    if (r.status >= 200 && r.status < 300) {
      const arr = unwrap(r.body);
      if (Array.isArray(arr) && arr.length) return { documentId: arr[0].documentId, entity: arr[0] };
    }
  }
  // Treat as documentId
  const direct = await http.get<any>(`${basePath}/${identifier}`, { auth: 'admin' });
  if (direct.status >= 200 && direct.status < 300) {
    const e = unwrap(direct.body);
    if (e?.documentId) return { documentId: e.documentId, entity: e };
  }
  // Lookup field fallback
  if (lookupField) {
    const r = await http.get<any>(basePath, {
      auth: 'admin',
      query: { [`filters[${lookupField}][$eq]`]: identifier, 'pagination[pageSize]': 1 },
    });
    if (r.status >= 200 && r.status < 300) {
      const arr = unwrap(r.body);
      if (Array.isArray(arr) && arr.length) return { documentId: arr[0].documentId, entity: arr[0] };
    }
  }
  throw new Error(`Not found in ${basePath}: ${identifier}`);
}

export function buildEntityCommand(parent: Command, cfg: EntityCommandConfig): Command {
  const root = parent.command(cfg.name).description(cfg.description);

  // ---- list ----
  const list = root.command('list').description(`List ${cfg.name} records`);
  list.option('--page <n>', 'Page', (v: string) => parseInt(v, 10), 1);
  list.option('--page-size <n>', 'Page size', (v: string) => parseInt(v, 10), 25);
  list.option('--sort <spec>', 'Sort', cfg.defaultSort);
  list.option('--populate <spec>', 'Populate', cfg.defaultPopulate);
  for (const f of cfg.filterFlags || []) {
    list.option(`${f.flag} <text>`, f.description || f.field);
  }
  list.action(async (opts) => {
    try {
      const query: Record<string, any> = {
        'pagination[page]': opts.page,
        'pagination[pageSize]': opts.pageSize,
      };
      if (opts.sort) query['sort'] = opts.sort;
      if (opts.populate) query['populate'] = opts.populate;
      for (const f of cfg.filterFlags || []) {
        const camel = f.flag.replace(/^-+/, '').replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
        const v = opts[camel];
        if (v === undefined) continue;
        const op = f.mode === 'eq' ? '$eq' : '$containsi';
        query[`filters[${f.field}][${op}]`] = v;
      }
      const res = await http.get<any>(cfg.basePath, { auth: 'admin', query });
      expectOk(res);
      const rows = unwrap(res.body) || [];
      printResult(rows, () => {
        printTable(
          cfg.listColumns.map(([h]) => h),
          rows.map((r: any) => cfg.listColumns.map(([, k]) => val(r, k) ?? '')),
        );
        info(`${rows.length} ${cfg.name}${rows.length === 1 ? '' : 's'}`);
      });
    } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
  });

  // ---- get ----
  root.command('get <identifier>')
    .description(`Get a ${cfg.name} by id, documentId${cfg.lookupField ? `, or ${cfg.lookupField}` : ''}`)
    .option('--populate <spec>', 'Populate', cfg.defaultPopulate)
    .action(async (identifier: string, opts) => {
      try {
        const { documentId } = await resolveByIdentifier(cfg.basePath, identifier, cfg.lookupField);
        const res = await http.get<any>(`${cfg.basePath}/${documentId}`, {
          auth: 'admin',
          query: opts.populate ? { populate: opts.populate } : {},
        });
        expectOk(res);
        const ent = unwrap(res.body);
        printResult(ent, () => {
          if (cfg.formatGet) cfg.formatGet(ent);
          else console.log(JSON.stringify(ent, null, 2));
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // ---- create ----
  const create = root.command('create').description(`Create a ${cfg.name}`);
  attachOptions(create, cfg.flagsToCreate);
  create.action(async (opts) => {
    try {
      let body: any;
      if (opts.file) {
        body = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
      } else {
        const data = flagsToBody(opts, cfg.flagsToCreate);
        if (Object.keys(data).length === 0) throw new Error('No fields provided (use flags or --file)');
        body = { data };
      }
      const res = await http.post<any>(cfg.basePath, body, { auth: 'admin' });
      expectOk(res, `${cfg.name} create`);
      const ent = unwrap(res.body);
      pass(`${cfg.name} created (documentId=${ent?.documentId ?? '?'}, id=${ent?.id ?? '?'}).`);
      printResult(ent);
    } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
  });

  // ---- update ----
  const update = root.command('update <identifier>').description(`Update a ${cfg.name}`);
  attachOptions(update, cfg.flagsToCreate);
  update.action(async (identifier: string, opts) => {
    try {
      const { documentId } = await resolveByIdentifier(cfg.basePath, identifier, cfg.lookupField);
      let body: any;
      if (opts.file) {
        body = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
      } else {
        const data = flagsToBody(opts, cfg.flagsToCreate);
        if (Object.keys(data).length === 0) throw new Error('No update fields provided');
        body = { data };
      }
      const res = await http.put<any>(`${cfg.basePath}/${documentId}`, body, { auth: 'admin' });
      expectOk(res, `${cfg.name} update`);
      pass(`${cfg.name} ${documentId} updated.`);
      printResult(unwrap(res.body));
    } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
  });

  // ---- delete ----
  root.command('delete <identifier>')
    .description(`Delete a ${cfg.name}`)
    .option('-y, --yes', 'Skip confirmation')
    .action(async (identifier: string, opts) => {
      try {
        const { documentId } = await resolveByIdentifier(cfg.basePath, identifier, cfg.lookupField);
        if (!opts.yes) {
          const { confirm } = await import('@inquirer/prompts');
          const ok = await confirm({ message: `Delete ${cfg.name} ${documentId}?`, default: false });
          if (!ok) { info('Cancelled.'); return; }
        }
        const res = await http.del<any>(`${cfg.basePath}/${documentId}`, { auth: 'admin' });
        expectOk(res, `${cfg.name} delete`);
        pass(`${cfg.name} ${documentId} deleted.`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  return root;
}

export { resolveByIdentifier, unwrap as unwrapBody };
// Quiet "unused" lint without removing the import (chalk is used by formatGet impls)
void chalk;
