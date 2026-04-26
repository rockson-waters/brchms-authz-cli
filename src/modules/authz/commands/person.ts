/**
 * Person commands — wraps `/api/people` (api::person.person).
 */

import chalk from 'chalk';
import { Command } from 'commander';
import { buildEntityCommand } from '../../../core/entity-command';

export function registerPersonCommands(program: Command): void {
  buildEntityCommand(program, {
    name: 'person',
    description: 'List and manage people (api::person.person)',
    basePath: '/api/people',
    listColumns: [
      ['ID', 'id'],
      ['documentId', 'documentId'],
      ['First', 'firstname'],
      ['Surname', 'surname'],
      ['Email', 'email'],
      ['Phone', 'primary_phone'],
    ],
    filterFlags: [
      { flag: '--firstname', field: 'firstname' },
      { flag: '--surname', field: 'surname' },
      { flag: '--email', field: 'email' },
      { flag: '--phone', field: 'primary_phone' },
    ],
    defaultSort: 'surname:asc,firstname:asc',
    flagsToCreate: [
      { flag: '--firstname', field: 'firstname' },
      { flag: '--surname', field: 'surname' },
      { flag: '--othernames', field: 'othernames' },
      { flag: '--preferred-name', field: 'preferred_name' },
      { flag: '--email', field: 'email' },
      { flag: '--phone', field: 'primary_phone' },
      { flag: '--address', field: 'address' },
      { flag: '--dob', field: 'date_of_birth', description: 'YYYY-MM-DD' },
      { flag: '--gender', field: 'gender', description: 'male|female' },
    ],
    formatGet(p) {
      console.log(chalk.bold('Person'));
      console.log(`  id:           ${p.id}`);
      console.log(`  documentId:   ${p.documentId}`);
      console.log(`  name:         ${[p.firstname, p.othernames, p.surname].filter(Boolean).join(' ')}`);
      console.log(`  preferred:    ${p.preferred_name || chalk.dim('—')}`);
      console.log(`  email:        ${p.email || chalk.dim('—')}`);
      console.log(`  phone:        ${p.primary_phone || chalk.dim('—')}`);
      console.log(`  dob:          ${p.date_of_birth || chalk.dim('—')}`);
      console.log(`  gender:       ${p.gender || chalk.dim('—')}`);
      console.log(`  address:      ${p.address || chalk.dim('—')}`);
    },
  });
}
