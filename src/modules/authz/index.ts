/**
 * Authorization module — bundles every command related to the BRCHMS
 * authorization system (roles, assignments, impersonation, tests, scenarios,
 * user management).
 */

import * as path from 'path';
import { Command } from 'commander';
import { BrchmsModule } from '../../core/module';
import { registerAuthCommands } from './commands/auth';
import { registerImpersonateCommands } from './commands/impersonate';
import { registerRoleCommands } from './commands/role';
import { registerAssignCommands } from './commands/assign';
import { registerDiagCommands } from './commands/diag';
import { registerTestCommands } from './commands/test';
import { registerScenarioCommands } from './commands/scenario';
import { registerUserCommands } from './commands/user';
import { registerOrgCommands } from './commands/org';
import { registerPersonCommands } from './commands/person';
import { registerPersonImportBatchCommands } from './commands/person-import-batch';
import { registerGroupCommands } from './commands/group';
import { registerEventCommands } from './commands/event';
import { registerGroupMembershipCommands } from './commands/group-membership';

export const authzModule: BrchmsModule = {
  name: 'authz',
  description: 'Authorization engine: roles, assignments, impersonation, user mgmt, tests.',
  scenariosDir: path.resolve(__dirname, 'scenarios'),

  register(program: Command): void {
    registerAuthCommands(program);
    registerImpersonateCommands(program);
    registerRoleCommands(program);
    registerAssignCommands(program);
    registerDiagCommands(program);
    registerTestCommands(program);
    registerScenarioCommands(program);
    registerUserCommands(program);
    registerOrgCommands(program);
    registerPersonCommands(program);
    registerPersonImportBatchCommands(program);
    registerGroupCommands(program);
    registerEventCommands(program);
    registerGroupMembershipCommands(program);
  },

  replHelp() {
    return [
      '  whoami, login [--email <e>], logout',
      '  impersonate <user>, unimpersonate',
      '  role list|get|create|update|delete',
      '  assign <user> <role> [-o <org>], unassign, assignments <user>',
      '  user list|get|create|update|delete|block|unblock|search',
      '  org list|get|tree|ancestors|descendants|accessible|create|update|delete',
      '  org use <id> | org clear | org current   (set/clear X-Organization-Id context)',
      '  org members list|add|remove|check <orgIdentifier> ...',
      '  org types list|create|delete   (organization-type catalogue)',
      '  person list|get|create|update|delete',
      '  person data-quality scan {legacy-prefixes|collisions|phones|duplicates}',
      '  person data-quality apply {legacy-prefix|resolve-collision|phone-normalize|merge}',
      '  person-import-batch list|get|rows|approve|commit|discard|create-from-file',
      '  group list|get|create|update|delete|hierarchy|statistics',
      '  event list|get|create|update|delete',
      '  group-member list|get|create|update|delete',
      '  self-test -e <entity> -a <action> [-u <user>] [-o <org>]',
      '  check, test read|write|list|cross-org ...',
      '  scenario run <file>',
      '  audit, engine stats',
    ];
  },

  replCompletions() {
    return {
      subcommands: {
        role: ['list', 'get', 'create', 'update', 'delete'],
        user: ['list', 'get', 'create', 'update', 'delete', 'block', 'unblock', 'search'],
        org: ['list', 'get', 'tree', 'ancestors', 'descendants', 'accessible', 'create', 'update', 'delete', 'members', 'types', 'use', 'clear', 'current'],
        person: ['list', 'get', 'create', 'update', 'delete', 'data-quality'],
        'person-import-batch': ['list', 'get', 'create', 'update', 'delete', 'rows', 'approve', 'commit', 'discard', 'create-from-file'],
        group: ['list', 'get', 'create', 'update', 'delete', 'hierarchy', 'statistics', 'generate-id'],
        event: ['list', 'get', 'create', 'update', 'delete'],
        'group-member': ['list', 'get', 'create', 'update', 'delete'],
        test: ['read', 'list', 'write', 'cross-org'],
        scenario: ['run', 'validate'],
        engine: ['stats'],
      },
    };
  },
};
