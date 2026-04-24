/**
 * Scenario runner — executes YAML test suites with fixtures, steps and
 * auto teardown. Each step can be a self-test or a test-read/list/write/
 * cross-org with an expected outcome.
 */

import * as fs from 'fs';
import * as path from 'path';
import { Command } from 'commander';
import chalk from 'chalk';
import YAML from 'yaml';
import { z } from 'zod';
import { http, expectOk, HttpError } from '../../../core/http';
import { loadState, updateState } from '../../../core/state';
import { pass, fail, info, warn, printResult, EXIT } from '../../../core/output';
import { pluckPath, collectOrganizationIds } from '../../../core/assertions';

// ---------- Schema ----------

const RoleSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  description: z.string().optional(),
  priority: z.number().optional(),
  has_aggregate_permission: z.boolean().optional(),
  cascade_to_descendants: z.boolean().optional(),
  parent_role_id: z.string().optional(),
  entityPermissions: z.array(z.any()).optional(),
  fieldPermissions: z.array(z.any()).optional(),
});

const AssignmentSchema = z.object({
  user: z.string(),
  role: z.string(),
  org: z.string().optional(),
});

const FixturesSchema = z.object({
  roles: z.array(RoleSchema).optional(),
  assignments: z.array(AssignmentSchema).optional(),
}).optional();

const StepSchema = z.object({
  name: z.string().optional(),
  as: z.string().optional(), // userId to impersonate; optional for admin-only steps
  org: z.string().optional(),

  // Exactly one of the following should be present:
  selfTest: z.object({
    entity: z.string(),
    action: z.string(),
    entityId: z.string().optional(),
    org: z.string().optional(),
    user: z.string().optional(),
  }).optional(),
  read: z.object({
    entity: z.string(),
    id: z.string().optional(),
    populate: z.string().optional(),
  }).optional(),
  list: z.object({
    entity: z.string(),
    populate: z.string().optional(),
    pageSize: z.number().optional(),
  }).optional(),
  write: z.object({
    entity: z.string(),
    op: z.enum(['create', 'update', 'delete']),
    id: z.string().optional(),
    body: z.any().optional(),
  }).optional(),
  crossOrg: z.object({
    entity: z.string(),
    userOrg: z.string(),
    targetOrg: z.string(),
  }).optional(),

  expect: z.object({
    allowed: z.boolean().optional(),
    status: z.number().optional(),
    reasonContains: z.string().optional(),
    fieldsPresent: z.array(z.string()).optional(),
    fieldsMissing: z.array(z.string()).optional(),
    count: z.number().optional(),
    minCount: z.number().optional(),
    maxCount: z.number().optional(),
    onlyOrgs: z.array(z.string()).optional(),
  }).optional(),
});

const ScenarioSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  fixtures: FixturesSchema,
  steps: z.array(StepSchema),
  teardown: z.enum(['auto', 'none']).optional().default('auto'),
});

type Scenario = z.infer<typeof ScenarioSchema>;
type Step = z.infer<typeof StepSchema>;

// ---------- Runner ----------

async function setupFixtures(sc: Scenario, createdRoleIds: string[], createdAssignments: z.infer<typeof AssignmentSchema>[]): Promise<void> {
  if (sc.fixtures?.roles) {
    for (const role of sc.fixtures.roles) {
      const body = {
        id: role.id,
        name: role.name || role.id,
        description: role.description,
        priority: role.priority ?? 100,
        has_aggregate_permission: !!role.has_aggregate_permission,
        cascade_to_descendants: !!role.cascade_to_descendants,
        parent_role_id: role.parent_role_id,
        entityPermissions: role.entityPermissions || [],
        fieldPermissions: role.fieldPermissions || [],
      };
      const res = await http.post<any>('/api/authorization/roles', body, { auth: 'admin' });
      if (res.status < 200 || res.status >= 300) {
        // Role may already exist — try update
        await http.put<any>(`/api/authorization/roles/${encodeURIComponent(role.id)}`, body, { auth: 'admin' });
        info(`fixture role ${role.id} updated (already existed)`);
      } else {
        createdRoleIds.push(role.id);
        info(`fixture role ${role.id} created`);
      }
    }
  }
  if (sc.fixtures?.assignments) {
    for (const a of sc.fixtures.assignments) {
      const res = await http.post<any>('/api/authorization/user-roles', {
        userId: a.user, roleId: a.role, organizationId: a.org,
      }, { auth: 'admin' });
      if (res.status >= 200 && res.status < 300) {
        createdAssignments.push(a);
        info(`fixture assignment: ${a.user} ← ${a.role}${a.org ? ` in ${a.org}` : ''}`);
      } else {
        warn(`assignment may already exist: ${a.user} ← ${a.role}`);
      }
    }
  }
}

