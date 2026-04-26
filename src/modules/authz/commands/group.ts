/**
 * Group commands — wraps `/api/groups` (api::group.group) and adds the
 * custom hierarchy / statistics / generate-id endpoints.
 */

import chalk from 'chalk';
import { Command } from 'commander';
import { http, expectOk } from '../../../core/http';
import { fail, info, printResult, printTable, EXIT } from '../../../core/output';
import { buildEntityCommand, resolveByIdentifier, unwrapBody } from '../../../core/entity-command';

export function registerGroupCommands(program: Command): void {
  const root = buildEntityCommand(program, {
    name: 'group',
    description: 'List and manage groups (api::group.group)',
    basePath: '/api/groups',
    listColumns: [
      ['ID', 'id'],
      ['documentId', 'documentId'],
      ['Name', 'group_name'],
      ['Type', 'group_type'],
      ['Day', 'meeting_day'],
      ['Active', 'active'],
    ],
    filterFlags: [
      { flag: '--name', field: 'group_name' },
      { flag: '--type', field: 'group_type', mode: 'eq' },
      { flag: '--day', field: 'meeting_day', mode: 'eq' },
      { flag: '--active', field: 'active', mode: 'eq' },
    ],
    defaultSort: 'group_name:asc',
    flagsToCreate: [
      { flag: '--name', field: 'group_name' },
      { flag: '--type', field: 'group_type', description: 'ministry|small_group|youth|adult|children|...' },
      { flag: '--description', field: 'description' },
      { flag: '--email', field: 'email' },
      { flag: '--phone', field: 'phone' },
      { flag: '--day', field: 'meeting_day' },
      { flag: '--start', field: 'start_time', description: 'HH:MM' },
      { flag: '--end', field: 'end_time', description: 'HH:MM' },
      { flag: '--location', field: 'location' },
      { flag: '--capacity', field: 'capacity', type: 'number' },
      { flag: '--active', field: 'active', type: 'boolean' },
      { flag: '--parent', field: 'parent_group', description: 'Parent group documentId' },
    ],
    formatGet(g) {
      console.log(chalk.bold('Group'));
      console.log(`  id:           ${g.id}`);
      console.log(`  documentId:   ${g.documentId}`);
      console.log(`  name:         ${g.group_name}`);
      console.log(`  type:         ${g.group_type || chalk.dim('—')}`);
      console.log(`  meeting:      ${[g.meeting_day, g.start_time, g.end_time].filter(Boolean).join(' ') || chalk.dim('—')}`);
      console.log(`  location:     ${g.location || chalk.dim('—')}`);
      console.log(`  capacity:     ${g.capacity ?? chalk.dim('—')}`);
      console.log(`  active:       ${g.active === false ? chalk.red('no') : 'yes'}`);
      console.log(`  parent:       ${g.parent_group?.group_name || g.parent_group?.documentId || chalk.dim('—')}`);
    },
  });

  // Custom: hierarchy
  root.command('hierarchy <identifier>')
    .description("Print a group's hierarchy (parent + children)")
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveByIdentifier('/api/groups', identifier);
        const res = await http.get<any>(`/api/groups/${documentId}/hierarchy`, { auth: 'admin' });
        expectOk(res);
        const tree = unwrapBody(res.body);
        printResult(tree, () => console.log(JSON.stringify(tree, null, 2)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // Custom: statistics
  root.command('statistics <identifier>')
    .description("Print a group's statistics")
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveByIdentifier('/api/groups', identifier);
        const res = await http.get<any>(`/api/groups/${documentId}/statistics`, { auth: 'admin' });
        expectOk(res);
        const stats = unwrapBody(res.body);
        printResult(stats, () => {
          if (stats && typeof stats === 'object') {
            printTable(['Key', 'Value'], Object.entries(stats).map(([k, v]) => [k, JSON.stringify(v)]));
          } else {
            console.log(JSON.stringify(stats, null, 2));
          }
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // Custom: generate-group-id
  root.command('generate-id <identifier>')
    .description('Generate a stable group identifier on the backend')
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveByIdentifier('/api/groups', identifier);
        const res = await http.post<any>(`/api/groups/${documentId}/generate-group-id`, {}, { auth: 'admin' });
        expectOk(res);
        info(JSON.stringify(unwrapBody(res.body)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
