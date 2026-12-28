#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { readOperatorToken } from '../src/refresh.mjs';
import {
  applyPermissionRemediation,
  buildRollbackPlan,
  validatePermissionPolicyConfig,
} from '../src/paperclip-agent-permissions.mjs';

function parseArgs(argv) {
  const args = { apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--apply') args.apply = true;
    else if (token === '--config') args.config = argv[++index];
    else if (token === '--api-base') args.apiBase = argv[++index];
    else if (token === '--auth-file') args.authFile = argv[++index];
    else if (token === '--evidence') args.evidence = argv[++index];
    else throw new Error(`Unknown argument: ${token}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const configPath = resolve(args.config ?? 'integrations/paperclip/agent-permissions/wandora-internal-sectors-v1.json');
  const apiBase = args.apiBase ?? process.env.WANDORA_PAPERCLIP_API_BASE;
  const authFile = args.authFile ?? process.env.WANDORA_PAPERCLIP_AUTH_FILE;
  if (!apiBase) throw new Error('Paperclip API base is required (--api-base or WANDORA_PAPERCLIP_API_BASE).');
  if (!authFile) throw new Error('Paperclip auth file is required (--auth-file or WANDORA_PAPERCLIP_AUTH_FILE).');
  const config = validatePermissionPolicyConfig(JSON.parse(await readFile(configPath, 'utf8')));
  const token = await readOperatorToken(authFile, apiBase);
  const result = await applyPermissionRemediation({ config, apiBase, token, apply: args.apply });
  const output = { ...result, rollback: buildRollbackPlan({ config, before: result.before }) };
  if (args.evidence) {
    await mkdir(dirname(resolve(args.evidence)), { recursive: true });
    await writeFile(resolve(args.evidence), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 });
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  if (args.apply && result.residuals.length > 0) process.exitCode = 2;
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ error: error?.code ?? 'error', message: error?.message ?? String(error) })}\n`);
  process.exit(1);
});
