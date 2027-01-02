import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [template, nginx] = await Promise.all([
  readFile(new URL('../public/email/invite.html', import.meta.url), 'utf8'),
  readFile(new URL('../nginx.conf', import.meta.url), 'utf8'),
]);

assert(template.includes('lang="pt-BR"'), 'invite_template_lang_pt_br_missing');
assert(template.includes('Seu acesso à Wandora'), 'invite_template_portuguese_title_missing');
assert(template.includes('Aceitar convite e definir senha'), 'invite_template_portuguese_action_missing');
assert(template.includes('{{ .ConfirmationURL }}'), 'invite_template_confirmation_url_placeholder_missing');
assert(!template.includes("You've been invited"), 'invite_template_english_copy_present');
assert(!template.includes('<script'), 'invite_template_script_not_allowed');
assert(!/https?:\/\/(?!app\.wandora\.com\.br)/.test(template.replaceAll('{{ .ConfirmationURL }}', '')), 'invite_template_external_asset_not_allowed');
assert(nginx.includes('try_files $uri $uri/ /index.html;'), 'web_nginx_static_template_serving_changed');

console.log('WANDORA_WEB_INVITE_EMAIL_TEMPLATE_V1_OK');
