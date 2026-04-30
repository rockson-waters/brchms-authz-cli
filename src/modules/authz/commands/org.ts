/**
 * Organization management commands — wraps `/api/organizations*` plus the
 * hierarchy and member endpoints. Useful both as a CRUD helper and to seed
 * org context for authorization tests.
 *
 * Identifiers accept numeric id, documentId, or org_code interchangeably.
 */

import * as fs from 'fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { http, expectOk } from '../../../core/http';
import { pass, fail, info, printResult, printTable, EXIT } from '../../../core/output';
import { loadState, updateState } from '../../../core/state';

function buildQuery(opts: any): Record<string, any> {
  const q: Record<string, any> = {
    'pagination[pageSize]': opts.pageSize ?? 25,
    'pagination[page]': opts.page ?? 1,
  };
  if (opts.name) q['filters[org_name][$containsi]'] = opts.name;
  if (opts.code) q['filters[org_code][$containsi]'] = opts.code;
  if (opts.parent !== undefined) q['filters[parent][documentId][$eq]'] = opts.parent;
  if (opts.level !== undefined) q['filters[level][$eq]'] = opts.level;
  if (opts.active !== undefined) q['filters[is_active][$eq]'] = opts.active;
  if (opts.populate) q['populate'] = opts.populate;
  if (opts.sort) q['sort'] = opts.sort;
  return q;
}

/**
 * Resolve an organization identifier (numeric id, documentId, or org_code)
 * to its `documentId` (most endpoints prefer documentId in Strapi v5).
 */
async function resolveOrg(identifier: string): Promise<{ documentId: string; org: any }> {
  // If it looks like a documentId (alphanumeric, 24+ chars typical), try direct fetch first.
  if (/^[a-z0-9]{20,}$/i.test(identifier)) {
    const res = await http.get<any>(`/api/organizations/${identifier}`, { auth: 'admin' });
    if (res.status >= 200 && res.status < 300) {
      const o = res.body?.data || res.body;
      return { documentId: o.documentId, org: o };
    }
  }
  // Try by org_code
  const byCode = await http.get<any>(`/api/organizations/code/${encodeURIComponent(identifier)}`, { auth: 'admin' });
  if (byCode.status >= 200 && byCode.status < 300) {
    const o = byCode.body?.data || byCode.body;
    if (o?.documentId) return { documentId: o.documentId, org: o };
  }
  // Fall back: numeric id via filter
  const filter = /^\d+$/.test(identifier)
    ? { 'filters[id][$eq]': identifier }
    : { 'filters[documentId][$eq]': identifier };
  const list = await http.get<any>('/api/organizations', { auth: 'admin', query: { ...filter, 'pagination[pageSize]': 1 } });
  if (list.status >= 200 && list.status < 300) {
    const arr = list.body?.data || (Array.isArray(list.body) ? list.body : []);
    if (Array.isArray(arr) && arr.length > 0) return { documentId: arr[0].documentId, org: arr[0] };
  }
  throw new Error(`Organization not found: ${identifier}`);
}

function unwrap(body: any): any {
  // Strapi v5 returns either { data, meta } or the raw object/array.
  if (body && typeof body === 'object' && 'data' in body) return body.data;
  return body;
}

/**
 * Resolve an organization-type identifier (documentId or org_type_name) to its
 * documentId. Backend expects a documentId for the `organization_type` field;
 * users typically pass a friendly name like "region" / "church".
 */
