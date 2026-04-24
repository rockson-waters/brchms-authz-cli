/**
 * Role CRUD commands — wrap /api/authorization/roles.
 */

import * as fs from 'fs';
import { Command } from 'commander';
import { http, expectOk } from '../../../core/http';
import { pass, fail, printResult, printTable, EXIT } from '../../../core/output';

export function registerRoleCommands(program: Command): void {
  const role = program.command('role').description('Manage authorization roles');

  role.command('list')
    .description('List all roles')
    .action(async () => {
      try {
        const res = await http.get<any>('/api/authorization/roles', { auth: 'admin' });
        expectOk(res);
        const roles = res.body.data || [];
        printResult(roles, () => {
          printTable(
            ['ID', 'Name', 'Priority', 'Aggregate', 'Cascade', 'Entity Perms', 'Field Perms'],
            roles.map((r: any) => [
              r.id, r.name, r.priority,
              r.has_aggregate_permission ? 'yes' : '',
              r.cascade_to_descendants ? 'yes' : '',
              r.entityPermissions?.length || 0,
              r.fieldPermissions?.length || 0,
            ])
          );
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  role.command('get <id>')
    .description('Show details of a single role')
    .action(async (id: string) => {
      try {
        const res = await http.get<any>(`/api/authorization/roles/${encodeURIComponent(id)}`, { auth: 'admin' });
        expectOk(res);
        printResult(res.body.data);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  role.command('create')
    .description('Create a role. Either pass --file <role.json> or use flags.')
    .option('--id <id>', 'Role ID (required unless --file)')
    .option('--name <name>', 'Display name')
    .option('--description <desc>')
    .option('--parent <parentRoleId>')
    .option('--priority <n>', 'Priority (higher wins)', (v: string) => parseInt(v, 10))
    .option('--aggregate', 'Set has_aggregate_permission=true')
    .option('--cascade', 'Set cascade_to_descendants=true')
    .option('--file <file>', 'Path to a JSON file with full role definition')
    .action(async (opts) => {
      try {
        let body: any;
        if (opts.file) {
          body = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
        } else {
          if (!opts.id || !opts.name) throw new Error('--id and --name are required unless --file is used');
          body = {
            id: opts.id,
            name: opts.name,
            description: opts.description,
            parent_role_id: opts.parent,
            priority: opts.priority ?? 100,
            has_aggregate_permission: !!opts.aggregate,
            cascade_to_descendants: !!opts.cascade,
            entityPermissions: [],
            fieldPermissions: [],
          };
        }
        const res = await http.post<any>('/api/authorization/roles', body, { auth: 'admin' });
        expectOk(res, 'role create');
        pass(`Role ${body.id} created.`);
        printResult(res.body.data);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  role.command('update <id>')
    .description('Update a role from a JSON file (full replacement of editable fields)')
    .requiredOption('--file <file>', 'Path to JSON file with update payload')
    .action(async (id: string, opts) => {
      try {
        const body = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
        const res = await http.put<any>(`/api/authorization/roles/${encodeURIComponent(id)}`, body, { auth: 'admin' });
        expectOk(res, 'role update');
        pass(`Role ${id} updated.`);
        printResult(res.body.data);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  role.command('delete <id>')
    .description('Delete a role')
    .action(async (id: string) => {
      try {
        const res = await http.del<any>(`/api/authorization/roles/${encodeURIComponent(id)}`, { auth: 'admin' });
        expectOk(res, 'role delete');
        pass(`Role ${id} deleted.`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
