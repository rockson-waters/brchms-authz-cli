/**
 * Assertion-based test commands: `test read`, `test write`, `test list`,
 * `test cross-org`. Each mints an impersonation token on the fly, hits the
 * Strapi content API, and asserts on the response.
 */

import * as fs from 'fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { http, expectOk, HttpError } from '../../../core/http';
import { loadState, updateState } from '../../../core/state';
import { pass, fail, info, printResult, EXIT } from '../../../core/output';
import { pluckPath, pathExists, collectOrganizationIds } from '../../../core/assertions';

/**
 * Impersonate `userId` for the duration of a single test and restore the
 * previous state afterwards. Returns the JWT string for direct use.
 */
async function withImpersonation<T>(
  userId: string,
  organizationId: string | undefined,
  fn: (jwt: string) => Promise<T>
): Promise<T> {
  const state = loadState();
  const prev = state.impersonation;

  const res = await http.post<any>('/api/authorization/impersonate', {
    userId,
    organizationId,
    ttlSeconds: 600,
    reason: 'cli-test',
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

  try {
    return await fn(d.jwt);
  } finally {
    updateState({ impersonation: prev });
  }
}

type ExpectDecision = 'allow' | 'deny';

function evaluateStatus(
  status: number,
  expect: ExpectDecision | number | undefined
): { ok: boolean; reason: string } {
  if (expect === undefined) return { ok: status < 400, reason: `status=${status}` };
  if (typeof expect === 'number') {
    return { ok: status === expect, reason: `expected ${expect}, got ${status}` };
  }
  if (expect === 'allow') {
    return { ok: status >= 200 && status < 300, reason: `expected allow (2xx), got ${status}` };
  }
  // deny = 403 (strict mode) or 404 (hidden-existence)
  return { ok: status === 403 || status === 404 || status === 401,
    reason: `expected deny (401/403/404), got ${status}` };
}

export function registerTestCommands(program: Command): void {
  const test = program.command('test').description('Assertion-based authorization tests');

  // ----- test read -----
  test.command('read')
    .description('Read one or many entities as a user, assert allow/deny and field/org leakage')
    .requiredOption('--as <userId>', 'User to impersonate')
    .requiredOption('--entity <api::*.*>', 'Entity uid (e.g. api::person.person)')
    .option('--id <documentId>', 'Specific documentId to fetch')
    .option('-o, --org <organizationId>', 'Organization context for the test')
    .option('--expect <allow|deny>', 'Expected outcome', 'allow')
    .option('--expect-status <code>', 'Exact HTTP status code expected', (v) => parseInt(v, 10))
    .option('--expect-fields <csv>', 'Comma-separated dot-paths that MUST be present')
    .option('--expect-missing <csv>', 'Comma-separated dot-paths that MUST NOT be present')
    .option('--populate <spec>', 'Populate param (e.g. "*" or "deep")')
    .action(async (opts) => {
      try {
        await withImpersonation(opts.as, opts.org, async (jwt) => {
          const plural = opts.entity.split('.')[1]; // crude; Strapi routes use plural slug
          const apiPath = `/api/${plural}` + (opts.id ? `/${opts.id}` : '');
          const query: Record<string, any> = {};
          if (opts.populate) query['populate'] = opts.populate;

          const res = await http.get<any>(apiPath, {
            auth: 'anonymous',
            headers: { Authorization: `Bearer ${jwt}` },
            query,
          });

          const expect = opts.expectStatus ?? opts.expect;
          const statusCheck = evaluateStatus(res.status, expect);

          const errors: string[] = [];
          if (!statusCheck.ok) errors.push(`status: ${statusCheck.reason}`);

          // Field-presence checks only make sense on a 2xx
          if (res.status >= 200 && res.status < 300) {
            const entity = res.body?.data;
            if (opts.expectFields) {
              for (const p of String(opts.expectFields).split(',').map(s => s.trim()).filter(Boolean)) {
                if (!pathExists(entity, p)) errors.push(`expected field present: ${p}`);
              }
            }
            if (opts.expectMissing) {
              for (const p of String(opts.expectMissing).split(',').map(s => s.trim()).filter(Boolean)) {
                const leaked = pluckPath(entity, p).filter(v => v !== undefined && v !== null);
                if (leaked.length > 0) {
                  errors.push(`leaked field: ${p} (${leaked.length} occurrence${leaked.length > 1 ? 's' : ''})`);
                }
              }
            }
          }

          const payload = {
            status: res.status,
            url: apiPath,
            errors,
            body: res.body,
          };
          printResult(payload, () => {
            if (errors.length === 0) pass(`read OK (${res.status})`);
            else {
              fail(`read FAILED`);
              for (const e of errors) console.log('  ' + chalk.red('•') + ' ' + e);
            }
          });
          if (errors.length > 0) process.exit(EXIT.TEST_FAILED);
        });
      } catch (e: any) {
        fail(e.message);
        process.exit(e instanceof HttpError ? EXIT.TEST_FAILED : EXIT.CLI_ERROR);
      }
    });

  // ----- test list -----
  test.command('list')
    .description('List entities as a user, assert org-scoping and row counts')
    .requiredOption('--as <userId>')
    .requiredOption('--entity <api::*.*>')
    .option('-o, --org <organizationId>')
    .option('--expect <allow|deny>', 'Expected outcome', 'allow')
    .option('--expect-count <n>', 'Exact row count expected', (v) => parseInt(v, 10))
    .option('--expect-min <n>', 'Minimum row count', (v) => parseInt(v, 10))
    .option('--expect-max <n>', 'Maximum row count', (v) => parseInt(v, 10))
    .option('--expect-only-orgs <csv>', 'Every returned row must belong to one of these org documentIds')
    .option('--populate <spec>')
    .option('--page-size <n>', 'Pagination size', (v: string) => parseInt(v, 10), 100)
    .action(async (opts) => {
      try {
        await withImpersonation(opts.as, opts.org, async (jwt) => {
          const plural = opts.entity.split('.')[1];
          const query: Record<string, any> = { 'pagination[pageSize]': opts.pageSize };
          if (opts.populate) query['populate'] = opts.populate;

          const res = await http.get<any>(`/api/${plural}`, {
            auth: 'anonymous',
            headers: { Authorization: `Bearer ${jwt}` },
            query,
          });

          const statusCheck = evaluateStatus(res.status, opts.expect);
          const errors: string[] = [];
          if (!statusCheck.ok) errors.push(`status: ${statusCheck.reason}`);

          let rows: any[] = [];
          if (res.status >= 200 && res.status < 300) {
            rows = res.body?.data || [];
            if (opts.expectCount !== undefined && rows.length !== opts.expectCount) {
              errors.push(`row count: expected ${opts.expectCount}, got ${rows.length}`);
            }
            if (opts.expectMin !== undefined && rows.length < opts.expectMin) {
              errors.push(`row count below min: ${rows.length} < ${opts.expectMin}`);
            }
            if (opts.expectMax !== undefined && rows.length > opts.expectMax) {
              errors.push(`row count above max: ${rows.length} > ${opts.expectMax}`);
            }
            if (opts.expectOnlyOrgs) {
              const allowed = new Set(
                String(opts.expectOnlyOrgs).split(',').map(s => s.trim()).filter(Boolean)
              );
              const found = collectOrganizationIds(rows);
              const leaked = [...found].filter(o => !allowed.has(o));
              if (leaked.length > 0) {
                errors.push(`org-scope leak: rows reference orgs not in --expect-only-orgs: ${leaked.join(', ')}`);
              }
            }
          }

          const payload = {
            status: res.status, count: rows.length, errors,
            orgsInResult: [...collectOrganizationIds(rows)],
          };
          printResult(payload, () => {
            if (errors.length === 0) pass(`list OK (${rows.length} row${rows.length === 1 ? '' : 's'})`);
            else {
              fail(`list FAILED`);
              for (const e of errors) console.log('  ' + chalk.red('•') + ' ' + e);
            }
            info(`orgs referenced: ${payload.orgsInResult.join(', ') || '(none)'}`);
          });
          if (errors.length > 0) process.exit(EXIT.TEST_FAILED);
        });
      } catch (e: any) {
        fail(e.message);
        process.exit(e instanceof HttpError ? EXIT.TEST_FAILED : EXIT.CLI_ERROR);
      }
    });

  // ----- test write -----
  test.command('write')
    .description('Attempt a create/update/delete as a user and assert outcome')
    .requiredOption('--as <userId>')
    .requiredOption('--entity <api::*.*>')
    .requiredOption('--op <create|update|delete>')
    .option('--id <documentId>', 'Target documentId for update/delete')
    .option('--body <file>', 'Path to JSON file with write payload')
    .option('-o, --org <organizationId>')
    .option('--expect <allow|deny>', 'Expected outcome', 'allow')
    .option('--expect-status <code>', 'Exact HTTP status code expected', (v) => parseInt(v, 10))
    .action(async (opts) => {
      try {
        if ((opts.op === 'update' || opts.op === 'delete') && !opts.id) {
          throw new Error(`--id is required for ${opts.op}`);
        }
        let payload: any = undefined;
        if (opts.body) payload = JSON.parse(fs.readFileSync(opts.body, 'utf8'));

        await withImpersonation(opts.as, opts.org, async (jwt) => {
          const plural = opts.entity.split('.')[1];
          const apiPath = opts.op === 'create'
            ? `/api/${plural}`
            : `/api/${plural}/${opts.id}`;

          let res;
          const headers = { Authorization: `Bearer ${jwt}` };
          if (opts.op === 'create') {
            res = await http.post<any>(apiPath, { data: payload || {} }, { auth: 'anonymous', headers });
          } else if (opts.op === 'update') {
            res = await http.put<any>(apiPath, { data: payload || {} }, { auth: 'anonymous', headers });
          } else {
            res = await http.del<any>(apiPath, { auth: 'anonymous', headers });
          }

          const expect = opts.expectStatus ?? opts.expect;
          const statusCheck = evaluateStatus(res.status, expect);
          const errors: string[] = [];
          if (!statusCheck.ok) errors.push(`status: ${statusCheck.reason}`);

          const out = { op: opts.op, status: res.status, url: apiPath, errors, body: res.body };
          printResult(out, () => {
            if (errors.length === 0) pass(`${opts.op} OK (${res.status})`);
            else {
              fail(`${opts.op} FAILED`);
              for (const e of errors) console.log('  ' + chalk.red('•') + ' ' + e);
            }
          });
          if (errors.length > 0) process.exit(EXIT.TEST_FAILED);
        });
      } catch (e: any) {
        fail(e.message);
        process.exit(e instanceof HttpError ? EXIT.TEST_FAILED : EXIT.CLI_ERROR);
      }
    });

  // ----- test cross-org -----
  test.command('cross-org')
    .description('Shortcut: impersonate a user in src-org, attempt op on target-org, assert leakage')
    .requiredOption('--as <userId>')
    .requiredOption('--user-org <srcOrgId>', 'Org the user is nominally bound to')
    .requiredOption('--target-org <dstOrgId>', 'Org to attempt access against')
    .requiredOption('--entity <api::*.*>')
    .option('--op <read|list|write>', 'Operation kind', 'list')
    .option('--expect <allow|deny>', 'Expected outcome', 'deny')
    .action(async (opts) => {
      try {
        await withImpersonation(opts.as, opts.userOrg, async (jwt) => {
          const plural = opts.entity.split('.')[1];
          const headers = { Authorization: `Bearer ${jwt}`, 'X-Organization-Id': opts.targetOrg };
          const query: Record<string, any> = {
            'filters[organization][documentId][$eq]': opts.targetOrg,
            'pagination[pageSize]': 50,
          };

          const res = await http.get<any>(`/api/${plural}`, { auth: 'anonymous', headers, query });
          const statusCheck = evaluateStatus(res.status, opts.expect);
          const errors: string[] = [];
          if (!statusCheck.ok) errors.push(`status: ${statusCheck.reason}`);

          // Regardless of the configured expectation, never allow a 2xx that
          // returns rows from the target org when expectation is "deny".
          if (opts.expect === 'deny' && res.status >= 200 && res.status < 300) {
            const rows = res.body?.data || [];
            const orgs = collectOrganizationIds(rows);
            if (orgs.has(opts.targetOrg)) {
              errors.push(`data leak: response contains rows from target org ${opts.targetOrg}`);
            }
          }

          const payload = { status: res.status, count: res.body?.data?.length || 0, errors };
          printResult(payload, () => {
            if (errors.length === 0) pass(`cross-org ${opts.expect} upheld`);
            else {
              fail(`cross-org FAILED`);
              for (const e of errors) console.log('  ' + chalk.red('•') + ' ' + e);
            }
          });
          if (errors.length > 0) process.exit(EXIT.TEST_FAILED);
        });
      } catch (e: any) {
        fail(e.message);
        process.exit(e instanceof HttpError ? EXIT.TEST_FAILED : EXIT.CLI_ERROR);
      }
    });
}
