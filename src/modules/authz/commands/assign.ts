/**
 * Assign / unassign / list user role assignments.
 */

import { Command } from 'commander';
import { http, expectOk } from '../../../core/http';
import { pass, fail, printResult, printTable, EXIT } from '../../../core/output';

export function registerAssignCommands(program: Command): void {
  program
    .command('assign <userId> <roleId>')
    .description('Assign a role to a user (optionally scoped to an organization)')
    .option('-o, --org <organizationId>')
    .option('--expires <iso>', 'Expiration timestamp (ISO 8601)')
    .action(async (userId: string, roleId: string, opts) => {
      try {
        const data: any = { userId, roleId };
        if (opts.org) data.organizationId = opts.org;
        if (opts.expires) data.expiresAt = opts.expires;
        const res = await http.post<any>('/api/authorization/user-roles', { data }, { auth: 'admin' });
        expectOk(res, 'assign');
        pass(`Assigned ${roleId} to ${userId}${opts.org ? ` in org ${opts.org}` : ''}`);
        printResult(res.body.data);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  program
    .command('unassign <userId> <roleId>')
    .description('Revoke a role from a user')
    .option('-o, --org <organizationId>')
    .action(async (userId: string, roleId: string, opts) => {
      try {
        const query: Record<string, string> = { userId, roleId };
        if (opts.org) query.organizationId = opts.org;
        // Route path takes :id but handler reads all params from query string.
        const res = await http.del<any>('/api/authorization/user-roles/_', {
          auth: 'admin',
          query,
        });
        expectOk(res, 'unassign');
        pass(`Unassigned ${roleId} from ${userId}`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  program
    .command('assignments <userId>')
    .description('List all role assignments for a user')
    .action(async (userId: string) => {
      try {
        const res = await http.get<any>(`/api/authorization/users/${encodeURIComponent(userId)}/roles`, { auth: 'admin' });
        expectOk(res);
        const rows = res.body.data || [];
        printResult(rows, () => {
          printTable(
            ['Role ID', 'Organization', 'Expires At', 'Context'],
            rows.map((a: any) => [
              a.roleId, a.organizationId, a.expiresAt,
              a.context ? JSON.stringify(a.context) : '',
            ])
          );
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
