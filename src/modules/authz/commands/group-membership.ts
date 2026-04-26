/**
 * Group membership commands — wraps `/api/group-memberships`
 * (api::group-membership.group-membership). Uses the alias `group-member`
 * for ergonomic typing; the underlying entity is group-membership.
 */

import chalk from 'chalk';
import { Command } from 'commander';
import { buildEntityCommand } from '../../../core/entity-command';

export function registerGroupMembershipCommands(program: Command): void {
  buildEntityCommand(program, {
    name: 'group-member',
    description: 'List and manage group memberships (api::group-membership.group-membership)',
    basePath: '/api/group-memberships',
    listColumns: [
      ['ID', 'id'],
      ['documentId', 'documentId'],
      ['Person', 'person.firstname'],
      ['Surname', 'person.surname'],
      ['Group', 'group.group_name'],
      ['Status', 'membership_status'],
      ['Type', 'membership_type'],
      ['Role', 'role'],
    ],
    filterFlags: [
      { flag: '--group', field: 'group', mode: 'eq', description: 'group documentId' },
      { flag: '--person', field: 'person', mode: 'eq', description: 'person documentId' },
      { flag: '--status', field: 'membership_status', mode: 'eq' },
      { flag: '--type', field: 'membership_type', mode: 'eq' },
    ],
    defaultPopulate: 'person,group',
    flagsToCreate: [
      { flag: '--person', field: 'person', description: 'Person documentId' },
      { flag: '--group', field: 'group', description: 'Group documentId' },
      { flag: '--status', field: 'membership_status', description: 'active|inactive|pending|...' },
      { flag: '--type', field: 'membership_type', description: 'full|associate|guest|...' },
      { flag: '--role', field: 'role', description: 'Role within the group (e.g. "leader")' },
      { flag: '--joined', field: 'membership_date', description: 'ISO datetime' },
    ],
    formatGet(m) {
      console.log(chalk.bold('Group membership'));
      console.log(`  id:               ${m.id}`);
      console.log(`  documentId:       ${m.documentId}`);
      console.log(`  person:           ${[m.person?.firstname, m.person?.surname].filter(Boolean).join(' ') || m.person?.documentId || chalk.dim('—')}`);
      console.log(`  group:            ${m.group?.group_name || m.group?.documentId || chalk.dim('—')}`);
      console.log(`  status:           ${m.membership_status || chalk.dim('—')}`);
      console.log(`  type:             ${m.membership_type || chalk.dim('—')}`);
      console.log(`  role:             ${m.role || chalk.dim('—')}`);
      console.log(`  joined:           ${m.membership_date || chalk.dim('—')}`);
    },
  });
}
