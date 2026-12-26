// Verificacao estatica: o modulo nao pode conter tool de escrita nem
// segredo embutido, e o template so declara o nome do secret.
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('./server.mjs', import.meta.url), 'utf8');
const template = JSON.parse(readFileSync(new URL('./paperclip-template.json', import.meta.url), 'utf8'));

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
console.log('verify-static: ok');
