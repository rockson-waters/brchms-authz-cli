/**
 * User management commands — wraps the users-permissions `/api/users` CRUD.
 * Also surfaces authorization-role assignments for the selected user.
 */

import * as fs from 'fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { http, expectOk } from '../../../core/http';
import { pass, fail, info, printResult, printTable, EXIT } from '../../../core/output';

const DEFAULT_FIELDS = ['id', 'documentId', 'username', 'email', 'firstname', 'surname', 'confirmed', 'blocked'];

function buildQuery(opts: any): Record<string, any> {
  const q: Record<string, any> = {
    'pagination[pageSize]': opts.pageSize ?? 25,
    'pagination[page]': opts.page ?? 1,
  };
  if (opts.email) q['filters[email][$containsi]'] = opts.email;
  if (opts.username) q['filters[username][$containsi]'] = opts.username;
  if (opts.name) {
    q['filters[$or][0][firstname][$containsi]'] = opts.name;
    q['filters[$or][1][surname][$containsi]'] = opts.name;
  }
  if (opts.confirmed !== undefined) q['filters[confirmed][$eq]'] = opts.confirmed;
  if (opts.blocked !== undefined) q['filters[blocked][$eq]'] = opts.blocked;
  if (opts.populate) q['populate'] = opts.populate;
  if (opts.sort) q['sort'] = opts.sort;
  return q;
}

/**
 * Resolve a user identifier (numeric id, documentId, email, or username) to
 * the numeric id that /api/users CRUD routes accept.
 */
async function resolveUserId(identifier: string): Promise<{ id: number; user: any }> {
  // Numeric id → fast path
  if (/^\d+$/.test(identifier)) {
    const res = await http.get<any>(`/api/users/${identifier}`, { auth: 'admin' });
    expectOk(res, `user ${identifier}`);
    return { id: res.body.id, user: res.body };
  }
  // Try documentId, then email, then username via list+filter
  const attempts = [
    { 'filters[documentId][$eq]': identifier },
    { 'filters[email][$eq]': identifier },
    { 'filters[username][$eq]': identifier },
  ];
  for (const q of attempts) {
    const res = await http.get<any>('/api/users', { auth: 'admin', query: { ...q, 'pagination[pageSize]': 1 } });
    if (res.status >= 200 && res.status < 300) {
      const arr = Array.isArray(res.body) ? res.body : res.body?.data;
      if (Array.isArray(arr) && arr.length > 0) {
        const u = arr[0];
        return { id: u.id, user: u };
      }
    }
  }
  throw new Error(`User not found: ${identifier}`);
}

