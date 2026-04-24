/**
 * Impersonation commands — wrap POST /api/authorization/impersonate.
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { http, expectOk } from '../../../core/http';
import { loadState, updateState, clearImpersonation } from '../../../core/state';
import { pass, fail, printResult, EXIT } from '../../../core/output';

export function registerImpersonateCommands(program: Command): void {
  program
    .command('impersonate <userId>')
    .description('Impersonate a user (documentId or numeric id). Requires super-principal admin login.')
    .option('-o, --org <organizationId>', 'Set current organization context')
    .option('-t, --ttl <seconds>', 'TTL in seconds (default 900, max 3600)', (v) => parseInt(v, 10))
    .option('-r, --reason <reason>', 'Reason for impersonation (audited)')
    .action(async (userId: string, opts) => {
      try {
        const state = loadState();
        if (!state.adminJwt) { fail('Run `brchms-authz login` first.'); process.exit(EXIT.AUTH_ERROR); }

        const res = await http.post<any>('/api/authorization/impersonate', {
          userId,
          organizationId: opts.org,
          ttlSeconds: opts.ttl,
          reason: opts.reason,
        }, { auth: 'admin' });
        expectOk(res, 'impersonate');

        const d = res.body.data;
        updateState({
          impersonation: {
            jwt: d.jwt,
            userId: d.user.documentId || String(d.user.id),
            documentId: d.user.documentId || null,
            email: d.user.email || null,
            expiresAt: d.expiresAt,
            organizationId: d.organizationId || null,
          },
        });

        pass(`Now impersonating ${chalk.bold(d.user.email || d.user.documentId)} ` +
             `until ${d.expiresAt} (ttl=${d.ttlSeconds}s)`);
        printResult({ impersonation: d });
      } catch (e: any) {
        fail(e.message);
        process.exit(e.status === 401 || e.status === 403 ? EXIT.AUTH_ERROR : EXIT.CLI_ERROR);
      }
    });

  program
    .command('unimpersonate')
    .description('Drop the impersonation session; subsequent requests use admin JWT.')
    .action(() => {
      clearImpersonation();
      pass('Impersonation cleared.');
    });
}
