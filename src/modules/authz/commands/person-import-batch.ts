/**
 * Person import-batch commands — wraps `/api/person-import-batches`
 * (api::person-import-batch.person-import-batch) plus the lifecycle
 * sub-routes (rows / approve / commit / discard).
 */

import * as fs from 'fs';
import chalk from 'chalk';
import { Command } from 'commander';
import { http, expectOk } from '../../../core/http';
import { fail, info, printResult, printTable, EXIT } from '../../../core/output';
import { buildEntityCommand, resolveByIdentifier, unwrapBody } from '../../../core/entity-command';

export function registerPersonImportBatchCommands(program: Command): void {
  const root = buildEntityCommand(program, {
    name: 'person-import-batch',
    description: 'Staged CSV/JSON import batches for people',
    basePath: '/api/person-import-batches',
    listColumns: [
      ['ID', 'id'],
      ['documentId', 'documentId'],
      ['Status', 'status'],
      ['Source', 'source_filename'],
      ['Raw', 'raw_row_count'],
      ['Committed', 'committed_row_count'],
      ['Created', 'createdAt'],
    ],
    filterFlags: [
      { flag: '--status', field: 'status', mode: 'eq' },
      { flag: '--source', field: 'source_filename' },
    ],
    defaultSort: 'createdAt:desc',
    flagsToCreate: [
      { flag: '--source', field: 'source_filename' },
      { flag: '--country', field: 'country_code_default', description: 'Default phone country code, e.g. +233' },
      { flag: '--date-format', field: 'date_format', description: 'Date format used in rows (e.g. yyyy-MM-dd)' },
    ],
    formatGet(b) {
      console.log(chalk.bold('Person Import Batch'));
      console.log(`  id:            ${b.id}`);
      console.log(`  documentId:    ${b.documentId}`);
      console.log(`  status:        ${b.status}`);
      console.log(`  source:        ${b.source_filename || chalk.dim('—')}`);
      console.log(`  raw rows:      ${b.raw_row_count ?? chalk.dim('—')}`);
      console.log(`  committed:     ${b.committed_row_count ?? chalk.dim('—')}`);
      console.log(`  country:       ${b.country_code_default || chalk.dim('—')}`);
      console.log(`  date format:   ${b.date_format || chalk.dim('—')}`);
      console.log(`  created:       ${b.createdAt}`);
      if (b.summary) console.log(`  summary:       ${JSON.stringify(b.summary)}`);
    },
  });

  // rows: list rows in a batch
  root.command('rows <identifier>')
    .description('List rows in an import batch')
    .option('--status <s>', 'Filter by row status (pending|approved|committed|failed|skipped)')
    .option('--page <n>', 'Page', (v: string) => parseInt(v, 10), 1)
    .option('--page-size <n>', 'Page size', (v: string) => parseInt(v, 10), 50)
    .action(async (identifier: string, opts: any) => {
      try {
        const { documentId } = await resolveByIdentifier('/api/person-import-batches', identifier);
        const query: any = { 'pagination[page]': opts.page, 'pagination[pageSize]': opts.pageSize };
        if (opts.status) query['filters[status][$eq]'] = opts.status;
        const res = await http.get<any>(`/api/person-import-batches/${documentId}/rows`, { auth: 'admin', query });
        expectOk(res);
        const body = unwrapBody(res.body);
        const rows = Array.isArray(body) ? body : (body?.data ?? []);
        printResult(rows, () => {
          printTable(
            ['#', 'Status', 'External', 'First', 'Surname', 'Phone', 'Issues'],
            rows.map((r: any) => [
              r.row_index,
              r.status,
              (r.cleaned_data?.external_id ?? r.raw_data?.external_id) || '—',
              (r.cleaned_data?.firstname ?? r.raw_data?.firstname) || '—',
              (r.cleaned_data?.surname ?? r.raw_data?.surname) || '—',
              (r.cleaned_data?.primary_phone ?? r.raw_data?.primary_phone) || '—',
              Array.isArray(r.detected_issues) ? r.detected_issues.length : 0,
            ]),
          );
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // approve
  root.command('approve <identifier>')
    .description('Approve a draft batch (validates and marks ready for commit)')
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveByIdentifier('/api/person-import-batches', identifier);
        const res = await http.post<any>(`/api/person-import-batches/${documentId}/approve`, {}, { auth: 'admin' });
        expectOk(res);
        info(JSON.stringify(unwrapBody(res.body)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // commit
  root.command('commit <identifier>')
    .description('Commit an approved batch (creates people; all-or-nothing on external_id collisions)')
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveByIdentifier('/api/person-import-batches', identifier);
        const res = await http.post<any>(`/api/person-import-batches/${documentId}/commit`, {}, { auth: 'admin' });
        expectOk(res);
        info(JSON.stringify(unwrapBody(res.body)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // discard
  root.command('discard <identifier>')
    .description('Discard a batch (cannot be reversed)')
    .action(async (identifier: string) => {
      try {
        const { documentId } = await resolveByIdentifier('/api/person-import-batches', identifier);
        const res = await http.post<any>(`/api/person-import-batches/${documentId}/discard`, {}, { auth: 'admin' });
        expectOk(res);
        info(JSON.stringify(unwrapBody(res.body)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  // create-from-file: load a JSON array of row objects and POST as a new batch
  root.command('create-from-file <jsonFile>')
    .description('Create a new draft batch from a local JSON array of row objects')
    .option('--source <name>', 'Source filename (defaults to the file path)')
    .option('--country <code>', 'Default phone country code, e.g. +233')
    .option('--date-format <fmt>', 'Date format used in rows', 'yyyy-MM-dd')
    .action(async (jsonFile: string, opts: any) => {
      try {
        const rows = JSON.parse(fs.readFileSync(jsonFile, 'utf-8'));
        if (!Array.isArray(rows)) throw new Error('JSON file must contain an array of row objects');
        const payload: any = {
          rows,
          source_filename: opts.source || jsonFile,
          date_format: opts.dateFormat || 'yyyy-MM-dd',
        };
        if (opts.country) payload.country_code_default = opts.country;
        const res = await http.post<any>(`/api/person-import-batches`, { data: payload }, { auth: 'admin' });
        expectOk(res);
        const batch = unwrapBody(res.body);
        printResult(batch, () => {
          console.log(chalk.green(`Created batch ${batch.documentId} with ${rows.length} rows`));
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