async function resolveOrgType(identifier: string): Promise<string> {
  // Accept obvious documentIds as-is.
  if (/^[a-z0-9]{20,}$/i.test(identifier)) return identifier;

  // Try exact (case-insensitive) match on org_type_name.
  const res = await http.get<any>('/api/organization-types', {
    auth: 'admin',
    query: {
      'filters[org_type_name][$eqi]': identifier,
      'pagination[pageSize]': 5,
    },
  });
  if (res.status >= 200 && res.status < 300) {
    const arr = res.body?.data || (Array.isArray(res.body) ? res.body : []);
    if (Array.isArray(arr) && arr.length > 0 && arr[0].documentId) {
      return arr[0].documentId;
    }
  }
  // Fall back to a contains match in case the user passed e.g. "region" but the
  // backend stores "Region" / "Regional".
  const fallback = await http.get<any>('/api/organization-types', {
    auth: 'admin',
    query: {
      'filters[org_type_name][$containsi]': identifier,
      'pagination[pageSize]': 5,
    },
  });
  if (fallback.status >= 200 && fallback.status < 300) {
    const arr = fallback.body?.data || (Array.isArray(fallback.body) ? fallback.body : []);
    if (Array.isArray(arr) && arr.length === 1 && arr[0].documentId) {
      return arr[0].documentId;
    }
    if (Array.isArray(arr) && arr.length > 1) {
      const names = arr.map((t: any) => t.org_type_name).join(', ');
      throw new Error(
        `Ambiguous organization type "${identifier}" — matches: ${names}. ` +
          'Pass the documentId or a more specific name.'
      );
    }
  }
  throw new Error(
    `Organization type not found: "${identifier}". ` +
      'Pass a documentId or an existing org_type_name (see `org types list`).'
  );
}

