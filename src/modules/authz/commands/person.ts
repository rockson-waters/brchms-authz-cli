/**
 * Person commands — wraps `/api/people` (api::person.person).
 */

import chalk from 'chalk';
import { Command } from 'commander';
import { http, expectOk } from '../../../core/http';
import { fail, info, printResult, printTable, EXIT } from '../../../core/output';
import { buildEntityCommand, resolveByIdentifier, unwrapBody } from '../../../core/entity-command';

export function registerPersonCommands(program: Command): void {
  const root = buildEntityCommand(program, {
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

  // ─── data-quality scan / apply subcommands ──────────────────────────
  const dq = root.command('data-quality').description('People data-quality cleanup tools');

  const scan = dq.command('scan').description('Scan for data-quality issues');

  scan.command('legacy-prefixes')
    .description('Find people with leading "(EAG)-" or similar legacy prefixes in name fields')
    .action(async () => {
      try {
        const res = await http.get<any>('/api/people/data-quality/scan/legacy-prefixes', { auth: 'admin' });
        expectOk(res);
        const hits = unwrapBody(res.body) ?? [];
        printResult(hits, () => {
          if (!Array.isArray(hits) || hits.length === 0) { console.log(chalk.dim('No legacy prefixes detected.')); return; }
          printTable(['documentId', 'Field', 'Original', 'Cleaned'],
            hits.map((h: any) => [h.documentId, h.field, h.original, h.cleaned]));
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  scan.command('collisions')
    .description('Find duplicate external_id values across people')
    .action(async () => {
      try {
        const res = await http.get<any>('/api/people/data-quality/scan/external-id-collisions', { auth: 'admin' });
        expectOk(res);
        const hits = unwrapBody(res.body) ?? [];
        printResult(hits, () => {
          if (!Array.isArray(hits) || hits.length === 0) { console.log(chalk.dim('No collisions detected.')); return; }
          printTable(['external_id', '# people', 'documentIds'],
            hits.map((c: any) => [c.external_id, (c.people || []).length, (c.people || []).map((p: any) => p.documentId).join(',')]));
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  scan.command('phones')
    .description('Find phones that look mis-coded (e.g. Ghana numbers stored with +1)')
    .option('--country <code>', 'Default country code to assume for bare numbers', '+233')
    .action(async (opts: any) => {
      try {
        const res = await http.get<any>('/api/people/data-quality/scan/phone-issues', { auth: 'admin', query: { default_country: opts.country } });
        expectOk(res);
        const hits = unwrapBody(res.body) ?? [];
        printResult(hits, () => {
          if (!Array.isArray(hits) || hits.length === 0) { console.log(chalk.dim('No phone issues detected.')); return; }
          printTable(['documentId', 'Field', 'Stored', 'Suggested', 'Reason'],
            hits.map((h: any) => [h.documentId, h.field, h.original, h.suggested, h.reason]));
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  scan.command('duplicates')
    .description('Find fuzzy-duplicate person pairs')
    .option('--threshold <n>', 'Score threshold 0..1', (v: string) => parseFloat(v))
    .action(async (opts: any) => {
      try {
        const query: any = {};
        if (opts.threshold !== undefined) query.threshold = opts.threshold;
        const res = await http.get<any>('/api/people/data-quality/scan/fuzzy-duplicates', { auth: 'admin', query });
        expectOk(res);
        const hits = unwrapBody(res.body) ?? [];
        printResult(hits, () => {
          if (!Array.isArray(hits) || hits.length === 0) { console.log(chalk.dim('No duplicate pairs found.')); return; }
          printTable(['Score', 'A', 'B', 'Reasons'],
            hits.map((p: any) => [p.score?.toFixed?.(2) ?? p.score, p.a?.documentId, p.b?.documentId, (p.reasons || []).join(',')]));
        });
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  const apply = dq.command('apply').description('Apply a data-quality fix');

  apply.command('legacy-prefix <documentId>')
    .description('Strip the legacy prefix on the given person and append the original to notes')
    .option('--field <name>', 'Field to clean (firstname|surname|othernames)', 'firstname')
    .action(async (documentId: string, opts: any) => {
      try {
        const res = await http.post<any>('/api/people/data-quality/apply/legacy-prefix',
          { documentId, field: opts.field }, { auth: 'admin' });
        expectOk(res);
        info(JSON.stringify(unwrapBody(res.body)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  apply.command('resolve-collision <externalId> <keeperDocumentId>')
    .description('Resolve an external_id collision by picking the keeper; others have their external_id cleared')
    .action(async (externalId: string, keeperDocumentId: string) => {
      try {
        const res = await http.post<any>('/api/people/data-quality/apply/resolve-collision',
          { external_id: externalId, keeper_document_id: keeperDocumentId }, { auth: 'admin' });
        expectOk(res);
        info(JSON.stringify(unwrapBody(res.body)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  apply.command('phone-normalize <documentId>')
    .description('Normalize a stored phone to the suggested country code')
    .requiredOption('--field <name>', 'Field to normalize (primary_phone|secondary_phone|emergency_contact_phone)')
    .requiredOption('--to <e164>', 'New E.164 value to write')
    .action(async (documentId: string, opts: any) => {
      try {
        const res = await http.post<any>('/api/people/data-quality/apply/phone-normalize',
          { documentId, field: opts.field, value: opts.to }, { auth: 'admin' });
        expectOk(res);
        info(JSON.stringify(unwrapBody(res.body)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });

  apply.command('merge <canonicalDocumentId> <mergedDocumentId>')
    .description('Merge two people; relations move to the canonical, merged is soft-deleted')
    .option('--file <jsonFile>', 'Optional JSON with { fieldChoices?, transferRelations? }')
    .action(async (canonicalDocumentId: string, mergedDocumentId: string, opts: any) => {
      try {
        let extra: any = {};
        if (opts.file) {
          const fs = await import('fs');
          extra = JSON.parse(fs.readFileSync(opts.file, 'utf-8'));
        }
        const res = await http.post<any>('/api/people/data-quality/apply/merge',
          { canonicalDocumentId, mergedDocumentId, ...extra }, { auth: 'admin' });
        expectOk(res);
        info(JSON.stringify(unwrapBody(res.body)));
      } catch (e: any) { fail(e.message); process.exit(EXIT.CLI_ERROR); }
    });
}
