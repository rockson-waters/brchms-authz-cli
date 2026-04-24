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
  },

  replHelp() {
    return [
      '  whoami, login [--email <e>], logout',
      '  impersonate <user>, unimpersonate',
      '  role list|get|create|update|delete',
      '  assign <user> <role> [-o <org>], unassign, assignments <user>',
      '  user list|get|create|update|delete|block|unblock|search',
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
        test: ['read', 'list', 'write', 'cross-org'],
        scenario: ['run', 'validate'],
        engine: ['stats'],
      },
    };
  },
};
