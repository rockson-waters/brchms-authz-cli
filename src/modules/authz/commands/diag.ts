/**
 * Diagnostic commands: self-test, check-permission, engine stats/refresh.
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { http, expectOk } from '../../../core/http';
import { pass, fail, printResult, printTable, info, EXIT } from '../../../core/output';
import { loadState } from '../../../core/state';

export function registerDiagCommands(program: Command): void {
  program
    .command('self-test')
    .description('Run authorization self-test for any user/entity/action. Explains the decision.')
    .option('-u, --user <userId>', 'Target userId (defaults to current admin or impersonation)')
    .requiredOption('-e, --entity <entityType>', 'Entity type, e.g. api::person.person')
    .requiredOption('-a, --action <action>', 'Action: find|findOne|create|update|delete|<custom>')
    .option('-o, --org <organizationId>', 'Organization context')
    .option('--entity-id <docId>', 'Specific entity documentId for canAccessEntity check')
    .action(async (opts) => {
      try {
        const state = loadState();
        const userId = opts.user
          || state.impersonation?.userId
          || state.adminUser?.documentId;
        if (!userId) { fail('No userId (login or impersonate first, or pass --user)'); process.exit(EXIT.CLI_ERROR); }

        const body: any = {
          userId,
          entityType: opts.entity,
          action: opts.action,
        };
        if (opts.org) body.organizationId = opts.org;
        if (opts.entityId) body.entityId = opts.entityId;

        const res = await http.post<any>('/api/authorization/self-test', body, { auth: 'admin' });
        expectOk(res, 'self-test');

        const d = res.body.data;
        printResult(d, () => {
          console.log(chalk.bold('Request'));
          console.log(`  user:   ${d.request.userId}`);
          console.log(`  entity: ${d.request.entityType}`);
          console.log(`  action: ${d.request.action}`);
          if (d.request.entityId) console.log(`  entity id: ${d.request.entityId}`);
          if (d.request.organizationId) console.log(`  org:    ${d.request.organizationId}`);

          console.log(chalk.bold('\nDecision'));
          const allowed = d.decision.authorizeAllowed;
          console.log(`  ${allowed ? chalk.green('ALLOW') : chalk.red('DENY')} — ${d.decision.reason || ''}`);
          if (d.decision.canAccessEntity !== null) {
            console.log(`  canAccessEntity: ${d.decision.canAccessEntity ? 'yes' : 'no'}`);
          }
          if (d.decision.appliedRoles?.length) {
            console.log(`  appliedRoles: ${d.decision.appliedRoles.join(', ')}`);
          }
          if (d.decision.allowedFields?.length && d.decision.allowedFields[0] !== '*') {
            console.log(`  allowedFields: ${d.decision.allowedFields.join(', ')}`);
          }
          if (d.decision.deniedFields?.length) {
            console.log(`  ${chalk.yellow('deniedFields')}: ${d.decision.deniedFields.join(', ')}`);
          }

          console.log(chalk.bold('\nPrincipal'));
          console.log(`  isSuperPrincipal: ${d.principal.isSuperPrincipal ? chalk.green('yes') : 'no'}`);
          if (d.principal.resolvedRoles?.length) {
            printTable(
              ['Role', 'Priority', 'Aggregate', 'Entity Perms', 'Field Perms'],
              d.principal.resolvedRoles.map((r: any) => [
                r.name, r.priority, r.has_aggregate_permission ? 'yes' : '',
                r.entityPermissionCount, r.fieldPermissionCount,
              ])
            );
          } else {
            info('No resolved roles for this user');
          }
        });

        if (!d.decision.authorizeAllowed) process.exit(EXIT.TEST_FAILED);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  program
    .command('check')
    .description('Quick allow/deny check (wraps /api/authorization/check-permission)')
    .option('-u, --user <userId>')
    .requiredOption('-e, --entity <entityType>')
    .requiredOption('-a, --action <action>')
    .option('-o, --org <organizationId>')
    .action(async (opts) => {
      try {
        const state = loadState();
        const userId = opts.user || state.adminUser?.documentId;
        const res = await http.post<any>('/api/authorization/check-permission', {
          userId,
          entityType: opts.entity,
          action: opts.action,
          organizationId: opts.org,
        }, { auth: 'admin' });
        expectOk(res);
        printResult(res.body.data, () => {
          const allowed = res.body.data?.allowed;
          console.log(allowed ? chalk.green('ALLOW') : chalk.red('DENY'));
          if (res.body.data?.reason) console.log(`reason: ${res.body.data.reason}`);
        });
        if (!res.body.data?.allowed) process.exit(EXIT.TEST_FAILED);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  const engine = program.command('engine').description('Engine/cache introspection');

  engine.command('stats')
    .description('Show permission store and cache statistics')
    .action(async () => {
      try {
        // Use the role-list call as a proxy — there's no dedicated stats route.
        // Surface what the audit log endpoint and role count reveal.
        const roles = await http.get<any>('/api/authorization/roles', { auth: 'admin' });
        expectOk(roles);
        const rules = await http.get<any>('/api/authorization/permission-rules', { auth: 'admin' });
        // Permission rules endpoint may not be exposed; ignore failures.
        const payload = {
          baseUrl: loadState().baseUrl,
          roleCount: roles.body.data?.length || 0,
          ruleCount: rules.status === 200 ? (rules.body.data?.length || 0) : null,
        };
        printResult(payload, () => {
          console.log(`${chalk.bold('Roles')}: ${payload.roleCount}`);
          if (payload.ruleCount !== null) console.log(`${chalk.bold('Permission rules')}: ${payload.ruleCount}`);
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  program
    .command('audit')
    .description('View the authorization audit log')
    .option('--user <userId>', 'Filter by actor userId')
    .option('--target <userId>', 'Filter by target userId')
    .option('--role <roleId>')
    .option('--org <organizationId>')
    .option('-n, --limit <n>', 'Page size (default 50)', (v) => parseInt(v, 10), 50)
    .action(async (opts) => {
      try {
        const query: Record<string, any> = { pageSize: opts.limit };
        if (opts.user) query.actor_user_id = opts.user;
        if (opts.target) query.target_user_id = opts.target;
        if (opts.role) query.role_id = opts.role;
        if (opts.org) query.organization_id = opts.org;
        const res = await http.get<any>('/api/authorization/audit-log', { auth: 'admin', query });
        expectOk(res);
        const rows = res.body.data || [];
        printResult(rows, () => {
          printTable(
            ['When', 'Action', 'Actor', 'Target', 'Role', 'Org'],
            rows.map((r: any) => [
              r.created_at, r.action, r.actor_user_id, r.target_user_id, r.role_id, r.organization_id,
            ])
          );
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