export function registerUserCommands(program: Command): void {
  const user = program.command('user').description('List and manage users (/api/users)');

  user.command('list')
    .description('List users with optional filters and pagination')
    .option('-e, --email <text>', 'Filter: email contains (case-insensitive)')
    .option('-u, --username <text>', 'Filter: username contains (case-insensitive)')
    .option('-n, --name <text>', 'Filter: firstname OR surname contains (case-insensitive)')
    .option('--confirmed <true|false>', 'Filter by confirmed flag')
    .option('--blocked <true|false>', 'Filter by blocked flag')
    .option('--populate <spec>', 'Populate relations, e.g. "role,organization_memberships"')
    .option('--sort <spec>', 'Sort, e.g. "createdAt:desc"')
    .option('--page <n>', 'Page number', (v: string) => parseInt(v, 10), 1)
    .option('--page-size <n>', 'Page size', (v: string) => parseInt(v, 10), 25)
    .action(async (opts) => {
      try {
        // Normalize booleanish strings
        if (opts.confirmed) opts.confirmed = opts.confirmed === 'true';
        if (opts.blocked) opts.blocked = opts.blocked === 'true';
        const res = await http.get<any>('/api/users', { auth: 'admin', query: buildQuery(opts) });
        expectOk(res);
        // users-permissions returns either an array (default) or { data, meta }
        const rows: any[] = Array.isArray(res.body) ? res.body : (res.body?.data || []);
        printResult(rows, () => {
          printTable(
            ['ID', 'documentId', 'Username', 'Email', 'Name', 'Confirmed', 'Blocked'],
            rows.map(u => [
              u.id, u.documentId, u.username, u.email,
              [u.firstname, u.surname].filter(Boolean).join(' '),
              u.confirmed ? 'yes' : 'no',
              u.blocked ? chalk.red('yes') : '',
            ])
          );
          info(`${rows.length} user${rows.length === 1 ? '' : 's'}`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  user.command('get <identifier>')
    .description('Get a user by numeric id, documentId, email, or username')
    .option('--populate <spec>', 'Populate relations (default: role)', 'role')
    .option('--with-roles', 'Also fetch authorization-role assignments')
    .action(async (identifier: string, opts) => {
      try {
        const { id } = await resolveUserId(identifier);
        const res = await http.get<any>(`/api/users/${id}`, {
          auth: 'admin',
          query: { populate: opts.populate },
        });
        expectOk(res);
        const u = res.body;

        let authzAssignments: any[] = [];
        if (opts.withRoles && u.documentId) {
          const r = await http.get<any>(`/api/authorization/users/${encodeURIComponent(u.documentId)}/roles`, { auth: 'admin' });
          if (r.status >= 200 && r.status < 300) authzAssignments = r.body.data || [];
        }

        printResult({ user: u, authorizationRoles: authzAssignments }, () => {
          console.log(chalk.bold('User'));
          console.log(`  id:          ${u.id}`);
          console.log(`  documentId:  ${u.documentId}`);
          console.log(`  username:    ${u.username}`);
          console.log(`  email:       ${u.email}`);
          console.log(`  name:        ${[u.firstname, u.surname].filter(Boolean).join(' ') || chalk.dim('—')}`);
          console.log(`  confirmed:   ${u.confirmed ? 'yes' : 'no'}`);
          console.log(`  blocked:     ${u.blocked ? chalk.red('yes') : 'no'}`);
          console.log(`  provider:    ${u.provider}`);
          console.log(`  role:        ${u.role?.name || chalk.dim('—')}`);
          console.log(`  createdAt:   ${u.createdAt}`);
          if (opts.withRoles) {
            console.log(chalk.bold('\nAuthorization roles'));
            if (authzAssignments.length === 0) console.log(chalk.dim('  (none)'));
            else printTable(
              ['Role', 'Organization', 'Expires'],
              authzAssignments.map(a => [a.roleId, a.organizationId, a.expiresAt])
            );
          }
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  user.command('create')
    .description('Create a user. Pass --file <user.json> or use flags.')
    .option('-e, --email <email>')
    .option('-u, --username <username>')
    .option('-p, --password <password>')
    .option('--firstname <name>')
    .option('--surname <name>')
    .option('--role <pluginRoleId>', 'Numeric users-permissions role id (e.g. 1 for authenticated)')
    .option('--confirmed', 'Mark the user as confirmed immediately', false)
    .option('--blocked', 'Create as blocked', false)
    .option('--file <file>', 'Path to a JSON file with full user payload')
    .action(async (opts) => {
      try {
        let body: any;
        if (opts.file) {
          body = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
        } else {
          if (!opts.email || !opts.username || !opts.password) {
            throw new Error('--email, --username, and --password are required (or use --file)');
          }
          body = {
            email: opts.email,
            username: opts.username,
            password: opts.password,
            firstname: opts.firstname,
            surname: opts.surname,
            confirmed: !!opts.confirmed,
            blocked: !!opts.blocked,
          };
          if (opts.role) body.role = Number.isNaN(parseInt(opts.role, 10)) ? opts.role : parseInt(opts.role, 10);
        }
        const res = await http.post<any>('/api/users', body, { auth: 'admin' });
        expectOk(res, 'user create');
        pass(`User ${res.body.username} (id=${res.body.id}, documentId=${res.body.documentId}) created.`);
        printResult(res.body);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  user.command('update <identifier>')
    .description('Update a user. Use flags for common fields, or --file for full JSON.')
    .option('-e, --email <email>')
    .option('-u, --username <username>')
    .option('-p, --password <password>', 'Reset the user password')
    .option('--firstname <name>')
    .option('--surname <name>')
    .option('--role <pluginRoleId>')
    .option('--confirmed <true|false>')
    .option('--blocked <true|false>')
    .option('--file <file>', 'Path to JSON patch (overrides flags)')
    .action(async (identifier: string, opts) => {
      try {
        const { id } = await resolveUserId(identifier);
        let body: any;
        if (opts.file) {
          body = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
        } else {
          body = {};
          for (const k of ['email', 'username', 'password', 'firstname', 'surname'] as const) {
            if (opts[k] !== undefined) body[k] = opts[k];
          }
          if (opts.role !== undefined) body.role = Number.isNaN(parseInt(opts.role, 10)) ? opts.role : parseInt(opts.role, 10);
          if (opts.confirmed !== undefined) body.confirmed = opts.confirmed === 'true';
          if (opts.blocked !== undefined) body.blocked = opts.blocked === 'true';
          if (Object.keys(body).length === 0) throw new Error('No update fields provided');
        }
        const res = await http.put<any>(`/api/users/${id}`, body, { auth: 'admin' });
        expectOk(res, 'user update');
        pass(`User ${id} updated.`);
        printResult(res.body);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  user.command('delete <identifier>')
    .description('Delete a user (irreversible). Prompts unless --yes.')
    .option('-y, --yes', 'Skip confirmation prompt')
    .action(async (identifier: string, opts) => {
      try {
        const { id, user: u } = await resolveUserId(identifier);
        if (!opts.yes) {
          const { confirm } = await import('@inquirer/prompts');
          const ok = await confirm({ message: `Delete user ${u.email || u.username} (id=${id})?`, default: false });
          if (!ok) { info('Cancelled.'); return; }
        }
        const res = await http.del<any>(`/api/users/${id}`, { auth: 'admin' });
        expectOk(res, 'user delete');
        pass(`User ${id} deleted.`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  user.command('block <identifier>')
    .description('Block a user (shortcut for `user update --blocked true`)')
    .action(async (identifier: string) => {
      try {
        const { id } = await resolveUserId(identifier);
        const res = await http.put<any>(`/api/users/${id}`, { blocked: true }, { auth: 'admin' });
        expectOk(res, 'block');
        pass(`User ${id} blocked.`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  user.command('unblock <identifier>')
    .description('Unblock a user')
    .action(async (identifier: string) => {
      try {
        const { id } = await resolveUserId(identifier);
        const res = await http.put<any>(`/api/users/${id}`, { blocked: false }, { auth: 'admin' });
        expectOk(res, 'unblock');
        pass(`User ${id} unblocked.`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  user.command('search <term>')
    .description('Search across email, username, firstname and surname')
    .option('--page-size <n>', 'Page size', (v: string) => parseInt(v, 10), 25)
    .action(async (term: string, opts) => {
      try {
        const query: Record<string, any> = {
          'filters[$or][0][email][$containsi]': term,
          'filters[$or][1][username][$containsi]': term,
          'filters[$or][2][firstname][$containsi]': term,
          'filters[$or][3][surname][$containsi]': term,
          'pagination[pageSize]': opts.pageSize,
        };
        const res = await http.get<any>('/api/users', { auth: 'admin', query });
        expectOk(res);
        const rows: any[] = Array.isArray(res.body) ? res.body : (res.body?.data || []);
        printResult(rows, () => {
          printTable(
            ['ID', 'documentId', 'Username', 'Email', 'Name'],
            rows.map(u => [
              u.id, u.documentId, u.username, u.email,
              [u.firstname, u.surname].filter(Boolean).join(' '),
            ])
          );
          info(`${rows.length} match${rows.length === 1 ? '' : 'es'} for "${term}"`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
