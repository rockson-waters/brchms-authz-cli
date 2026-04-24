/**
 * Auth commands: login, whoami, logout.
 * Uses Strapi's built-in /api/auth/local endpoint for admin login.
 */

import { Command } from 'commander';
import { password as promptPassword, input as promptInput } from '@inquirer/prompts';
import chalk from 'chalk';
import { http, expectOk } from '../../../core/http';
import { loadState, updateState, clearAll } from '../../../core/state';
import { pass, fail, info, printResult, EXIT, isJsonMode } from '../../../core/output';

export function registerAuthCommands(program: Command): void {
  program
    .command('login')
    .description('Authenticate as an admin user and cache the JWT')
    .option('-e, --email <email>', 'Admin email')
    .option('-p, --password <password>', 'Admin password (or set BRCHMS_AUTHZ_PASSWORD)')
    .option('-u, --url <url>', 'Backend base URL (default: http://localhost:1337)')
    .action(async (opts) => {
      try {
        const state = loadState();
        const baseUrl = opts.url || state.baseUrl;

        const email = opts.email || (isJsonMode() ? '' : await promptInput({ message: 'Email:' }));
        if (!email) throw new Error('email is required');

        const pw = opts.password || process.env.BRCHMS_AUTHZ_PASSWORD
          || (isJsonMode() ? '' : await promptPassword({ message: 'Password:', mask: true }));
        if (!pw) throw new Error('password is required');

        const res = await http.post<any>('/api/auth/local',
          { identifier: email, password: pw },
          { auth: 'anonymous', baseUrl }
        );
        expectOk(res, 'login');

        const { jwt, user } = res.body;
        if (!jwt || !user) throw new Error('Login response missing jwt/user');

        // Fetch full user with documentId
        const me = await http.get<any>('/api/users/me', {
          baseUrl,
          auth: 'anonymous',
          headers: { Authorization: `Bearer ${jwt}` },
        });
        expectOk(me, 'users/me');

        updateState({
          baseUrl,
          adminJwt: jwt,
          adminUser: {
            id: me.body.id,
            documentId: me.body.documentId || me.body.id,
            email: me.body.email,
          },
          impersonation: null,
        });

        pass(`Logged in as ${chalk.bold(me.body.email)} (documentId=${me.body.documentId})`);
        printResult({ baseUrl, user: me.body });
      } catch (e: any) {
        fail(e.message);
        process.exit(EXIT.AUTH_ERROR);
      }
    });

  program
    .command('whoami')
    .description('Show current admin user and active impersonation')
    .action(() => {
      const s = loadState();
      if (!s.adminJwt) { info('Not logged in.'); process.exit(EXIT.AUTH_ERROR); }
      const payload = {
        baseUrl: s.baseUrl,
        admin: s.adminUser,
        impersonating: s.impersonation
          ? {
              userId: s.impersonation.userId,
              email: s.impersonation.email,
              organizationId: s.impersonation.organizationId,
              expiresAt: s.impersonation.expiresAt,
            }
          : null,
        defaultOrg: s.defaultOrg,
      };
      printResult(payload, () => {
        console.log(`${chalk.bold('Base URL')}: ${s.baseUrl}`);
        console.log(`${chalk.bold('Admin')}: ${s.adminUser?.email || '—'} (${s.adminUser?.documentId || '—'})`);
        if (s.impersonation) {
          console.log(chalk.yellow(`Impersonating: ${s.impersonation.email || s.impersonation.userId} ` +
            `(expires ${s.impersonation.expiresAt})`));
        } else {
          console.log(chalk.dim('No active impersonation.'));
        }
        if (s.defaultOrg) console.log(`${chalk.bold('Default Org')}: ${s.defaultOrg}`);
      });
    });

  program
    .command('logout')
    .description('Clear cached credentials and impersonation')
    .action(() => {
      clearAll();
      pass('Logged out. State cleared.');
    });
}
