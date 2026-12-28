#!/usr/bin/env node
import { join } from 'node:path';
import { readOperatorToken } from '../src/refresh.mjs';
import {
  applyElus360JournalReconciliation,
  planElus360JournalReconciliation,
} from '../src/elus360-reconcile.mjs';

const USAGE = `Uso: node scripts/reconcile-elus360-journal.mjs --api-base <url> --auth-file <auth.json> --state-file <activation-state.json> [--apply --audit-file <audit.jsonl> --actor-subject <subject> --actor-email <email>]

Sem --apply (padrão) apenas lê o Paperclip e o journal e lista divergências; não grava journal nem auditoria.
Com --apply, grava eventos source=reconcile no journal (escrita atômica 0600) e registra auditoria; nunca altera conexões no Paperclip.
Falha fechado (código de saída 2) quando houver ambiguidade/bloqueio; nesse caso nenhuma escrita é feita.`;

function parseArgs(argv) {
  const args = { apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--apply') args.apply = true;
    else if (token === '--api-base') args.apiBase = argv[++index];
    else if (token === '--auth-file') args.authFile = argv[++index];
    else if (token === '--state-file') args.stateFile = argv[++index];
    else if (token === '--audit-file') args.auditFile = argv[++index];
    else if (token === '--actor-subject') args.actorSubject = argv[++index];
    else if (token === '--actor-email') args.actorEmail = argv[++index];
    else throw new Error(`Argumento desconhecido: ${token}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const apiBase = args.apiBase ?? process.env.WANDORA_PAPERCLIP_API_BASE;
  const authFile = args.authFile ?? process.env.WANDORA_PAPERCLIP_AUTH_FILE;
  const stateFile = args.stateFile ?? process.env.WANDORA_ELUS360_ACTIVATION_STATE_FILE;
  if (!apiBase) throw new Error('API base do Paperclip é obrigatória (--api-base ou WANDORA_PAPERCLIP_API_BASE).');
  if (!authFile) throw new Error('Arquivo de auth do operador é obrigatório (--auth-file ou WANDORA_PAPERCLIP_AUTH_FILE).');
  if (!stateFile) throw new Error('Journal do ELUS360 é obrigatório (--state-file ou WANDORA_ELUS360_ACTIVATION_STATE_FILE).');

  const token = await readOperatorToken(authFile, apiBase);
  const plan = await planElus360JournalReconciliation({ apiBase, token, stateFile });
  const blocked = plan.divergences.some((item) => item.action === 'blocked');
  const output = { mode: args.apply ? 'apply' : 'dry-run', ...plan };

  if (args.apply) {
    const auditFile = args.auditFile
      ?? process.env.WANDORA_ELUS360_RECONCILE_AUDIT_FILE
      ?? (process.env.WANDORA_OFFICE_DATA_DIR ? join(process.env.WANDORA_OFFICE_DATA_DIR, 'audit.jsonl') : undefined);
    const actor = {
      subject: args.actorSubject ?? process.env.WANDORA_RECONCILE_ACTOR_SUBJECT,
      email: args.actorEmail ?? process.env.WANDORA_RECONCILE_ACTOR_EMAIL,
    };
    const result = await applyElus360JournalReconciliation({ plan, stateFile, auditFile, actor });
    output.applied = result.applied;
    output.appliedCount = result.appliedCount;
    output.auditFile = auditFile;
  }

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  if (blocked) process.exitCode = 2;
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ error: error?.code ?? 'error', message: error?.message ?? String(error) })}\n`);
  process.exit(1);
});
