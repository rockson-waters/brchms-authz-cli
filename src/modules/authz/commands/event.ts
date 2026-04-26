/**
 * Event commands — wraps `/api/group-events` (api::group-event.group-event).
 * The CLI exposes them under `event` for ergonomic typing.
 */

import chalk from 'chalk';
import { Command } from 'commander';
import { buildEntityCommand } from '../../../core/entity-command';

export function registerEventCommands(program: Command): void {
  buildEntityCommand(program, {
    name: 'event',
    description: 'List and manage group events (api::group-event.group-event)',
    basePath: '/api/group-events',
    listColumns: [
      ['ID', 'id'],
      ['documentId', 'documentId'],
      ['Event', 'event_name'],
      ['Group', 'group.group_name'],
      ['Start', 'start_date'],
      ['End', 'end_date'],
    ],
    filterFlags: [
      { flag: '--name', field: 'event_name' },
      { flag: '--group', field: 'group', mode: 'eq', description: 'group documentId' },
    ],
    defaultPopulate: 'group',
    defaultSort: 'start_date:desc',
    flagsToCreate: [
      { flag: '--name', field: 'event_name' },
      { flag: '--description', field: 'description' },
      { flag: '--group', field: 'group', description: 'Group documentId' },
      { flag: '--start-date', field: 'start_date', description: 'YYYY-MM-DD' },
      { flag: '--end-date', field: 'end_date', description: 'YYYY-MM-DD' },
      { flag: '--start-time', field: 'start_time', description: 'HH:MM' },
      { flag: '--track-attendance', field: 'track_attendance', type: 'boolean' },
      { flag: '--collect-donations', field: 'collect_donations', type: 'boolean' },
      { flag: '--allow-pledges', field: 'allow_pledges', type: 'boolean' },
      { flag: '--capacity', field: 'capacity', type: 'number' },
    ],
    formatGet(e) {
      console.log(chalk.bold('Event'));
      console.log(`  id:           ${e.id}`);
      console.log(`  documentId:   ${e.documentId}`);
      console.log(`  name:         ${e.event_name}`);
      console.log(`  group:        ${e.group?.group_name || e.group?.documentId || chalk.dim('—')}`);
      console.log(`  start:        ${[e.start_date, e.start_time].filter(Boolean).join(' ')}`);
      console.log(`  end:          ${e.end_date || chalk.dim('—')}`);
      console.log(`  attendance:   ${e.track_attendance ? 'yes' : 'no'}`);
      console.log(`  donations:    ${e.collect_donations ? 'yes' : 'no'}`);
      console.log(`  pledges:      ${e.allow_pledges ? 'yes' : 'no'}`);
      console.log(`  capacity:     ${e.capacity ?? chalk.dim('—')}`);
    },
  });
}
