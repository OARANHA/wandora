import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import manifest from '../dist/manifest.js';

const compatibility = JSON.parse(await readFile(new URL('../compatibility.json', import.meta.url), 'utf8'));
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const source = await readFile(new URL('../src/elus360.ts', import.meta.url), 'utf8');
const manifestSource = await readFile(new URL('../src/manifest.ts', import.meta.url), 'utf8');

assert.equal(packageJson.name, 'paperclip-plugin-wandora-elus360');
assert.equal(packageJson.version, '0.1.0');
assert.deepEqual(packageJson.paperclipPlugin, {
  manifest: './dist/manifest.js',
  worker: './dist/worker.js',
});
assert.equal(manifest.id, 'wandora.elus360-v1');
assert.equal(manifest.apiVersion, 1);
assert.equal(manifest.version, '0.1.0');
assert.equal(manifest.minimumHostVersion, '2026.1221.0');
assert.deepEqual([...manifest.capabilities].sort(), ['activity.log.write', 'connectors.provide', 'http.outbound']);
assert.equal(manifest.apps?.length, 1);

const app = manifest.apps[0];
assert.equal(app.schemaVersion, 1);
assert.equal(app.slug, 'elus360');
assert.equal(app.methods.length, 1);
const method = app.methods[0];
assert.equal(method.key, 'bridge');
assert.equal(method.transport, 'plugin');
assert.equal(method.auth, 'api_key');
assert.deepEqual(method.ownershipModes, ['customer']);
assert.equal(method.tools.kind, 'static');
assert.equal(method.credentialFields?.length, 1);
assert.equal(method.credentialFields[0].key, 'token');
assert.equal(method.credentialFields[0].type, 'password');
assert.equal(method.credentialFields[0].required, true);
assert.equal(method.credentialFields[0].secret, true);

const tools = method.tools.list;
const readTools = [
  'elus360_count_conversations',
  'elus360_list_conversations',
  'elus360_get_conversation',
  'elus360_get_conversation_history',
  'elus360_count_leads',
  'elus360_list_leads',
  'elus360_list_human_cases',
  'elus360_get_human_case',
];
const writeTools = [
  'elus360_assign_conversation',
  'elus360_create_task',
  'elus360_update_lead',
  'elus360_move_lead_stage',
];
assert.deepEqual(tools.map((tool) => tool.name), [...readTools, ...writeTools]);
assert.deepEqual(tools.filter((tool) => tool.risk === 'read').map((tool) => tool.name), readTools);
assert.deepEqual(tools.filter((tool) => tool.risk === 'write').map((tool) => tool.name), writeTools);
assert.equal(tools.filter((tool) => tool.risk === 'destructive').length, 0);
assert.deepEqual(app.reviewedTools.read, readTools);
assert.deepEqual(app.reviewedTools.write, writeTools);
assert.deepEqual(app.reviewedTools.destructive, []);
assert.equal(app.reviewedTools.unlisted, 'destructive');
assert.equal(app.reviewedTools.quarantineNewEntries, true);

for (const tool of tools) {
  assert.ok(!/finance|pagamento|comanda|cobranca|honorario|estorno|crm_send|whatsapp|publish/i.test(tool.name));
  assert.equal(tool.parametersSchema.type, 'object');
  assert.equal(tool.parametersSchema.additionalProperties, false);
}

for (const needle of ['financeiro', 'pagamento', 'comanda', 'cobranca', 'honorario', 'estornar', 'crm_send', 'crm_publish', 'crm_pause', 'crm_resume', 'crm_close']) {
  if (source.includes(needle)) throw new Error(`forbidden provider operation token in source: ${needle}`);
}
if (/dsk_[A-Za-z0-9_-]{8,}/.test(source) || /dsk_[A-Za-z0-9_-]{8,}/.test(manifestSource)) {
  throw new Error('embedded credential-like token in plugin source');
}
if (!source.includes("export const ELUS360_ORIGIN = 'https://elus.wandora.com.br';")) {
  throw new Error('ELUS360 origin must be fixed');
}

assert.equal(compatibility.paperclipImage, 'wandora/paperclip:v2026.1221.0-rebase-candidate');
assert.equal(compatibility.paperclipSourceCommit, 'f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7');
assert.equal(compatibility.pluginApiVersion, 1);
assert.equal(compatibility.pluginSdkVersion, '1.0.0');

console.log('WANDORA_ELUS360_PLUGIN_ARTIFACT_V1_OK');