async function teardownFixtures(createdRoleIds: string[], createdAssignments: z.infer<typeof AssignmentSchema>[]): Promise<void> {
  for (const a of createdAssignments.slice().reverse()) {
    const q: Record<string, string> = { userId: a.user, roleId: a.role };
    if (a.org) q.organizationId = a.org;
    await http.del<any>('/api/authorization/user-roles/_', { auth: 'admin', query: q });
  }
  for (const id of createdRoleIds.slice().reverse()) {
    await http.del<any>(`/api/authorization/roles/${encodeURIComponent(id)}`, { auth: 'admin' });
  }
}

async function mintImpersonation(userId: string, organizationId: string | undefined): Promise<string> {
  const res = await http.post<any>('/api/authorization/impersonate', {
    userId, organizationId, ttlSeconds: 600, reason: 'scenario-runner',
  }, { auth: 'admin' });
  expectOk(res, 'impersonate');
  return res.body.data.jwt;
}

async function runStep(step: Step, index: number): Promise<{ ok: boolean; errors: string[]; detail?: any }> {
  const errors: string[] = [];
  const expect = step.expect || {};

  // Resolve impersonation JWT if the step needs a user context
  const actingAs = step.as;
  let authHeaders: Record<string, string> = {};
  if (actingAs) {
    const jwt = await mintImpersonation(actingAs, step.org);
    authHeaders = { Authorization: `Bearer ${jwt}` };
  }

  // --- self-test ---
  if (step.selfTest) {
    const body: any = {
      userId: step.selfTest.user || actingAs,
      entityType: step.selfTest.entity,
      action: step.selfTest.action,
      entityId: step.selfTest.entityId,
      organizationId: step.selfTest.org || step.org,
    };
    const res = await http.post<any>('/api/authorization/self-test', body, { auth: 'admin' });
    expectOk(res, 'self-test');
    const d = res.body.data;
    if (expect.allowed !== undefined && d.decision.authorizeAllowed !== expect.allowed) {
      errors.push(`expected allowed=${expect.allowed}, got ${d.decision.authorizeAllowed} (reason: ${d.decision.reason})`);
    }
    if (expect.reasonContains && !(d.decision.reason || '').includes(expect.reasonContains)) {
      errors.push(`reason did not contain "${expect.reasonContains}" — got "${d.decision.reason}"`);
    }
    return { ok: errors.length === 0, errors, detail: d.decision };
  }

  // --- read / list / write / crossOrg all go through the content API ---
  let res: any;
  let apiPath = '';
  let kind = '';

  if (step.read) {
    kind = 'read';
    const plural = step.read.entity.split('.')[1];
    apiPath = `/api/${plural}` + (step.read.id ? `/${step.read.id}` : '');
    const query: any = {};
    if (step.read.populate) query.populate = step.read.populate;
    res = await http.get<any>(apiPath, { auth: 'anonymous', headers: authHeaders, query });
  } else if (step.list) {
    kind = 'list';
    const plural = step.list.entity.split('.')[1];
    apiPath = `/api/${plural}`;
    const query: any = { 'pagination[pageSize]': step.list.pageSize ?? 100 };
    if (step.list.populate) query.populate = step.list.populate;
    res = await http.get<any>(apiPath, { auth: 'anonymous', headers: authHeaders, query });
  } else if (step.write) {
    kind = 'write';
    const plural = step.write.entity.split('.')[1];
    apiPath = step.write.op === 'create' ? `/api/${plural}` : `/api/${plural}/${step.write.id}`;
    if (step.write.op === 'create') {
      res = await http.post<any>(apiPath, { data: step.write.body || {} }, { auth: 'anonymous', headers: authHeaders });
    } else if (step.write.op === 'update') {
      res = await http.put<any>(apiPath, { data: step.write.body || {} }, { auth: 'anonymous', headers: authHeaders });
    } else {
      res = await http.del<any>(apiPath, { auth: 'anonymous', headers: authHeaders });
    }
  } else if (step.crossOrg) {
    kind = 'cross-org';
    const plural = step.crossOrg.entity.split('.')[1];
    apiPath = `/api/${plural}`;
    const headers = { ...authHeaders, 'X-Organization-Id': step.crossOrg.targetOrg };
    const query = {
      'filters[organization][documentId][$eq]': step.crossOrg.targetOrg,
      'pagination[pageSize]': 50,
    };
    res = await http.get<any>(apiPath, { auth: 'anonymous', headers, query });
  } else {
    return { ok: false, errors: [`step ${index + 1} has no action (selfTest/read/list/write/crossOrg)`] };
  }

  // Assertions
  if (expect.status !== undefined && res.status !== expect.status) {
    errors.push(`expected status ${expect.status}, got ${res.status}`);
  }
  if (expect.allowed !== undefined) {
    const allowed = res.status >= 200 && res.status < 300;
    if (allowed !== expect.allowed) errors.push(`expected allowed=${expect.allowed}, got ${allowed} (${res.status})`);
  }
  if (res.status >= 200 && res.status < 300) {
    const rows = Array.isArray(res.body?.data) ? res.body.data : (res.body?.data ? [res.body.data] : []);
    if (expect.count !== undefined && rows.length !== expect.count) {
      errors.push(`expected count ${expect.count}, got ${rows.length}`);
    }
    if (expect.minCount !== undefined && rows.length < expect.minCount) {
      errors.push(`count below min: ${rows.length} < ${expect.minCount}`);
    }
    if (expect.maxCount !== undefined && rows.length > expect.maxCount) {
      errors.push(`count above max: ${rows.length} > ${expect.maxCount}`);
    }
    if (expect.onlyOrgs) {
      const allowed = new Set(expect.onlyOrgs);
      const found = collectOrganizationIds(rows);
      const leaked = [...found].filter(o => !allowed.has(o));
      if (leaked.length > 0) errors.push(`org-leak: ${leaked.join(', ')}`);
    }
    for (const p of expect.fieldsPresent || []) {
      if (!pluckPath(rows, p).some(v => v !== undefined && v !== null)) {
        errors.push(`expected field present: ${p}`);
      }
    }
    for (const p of expect.fieldsMissing || []) {
      if (pluckPath(rows, p).some(v => v !== undefined && v !== null)) {
        errors.push(`leaked field: ${p}`);
      }
    }
  }

  return { ok: errors.length === 0, errors, detail: { kind, status: res.status, url: apiPath } };
}

