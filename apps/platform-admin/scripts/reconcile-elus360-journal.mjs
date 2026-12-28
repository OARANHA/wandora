#!/usr/bin/env node
import { join } from 'node:path';
import { readOperatorToken } from '../src/refresh.mjs';
import {
  collectPaperclipElus360LiveState,
  Elus360ReconcileError,
  reconcileElus360Journal,
} from '../src/elus360-reconcile.mjs';

function parseArgs(argv) {
  const args = { apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--apply') args.apply = true;
    else if (token === '--journal') args.journal = argv[++index];
    else if (token === '--api-base') args.apiBase = argv[++index];
    else if (token === '--auth-file') args.authFile = argv[++index];
    else if (token === '--audit-file') args.auditFile = argv[++index];
    else if (token === '--actor-subject') args.actorSubject = argv[++index];
    else if (token === '--actor-email') args.actorEmail = argv[++index];
    else throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const journal = args.journal ?? process.env.WANDORA_ELUS360_ACTIVATION_STATE_FILE;
  const apiBase = args.apiBase ?? process.env.WANDORA_PAPERCLIP_API_BASE;
  const authFile = args.authFile ?? process.env.WANDORA_PAPERCLIP_AUTH_FILE;
  if (!journal) throw new Error('Journal path is required (--journal or WANDORA_ELUS360_ACTIVATION_STATE_FILE).');
  if (!apiBase) throw new Error('Paperclip API base is required (--api-base or WANDORA_PAPERCLIP_API_BASE).');
  if (!authFile) throw new Error('Paperclip auth file is required (--auth-file or WANDORA_PAPERCLIP_AUTH_FILE).');
  const auditFile = args.auditFile ?? (process.env.WANDORA_OFFICE_DATA_DIR ? join(process.env.WANDORA_OFFICE_DATA_DIR, 'audit.jsonl') : null);
  const token = await readOperatorToken(authFile, apiBase);
  const liveCompanies = await collectPaperclipElus360LiveState({ apiBase, token });
  const mode = args.apply ? 'apply' : 'dry-run';
  const actor = mode === 'apply' ? { subject: args.actorSubject, email: args.actorEmail } : null;
  try {
    const result = await reconcileElus360Journal({
      filePath: journal,
      liveCompanies,
      mode,
      actor,
      auditFile,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    if (error instanceof Elus360ReconcileError && error.plan) {
      process.stderr.write(`${JSON.stringify({ error: error.code, message: error.message, plan: error.plan }, null, 2)}\n`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ error: error?.code ?? 'error', message: error?.message ?? String(error) })}\n`);
  process.exitCode = 1;
});
