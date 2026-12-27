// Verificacao estatica: o modulo nao pode conter tool de escrita nem
// segredo embutido, o template so declara o nome do secret, e a declaracao
// de tools do template aprovado (paperclip-tools-declaration.json, licao do
// ADR 0216: catalog/refresh projeta a declaracao, nao executa tools/list)
// bate exatamente com o catalogo do server.mjs, tudo read.
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('./server.mjs', import.meta.url), 'utf8');
const template = JSON.parse(readFileSync(new URL('./paperclip-template.json', import.meta.url), 'utf8'));
const declaration = JSON.parse(
  readFileSync(new URL('./paperclip-tools-declaration.json', import.meta.url), 'utf8'),
);

const forbidden = [
  'crm_send', 'crm_pause', 'crm_resume', 'crm_close', 'crm_create',
  'crm_update', 'crm_move', 'crm_publish',
];
for (const needle of forbidden) {
  if (server.includes(needle)) throw new Error(`forbidden token in server.mjs: ${needle}`);
}
if (/dsk_[A-Za-z0-9_-]{8,}/.test(server)) throw new Error('embedded token in server.mjs');
if (template.templateKey !== 'wandora.elus360-readonly-v1') throw new Error('templateKey mismatch');
if (JSON.stringify(template.envKeys) !== JSON.stringify(['ELUS360_BRIDGE_TOKEN'])) {
  throw new Error('envKeys must be exactly [ELUS360_BRIDGE_TOKEN]');
}
if (declaration.templateKey !== template.templateKey) {
  throw new Error('declaration templateKey mismatch');
}
const catalogNames = [...server.matchAll(/^ {2}(elus360_[a-z_]+): \{$/gm)].map((m) => m[1]);
if (catalogNames.length !== 8) {
  throw new Error(`expected 8 tools in server.mjs catalog, found ${catalogNames.length}`);
}
const declaredNames = (declaration.tools ?? []).map((tool) => tool.name);
if (JSON.stringify(declaredNames) !== JSON.stringify(catalogNames)) {
  throw new Error(
    `declaration tools must equal server catalog in order: ${declaredNames} vs ${catalogNames}`,
  );
}
for (const tool of declaration.tools) {
  if (tool.riskLevel !== 'read' || tool.isWrite !== false || tool.isDestructive !== false) {
    throw new Error(`declared tool must be read/non-write/non-destructive: ${tool.name}`);
  }
}
console.log('verify-static: ok');