export function registerScenarioCommands(program: Command): void {
  const scen = program.command('scenario').description('Run declarative YAML test scenarios');

  scen.command('run <file...>')
    .description('Run one or more scenario files (globs allowed via shell)')
    .option('--keep', 'Skip teardown (leave fixtures in place for inspection)')
    .option('--bail', 'Stop on first failing step')
    .action(async (files: string[], opts) => {
      const state = loadState();
      if (!state.adminJwt) { fail('Run `brchms-authz login` first.'); process.exit(EXIT.AUTH_ERROR); }

      let totalSteps = 0;
      let failedSteps = 0;
      const summary: any[] = [];

      for (const file of files) {
        const resolved = path.resolve(file);
        if (!fs.existsSync(resolved)) { fail(`not found: ${file}`); failedSteps++; continue; }
        const raw = fs.readFileSync(resolved, 'utf8');
        let parsed: Scenario;
        try {
          parsed = ScenarioSchema.parse(YAML.parse(raw));
        } catch (e: any) {
          fail(`${file}: ${e.message}`); failedSteps++; continue;
        }

        console.log(chalk.bold.cyan(`\n▶ ${parsed.name}`) + chalk.dim(` (${file})`));
        if (parsed.description) console.log(chalk.dim('  ' + parsed.description));

        const createdRoleIds: string[] = [];
        const createdAssignments: z.infer<typeof AssignmentSchema>[] = [];
        const prevImpersonation = state.impersonation;

        const scenarioSummary = { name: parsed.name, file, passed: 0, failed: 0, steps: [] as any[] };
        try {
          await setupFixtures(parsed, createdRoleIds, createdAssignments);

          for (let i = 0; i < parsed.steps.length; i++) {
            const step = parsed.steps[i];
            totalSteps++;
            const label = step.name || `step ${i + 1}`;
            try {
              const result = await runStep(step, i);
              scenarioSummary.steps.push({ name: label, ok: result.ok, errors: result.errors, detail: result.detail });
              if (result.ok) {
                pass(`  ${label}`);
                scenarioSummary.passed++;
              } else {
                fail(`  ${label}`);
                scenarioSummary.failed++;
                failedSteps++;
                for (const e of result.errors) console.log('    ' + chalk.red('•') + ' ' + e);
                if (opts.bail) throw new Error('bail on first failure');
              }
            } catch (e: any) {
              fail(`  ${label} — error: ${e.message}`);
              scenarioSummary.failed++;
              failedSteps++;
              if (opts.bail) throw e;
            }
          }
        } finally {
          if (!opts.keep && (parsed.teardown ?? 'auto') === 'auto') {
            try { await teardownFixtures(createdRoleIds, createdAssignments); info('  fixtures torn down'); }
            catch (e: any) { warn(`teardown error: ${e.message}`); }
          } else if (opts.keep) {
            warn('  --keep: fixtures left in place');
          }
          updateState({ impersonation: prevImpersonation });
        }

        summary.push(scenarioSummary);
      }

      console.log('');
      console.log(chalk.bold(`Total: ${totalSteps - failedSteps}/${totalSteps} steps passed`));
      printResult({ summary }, () => {});
      process.exit(failedSteps === 0 ? EXIT.OK : EXIT.TEST_FAILED);
    });

  scen.command('validate <file>')
    .description('Validate scenario file schema without running it')
    .action((file: string) => {
      try {
        const raw = fs.readFileSync(path.resolve(file), 'utf8');
        ScenarioSchema.parse(YAML.parse(raw));
        pass(`${file}: schema OK`);
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