export function registerOrgCommands(program: Command): void {
  const org = program.command('org').description('List and manage organizations (/api/organizations)');

  org.command('list')
    .description('List organizations with optional filters and pagination')
    .option('-n, --name <text>', 'Filter: org_name contains (case-insensitive)')
    .option('-c, --code <text>', 'Filter: org_code contains (case-insensitive)')
    .option('--parent <documentId>', 'Filter: direct parent documentId')
    .option('--level <n>', 'Filter: hierarchy level', (v: string) => parseInt(v, 10))
    .option('--active <true|false>', 'Filter by is_active')
    .option('--populate <spec>', 'Populate relations, e.g. "parent,organization_type"')
    .option('--sort <spec>', 'Sort, e.g. "level:asc,org_name:asc"')
    .option('--page <n>', 'Page number', (v: string) => parseInt(v, 10), 1)
    .option('--page-size <n>', 'Page size', (v: string) => parseInt(v, 10), 25)
    .action(async (opts) => {
      try {
        if (opts.active) opts.active = opts.active === 'true';
        const res = await http.get<any>('/api/organizations', { auth: 'admin', query: buildQuery(opts) });
        expectOk(res);
        const rows: any[] = unwrap(res.body) || [];
        printResult(rows, () => {
          printTable(
            ['ID', 'documentId', 'Code', 'Name', 'Level', 'Parent', 'Active'],
            rows.map(o => [
              o.id, o.documentId, o.org_code, o.org_name,
              o.level ?? '',
              o.parent?.org_code || o.parent?.documentId || '',
              o.is_active === false ? chalk.red('no') : 'yes',
            ])
          );
          info(`${rows.length} organization${rows.length === 1 ? '' : 's'}`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('get <identifier>')
    .description('Get an organization by numeric id, documentId, or org_code')
    .option('--populate <spec>', 'Populate relations', 'parent,children,organization_type')
    .action(async (identifier: string, opts) => {
      try {
        const { documentId } = await resolveOrg(identifier);
        const res = await http.get<any>(`/api/organizations/${documentId}`, {
          auth: 'admin',
          query: { populate: opts.populate },
        });
        expectOk(res);
        const o = unwrap(res.body);
        printResult(o, () => {
          console.log(chalk.bold('Organization'));
          console.log(`  id:             ${o.id}`);
          console.log(`  documentId:     ${o.documentId}`);
          console.log(`  org_code:       ${o.org_code}`);
          console.log(`  org_name:       ${o.org_name}`);
          console.log(`  level:          ${o.level ?? chalk.dim('—')}`);
          console.log(`  hierarchy_path: ${o.hierarchy_path ?? chalk.dim('—')}`);
          console.log(`  parent:         ${o.parent?.org_code || o.parent?.documentId || chalk.dim('—')}`);
          console.log(`  type:           ${o.organization_type?.type_name || chalk.dim('—')}`);
          console.log(`  is_active:      ${o.is_active === false ? chalk.red('no') : 'yes'}`);
          if (Array.isArray(o.children) && o.children.length) {
            console.log(chalk.bold('\nChildren'));
            printTable(
              ['documentId', 'Code', 'Name'],
              o.children.map((c: any) => [c.documentId, c.org_code, c.org_name])
            );
          }
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('tree <identifier>')
    .description('Print the descendant tree of an organization')
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveOrg(identifier);
        const res = await http.get<any>(`/api/organizations/${documentId}/tree`, { auth: 'admin' });
        expectOk(res);
        const tree = unwrap(res.body);
        // Backend returns an array (forest) — normalise to a list of root nodes.
        const roots: any[] = Array.isArray(tree) ? tree : tree ? [tree] : [];
        printResult(roots, () => {
          if (roots.length === 0) {
            info('(empty tree)');
            return;
          }
          const printNode = (node: any, depth = 0) => {
            const prefix = depth === 0 ? '' : '  '.repeat(depth - 1) + '└─ ';
            console.log(`${prefix}${chalk.cyan(node.org_code || '?')}  ${node.org_name || ''}  ${chalk.dim(node.documentId || '')}`);
            for (const child of node.children || []) printNode(child, depth + 1);
          };
          for (const root of roots) printNode(root);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('ancestors <identifier>')
    .description('List the ancestors of an organization (root → parent)')
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveOrg(identifier);
        const res = await http.get<any>(`/api/organizations/${documentId}/ancestors`, { auth: 'admin' });
        expectOk(res);
        const rows = unwrap(res.body) || [];
        printResult(rows, () => {
          printTable(
            ['Level', 'Code', 'Name', 'documentId'],
            rows.map((o: any) => [o.level, o.org_code, o.org_name, o.documentId])
          );
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('descendants <identifier>')
    .description('List the descendants of an organization (flat)')
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveOrg(identifier);
        const res = await http.get<any>(`/api/organizations/${documentId}/descendants`, { auth: 'admin' });
        expectOk(res);
        const rows = unwrap(res.body) || [];
        printResult(rows, () => {
          printTable(
            ['Level', 'Code', 'Name', 'documentId'],
            rows.map((o: any) => [o.level, o.org_code, o.org_name, o.documentId])
          );
          info(`${rows.length} descendant${rows.length === 1 ? '' : 's'}`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('accessible')
    .description('Organizations the current admin (or impersonated user) can access')
    .action(async () => {
      try {
        const res = await http.get<any>('/api/organizations/accessible', { auth: 'auto' });
        expectOk(res);
        const rows = unwrap(res.body) || [];
        printResult(rows, () => {
          printTable(
            ['ID', 'Code', 'Name', 'Level'],
            rows.map((o: any) => [o.id, o.org_code, o.org_name, o.level ?? ''])
          );
          info(`${rows.length} accessible organization${rows.length === 1 ? '' : 's'}`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('use <identifier>')
    .description('Set the persistent organization context (sent as X-Organization-Id on every request).')
    .action(async (identifier: string) => {
      try {
        const { documentId, org: o } = await resolveOrg(identifier);
        updateState({ defaultOrg: documentId });
        pass(`Organization context set to ${o.org_name || o.org_code || documentId} (documentId=${documentId}).`);
        info('All subsequent requests will send X-Organization-Id automatically. Override per-call with --org or clear with `org clear`.');
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('clear')
    .description('Clear the persistent organization context.')
    .action(async () => {
      try {
        updateState({ defaultOrg: null });
        pass('Organization context cleared.');
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('current')
    .description('Show the active organization context (override > env > impersonation > defaultOrg).')
    .action(async () => {
      const s = loadState();
      const env = process.env.BRCHMS_AUTHZ_ORG;
      const imp = s.impersonation?.organizationId || null;
      const def = s.defaultOrg;
      printResult({ env, impersonation: imp, defaultOrg: def }, () => {
        console.log(`${chalk.bold('Default org')}:    ${def ?? chalk.dim('—')}`);
        console.log(`${chalk.bold('Impersonation')}:  ${imp ?? chalk.dim('—')}`);
        console.log(`${chalk.bold('Env override')}:   ${env ?? chalk.dim('—')}`);
        info('Per-call --org always wins.');
      });
    });

  org.command('create')
    .description('Create an organization. Use flags or --file <org.json>.')
    .option('-c, --code <code>')
    .option('-n, --name <name>')
    .option('-d, --description <text>')
    .option('--parent <documentId>', 'Parent organization documentId')
    .option('--type <nameOrDocumentId>', 'Organization type name (e.g. "region") or documentId')
    .option('--level <n>', 'Explicit level (otherwise computed by backend)', (v: string) => parseInt(v, 10))
    .option('--inactive', 'Create as inactive', false)
    .option('--file <file>', 'Path to JSON payload (overrides flags)')
    .action(async (opts) => {
      try {
        let body: any;
        if (opts.file) {
          body = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
        } else {
          if (!opts.code || !opts.name) throw new Error('--code and --name are required (or use --file)');
          body = {
            data: {
              org_code: opts.code,
              org_name: opts.name,
              description: opts.description,
              level: opts.level,
              is_active: !opts.inactive,
            },
          };
          if (opts.parent) body.data.parent = opts.parent;
          if (opts.type) body.data.organization_type = await resolveOrgType(opts.type);
        }
        const res = await http.post<any>('/api/organizations', body, { auth: 'admin' });
        expectOk(res, 'org create');
        const o = unwrap(res.body);
        pass(`Organization ${o.org_code} (documentId=${o.documentId}) created.`);
        printResult(o);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('update <identifier>')
    .description('Update an organization. Flags or --file <patch.json>.')
    .option('-c, --code <code>')
    .option('-n, --name <name>')
    .option('-d, --description <text>')
    .option('--parent <documentId>')
    .option('--type <nameOrDocumentId>', 'Organization type name or documentId')
    .option('--active <true|false>')
    .option('--file <file>')
    .action(async (identifier: string, opts) => {
      try {
        const { documentId } = await resolveOrg(identifier);
        let body: any;
        if (opts.file) {
          body = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
        } else {
          const data: any = {};
          if (opts.code !== undefined) data.org_code = opts.code;
          if (opts.name !== undefined) data.org_name = opts.name;
          if (opts.description !== undefined) data.description = opts.description;
          if (opts.parent !== undefined) data.parent = opts.parent;
          if (opts.type !== undefined) data.organization_type = await resolveOrgType(opts.type);
          if (opts.active !== undefined) data.is_active = opts.active === 'true';
          if (Object.keys(data).length === 0) throw new Error('No update fields provided');
          body = { data };
        }
        const res = await http.put<any>(`/api/organizations/${documentId}`, body, { auth: 'admin' });
        expectOk(res, 'org update');
        pass(`Organization ${documentId} updated.`);
        printResult(unwrap(res.body));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  org.command('delete <identifier>')
    .description('Delete an organization. Prompts unless --yes.')
    .option('-y, --yes', 'Skip confirmation prompt')
    .action(async (identifier: string, opts) => {
      try {
        const { documentId, org: o } = await resolveOrg(identifier);
        if (!opts.yes) {
          const { confirm } = await import('@inquirer/prompts');
          const ok = await confirm({
            message: `Delete organization ${o.org_code || o.org_name} (documentId=${documentId})?`,
            default: false,
          });
          if (!ok) { info('Cancelled.'); return; }
        }
        const res = await http.del<any>(`/api/organizations/${documentId}`, { auth: 'admin' });
        expectOk(res, 'org delete');
        pass(`Organization ${documentId} deleted.`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // ---- Members ---------------------------------------------------------

  const members = org.command('members').description('Manage organization membership');

  members.command('list <orgIdentifier>')
    .description("List members of an organization")
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveOrg(identifier);
        const res = await http.get<any>(`/api/organizations/${documentId}/members`, { auth: 'admin' });
        expectOk(res);
        const rows = unwrap(res.body) || [];
        printResult(rows, () => {
          printTable(
            ['Member ID', 'User ID', 'Username', 'Email', 'Active', 'Joined'],
            rows.map((m: any) => [
              m.id ?? m.documentId,
              m.user?.id ?? m.user?.documentId ?? '',
              m.user?.username || '',
              m.user?.email || '',
              m.is_active === false ? chalk.red('no') : 'yes',
              m.joined_date || '',
            ])
          );
          info(`${rows.length} member${rows.length === 1 ? '' : 's'}`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  members.command('add <orgIdentifier> <userId>')
    .description('Add a user to an organization (userId is the numeric users-permissions id)')
    .option('--notes <text>')
    .option('--joined <YYYY-MM-DD>')
    .action(async (orgIdent: string, userId: string, opts) => {
      try {
        const { documentId } = await resolveOrg(orgIdent);
        const body: any = { data: { user: parseInt(userId, 10) || userId } };
        if (opts.notes) body.data.notes = opts.notes;
        if (opts.joined) body.data.joined_date = opts.joined;
        const res = await http.post<any>(`/api/organizations/${documentId}/members`, body, { auth: 'admin' });
        expectOk(res, 'add member');
        pass(`User ${userId} added to org ${documentId}.`);
        printResult(unwrap(res.body));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  members.command('remove <orgIdentifier> <userId>')
    .description('Remove a user from an organization')
    .option('-y, --yes', 'Skip confirmation prompt')
    .action(async (orgIdent: string, userId: string, opts) => {
      try {
        const { documentId } = await resolveOrg(orgIdent);
        if (!opts.yes) {
          const { confirm } = await import('@inquirer/prompts');
          const ok = await confirm({ message: `Remove user ${userId} from org ${documentId}?`, default: false });
          if (!ok) { info('Cancelled.'); return; }
        }
        const res = await http.del<any>(`/api/organizations/${documentId}/members/${userId}`, { auth: 'admin' });
        expectOk(res, 'remove member');
        pass(`User ${userId} removed from org ${documentId}.`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  members.command('check <orgIdentifier> <userId>')
    .description('Check whether a user is a member of an organization')
    .action(async (orgIdent: string, userId: string) => {
      try {
        const { documentId } = await resolveOrg(orgIdent);
        const res = await http.get<any>(`/api/organizations/${documentId}/members/${userId}`, { auth: 'admin' });
        expectOk(res);
        printResult(unwrap(res.body), () => {
          const data = unwrap(res.body);
          const isMember = data?.isMember ?? !!data;
          if (isMember) pass(`User ${userId} IS a member of org ${documentId}.`);
          else fail(`User ${userId} is NOT a member of org ${documentId}.`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // ---- Organization types ---------------------------------------------

  const types = org.command('types').description('Manage organization types (/api/organization-types)');

  types.command('list')
    .description('List organization types')
    .option('--page <n>', 'Page number', (v: string) => parseInt(v, 10), 1)
    .option('--page-size <n>', 'Page size', (v: string) => parseInt(v, 10), 50)
    .action(async (opts) => {
      try {
        const res = await http.get<any>('/api/organization-types', {
          auth: 'admin',
          query: {
            'pagination[page]': opts.page,
            'pagination[pageSize]': opts.pageSize,
          },
        });
        expectOk(res);
        const rows: any[] = unwrap(res.body) || [];
        printResult(rows, () => {
          printTable(
            ['ID', 'documentId', 'Name', 'Description'],
            rows.map((t: any) => [t.id, t.documentId, t.org_type_name, t.description || ''])
          );
          info(`${rows.length} organization type${rows.length === 1 ? '' : 's'}`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  types.command('create')
    .description('Create an organization type')
    .requiredOption('-n, --name <name>', 'org_type_name (e.g. "region", "district", "church")')
    .option('-d, --description <text>')
    .action(async (opts) => {
      try {
        const body = { data: { org_type_name: opts.name, description: opts.description } };
        const res = await http.post<any>('/api/organization-types', body, { auth: 'admin' });
        expectOk(res, 'org types create');
        const t = unwrap(res.body);
        pass(`Organization type "${t.org_type_name}" (documentId=${t.documentId}) created.`);
        printResult(t);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  types.command('delete <nameOrDocumentId>')
    .description('Delete an organization type')
    .option('-y, --yes', 'Skip confirmation prompt')
    .action(async (identifier: string, opts) => {
      try {
        const documentId = await resolveOrgType(identifier);
        if (!opts.yes) {
          const { confirm } = await import('@inquirer/prompts');
          const ok = await confirm({
            message: `Delete organization type ${identifier} (documentId=${documentId})?`,
            default: false,
          });
          if (!ok) { info('Cancelled.'); return; }
        }
        const res = await http.del<any>(`/api/organization-types/${documentId}`, { auth: 'admin' });
        expectOk(res, 'org types delete');
        pass(`Organization type ${documentId} deleted.`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
