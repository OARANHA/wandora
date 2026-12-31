import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlatformAuthError, PlatformOperatorVerifier } from './auth.mjs';
import { CloudflareAccessVerifier } from './cloudflare-access.mjs';
import { ClientsSourceError, loadClientsSnapshot } from './clients.mjs';
import { OfficeSourceError, loadOfficeSnapshot } from './office.mjs';
import { computeAlerts } from './health.mjs';
import { createOfficeRefresher, readOperatorToken } from './refresh.mjs';
import { ALLOWED_MODELS, ActionError, createActionService } from './actions.mjs';
import { appendAudit, buildServiceAuditEntry, readAudit, readAuditStrict } from './audit.mjs';
import { ARANHA_DECISION_LABELS, CATALOG_REFERENCE, PACKAGES } from './packages.mjs';
import { buildCompanyConsole } from './company-console.mjs';
import { buildCompanyChecklist } from './company-checklist.mjs';
import { buildCompanyAuditHistory } from './company-audit-history.mjs';
import { buildCompanySummary } from './company-summary.mjs';
import { NICHE_CATALOG_REFERENCE, NICHE_PACKAGES, evaluateCompanyNichePackages } from './niche-packages.mjs';
import { OFFICE_SKILLS, SKILL_CATALOG_REFERENCE } from './skills-catalog.mjs';
import { readPackageAssignments } from './package-store.mjs';

const BRANDS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'brands', 'apps');
const BRAND_ICON_FILES = new Set();
for (const pkg of PACKAGES) {
  for (const app of pkg.apps) {
    if (typeof app.icon === 'string' && /^[a-z0-9-]+\.svg$/.test(app.icon)) BRAND_ICON_FILES.add(app.icon);
  }
}

const HIRE_INTAKE_ACTOR = Object.freeze({ subject: 'wandora-site-intake', email: 'site-intake@wandora.local' });

const verifyHireIntakeToken = (header, expected) => {
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const provided = header.slice(7).trim();
  if (!provided || typeof expected !== 'string' || !expected) return false;
  const left = createHash('sha256').update(provided).digest();
  const right = createHash('sha256').update(expected).digest();
  return timingSafeEqual(left, right);
};

const json = (response, status, body) => {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  response.end(payload);
};

const html = (response, status, body) => {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  response.end(body);
};

const ADMIN_PAGE = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wandora · Escritório do Aranha</title>
<style>
  :root {
    color-scheme: light;
    --paper: #F8F4E8;
    --paper-2: #F1ECDC;
    --ink: #09090B;
    --ink-2: #17171B;
    --ink-60: rgba(9, 9, 11, .78);
    --ink-40: rgba(9, 9, 11, .55);
    --acid: #D2E823;
    --acid-dark: #A9BE1B;
    --card: #FFFFFF;
    --line: #DDD6C2;
    --green: #15803D;
    --green-bg: #E4F6EA;
    --yellow: #A16207;
    --yellow-bg: #FDF1D2;
    --red: #B42318;
    --red-bg: #FBE7E4;
    --blue-bg: #E7EEF9;
    --blue: #1E4E8C;
    --radius: 14px;
    --shadow: 0 12px 32px rgba(9, 9, 11, .08);
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body { margin: 0; background: var(--paper); color: var(--ink); -webkit-font-smoothing: antialiased; }
  button, input, select, textarea { font: inherit; }
  button { cursor: pointer; }
  [hidden] { display: none !important; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }

  /* Login */
  .login-view { min-height: 100vh; display: grid; place-items: center; padding: 28px; background:
    radial-gradient(1200px 500px at 85% -10%, rgba(210, 232, 35, .22), transparent 60%),
    radial-gradient(800px 500px at 0% 110%, rgba(9, 9, 11, .08), transparent 60%), var(--paper); }
  .login-card { width: min(440px, 100%); background: var(--card); border: 1px solid var(--line); border-radius: 20px; padding: 32px; box-shadow: var(--shadow); }
  .brand-big { display: flex; align-items: center; gap: 12px; margin-bottom: 28px; }
  .brand-mark { width: 42px; height: 42px; display: grid; place-items: center; background: var(--ink); color: var(--acid); font-weight: 900; font-size: 1.25rem; border-radius: 11px; letter-spacing: -.04em; }
  .brand-big strong { display: block; letter-spacing: .18em; font-size: .9rem; }
  .brand-big span { display: block; color: var(--ink-60); font-size: .78rem; margin-top: 2px; }
  .login-card h1 { margin: 0 0 6px; font-size: 1.55rem; letter-spacing: -.02em; }
  .login-sub { margin: 0 0 22px; color: var(--ink-60); font-size: .93rem; line-height: 1.45; }
  .field { display: block; margin-bottom: 14px; }
  .field span { display: block; font-size: .74rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-60); margin-bottom: 6px; }
  .field input, .field select, .field textarea { width: 100%; padding: 11px 12px; border: 1px solid #C9C2AE; border-radius: 10px; background: #fff; color: var(--ink); outline: none; }
  .field input:focus, .field select:focus, .field textarea:focus, .toolbar input:focus, .toolbar select:focus { border-color: var(--ink); box-shadow: 0 0 0 3px rgba(210, 232, 35, .55); }
  .btn { border: 1px solid transparent; border-radius: 10px; padding: 10px 14px; font-weight: 700; font-size: .88rem; background: var(--ink); color: #fff; display: inline-flex; align-items: center; justify-content: center; gap: 6px; transition: background .12s ease, border-color .12s ease, transform .12s ease; }
  .btn:hover { background: #232329; }
  .btn:active { transform: translateY(1px); }
  .btn:disabled { opacity: .5; cursor: not-allowed; transform: none; }
  .btn.acid { background: var(--acid); color: var(--ink); }
  .btn.acid:hover { background: var(--acid-dark); }
  .btn.ghost { background: transparent; color: var(--ink); border-color: var(--line); }
  .btn.ghost:hover { background: var(--paper-2); }
  .btn.danger { background: var(--red); color: #fff; }
  .btn.danger:hover { background: #951b12; }
  .btn.small { padding: 6px 10px; font-size: .78rem; border-radius: 8px; }
  .btn.block { width: 100%; }
  .login-card .btn.block { padding: 12px 14px; }
  .login-message { min-height: 20px; margin: 14px 0 0; font-size: .85rem; color: var(--ink-60); }
  .login-message.error { color: var(--red); }
  .login-foot { margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--line); font-size: .76rem; color: var(--ink-60); line-height: 1.5; }

  /* Shell */
  .app-shell { min-height: 100vh; display: grid; grid-template-columns: 244px minmax(0, 1fr); }
  .sidebar { background: var(--ink); color: #fff; display: flex; flex-direction: column; padding: 22px 14px 18px; position: sticky; top: 0; height: 100vh; }
  .sidebar-brand { display: flex; gap: 10px; align-items: center; padding: 0 8px 22px; }
  .sidebar-brand .brand-mark { width: 36px; height: 36px; font-size: 1rem; border-radius: 9px; background: var(--acid); color: var(--ink); }
  .sidebar-brand strong { display: block; letter-spacing: .18em; font-size: .82rem; }
  .sidebar-brand span { display: block; font-size: .72rem; color: rgba(255, 255, 255, .80); margin-top: 2px; }
  .nav { display: flex; flex-direction: column; gap: 4px; }
  .nav-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 10px 11px; border: 0; border-radius: 10px; background: transparent; color: rgba(255, 255, 255, .88); font-weight: 600; font-size: .88rem; text-align: left; }
  .nav-item:hover { background: rgba(255, 255, 255, .08); color: #fff; }
  .nav-item.active { background: var(--acid); color: var(--ink); }
  .nav-badge { display: inline-block; min-width: 22px; text-align: center; padding: 1px 6px; border-radius: 999px; font-size: .7rem; background: rgba(255, 255, 255, .14); color: inherit; }
  .nav-item.active .nav-badge { background: rgba(9, 9, 11, .14); }
  .nav-badge.red { background: var(--red); color: #fff; }
  .sidebar-foot { margin-top: auto; padding: 14px 8px 0; border-top: 1px solid rgba(255, 255, 255, .12); color: rgba(255, 255, 255, .78); font-size: .72rem; line-height: 1.55; }
  .sidebar-foot b { color: rgba(255, 255, 255, .82); }
  .main-wrap { min-width: 0; display: flex; flex-direction: column; }
  .topbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 20px 28px 16px; border-bottom: 1px solid var(--line); background: rgba(248, 244, 232, .88); backdrop-filter: blur(8px); position: sticky; top: 0; z-index: 5; }
  .topbar h1 { margin: 0; font-size: 1.4rem; letter-spacing: -.02em; }
  .topbar p { margin: 3px 0 0; font-size: .82rem; color: var(--ink-60); }
  .topbar-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: flex-end; }
  .live-pill { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px; border: 1px solid var(--line); background: #fff; font-size: .76rem; color: var(--ink-60); white-space: nowrap; }
  .live-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); }
  .live-dot.error { background: var(--red); }
  .account-chip { display: flex; align-items: center; gap: 9px; padding: 6px 8px 6px 6px; border: 1px solid var(--line); background: #fff; border-radius: 12px; }
  .avatar { width: 34px; height: 34px; border-radius: 9px; background: var(--ink); color: var(--acid); display: grid; place-items: center; font-weight: 800; font-size: .75rem; }
  .account-chip strong { display: block; font-size: .8rem; max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .account-chip span { display: block; font-size: .7rem; color: var(--ink-60); }
  .content { padding: 24px 28px 48px; max-width: none; width: 100%; }
  .company-avatar { width: 32px; height: 32px; flex: 0 0 32px; border-radius: 9px; background: var(--ink); color: var(--acid); display: grid; place-items: center; font-weight: 850; font-size: .72rem; letter-spacing: -.02em; }
  .cell-name-row { display: flex; align-items: center; gap: 9px; }
  .code-fold { margin-top: 4px; font-size: .72rem; color: var(--ink-60); }
  .code-fold > summary { cursor: pointer; font-weight: 650; }
  .code-fold .mono { display: inline-block; margin-top: 3px; font-size: .72rem; color: var(--ink); background: var(--paper-2); border-radius: 6px; padding: 2px 6px; word-break: break-all; }

  /* Generic */
  .grid { display: grid; gap: 14px; }
  .kpis { grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); margin-bottom: 16px; }
  .kpi { background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); padding: 15px 16px; position: relative; overflow: hidden; }
  .kpi::after { content: ""; position: absolute; right: -18px; top: -18px; width: 56px; height: 56px; border-radius: 50%; background: var(--paper-2); }
  .kpi .k { font-size: .72rem; letter-spacing: .09em; text-transform: uppercase; color: var(--ink-60); font-weight: 700; }
  .kpi .v { font-size: 1.65rem; font-weight: 850; letter-spacing: -.04em; margin-top: 6px; }
  .kpi .s { font-size: .76rem; color: var(--ink-60); margin-top: 4px; }
  .kpi.acid { background: var(--ink); color: #fff; border-color: var(--ink); }
  .kpi.acid .k, .kpi.acid .s { color: rgba(255, 255, 255, .84); }
  .kpi.acid .v { color: var(--acid); }
  .kpi.acid::after { background: rgba(210, 232, 35, .12); }
  .panel { background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px 18px 16px; margin-bottom: 16px; }
  .panel-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
  .panel-head h2 { margin: 0; font-size: 1.02rem; letter-spacing: -.01em; }
  .panel-head p { margin: 3px 0 0; font-size: .78rem; color: var(--ink-60); }
  .split { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 16px; align-items: start; }
  .split.even { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (max-width: 1080px) { .split, .split.even { grid-template-columns: 1fr; } }
  .muted { color: var(--ink-60); }
  .small { font-size: .8rem; }
  .error { color: var(--red); }
  .empty { padding: 18px; text-align: center; color: var(--ink-60); font-size: .86rem; border: 1px dashed var(--line); border-radius: 12px; background: var(--paper); }

  /* Pills & badges */
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 999px; font-size: .75rem; font-weight: 700; white-space: nowrap; background: var(--paper-2); color: var(--ink); }
  .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; background: var(--ink-40); }
  .dot.green, .pill.green .dot { background: var(--green); }
  .dot.yellow, .pill.yellow .dot { background: var(--yellow); }
  .dot.red, .pill.red .dot { background: var(--red); }
  .dot.gray { background: var(--ink-40); }
  .pill.green { background: var(--green-bg); color: var(--green); }
  .pill.yellow { background: var(--yellow-bg); color: var(--yellow); }
  .pill.red { background: var(--red-bg); color: var(--red); }
  .pill.blue { background: var(--blue-bg); color: var(--blue); }
  .pill.dark { background: var(--ink); color: var(--acid); }
  .pill.outline { background: transparent; border: 1px solid var(--line); color: var(--ink-60); }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 7px; font-size: .71rem; font-weight: 700; background: var(--paper-2); color: var(--ink-60); margin: 0 4px 4px 0; }
  .badge.acid { background: var(--acid); color: var(--ink); }
  .badge.dark { background: var(--ink); color: #fff; }
  .badge.red { background: var(--red-bg); color: var(--red); }
  .badge.yellow { background: var(--yellow-bg); color: var(--yellow); }
  .badge.green { background: var(--green-bg); color: var(--green); }
  .badge.blue { background: var(--blue-bg); color: var(--blue); }
  .badge.test { background: #7A2E0E; color: #fff; letter-spacing: .05em; text-transform: uppercase; }
  .badge.test.big { font-size: .8rem; padding: 5px 11px; border-radius: 9px; }
  .test-fold { margin-top: 12px; border: 1px dashed #C9BFA5; border-radius: 12px; padding: 10px 12px; background: #FBF8EF; }
  .test-fold > summary { cursor: pointer; font-weight: 750; font-size: .82rem; color: var(--ink); }
  .test-fold[open] > summary { margin-bottom: 8px; }
  .test-note { border: 1px dashed #C9BFA5; background: #FFF8E6; border-radius: 10px; padding: 10px 12px; font-size: .8rem; color: #5C4A14; line-height: 1.45; }
  .test-banner { border: 2px solid #7A2E0E; background: #FFF4EC; color: #5B2208; border-radius: 12px; padding: 12px 14px; margin-bottom: 14px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: .84rem; }
  .test-banner b { font-weight: 800; }

  /* Tables */
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: .69rem; letter-spacing: .09em; text-transform: uppercase; color: var(--ink-60); padding: 0 10px 9px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  td { padding: 11px 10px; border-bottom: 1px solid #EFEADB; font-size: .86rem; vertical-align: middle; }
  tr:last-child td { border-bottom: 0; }
  tbody tr.clickable { cursor: pointer; }
  tbody tr.clickable:hover { background: #FBFAF4; }
  .table-wrap { overflow-x: auto; }
  .cell-main { font-weight: 700; }
  .cell-sub { font-size: .75rem; color: var(--ink-60); margin-top: 2px; }
  .reasons { font-size: .75rem; color: var(--yellow); margin-top: 4px; max-width: 280px; }

  /* Toolbar */
  .toolbar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; align-items: center; }
  .toolbar input[type=search], .toolbar select { padding: 9px 11px; border: 1px solid var(--line); border-radius: 9px; background: #fff; font-size: .84rem; color: var(--ink); outline: none; }
  .toolbar input[type=search] { min-width: 220px; flex: 1 1 220px; }
  .seg { display: inline-flex; border: 1px solid var(--line); border-radius: 9px; overflow: hidden; background: #fff; }
  .seg button { border: 0; background: transparent; padding: 8px 11px; font-size: .8rem; font-weight: 700; color: var(--ink-60); }
  .seg button.active { background: var(--ink); color: #fff; }
  .cards-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
  .company-card { background: #fff; border: 1px solid var(--line); border-radius: var(--radius); padding: 15px; cursor: pointer; transition: box-shadow .12s ease, transform .12s ease, border-color .12s ease; }
  .company-card:hover { border-color: var(--ink); box-shadow: var(--shadow); transform: translateY(-1px); }
  .company-card h3 { margin: 0 0 2px; font-size: .98rem; }
  .company-card .card-top { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; margin-bottom: 8px; }
  .company-card .meta { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 10px; font-size: .78rem; color: var(--ink-60); }

  /* Company detail */
  .detail-head { display: flex; justify-content: space-between; gap: 14px; flex-wrap: wrap; align-items: flex-start; margin-bottom: 14px; }
  .detail-title { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .detail-title h2 { margin: 0; font-size: 1.5rem; letter-spacing: -.03em; }
  .detail-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .org-tree { padding-left: 4px; }
  .org-node { position: relative; margin: 6px 0 6px 0; padding-left: 22px; }
  .org-node::before { content: ""; position: absolute; left: 7px; top: 0; bottom: 0; width: 1px; background: var(--line); }
  .org-node:last-child::before { bottom: auto; height: 20px; }
  .org-node::after { content: ""; position: absolute; left: 7px; top: 20px; width: 12px; height: 1px; background: var(--line); }
  .org-node.root { padding-left: 0; }
  .org-node.root::before, .org-node.root::after { display: none; }
  .org-card { display: inline-flex; align-items: center; gap: 10px; border: 1px solid var(--line); background: #fff; padding: 9px 12px; border-radius: 11px; min-width: 230px; }
  .org-card .org-name { font-weight: 800; font-size: .88rem; }
  .org-card .org-role { font-size: .73rem; color: var(--ink-60); }
  .org-children { margin-left: 16px; }
  .employee-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; }
  .employee { border: 1px solid var(--line); border-radius: 12px; padding: 14px; background: #fff; }
  .employee-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; margin-bottom: 8px; }
  .employee h3 { margin: 0; font-size: .95rem; }
  .soul { background: var(--paper); border: 1px solid #E9E3D1; border-radius: 9px; padding: 9px 10px; font-size: .78rem; color: var(--ink-60); line-height: 1.45; margin: 8px 0 10px; }
  .soul b { color: var(--ink); display: block; font-size: .66rem; letter-spacing: .09em; text-transform: uppercase; margin-bottom: 3px; }
  .id-sheet { display: grid; gap: 8px; margin-top: 8px; }
  .id-block { border: 1px solid #E9E3D1; border-radius: 9px; padding: 9px 10px; background: var(--paper); font-size: .78rem; color: var(--ink-60); line-height: 1.45; }
  .id-block b { color: var(--ink); display: block; font-size: .66rem; letter-spacing: .09em; text-transform: uppercase; margin-bottom: 3px; }
  .id-text { color: var(--ink); white-space: normal; overflow-wrap: anywhere; }
  .id-list { margin: 0; padding-left: 16px; }
  .id-list li { margin: 2px 0; }
  .id-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  @media (max-width: 620px) { .id-grid { grid-template-columns: 1fr; } }
  .id-flag { border-color: #E7C76A; background: var(--yellow-bg); color: var(--yellow); }
  .id-flag b { color: var(--yellow); }
  .id-tags { display: flex; flex-wrap: wrap; gap: 4px; }
  .id-kv { display: grid; gap: 2px; }
  .kv { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: .77rem; color: var(--ink-60); }
  .kv b { color: var(--ink); font-weight: 700; }
  .employee-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
  .tabs { display: flex; gap: 8px; flex-wrap: wrap; border-bottom: 1px solid var(--line); margin: 14px 0 16px; padding-bottom: 10px; }
  .tab { border: 1px solid var(--line); border-radius: 999px; padding: 8px 12px; background: #fff; font-weight: 700; font-size: .8rem; color: var(--ink); cursor: pointer; }
  .tab:hover { background: var(--paper-2); }
  .tab.active { background: var(--ink); color: #fff; border-color: var(--ink); }
  .tab .tab-count { opacity: .72; margin-left: 6px; }
  .channel-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
  .channel-card { border: 1px solid var(--line); border-radius: 12px; padding: 14px; background: #fff; }
  .channel-card h3 { margin: 0 0 6px; font-size: .95rem; }
  .channel-card .id-kv { margin-top: 8px; }
  .channel-card .id-list { margin: 8px 0 0; padding-left: 18px; }
  .auxiliaries { margin-top: 12px; padding-top: 10px; border-top: 1px dashed var(--line); }
  .auxiliaries-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; font-size: .78rem; }
  .auxiliary { border: 1px solid var(--line); border-radius: 10px; padding: 9px 10px; background: var(--paper); margin-bottom: 8px; }
  .auxiliary:last-child { margin-bottom: 0; }
  .auxiliary-head { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
  .aux-name { font-weight: 800; font-size: .84rem; }
  .auxiliary .soul { margin: 6px 0 7px; background: #fff; }
  .aux-empty { font-size: .75rem; color: var(--ink-60); background: var(--paper); border: 1px dashed var(--line); border-radius: 9px; padding: 8px 10px; line-height: 1.4; }
  .unidentified { border: 1px solid #F1C9C3; background: var(--red-bg); border-radius: 10px; padding: 9px 11px; font-size: .78rem; color: var(--ink); line-height: 1.45; }
  .unidentified-box { margin-top: 14px; }
  .unidentified-box h3 { margin: 0 0 4px; font-size: .9rem; }
  .unidentified-box p { margin: 0 0 8px; }
  .unidentified-list { display: grid; gap: 8px; }
  .connector-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 11px 0; border-bottom: 1px solid #EFEADB; flex-wrap: wrap; }
  .connector-row:last-child { border-bottom: 0; }
  .plugin-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; margin-top: 14px; }
  .plugin-card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 9px; box-shadow: 0 4px 14px rgba(9, 9, 11, .04); }
  .plugin-card-head { display: flex; gap: 11px; align-items: flex-start; }
  .plugin-card-title { min-width: 0; }
  .plugin-card h3 { margin: 0 0 2px; font-size: .98rem; letter-spacing: -.01em; }
  .app-icon { width: 44px; height: 44px; flex: 0 0 44px; border-radius: 12px; background: var(--paper-2); border: 1px solid var(--line); display: grid; place-items: center; overflow: hidden; }
  .app-icon img { width: 30px; height: 30px; object-fit: contain; display: block; }
  .app-icon .fallback { font-weight: 850; color: var(--ink-60); font-size: .95rem; }
  .plugin-card .badges { display: flex; flex-wrap: wrap; gap: 0; }
  .plugin-card .desc { margin: 0; font-size: .83rem; color: var(--ink-60); line-height: 1.45; }
  .plugin-card .meta { font-size: .72rem; color: var(--ink-60); line-height: 1.45; }
  .plugin-card .just { font-size: .73rem; color: var(--ink-60); border-left: 3px solid var(--paper-2); padding-left: 8px; line-height: 1.45; }
  .niche-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; margin-top: 14px; }
  .niche-card { border-color: #D8D1BB; }
  .niche-card h4 { margin: 0 0 4px; font-size: .78rem; letter-spacing: .02em; }
  .niche-card .niche-block { background: var(--paper); border: 1px solid #EBE5D3; border-radius: 10px; padding: 9px 11px; font-size: .78rem; color: var(--ink); line-height: 1.45; }
  .niche-card .niche-block ul { margin: 4px 0 0; padding-left: 18px; }
  .niche-card .niche-block li { margin-bottom: 2px; }
  .niche-card .niche-rule { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; padding: 6px 0; border-bottom: 1px solid #EFEADB; font-size: .77rem; }
  .niche-card .niche-rule:last-child { border-bottom: 0; }
  .niche-card .niche-fail { border: 1px solid #EBC0BA; background: var(--red-bg); border-radius: 10px; padding: 9px 11px; font-size: .77rem; color: #7A1B12; line-height: 1.45; }
  .niche-card .niche-tool-row { display: flex; align-items: flex-start; gap: 9px; padding: 7px 0; border-bottom: 1px solid #EFEADB; }
  .niche-card .niche-tool-row:last-child { border-bottom: 0; }
  .niche-card .niche-tool-row .app-icon { width: 34px; height: 34px; flex-basis: 34px; border-radius: 9px; }
  .niche-card .niche-tool-row .app-icon img { width: 24px; height: 24px; }
  .niche-card .niche-tool-info { min-width: 0; flex: 1; }
  .niche-card .niche-layer-list { display: flex; flex-direction: column; gap: 5px; font-size: .77rem; }
  .niche-card .niche-layer-row { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
  .company-state-list { border-top: 1px solid #EFEADB; padding-top: 9px; margin-top: 2px; display: flex; flex-direction: column; gap: 7px; }
  .company-state-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: .78rem; }
  .company-state-row .name { font-weight: 700; overflow-wrap: anywhere; }
  .company-state-row > div:last-child { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .installed-plugin-row { display: flex; align-items: center; gap: 11px; padding: 11px 0; border-bottom: 1px solid #EFEADB; flex-wrap: wrap; }
  .installed-plugin-row:last-child { border-bottom: 0; }
  .installed-plugin-row .grow { flex: 1 1 180px; min-width: 0; }
  .approval-card { border: 1px solid var(--line); border-radius: 12px; padding: 13px 14px; margin-bottom: 10px; background: #fff; }
  .approval-card.financial { border-color: #E7B4AE; background: #FFF9F8; }
  .approval-head { display: flex; justify-content: space-between; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; }
  .code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .74rem; background: var(--paper); border: 1px solid #E9E3D1; border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; word-break: break-word; max-height: 120px; overflow: auto; color: #333; }
  .bar-row { display: grid; grid-template-columns: 140px minmax(0, 1fr) 120px; gap: 10px; align-items: center; padding: 7px 0; font-size: .8rem; }
  .bar-track { height: 9px; background: var(--paper-2); border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; background: var(--ink); border-radius: 999px; }
  .bar-fill.acid { background: var(--acid-dark); }

  /* Alerts & finance */
  .alert-item { display: flex; gap: 10px; align-items: flex-start; padding: 12px 13px; border: 1px solid var(--line); border-radius: 12px; background: #fff; margin-bottom: 8px; }
  .alert-item.red { border-left: 4px solid var(--red); }
  .alert-item.yellow { border-left: 4px solid var(--yellow); }
  .alert-item .a-title { font-weight: 750; font-size: .87rem; }
  .alert-item .a-detail { font-size: .78rem; color: var(--ink-60); margin-top: 2px; }
  .alert-item .a-cat { font-size: .68rem; text-transform: uppercase; letter-spacing: .08em; color: var(--ink-60); font-weight: 700; }
  .banner { border-radius: 12px; padding: 12px 14px; margin-bottom: 14px; font-size: .84rem; border: 1px solid var(--line); background: #fff; display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .banner.ok { background: var(--green-bg); border-color: #BFE5CC; color: #0F5C2E; }
  .banner.warn { background: var(--yellow-bg); border-color: #EEDBAA; color: #7A4B05; }
  .banner.bad { background: var(--red-bg); border-color: #EBC0BA; color: #8F1C13; }
  .banner b { font-weight: 800; }
  .disk-bar { height: 12px; background: var(--paper-2); border-radius: 999px; overflow: hidden; margin: 8px 0 4px; }
  .disk-fill { height: 100%; border-radius: 999px; background: var(--green); }
  .disk-fill.yellow { background: var(--yellow); }
  .disk-fill.red { background: var(--red); }
  .finance-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .finance-card { background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 14px; }
  .finance-card .k { font-size: .7rem; text-transform: uppercase; letter-spacing: .09em; color: var(--ink-60); font-weight: 700; }
  .finance-card .v { font-size: 1.4rem; font-weight: 850; letter-spacing: -.03em; margin-top: 5px; }
  .finance-card .s { font-size: .76rem; color: var(--ink-60); margin-top: 3px; }

  /* Modal & toast */
  .modal-backdrop { position: fixed; inset: 0; background: rgba(9, 9, 11, .52); display: grid; place-items: center; z-index: 50; padding: 20px; }
  .modal { width: min(520px, 100%); background: #fff; border-radius: 16px; border: 1px solid var(--line); box-shadow: 0 24px 64px rgba(0, 0, 0, .28); padding: 22px; max-height: 90vh; overflow: auto; }
  .modal h2 { margin: 0 0 6px; font-size: 1.1rem; }
  .modal p { margin: 0 0 14px; font-size: .85rem; color: var(--ink-60); line-height: 1.5; }
  .modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
  .check { display: flex; gap: 9px; align-items: flex-start; font-size: .83rem; background: var(--yellow-bg); border: 1px solid #EEDBAA; border-radius: 10px; padding: 10px; margin: 10px 0 4px; color: #6D4304; }
  .check input { margin-top: 2px; }
  .toast { position: fixed; right: 20px; bottom: 20px; z-index: 60; background: var(--ink); color: #fff; padding: 12px 15px; border-radius: 11px; font-size: .84rem; box-shadow: var(--shadow); max-width: min(360px, calc(100vw - 40px)); }
  .toast.error { background: var(--red); }
  .toast.ok { background: #0E5C2D; }

  @media (max-width: 860px) {
    .app-shell { grid-template-columns: 1fr; }
    .sidebar { position: static; height: auto; padding: 14px; }
    .sidebar-brand { padding-bottom: 10px; }
    .nav { flex-direction: row; overflow-x: auto; padding-bottom: 4px; }
    .nav-item { white-space: nowrap; }
    .sidebar-foot { display: none; }
    .topbar { position: static; padding: 14px 16px; align-items: flex-start; flex-direction: column; }
    .content { padding: 16px 14px 40px; }
    .account-chip strong { max-width: 130px; }
  }
</style>
</head>
<body>
<div id="login-view" class="login-view">
  <div class="login-card">
    <div class="brand-big">
      <span class="brand-mark" aria-hidden="true">W</span>
      <div><strong>WANDORA</strong><span>Escritório do Aranha</span></div>
    </div>
    <h1>Painel do administrador</h1>
    <p class="login-sub">Controle de empresas, funcionárias, conexões, status e cobrança em um só lugar.</p>
    <form id="login-form" novalidate>
      <label class="field"><span>E-mail do administrador</span><input id="email" type="email" autocomplete="username" placeholder="voce@wandora.com.br" aria-label="E-mail do administrador"></label>
      <label class="field"><span>Senha</span><input id="password" type="password" autocomplete="current-password" placeholder="Sua senha" aria-label="Senha"></label>
      <button id="login" class="btn acid block" type="submit">Entrar no escritório</button>
    </form>
    <p id="login-message" class="login-message">Acesso restrito ao administrador da Wandora.</p>
    <div class="login-foot">Sessão mantida apenas na memória desta aba · nenhuma chave é exibida na tela · ações de controle registradas com auditoria.</div>
  </div>
</div>

<div id="app" class="app-shell" hidden>
  <aside class="sidebar">
    <div class="sidebar-brand">
      <span class="brand-mark" aria-hidden="true">W</span>
      <div><strong>WANDORA</strong><span>Escritório do Aranha</span></div>
    </div>
    <nav class="nav" id="nav" aria-label="Navegação principal">
      <button class="nav-item active" data-page="overview" type="button">Visão geral</button>
      <button class="nav-item" data-page="companies" type="button">Empresas <span class="nav-badge" id="nav-companies">0</span></button>
      <button class="nav-item" data-page="plugins" type="button">Pacotes e plugins</button>
      <button class="nav-item" data-page="finance" type="button">Financeiro</button>
      <button class="nav-item" data-page="health" type="button">Status e alertas <span class="nav-badge" id="nav-alerts">0</span></button>
      <button class="nav-item" data-page="audit" type="button">Auditoria</button>
    </nav>
    <div class="sidebar-foot">
      <b>Wandora Platform</b><br>Painel privado do administrador.<br>Dados do sistema, Stripe (teste) e servidor.
    </div>
  </aside>
  <div class="main-wrap">
    <header class="topbar">
      <div>
        <h1 id="page-title">Visão geral</h1>
        <p id="page-subtitle">Situação do escritório, empresas e alertas em tempo quase real.</p>
      </div>
      <div class="topbar-right">
        <span class="live-pill" id="live-pill"><span class="live-dot" id="live-dot"></span><span id="live-text">conectando...</span></span>
        <button id="refresh-btn" class="btn ghost small" type="button">Atualizar</button>
        <div class="account-chip">
          <span class="avatar" id="avatar" aria-hidden="true">W</span>
          <div><strong id="account-email">administrador</strong><span>Administrador conectado · conta do Aranha</span></div>
          <button id="logout" class="btn ghost small" type="button">Sair</button>
        </div>
      </div>
    </header>
    <main class="content">
      <section id="page-overview" class="page"></section>
      <section id="page-companies" class="page" hidden></section>
      <section id="page-company" class="page" hidden></section>
      <section id="page-employee" class="page" hidden></section>
      <section id="page-plugins" class="page" hidden></section>
      <section id="page-finance" class="page" hidden></section>
      <section id="page-health" class="page" hidden></section>
      <section id="page-audit" class="page" hidden></section>
    </main>
  </div>
</div>

<div id="modal" class="modal-backdrop" hidden>
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <h2 id="modal-title"></h2>
    <div id="modal-body"></div>
    <div class="modal-actions">
      <button id="modal-cancel" class="btn ghost" type="button">Cancelar</button>
      <button id="modal-confirm" class="btn" type="button">Confirmar</button>
    </div>
  </div>
</div>
<div id="toast" class="toast" hidden></div>

<script>
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var labels = {
    green: 'Saudável', yellow: 'Atenção', red: 'Crítico',
    active: 'Ativa', paused: 'Pausada', archived: 'Arquivada',
    idle: 'Ocioso', running: 'Executando', error: 'Erro', pending: 'Pendente', draft: 'Rascunho', disabled: 'Desligado',
    trialing: 'Em teste', past_due: 'Em atraso', unpaid: 'Não paga', canceled: 'Cancelada', incomplete: 'Incompleta',
    incomplete_expired: 'Incompleta expirada', done: 'Concluída', backlog: 'Backlog', in_progress: 'Em andamento',
    in_review: 'Em revisão', blocked: 'Bloqueada', cancelled: 'Cancelada',
    succeeded: 'Concluído', failed: 'Falhou'
  };
  var state = {
    office: null, clients: null, billing: null, alerts: [], disk: null, refresh: null, audit: [],
    plugins: [], packages: [], catalogReference: null, aranhaDecisionLabels: {}, packageAssignments: {}, stripeCheckoutEnabled: false, pluginSegment: null,
    nichePackages: [], nicheCatalogReference: null, nicheCapacities: {}, officeSkills: [], officeSkillsCatalogReference: null,
    allowedModels: [], actionsEnabled: false, page: 'overview', companyId: null, companyTab: 'console', employeeId: null,
    query: '', healthFilter: 'all', packageFilter: 'all', statusFilter: 'all', sort: 'name', view: 'table',
    busy: false, accessToken: null, operatorEmail: null, pollTimer: null
  };
  var pageMeta = {
    overview: ['Visão geral', 'Situação do escritório, empresas e alertas em tempo quase real.'],
    companies: ['Empresas', 'Busque, filtre e ordene as empresas do escritório.'],
    company: ['Ficha da empresa', 'Console da empresa somente leitura, visão geral, pessoas, canais, conexões e histórico.'],
    employee: ['Ficha do funcionário', 'Quem é, o que pode fazer, modelo, custo, atividade e auxiliares internos.'],
    plugins: ['Pacotes e plugins', 'Lista curada de ferramentas: ícones, risco por item, estado por empresa e exclusões por risco.'],
    finance: ['Financeiro', 'Stripe em modo teste: pagamentos, atrasos, próxima cobrança e receita do mês.'],
    health: ['Status e alertas', 'Empresas críticas, agentes parados, conexões com problema e disco do servidor.'],
    audit: ['Auditoria', 'Quem fez, o quê, quando e em qual recurso.']
  };

  var el = function (tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };
  var apiUrl = function (path) { return new URL(path, new URL('.', location.href)).toString(); };
  var money = function (cents, currency) {
    if (cents === null || cents === undefined) return '—';
    try { return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: String(currency || 'brl').toUpperCase() }); }
    catch (e) { return (cents / 100).toFixed(2) + ' ' + String(currency || '').toUpperCase(); }
  };
  var usd = function (cents) { return money(cents, 'usd'); };
  var fmtDate = function (value) {
    if (!value) return '—';
    var d = new Date(value);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  var fmtDay = function (value) {
    if (!value) return '—';
    var d = new Date(value);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('pt-BR');
  };
  var fmtAgo = function (value) {
    if (!value) return '—';
    var ms = Date.now() - new Date(value).getTime();
    if (isNaN(ms) || ms < 0) return 'agora';
    var min = Math.floor(ms / 60000);
    if (min < 1) return 'agora';
    if (min < 60) return 'há ' + min + ' min';
    var h = Math.floor(min / 60);
    if (h < 24) return 'há ' + h + ' h';
    return 'há ' + Math.floor(h / 24) + ' d';
  };
  var fmtTokens = function (n) { return typeof n === 'number' ? n.toLocaleString('pt-BR') : '—'; };
  var countWord = function (n, one, many) { return n + ' ' + (n === 1 ? one : many); };
  var initialsOf = function (name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'W';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };
  var companyAvatar = function (name) {
    var box = el('span', 'company-avatar', initialsOf(name));
    box.setAttribute('aria-hidden', 'true');
    return box;
  };
  var codeFold = function (value) {
    if (!value) return null;
    var fold = el('details', 'code-fold');
    fold.appendChild(el('summary', '', 'Código interno'));
    fold.appendChild(el('span', 'mono', String(value)));
    fold.addEventListener('click', function (event) { event.stopPropagation(); });
    return fold;
  };
  var healthPill = function (health) {
    var pill = el('span', 'pill ' + (health && health.status ? health.status : ''));
    pill.appendChild(el('span', 'dot'));
    pill.appendChild(document.createTextNode(health && health.label ? health.label : (labels[health && health.status] || '—')));
    return pill;
  };
  var statusPill = function (status, text) {
    var cls = status === 'active' || status === 'idle' || status === 'done' ? 'green' : status === 'paused' || status === 'error' || status === 'past_due' || status === 'unpaid' ? (status === 'error' ? 'red' : 'yellow') : status === 'archived' || status === 'canceled' ? 'red' : '';
    var pill = el('span', 'pill ' + cls);
    pill.appendChild(el('span', 'dot'));
    pill.appendChild(document.createTextNode(text || labels[status] || status || '—'));
    return pill;
  };
  var isTestCompany = function (c) { return !!(c && c.test === true); };
  var testBadge = function (label, big) { return el('span', 'badge test' + (big ? ' big' : ''), label || 'TESTE'); };
  var isTestActor = function (actor) {
    if (!actor) return false;
    return /\.test$/i.test(String(actor.email || '')) || /\.test$/i.test(String(actor.subject || ''));
  };
  var appendActor = function (container, entry) {
    var actor = entry && entry.actor ? entry.actor : {};
    var label = actor.email || actor.subject || 'operador';
    container.appendChild(document.createTextNode(label));
    if (isTestActor(actor)) {
      container.appendChild(document.createTextNode(' '));
      container.appendChild(testBadge());
    }
    return container;
  };
  var toast = function (message, kind) {
    var node = $('toast');
    node.textContent = message;
    node.className = 'toast ' + (kind || '');
    node.hidden = false;
    clearTimeout(node._timer);
    node._timer = setTimeout(function () { node.hidden = true; }, 4200);
  };

  function setMessage(text, cls) {
    var node = $('login-message');
    node.className = 'login-message' + (cls ? ' ' + cls : '');
    node.textContent = text;
  }

  function clearSession() {
    state.accessToken = null;
    state.operatorEmail = null;
    state.office = null; state.clients = null; state.billing = null; state.alerts = []; state.audit = [];
    $('app').hidden = true;
    $('login-view').hidden = false;
    $('password').value = '';
  }

  function showPage(page) {
    state.page = page;
    var pages = ['overview', 'companies', 'company', 'employee', 'plugins', 'finance', 'health', 'audit'];
    for (var i = 0; i < pages.length; i++) {
      var section = $('page-' + pages[i]);
      if (section) section.hidden = pages[i] !== page;
    }
    var navTarget = (page === 'company' || page === 'employee') ? 'companies' : page;
    var items = document.querySelectorAll('.nav-item');
    for (var j = 0; j < items.length; j++) items[j].classList.toggle('active', items[j].getAttribute('data-page') === navTarget);
    var meta = pageMeta[page] || pageMeta.overview;
    $('page-title').textContent = meta[0];
    $('page-subtitle').textContent = meta[1];
    renderCurrent();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderCurrent() {
    if (!state.office) return;
    if (state.page === 'overview') renderOverview();
    else if (state.page === 'companies') renderCompanies();
    else if (state.page === 'company') renderCompanyDetail();
    else if (state.page === 'employee') renderEmployeeDetail();
    else if (state.page === 'plugins') renderPlugins();
    else if (state.page === 'finance') renderFinance();
    else if (state.page === 'health') renderHealth();
    else if (state.page === 'audit') renderAudit();
    updateChrome();
  }

  function updateChrome() {
    var office = state.office;
    var realAlerts = state.alerts.filter(function (a) { return a.test !== true; });
    var testAlerts = state.alerts.length - realAlerts.length;
    var red = realAlerts.filter(function (a) { return a.severity === 'red'; }).length;
    var yellow = realAlerts.filter(function (a) { return a.severity === 'yellow'; }).length;
    var realCompanies = office ? office.companies.filter(function (c) { return !isTestCompany(c); }).length : 0;
    var testCompanies = office ? office.companies.length - realCompanies : 0;
    $('nav-companies').textContent = office ? String(realCompanies) : '0';
    $('nav-companies').title = realCompanies + ' empresa(s) real(is)' + (testCompanies ? ' · ' + testCompanies + ' de teste' : '');
    var badge = $('nav-alerts');
    badge.textContent = String(realAlerts.length);
    badge.className = 'nav-badge' + (red > 0 ? ' red' : '');
    badge.title = red + ' crítico(s) real(is), ' + yellow + ' em atenção' + (testAlerts ? ' · ' + testAlerts + ' alerta(s) de teste recolhidos' : '');
    var dot = $('live-dot');
    if (state.refresh && state.refresh.lastError) { dot.className = 'live-dot error'; $('live-text').textContent = 'atualização com erro'; }
    else { dot.className = 'live-dot'; $('live-text').textContent = office ? ('ao vivo · ' + fmtAgo(office.generatedAt)) : 'ao vivo'; }
    $('account-email').textContent = state.operatorEmail || 'administrador';
    var initials = (state.operatorEmail || 'W').replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || 'W';
    $('avatar').textContent = initials;
  }

  async function apiFetch(path, options) {
    options = options || {};
    var headers = options.headers || {};
    if (state.accessToken) headers.Authorization = 'Bearer ' + state.accessToken;
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    var response = await fetch(apiUrl(path), {
      method: options.method || 'GET', headers: headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store'
    });
    var body = await response.json().catch(function () { return {}; });
    if (response.status === 401 || response.status === 403) {
      clearSession();
      setMessage(response.status === 403 ? 'Esta conta não está autorizada como administrador da Wandora.' : 'Sessão expirada. Entre novamente.', 'error');
      throw new Error(response.status === 403 ? 'Acesso não autorizado.' : 'Sessão expirada.');
    }
    if (!response.ok) {
      var err = new Error(body.message || body.error || ('HTTP ' + response.status));
      err.code = body.error;
      throw err;
    }
    return body;
  }

  async function loadData(silent) {
    if (!state.accessToken) return;
    try {
      var results = await Promise.all([
        apiFetch('internal/v1/platform/office'),
        apiFetch('internal/v1/platform/clients'),
        apiFetch('internal/v1/platform/audit?limit=200')
      ]);
      state.office = results[0];
      state.clients = results[1];
      state.billing = results[0].billing || { configured: false };
      state.alerts = results[0].alerts || [];
      state.disk = results[0].disk || null;
      state.refresh = results[0].refresh || null;
      state.allowedModels = results[0].allowedModels || [];
      state.actionsEnabled = results[0].actionsEnabled === true;
      state.plugins = results[0].plugins || [];
      state.packages = results[0].packages || [];
      state.catalogReference = results[0].catalogReference || null;
      state.aranhaDecisionLabels = results[0].aranhaDecisionLabels || {};
      state.packageAssignments = results[0].packageAssignments || {};
      state.nichePackages = results[0].nichePackages || [];
      state.nicheCatalogReference = results[0].nicheCatalogReference || null;
      state.nicheCapacities = results[0].nicheCapacities || {};
      state.officeSkills = results[0].officeSkills || [];
      state.officeSkillsCatalogReference = results[0].officeSkillsCatalogReference || null;
      state.stripeCheckoutEnabled = results[0].stripeCheckoutEnabled === true;
      state.audit = results[2].entries || [];
      if (!silent) {
        var refreshError = state.refresh && state.refresh.lastError;
        if (refreshError) toast('Leitura com erro: ' + refreshError, 'error');
      }
      renderCurrent();
    } catch (error) {
      if (state.accessToken) toast(error && error.message ? error.message : 'Falha ao carregar dados.', 'error');
    }
  }

  function addKpi(container, label, value, sub, extraClass) {
    var card = el('div', 'kpi' + (extraClass ? ' ' + extraClass : ''));
    card.appendChild(el('div', 'k', label));
    card.appendChild(el('div', 'v', value));
    if (sub) card.appendChild(el('div', 's', sub));
    container.appendChild(card);
  }

  function renderAlertsList(container, alerts, max, emptyText) {
    if (!alerts.length) {
      container.appendChild(el('div', 'empty', emptyText || 'Nenhum alerta ativo. Tudo operando dentro do esperado.'));
      return;
    }
    var visible = max ? alerts.slice(0, max) : alerts;
    for (var i = 0; i < visible.length; i++) {
      var a = visible[i];
      var item = el('div', 'alert-item ' + a.severity);
      item.appendChild(el('span', 'dot ' + a.severity));
      var body = el('div', '');
      var top = el('div', 'approval-head');
      top.appendChild(el('div', 'a-title', a.title));
      top.appendChild(el('span', 'pill ' + a.severity, a.severity === 'red' ? 'Crítico' : 'Atenção'));
      if (a.test === true) top.appendChild(testBadge());
      body.appendChild(top);
      body.appendChild(el('div', 'a-cat', a.category || ''));
      body.appendChild(el('div', 'a-detail', a.detail || ''));
      if (a.companyId) {
        var link = el('button', 'btn ghost small', 'Abrir empresa');
        link.type = 'button';
        link.style.marginTop = '8px';
        link.onclick = function (id) { return function () { openCompany(id); }; }(a.companyId);
        body.appendChild(link);
      }
      item.appendChild(body);
      container.appendChild(item);
    }
  }

  function renderOverview() {
    var root = $('page-overview');
    root.innerHTML = '';
    var office = state.office;
    var realCompanies = office.companies.filter(function (c) { return !isTestCompany(c); });
    var testCompanies = office.companies.filter(isTestCompany);
    var realAlerts = state.alerts.filter(function (a) { return a.test !== true; });
    var testAlerts = state.alerts.filter(function (a) { return a.test === true; });
    var countAgents = function (companies) {
      var counts = { active: 0, paused: 0 };
      companies.forEach(function (c) {
        c.agents.forEach(function (a) {
          if (a.status === 'paused' || a.status === 'archived') counts.paused++; else counts.active++;
        });
      });
      return counts;
    };
    var realAgents = countAgents(realCompanies);
    var testAgents = countAgents(testCompanies);
    var realHealth = { green: 0, yellow: 0, red: 0 };
    realCompanies.forEach(function (c) { realHealth[c.health.status] += 1; });
    var red = realAlerts.filter(function (a) { return a.severity === 'red'; }).length;
    var yellow = realAlerts.filter(function (a) { return a.severity === 'yellow'; }).length;
    var billing = state.billing || {};
    var kpis = el('div', 'grid kpis');
    addKpi(kpis, 'Empresas', String(realCompanies.length), realHealth.green + ' saudáveis · ' + realHealth.yellow + ' atenção' + (realHealth.red ? ' · ' + realHealth.red + ' críticas' : '') + (testCompanies.length ? ' · ' + testCompanies.length + ' de teste fora das contagens' : ''));
    addKpi(kpis, 'Agentes ativos', String(realAgents.active), realAgents.paused + ' parados' + (testCompanies.length ? ' · ' + (testAgents.active + testAgents.paused) + ' em empresas de teste' : ''));
    addKpi(kpis, 'Alertas', String(realAlerts.length), red + ' críticos · ' + yellow + ' atenção' + (testAlerts.length ? ' · ' + testAlerts.length + ' de teste recolhidos' : ''), red > 0 ? 'acid' : '');
    root.appendChild(kpis);

    var split = el('div', 'split');
    var left = el('div');
    var alertPanel = el('section', 'panel');
    var alertHead = el('div', 'panel-head');
    var alertTitle = el('div');
    alertTitle.appendChild(el('h2', '', 'Alertas reais'));
    alertTitle.appendChild(el('p', '', 'Empresas reais, agentes parados, conexões e servidor. Alertas de teste ficam recolhidos abaixo.'));
    alertHead.appendChild(alertTitle);
    var healthBtn = el('button', 'btn ghost small', 'Ver status');
    healthBtn.type = 'button'; healthBtn.onclick = function () { showPage('health'); };
    alertHead.appendChild(healthBtn);
    alertPanel.appendChild(alertHead);
    renderAlertsList(alertPanel, realAlerts, 4, 'Nenhum alerta real ativo. Tudo operando dentro do esperado.');
    if (testAlerts.length) {
      var testAlertFold = el('details', 'test-fold');
      testAlertFold.appendChild(el('summary', '', 'Alertas de teste (' + testAlerts.length + ') — fora das contagens reais'));
      renderAlertsList(testAlertFold, testAlerts, 0);
      alertPanel.appendChild(testAlertFold);
    }
    left.appendChild(alertPanel);

    var companiesPanel = el('section', 'panel');
    var ch = el('div', 'panel-head');
    var ct = el('div'); ct.appendChild(el('h2', '', 'Empresas reais')); ct.appendChild(el('p', '', 'Semáforo de situação e pacotes. Empresas de teste ficam recolhidas abaixo.'));
    ch.appendChild(ct);
    var allBtn = el('button', 'btn ghost small', 'Ver todas');
    allBtn.type = 'button'; allBtn.onclick = function () { showPage('companies'); };
    ch.appendChild(allBtn); companiesPanel.appendChild(ch);
    if (!realCompanies.length) companiesPanel.appendChild(el('div', 'empty', 'Nenhuma empresa real na última leitura.'));
    else {
      var wrap = el('div', 'table-wrap');
      var table = el('table');
      var thead = el('thead'); thead.innerHTML = '<tr><th>Empresa</th><th>Situação</th><th>Pacotes</th><th>Agentes</th><th>Conexões</th></tr>';
      table.appendChild(thead);
      var tbody = el('tbody');
      realCompanies.slice(0, 6).forEach(function (c) {
        var tr = el('tr', 'clickable');
        var tdName = el('td');
        var ovName = el('div', 'cell-name-row');
        ovName.appendChild(companyAvatar(c.name));
        ovName.appendChild(el('div', 'cell-main', c.name));
        tdName.appendChild(ovName);
        var ovFold = codeFold(c.prefix || c.id); if (ovFold) tdName.appendChild(ovFold);
        tr.appendChild(tdName);
        var tdHealth = el('td'); tdHealth.appendChild(healthPill(c.health)); tr.appendChild(tdHealth);
        var tdPkgs = el('td');
        c.packages.forEach(function (p) { tdPkgs.appendChild(el('span', 'badge', p.label)); });
        tr.appendChild(tdPkgs);
        tr.appendChild(el('td', '', String(c.agents.length)));
        tr.appendChild(el('td', '', String(c.connectors.length)));
        tr.onclick = function (id) { return function () { openCompany(id); }; }(c.id);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody); wrap.appendChild(table); companiesPanel.appendChild(wrap);
    }
    if (testCompanies.length) {
      var testCompanyFold = el('details', 'test-fold');
      testCompanyFold.appendChild(el('summary', '', 'Empresas de teste (' + testCompanies.length + ') — fora das contagens e da situação real'));
      testCompanies.forEach(function (c) {
        var row = el('div', 'connector-row clickable');
        var info = el('div', '');
        var nameLine = el('div', 'cell-main');
        nameLine.appendChild(document.createTextNode(c.name));
        nameLine.appendChild(document.createTextNode(' '));
        nameLine.appendChild(testBadge());
        info.appendChild(nameLine);
        info.appendChild(el('div', 'cell-sub', countWord(c.agents.length, 'agente', 'agentes') + ' · ' + countWord(c.connectors.length, 'conexão', 'conexões')));
        var tcFold = codeFold(c.prefix || c.id); if (tcFold) info.appendChild(tcFold);
        row.appendChild(info);
        row.appendChild(healthPill(c.health));
        row.onclick = function (id) { return function () { openCompany(id); }; }(c.id);
        testCompanyFold.appendChild(row);
      });
      companiesPanel.appendChild(testCompanyFold);
    }
    left.appendChild(companiesPanel);
    split.appendChild(left);

    var right = el('div');
    var financePanel = el('section', 'panel');
    var fh = el('div', 'panel-head');
    var ft = el('div'); ft.appendChild(el('h2', '', 'Financeiro')); ft.appendChild(el('p', '', 'Cobrança em modo teste; valores não são receita real.'));
    fh.appendChild(ft);
    fh.appendChild(testBadge('MODO TESTE', true));
    var fbtn = el('button', 'btn ghost small', 'Abrir');
    fbtn.type = 'button'; fbtn.onclick = function () { showPage('finance'); };
    fh.appendChild(fbtn); financePanel.appendChild(fh);
    if (billing.configured && !billing.error) {
      financePanel.appendChild(el('div', 'test-note', 'Stripe de teste: nenhuma cobrança real foi feita e os valores de teste não são receita real. Receita, atrasos e próxima cobrança ficam na página Financeiro, marcados como MODO TESTE. Atualizado ' + fmtAgo(billing.generatedAt) + '.'));
    } else {
      financePanel.appendChild(el('div', 'banner warn', billing.error ? ('Stripe teste com erro: ' + billing.error) : 'Stripe em modo teste ainda não conectado (aguardando chave de teste no cofre).'));
    }
    right.appendChild(financePanel);

    var snapshotPanel = el('section', 'panel');
    var sh = el('div', 'panel-head');
    var st = el('div'); st.appendChild(el('h2', '', 'Atualização e servidor')); st.appendChild(el('p', '', 'Atualização automática do escritório.'));
    sh.appendChild(st); snapshotPanel.appendChild(sh);
    snapshotPanel.appendChild(el('p', 'small muted', 'Última leitura em ' + fmtDate(office.generatedAt)));
    if (state.refresh) {
      snapshotPanel.appendChild(el('p', 'small muted', 'Atualização automática a cada ' + Math.round((state.refresh.intervalMs || 60000) / 1000) + 's · última tentativa ' + fmtAgo(state.refresh.lastAttemptAt)));
      if (state.refresh.lastError) snapshotPanel.appendChild(el('p', 'small error', 'Erro: ' + state.refresh.lastError));
    }
    if (state.disk && state.disk.available) {
      snapshotPanel.appendChild(el('p', 'small muted', 'Disco do servidor: ' + state.disk.usedPercent.toLocaleString('pt-BR') + '% usado · ' + (state.disk.freeBytes / 1024 / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB livres'));
      var track = el('div', 'disk-bar');
      var fill = el('div', 'disk-fill' + (state.disk.usedPercent >= 92 ? ' red' : state.disk.usedPercent >= 85 ? ' yellow' : ''));
      fill.style.width = Math.min(100, state.disk.usedPercent) + '%';
      track.appendChild(fill); snapshotPanel.appendChild(track);
    }
    right.appendChild(snapshotPanel);

    var auditPanel = el('section', 'panel');
    var ah = el('div', 'panel-head');
    var at = el('div'); at.appendChild(el('h2', '', 'Últimas ações auditadas')); at.appendChild(el('p', '', 'Quem fez, o quê e quando. Selo TESTE indica autor com e-mail .test.'));
    ah.appendChild(at); auditPanel.appendChild(ah);
    if (!state.audit.length) auditPanel.appendChild(el('div', 'empty', 'Nenhuma ação de controle registrada ainda.'));
    else {
      var list = el('div', '');
      state.audit.slice(0, 4).forEach(function (entry) {
        var row = el('div', 'connector-row');
        var leftInfo = el('div');
        leftInfo.appendChild(el('div', 'cell-main', entry.summary || entry.action));
        var sub = el('div', 'cell-sub');
        appendActor(sub, entry);
        sub.appendChild(document.createTextNode(' · ' + fmtAgo(entry.at)));
        leftInfo.appendChild(sub);
        row.appendChild(leftInfo);
        row.appendChild(el('span', 'badge ' + (entry.result === 'ok' ? 'green' : 'red'), entry.result === 'ok' ? 'ok' : 'erro'));
        list.appendChild(row);
      });
      auditPanel.appendChild(list);
    }
    right.appendChild(auditPanel);
    split.appendChild(right);
    root.appendChild(split);
  }

  function financeCard(label, value, sub) {
    var card = el('div', 'finance-card');
    card.appendChild(el('div', 'k', label));
    card.appendChild(el('div', 'v', value));
    if (sub) card.appendChild(el('div', 's', sub));
    return card;
  }

  function filteredCompanies() {
    var office = state.office;
    if (!office) return [];
    var query = state.query.trim().toLowerCase();
    var list = office.companies.filter(function (c) {
      if (query && c.name.toLowerCase().indexOf(query) === -1 && (c.prefix || '').toLowerCase().indexOf(query) === -1) return false;
      if (state.healthFilter !== 'all' && c.health.status !== state.healthFilter) return false;
      if (state.statusFilter !== 'all' && c.status !== state.statusFilter) return false;
      if (state.packageFilter !== 'all' && !c.packages.some(function (p) { return p.key === state.packageFilter; })) return false;
      return true;
    });
    var severity = { red: 0, yellow: 1, green: 2 };
    list.sort(function (a, b) {
      if (state.sort === 'health') return (severity[a.health.status] - severity[b.health.status]) || a.name.localeCompare(b.name, 'pt-BR');
      if (state.sort === 'agents') return b.agents.length - a.agents.length || a.name.localeCompare(b.name, 'pt-BR');
      if (state.sort === 'connectors') return b.connectors.length - a.connectors.length || a.name.localeCompare(b.name, 'pt-BR');
      return a.name.localeCompare(b.name, 'pt-BR');
    });
    return list;
  }

  function renderCompanies() {
    var root = $('page-companies');
    root.innerHTML = '';
    var panel = el('section', 'panel');
    var toolbar = el('div', 'toolbar');
    var search = el('input');
    search.type = 'search'; search.placeholder = 'Buscar empresa...'; search.value = state.query;
    search.oninput = function (event) { state.query = event.target.value; renderCompanies(); };
    toolbar.appendChild(search);
    var selects = [
      ['healthFilter', [['all', 'Todas as situações'], ['green', 'Saudável'], ['yellow', 'Atenção'], ['red', 'Crítico']]],
      ['packageFilter', [['all', 'Todos os pacotes'], ['funcionario-digital', 'Funcionário Digital'], ['elus360', 'ELUS360']]],
      ['statusFilter', [['all', 'Todos os status'], ['active', 'Ativa'], ['paused', 'Pausada'], ['archived', 'Arquivada']]],
      ['sort', [['name', 'Nome A-Z'], ['health', 'Situação crítica primeiro'], ['agents', 'Mais agentes'], ['connectors', 'Mais conexões']]]
    ];
    selects.forEach(function (def) {
      var sel = el('select');
      def[1].forEach(function (opt) {
        var option = el('option', '', opt[1]); option.value = opt[0];
        if (state[def[0]] === opt[0]) option.selected = true;
        sel.appendChild(option);
      });
      sel.onchange = function (event) { state[def[0]] = event.target.value; renderCompanies(); };
      toolbar.appendChild(sel);
    });
    var seg = el('div', 'seg');
    [['table', 'Tabela'], ['grid', 'Grade']].forEach(function (v) {
      var b = el('button', state.view === v[0] ? 'active' : '', v[1]);
      b.type = 'button'; b.onclick = function () { state.view = v[0]; renderCompanies(); };
      seg.appendChild(b);
    });
    toolbar.appendChild(seg);
    panel.appendChild(toolbar);
    var list = filteredCompanies();
    var testCount = list.filter(isTestCompany).length;
    panel.appendChild(el('p', 'small muted', list.length + ' de ' + state.office.companies.length + ' empresa(s)' + (testCount ? ' · ' + testCount + ' de teste marcadas TESTE' : '')));

    if (!list.length) {
      panel.appendChild(el('div', 'empty', 'Nenhuma empresa encontrada com esses filtros.'));
    } else if (state.view === 'grid') {
      var grid = el('div', 'cards-grid');
      list.forEach(function (c) {
        var card = el('div', 'company-card');
        var top = el('div', 'card-top');
        var title = el('div');
        var gridName = el('div', 'cell-name-row');
        gridName.appendChild(companyAvatar(c.name));
        var cardName = el('h3');
        cardName.appendChild(document.createTextNode(c.name));
        if (isTestCompany(c)) { cardName.appendChild(document.createTextNode(' ')); cardName.appendChild(testBadge()); }
        gridName.appendChild(cardName);
        title.appendChild(gridName);
        var gridFold = codeFold(c.prefix || c.id); if (gridFold) title.appendChild(gridFold);
        top.appendChild(title);
        top.appendChild(healthPill(c.health));
        card.appendChild(top);
        var badges = el('div', '');
        c.packages.forEach(function (p) { badges.appendChild(el('span', 'badge', p.label)); });
        badges.appendChild(el('span', 'badge ' + (c.status === 'active' ? 'green' : 'yellow'), labels[c.status] || c.status));
        card.appendChild(badges);
        if (c.health.reasons && c.health.reasons.length) card.appendChild(el('div', 'reasons', c.health.reasons.join(' · ')));
        var meta = el('div', 'meta');
        meta.appendChild(el('span', '', countWord(c.agents.length, 'agente', 'agentes')));
        meta.appendChild(el('span', '', countWord(c.connectors.length, 'conexão', 'conexões')));
        meta.appendChild(el('span', '', (c.workHistory || []).length + ' item(ns) no histórico'));
        card.appendChild(meta);
        card.onclick = function (id) { return function () { openCompany(id); }; }(c.id);
        grid.appendChild(card);
      });
      panel.appendChild(grid);
    } else {
      var wrap = el('div', 'table-wrap');
      var table = el('table');
      var thead = el('thead');
      thead.innerHTML = '<tr><th>Empresa</th><th>Situação</th><th>Status</th><th>Pacotes</th><th>Agentes</th><th>Conexões</th><th></th></tr>';
      table.appendChild(thead);
      var tbody = el('tbody');
      list.forEach(function (c) {
        var tr = el('tr', 'clickable');
        var tdName = el('td');
        var nameLine = el('div', 'cell-name-row');
        nameLine.appendChild(companyAvatar(c.name));
        var nameText = el('div', 'cell-main');
        nameText.appendChild(document.createTextNode(c.name));
        if (isTestCompany(c)) { nameText.appendChild(document.createTextNode(' ')); nameText.appendChild(testBadge()); }
        nameLine.appendChild(nameText);
        tdName.appendChild(nameLine);
        var listFold = codeFold(c.prefix || c.id); if (listFold) tdName.appendChild(listFold);
        tr.appendChild(tdName);
        var tdHealth = el('td');
        tdHealth.appendChild(healthPill(c.health));
        if (c.health.reasons && c.health.reasons.length) tdHealth.appendChild(el('div', 'reasons', c.health.reasons.join(' · ')));
        tr.appendChild(tdHealth);
        var tdStatus = el('td'); tdStatus.appendChild(el('span', 'badge ' + (c.status === 'active' ? 'green' : c.status === 'paused' ? 'yellow' : 'red'), labels[c.status] || c.status)); tr.appendChild(tdStatus);
        var tdPkgs = el('td'); c.packages.forEach(function (p) { tdPkgs.appendChild(el('span', 'badge', p.label)); }); tr.appendChild(tdPkgs);
        tr.appendChild(el('td', '', String(c.agents.length)));
        tr.appendChild(el('td', '', String(c.connectors.length)));
        var tdAction = el('td');
        var btn = el('button', 'btn ghost small', 'Abrir');
        btn.type = 'button';
        btn.onclick = function (event, id) { event.stopPropagation(); openCompany(id); }.bind(null, c.id);
        tdAction.appendChild(btn); tr.appendChild(tdAction);
        tr.onclick = function (id) { return function () { openCompany(id); }; }(c.id);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      panel.appendChild(wrap);
    }
    root.appendChild(panel);
  }

  function openCompany(companyId, tab) {
    state.companyId = companyId;
    state.employeeId = null;
    state.companyTab = tab || 'console';
    showPage('company');
  }

  function openEmployee(companyId, agentId) {
    state.companyId = companyId;
    state.employeeId = agentId;
    showPage('employee');
  }

  function renderCompanyTabs(company, activeTab) {
    var tabs = [
      { key: 'console', label: 'Console da empresa' },
      { key: 'overview', label: 'Visão geral' },
      { key: 'people', label: 'Pessoas', count: company.agents.length },
      { key: 'channels', label: 'Canais' },
      { key: 'connections', label: 'Conectores e pacotes', count: company.connectors.length },
      { key: 'history', label: 'Aprovações e histórico' }
    ];
    var bar = el('div', 'tabs company-index');
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', 'Abas da ficha da empresa');
    tabs.forEach(function (tab) {
      var btn = el('button', 'tab' + (tab.key === activeTab ? ' active' : ''));
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-company-tab', tab.key);
      btn.setAttribute('aria-selected', tab.key === activeTab ? 'true' : 'false');
      btn.appendChild(document.createTextNode(tab.label));
      if (tab.count !== undefined && tab.count !== null) btn.appendChild(el('span', 'tab-count', String(tab.count)));
      btn.onclick = function () {
        state.companyTab = tab.key;
        renderCompanyDetail();
      };
      bar.appendChild(btn);
    });
    return bar;
  }

  function findCompany(companyId) {
    if (!state.office) return null;
    for (var i = 0; i < state.office.companies.length; i++) if (state.office.companies[i].id === companyId) return state.office.companies[i];
    return null;
  }

  function renderOrgTree(container, agents, parentId, seen) {
    seen = seen || {};
    if (seen[parentId]) return;
    seen[parentId] = true;
    var children = agents.filter(function (a) { return (a.reportsTo || null) === parentId; });
    children.forEach(function (agent) {
      var node = el('div', 'org-node' + (parentId === null ? ' root' : ''));
      var card = el('div', 'org-card');
      card.appendChild(el('span', 'dot ' + (agent.status === 'error' ? 'red' : agent.status === 'paused' ? 'yellow' : 'green')));
      var info = el('div', '');
      info.appendChild(el('div', 'org-name', agent.name));
      info.appendChild(el('div', 'org-role', [agent.title, agent.role].filter(Boolean).join(' · ') || 'sem cargo'));
      card.appendChild(info);
      var status = el('span', 'badge ' + (agent.status === 'paused' ? 'yellow' : agent.status === 'error' ? 'red' : 'green'), labels[agent.status] || agent.status);
      card.appendChild(status);
      node.appendChild(card);
      if (seen[agent.id] !== true) {
        var sub = el('div', 'org-children');
        renderOrgTree(sub, agents, agent.id, seen);
        node.appendChild(sub);
      }
      container.appendChild(node);
    });
  }

  function modelText(agent) {
    if (agent.model) return agent.model.providerId + ' / ' + agent.model.modelId;
    if (agent.adapterType === 'wandora_mastra') return 'padrão global do Core';
    return '—';
  }

  function findAgentInCompany(company, agentId) {
    for (var i = 0; i < company.agents.length; i++) if (company.agents[i].id === agentId) return company.agents[i];
    return null;
  }

  function auxiliaryEntryFor(company, agentId) {
    var aux = company.auxiliaries;
    if (!aux || aux.identification !== 'reliable') return null;
    var list = aux.employees || [];
    for (var i = 0; i < list.length; i++) if (list[i].agentId === agentId) return list[i];
    return null;
  }

  function auxiliaryReasonLabel(reason) {
    var map = {
      'reports-to-unavailable': 'vínculo de reporte (reportsTo) não exposto pelo backend',
      'unknown-parent': 'reporta a agente ausente ou de outra empresa',
      'cycle': 'ciclo na hierarquia de reporte',
      'nested-depth': 'hierarquia em profundidade fora do modelo de auxiliares'
    };
    return map[reason] || reason || 'vínculo não identificável';
  }

  function summarizeSoul(text, max) {
    if (!text) return 'Sem instruções registradas na ficha do agente.';
    var clean = String(text).replace(/\\s+/g, ' ').trim();
    if (!clean) return 'Sem instruções registradas na ficha do agente.';
    var limit = max || 160;
    return clean.length > limit ? clean.slice(0, limit - 3).trimEnd() + '...' : clean;
  }

  function renderAuxiliaryItem(company, auxiliary) {
    var row = el('div', 'auxiliary');
    var top = el('div', 'auxiliary-head');
    var who = el('div', '');
    who.appendChild(el('div', 'aux-name', auxiliary.name));
    who.appendChild(el('div', 'cell-sub', [auxiliary.title, auxiliary.role].filter(Boolean).join(' · ') || 'sem função/descrição registrada'));
    top.appendChild(who);
    top.appendChild(statusPill(auxiliary.status));
    var openBtn = el('button', 'btn ghost small', 'Abrir ficha');
    openBtn.type = 'button';
    openBtn.setAttribute('data-open-employee', auxiliary.id);
    openBtn.onclick = function () { openEmployee(company.id, auxiliary.id); };
    top.appendChild(openBtn);
    row.appendChild(top);
    row.appendChild(el('div', 'small muted', 'Ficha própria do auxiliar: alma/instruções, permissões, modelo, custo e atividade.'));
    return row;
  }

  function appendAuxiliaries(card, company, agent) {
    var aux = company.auxiliaries || null;
    var section = el('div', 'auxiliaries');
    var head = el('div', 'auxiliaries-head');
    head.appendChild(el('b', '', 'Auxiliares internos'));
    if (!aux || aux.identification !== 'reliable') {
      head.appendChild(el('span', 'badge outline', 'não identificável'));
      section.appendChild(head);
      section.appendChild(el('div', 'aux-empty', 'A leitura atual não mostra o vínculo de gestor (reportsTo). Lista vazia por segurança; nenhum vínculo foi inferido.'));
      card.appendChild(section);
      return;
    }
    var entry = auxiliaryEntryFor(company, agent.id);
    if (!entry) return;
    head.appendChild(el('span', 'badge ' + (entry.overCap ? 'red' : 'dark'), entry.count + '/' + entry.cap));
    head.appendChild(el('span', 'small muted', 'teto de ' + entry.cap + ' por funcionária'));
    if (entry.overCap) head.appendChild(el('span', 'badge red', 'acima do teto'));
    section.appendChild(head);
    if (!entry.auxiliaryIds.length) {
      section.appendChild(el('div', 'aux-empty', 'Nenhum auxiliar interno vinculado a esta funcionária.'));
    } else {
      entry.auxiliaryIds.forEach(function (id) {
        var auxiliary = findAgentInCompany(company, id);
        if (auxiliary) section.appendChild(renderAuxiliaryItem(company, auxiliary));
      });
    }
    card.appendChild(section);
  }
  function renderIdentitySheet(company, agent) {
    var identity = agent.identity || null;
    var sheet = el('div', 'id-sheet');
    sheet.setAttribute('data-identity-sheet', agent.id);
    if (!identity) {
      sheet.appendChild(el('div', 'empty', 'Ficha de identidade indisponível na última leitura.'));
      return sheet;
    }
    sheet.setAttribute('data-identity-source', identity.source || 'unknown');
    sheet.setAttribute('data-identity-state', identity.state ? identity.state.key : 'unknown');
    var tags = el('div', 'id-tags');
    tags.appendChild(el('span', 'badge ' + (identity.kind === 'visible' ? 'acid' : identity.kind === 'internal' ? 'dark' : 'outline'), identity.kindLabel));
    tags.appendChild(el('span', 'badge outline', identity.sourceLabel));
    if (identity.state) {
      var stateCls = identity.state.key === 'active' ? 'green' : identity.state.key === 'error' ? 'red' : 'yellow';
      tags.appendChild(el('span', 'badge ' + stateCls, identity.state.label));
    }
    sheet.appendChild(tags);

    var who = el('div', 'id-block');
    who.appendChild(el('b', '', 'Quem é'));
    var whoLines = el('div', 'id-kv');
    whoLines.appendChild(el('div', '', 'Nome: ' + identity.who.name));
    whoLines.appendChild(el('div', '', 'Papel: ' + ([identity.who.title, identity.who.role].filter(Boolean).join(' · ') || 'sem cargo registrado')));
    whoLines.appendChild(el('div', '', 'Reporta a: ' + identity.who.reportsToLabel));
    who.appendChild(whoLines);
    sheet.appendChild(who);

    var soul = el('div', 'id-block');
    soul.appendChild(el('b', '', 'Alma / instruções em texto legível'));
    soul.appendChild(el('div', 'small muted', identity.soul.originLabel));
    soul.appendChild(el('div', 'id-text', identity.soul.text || 'Sem instruções registradas na última leitura.'));
    sheet.appendChild(soul);

    var perms = el('div', 'id-grid');
    var permPairs = [
      ['Pode', identity.can, 'Nenhuma permissão positiva informada na última leitura.'],
      ['Não pode', identity.cannot, 'Nenhuma restrição informada na última leitura.']
    ];
    permPairs.forEach(function (pair) {
      var block = el('div', 'id-block');
      block.appendChild(el('b', '', pair[0]));
      if (!pair[1] || pair[1].length === 0) block.appendChild(el('div', 'small muted', pair[2]));
      else {
        var ul = el('ul', 'id-list');
        pair[1].forEach(function (item) { ul.appendChild(el('li', '', item)); });
        block.appendChild(ul);
      }
      perms.appendChild(block);
    });
    sheet.appendChild(perms);

    if (identity.permissionReview && identity.permissionReview.needed) {
      identity.permissionReview.flags.forEach(function (flag) {
        var flagBox = el('div', 'id-block id-flag');
        flagBox.setAttribute('data-permission-review', flag.code || 'review');
        flagBox.appendChild(el('b', '', 'Revisão de permissão'));
        flagBox.appendChild(document.createTextNode(flag.message));
        sheet.appendChild(flagBox);
      });
    }

    var state = el('div', 'id-block');
    state.appendChild(el('b', '', 'Estado real'));
    state.appendChild(el('div', 'id-text', identity.state.label));
    if (identity.state.reasons && identity.state.reasons.length) {
      var reasons = el('ul', 'id-list');
      identity.state.reasons.forEach(function (reason) { reasons.appendChild(el('li', '', reason)); });
      state.appendChild(reasons);
    }
    sheet.appendChild(state);

    var model = el('div', 'id-block');
    model.appendChild(el('b', '', 'Modelo, ferramentas e custo'));
    var modelLines = el('div', 'id-kv');
    modelLines.appendChild(el('div', '', 'Modelo: ' + modelText(agent) + ' · Adapter: ' + (agent.adapterType || '—')));
    var custody = agent.keyCustody === 'paperclip_secret_ref' ? 'custódia Paperclip (entregue só na execução)' : agent.keyCustody === 'missing' ? 'chave ausente' : 'não se aplica';
    modelLines.appendChild(el('div', '', 'Chave: ' + custody));
    var tokensText = identity.cost.tokensTotal ? fmtTokens(identity.cost.tokensTotal) + ' tokens' : 'sem consumo registrado';
    var costText = identity.cost.costCents ? usd(identity.cost.costCents) : 'não precificado';
    var budgetText = identity.cost.budgetMonthlyCents === null || identity.cost.budgetMonthlyCents === undefined
      ? 'orçamento não informado'
      : 'orçamento mensal ' + usd(identity.cost.budgetMonthlyCents);
    modelLines.appendChild(el('div', '', 'Uso: ' + tokensText + ' · custo ' + costText + ' · ' + budgetText));
    var toolsList = (identity.tools.connectors || []).slice();
    (identity.tools.pluginKeys || []).forEach(function (key) { toolsList.push('plugin ' + key); });
    modelLines.appendChild(el('div', '', 'Ferramentas e plugins liberados na empresa: ' + (toolsList.length ? toolsList.join(', ') : 'nenhum ativo na última leitura')));
    modelLines.appendChild(el('div', 'small muted', identity.tools.note));
    model.appendChild(modelLines);
    sheet.appendChild(model);

    var activity = el('div', 'id-block');
    activity.appendChild(el('b', '', 'Última atividade'));
    if (identity.activity.hasActivity) {
      if (identity.activity.lastHeartbeatAt) activity.appendChild(el('div', '', 'Último sinal: ' + fmtAgo(identity.activity.lastHeartbeatAt)));
      if (identity.activity.lastRunStatus) activity.appendChild(el('div', '', 'Último run: ' + (labels[identity.activity.lastRunStatus] || identity.activity.lastRunStatus)));
    } else {
      activity.appendChild(el('div', 'small muted', 'Sem atividade registrada.'));
    }
    if (identity.activity.updatedAt) activity.appendChild(el('div', 'small muted', 'Ficha atualizada em ' + fmtDate(identity.activity.updatedAt)));
    sheet.appendChild(activity);

    return sheet;
  }

  function renderCompanySummary(company) {
    var wrap = el('div', '');
    var view = company && company.companySummary ? company.companySummary : null;
    if (!view) {
      var missing = el('section', 'panel');
      missing.setAttribute('data-summary-block', 'missing');
      missing.appendChild(el('div', 'empty', 'Resumo da empresa indisponível nesta leitura.'));
      wrap.appendChild(missing);
      return wrap;
    }
    var block = el('section', 'panel');
    block.setAttribute('data-summary-block', 'company');
    block.setAttribute('data-summary-status', view.summaryStatus || 'not-configured');
    var head = el('div', 'panel-head');
    var title = el('div');
    title.appendChild(el('h2', '', view.title || 'Resumo da empresa e próximas ações (somente leitura)'));
    title.appendChild(el('p', '', view.intro || ''));
    head.appendChild(title);
    head.appendChild(el('span', 'badge outline', 'somente leitura'));
    block.appendChild(head);
    var lines = Array.isArray(view.lines) ? view.lines : [];
    lines.forEach(function (item) {
      var row = el('div', 'connector-row');
      row.setAttribute('data-summary-line', item.key || 'line');
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', item.label || 'Resumo'));
      info.appendChild(el('div', 'cell-sub', item.value || 'não registrado'));
      if (item.detail) info.appendChild(el('div', 'small muted', item.detail));
      row.appendChild(info);
      block.appendChild(row);
    });
    var actHead = el('div', 'panel-head');
    var actTitle = el('div');
    actTitle.appendChild(el('h3', '', 'Próximas ações'));
    actTitle.appendChild(el('p', '', view.nextActionsNote || ''));
    actHead.appendChild(actTitle);
    block.appendChild(actHead);
    var actions = Array.isArray(view.nextActions) ? view.nextActions : [];
    if (!actions.length) {
      block.appendChild(el('div', 'empty', 'Nenhuma próxima ação sugerida nesta leitura.'));
    } else {
      actions.forEach(function (action) {
        var row = el('div', 'connector-row');
        row.setAttribute('data-next-action', action.key || 'action');
        var info = el('div', '');
        info.appendChild(el('div', 'cell-main', action.title || 'Próximo passo'));
        if (action.detail) info.appendChild(el('div', 'cell-sub', action.detail));
        row.appendChild(info);
        row.appendChild(el('span', 'badge outline', action.statusLabel || 'não registrado'));
        block.appendChild(row);
      });
    }
    if (view.note) block.appendChild(el('div', 'small muted', view.note));
    wrap.appendChild(block);
    return wrap;
  }

  function renderCompanyConsole(company) {
    var wrap = el('div', '');
    wrap.setAttribute('data-company-console', company.id);
    var view = company && company.companyConsole ? company.companyConsole : null;
    if (!view) {
      var missing = el('section', 'panel');
      missing.appendChild(el('div', 'empty', 'Console da empresa indisponível nesta leitura.'));
      wrap.appendChild(missing);
      return wrap;
    }

    var intro = el('section', 'panel');
    var ih = el('div', 'panel-head');
    var it = el('div');
    it.appendChild(el('h2', '', view.title || 'Console da empresa (somente leitura)'));
    it.appendChild(el('p', '', view.intro || ''));
    ih.appendChild(it);
    ih.appendChild(el('span', 'badge outline', 'somente leitura'));
    intro.appendChild(ih);
    wrap.appendChild(intro);
    wrap.appendChild(renderCompanySummary(company));

    var employeesBlock = el('section', 'panel');
    employeesBlock.setAttribute('data-console-block', 'employees');
    var eHead = el('div', 'panel-head');
    var eTitle = el('div');
    eTitle.appendChild(el('h2', '', 'Funcionárias'));
    eTitle.appendChild(el('p', '', view.employees.note || ''));
    eHead.appendChild(eTitle);
    eHead.appendChild(el('span', 'badge outline', countWord(view.employees.total || 0, 'funcionária', 'funcionárias')));
    employeesBlock.appendChild(eHead);
    if (!view.employees.items.length) {
      employeesBlock.appendChild(el('div', 'empty', 'Nenhuma funcionária informada nesta leitura.'));
    }
    view.employees.items.forEach(function (item) {
      var row = el('div', 'connector-row');
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', item.name + ' · ' + item.role));
      var bits = [];
      if (item.usageLabel) bits.push(item.usageLabel);
      if (item.costLabel) bits.push(item.costLabel);
      if (item.auxiliariesCount !== null && item.auxiliariesCount !== undefined) {
        bits.push(countWord(item.auxiliariesCount, 'auxiliar interno', 'auxiliares internos') + (item.overCap ? ' (acima do teto)' : ''));
      }
      info.appendChild(el('div', 'cell-sub', bits.join(' · ')));
      row.appendChild(info);
      row.appendChild(statusPill(item.status, item.statusLabel));
      employeesBlock.appendChild(row);
    });
    wrap.appendChild(employeesBlock);

    var channelsBlock = el('section', 'panel');
    channelsBlock.setAttribute('data-console-block', 'channels');
    var cHead = el('div', 'panel-head');
    var cTitle = el('div');
    cTitle.appendChild(el('h2', '', 'Canais de atendimento'));
    cTitle.appendChild(el('p', '', view.channels.note || ''));
    cHead.appendChild(cTitle);
    cHead.appendChild(el('span', 'badge outline', view.channels.realSendLabel || 'Envio real: desligado'));
    channelsBlock.appendChild(cHead);
    view.channels.items.forEach(function (channel) {
      var row = el('div', 'connector-row');
      row.setAttribute('data-console-channel', channel.key);
      row.setAttribute('data-console-channel-state', channel.state);
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', channel.title));
      info.appendChild(el('div', 'cell-sub', channel.detail));
      row.appendChild(info);
      var stateClass = channel.state === 'simulated' ? 'yellow' : channel.state === 'unreadable' ? 'red' : 'outline';
      row.appendChild(el('span', 'badge ' + stateClass, channel.stateLabel));
      channelsBlock.appendChild(row);
    });
    channelsBlock.appendChild(el('div', 'small muted', 'Nenhum envio real acontece por esta visão.'));
    wrap.appendChild(channelsBlock);

    var approvalsBlock = el('section', 'panel');
    approvalsBlock.setAttribute('data-console-block', 'approvals');
    var aHead = el('div', 'panel-head');
    var aTitle = el('div');
    aTitle.appendChild(el('h2', '', 'Aprovações pendentes'));
    aTitle.appendChild(el('p', '', view.approvals.note || ''));
    aHead.appendChild(aTitle);
    aHead.appendChild(el('span', 'badge ' + (view.approvals.count ? 'yellow' : 'outline'), countWord(view.approvals.count || 0, 'pendente', 'pendentes')));
    approvalsBlock.appendChild(aHead);
    if (!view.approvals.items.length) {
      approvalsBlock.appendChild(el('div', 'empty', 'Nenhuma aprovação pendente nesta leitura.'));
    }
    view.approvals.items.forEach(function (approval) {
      var row = el('div', 'connector-row');
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', approval.title));
      if (approval.financial) info.appendChild(el('div', 'cell-sub', 'Aprovação financeira sempre exige confirmação do Aranha.'));
      row.appendChild(info);
      row.appendChild(el('span', 'badge ' + (approval.financial ? 'red' : 'yellow'), approval.decisionLabel));
      approvalsBlock.appendChild(row);
    });
    if (view.approvals.askFirstTools !== null && view.approvals.askFirstTools !== undefined) {
      approvalsBlock.appendChild(el('div', 'small muted', countWord(view.approvals.askFirstTools, 'ferramenta pede', 'ferramentas pedem') + ' aprovação antes de escrever nesta leitura.'));
    }
    wrap.appendChild(approvalsBlock);

    var packagesBlock = el('section', 'panel');
    packagesBlock.setAttribute('data-console-block', 'packages');
    var pHead = el('div', 'panel-head');
    var pTitle = el('div');
    pTitle.appendChild(el('h2', '', 'Pacotes e plugins ativos'));
    pTitle.appendChild(el('p', '', view.packagesPlugins.note || ''));
    pHead.appendChild(pTitle);
    packagesBlock.appendChild(pHead);
    var pkgRow = el('div', 'connector-row');
    var pkgInfo = el('div', '');
    pkgInfo.appendChild(el('div', 'cell-main', 'Pacotes'));
    pkgInfo.appendChild(el('div', 'cell-sub', view.packagesPlugins.packages.length ? view.packagesPlugins.packages.join(' · ') : 'Nenhum pacote registrado nesta leitura.'));
    pkgRow.appendChild(pkgInfo);
    packagesBlock.appendChild(pkgRow);
    var pluginRow = el('div', 'connector-row');
    var pluginInfo = el('div', '');
    pluginInfo.appendChild(el('div', 'cell-main', 'Plugins ligados'));
    pluginInfo.appendChild(el('div', 'cell-sub', view.packagesPlugins.activePlugins.length ? view.packagesPlugins.activePlugins.join(' · ') : 'Nenhum plugin ligado nesta leitura.'));
    pluginRow.appendChild(pluginInfo);
    packagesBlock.appendChild(pluginRow);
    if (view.packagesPlugins.activeConnections.length) {
      var connRow = el('div', 'connector-row');
      var connInfo = el('div', '');
      connInfo.appendChild(el('div', 'cell-main', 'Outras conexões ligadas'));
      connInfo.appendChild(el('div', 'cell-sub', view.packagesPlugins.activeConnections.join(' · ')));
      connRow.appendChild(connInfo);
      packagesBlock.appendChild(connRow);
    }
    wrap.appendChild(packagesBlock);

    var usageBlock = el('section', 'panel');
    usageBlock.setAttribute('data-console-block', 'usage');
    var uHead = el('div', 'panel-head');
    var uTitle = el('div');
    uTitle.appendChild(el('h2', '', view.usage.title || 'Uso e limites (somente leitura)'));
    uTitle.appendChild(el('p', '', view.usage.note || 'Somente leitura: mostra o uso e os limites já registrados; ausência de registro aparece como não registrado ou não configurado.'));
    uHead.appendChild(uTitle);
    uHead.appendChild(el('span', 'badge outline', 'somente leitura'));
    usageBlock.appendChild(uHead);
    var usageRows = Array.isArray(view.usage.limitRows) && view.usage.limitRows.length
      ? view.usage.limitRows
      : [
        { key: 'recorded-tokens', label: 'Consumo', value: view.usage.tokensLabel, detail: '' },
        { key: 'recorded-cost', label: 'Custo', value: view.usage.costLabel, detail: '' },
        { key: 'recorded-tasks', label: 'Trabalhos', value: view.usage.tasksLabel, detail: '' }
      ];
    usageRows.forEach(function (item) {
      var row = el('div', 'connector-row');
      row.setAttribute('data-usage-limit-row', item.key || 'usage');
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', item.label || 'Uso'));
      info.appendChild(el('div', 'cell-sub', item.value || 'não registrado'));
      if (item.detail) info.appendChild(el('div', 'small muted', item.detail));
      row.appendChild(info);
      usageBlock.appendChild(row);
    });
    if (view.usage.unpricedLabel) usageBlock.appendChild(el('div', 'small muted', view.usage.unpricedLabel));
    var usageEmployees = Array.isArray(view.usage.employees) ? view.usage.employees : [];
    var uEmpHead = el('div', 'panel-head');
    var uEmpTitle = el('div');
    uEmpTitle.appendChild(el('h3', '', 'Por funcionária'));
    uEmpTitle.appendChild(el('p', '', view.usage.employeesNote || 'Uso e limite individual apenas do que a última leitura registrou.'));
    uEmpHead.appendChild(uEmpTitle);
    usageBlock.appendChild(uEmpHead);
    if (!usageEmployees.length) {
      usageBlock.appendChild(el('div', 'empty', 'Nenhuma funcionária legível nesta leitura; nenhum uso ou limite foi inferido.'));
    } else {
      usageEmployees.forEach(function (emp) {
        var row = el('div', 'connector-row');
        row.setAttribute('data-usage-employee', emp.id || 'employee');
        var info = el('div', '');
        info.appendChild(el('div', 'cell-main', emp.name || 'Agente sem nome'));
        info.appendChild(el('div', 'cell-sub', 'Consumo: ' + (emp.tokensRecordedLabel || 'não registrado') + ' · Custo: ' + (emp.costRecordedLabel || 'não registrado')));
        info.appendChild(el('div', 'cell-sub', 'Limite mensal: ' + (emp.monthlyLimitLabel || 'não registrado') + ' · Gasto no mês: ' + (emp.monthlySpentLabel || 'não registrado')));
        row.appendChild(info);
        usageBlock.appendChild(row);
      });
    }
    wrap.appendChild(usageBlock);

    wrap.appendChild(renderCompanyChecklist(company));
    wrap.appendChild(renderCompanyAuditHistory(company));

    return wrap;
  }

  function renderCompanyAuditHistory(company) {
    var panel = el('section', 'panel');
    panel.setAttribute('data-audit-history-block', 'company');
    var history = company && company.companyAuditHistory ? company.companyAuditHistory : null;
    var head = el('div', 'panel-head');
    var title = el('div');
    title.appendChild(el('h2', '', history && history.title ? history.title : 'Histórico de auditoria (somente leitura)'));
    title.appendChild(el('p', '', history && history.note ? history.note : 'Últimas ações auditadas desta empresa, em linguagem simples. Nada é alterado por esta visão.'));
    head.appendChild(title);
    head.appendChild(el('span', 'badge outline', 'somente leitura'));
    panel.appendChild(head);
    if (!history || history.available !== true) {
      panel.appendChild(el('div', 'empty', 'Histórico indisponível'));
      return panel;
    }
    if (!history.items || !history.items.length) {
      panel.appendChild(el('div', 'empty', history.message || 'Nenhuma ação registrada para esta empresa ainda.'));
      return panel;
    }
    history.items.forEach(function (item) {
      var row = el('div', 'connector-row');
      row.setAttribute('data-audit-item', 'company');
      row.setAttribute('data-audit-result', item.resultLabel || 'Resultado não informado');
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', (item.actorLabel || 'Ator não identificado') + ' · ' + (item.actionLabel || 'Ação de controle registrada')));
      info.appendChild(el('div', 'cell-sub', (item.at ? fmtDate(item.at) : 'horário não informado') + ' · ' + (item.resultLabel || 'Resultado não informado')));
      row.appendChild(info);
      var resultClass = item.resultLabel === 'Concluído' ? 'green' : item.resultLabel === 'Falhou' ? 'red' : 'outline';
      row.appendChild(el('span', 'badge ' + resultClass, item.resultLabel || 'Resultado não informado'));
      panel.appendChild(row);
    });
    panel.appendChild(el('div', 'small muted', history.message || ''));
    return panel;
  }

  function renderCompanyChecklist(company) {
    var panel = el('section', 'panel');
    panel.setAttribute('data-checklist-block', 'company');
    var checklist = company && company.companyChecklist ? company.companyChecklist : null;
    var head = el('div', 'panel-head');
    var title = el('div');
    title.appendChild(el('h2', '', checklist && checklist.title ? checklist.title : 'Checklist de implantação (somente leitura)'));
    title.appendChild(el('p', '', checklist && checklist.intro ? checklist.intro : 'O que falta para esta empresa vender e atender, a partir da última leitura. Nada é alterado por esta visão.'));
    head.appendChild(title);
    head.appendChild(el('span', 'badge outline', 'somente leitura'));
    panel.appendChild(head);
    if (!checklist) {
      panel.appendChild(el('div', 'empty', 'Checklist de implantação indisponível nesta leitura.'));
      return panel;
    }
    var summaryRow = el('div', 'connector-row');
    var summaryInfo = el('div', '');
    summaryInfo.appendChild(el('div', 'cell-main', checklist.summaryLabel || 'Checklist não informado'));
    summaryInfo.appendChild(el('div', 'cell-sub', (checklist.counts ? checklist.counts.ready + ' pronto(s) · ' + checklist.counts.pending + ' pendente(s) · ' + checklist.counts.notConfigured + ' não configurado(s)' : '')));
    summaryRow.appendChild(summaryInfo);
    var summaryClass = checklist.summaryStatus === 'ready' ? 'green' : checklist.summaryStatus === 'pending' ? 'yellow' : 'outline';
    summaryRow.appendChild(el('span', 'badge ' + summaryClass, checklist.summaryStatus === 'ready' ? 'pronta' : checklist.summaryStatus === 'pending' ? 'faltam itens' : 'incompleto'));
    panel.appendChild(summaryRow);
    (checklist.items || []).forEach(function (item) {
      var row = el('div', 'connector-row');
      row.setAttribute('data-checklist-item', item.key);
      row.setAttribute('data-checklist-status', item.status);
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', item.title));
      info.appendChild(el('div', 'cell-sub', item.detail));
      row.appendChild(info);
      var statusClass = item.status === 'ready' ? 'green' : item.status === 'pending' ? 'yellow' : 'outline';
      row.appendChild(el('span', 'badge ' + statusClass, item.statusLabel));
      panel.appendChild(row);
    });
    panel.appendChild(el('div', 'small muted', checklist.note || 'Itens sem fonte legível ficam como Não configurado e nunca como Pronto.'));
    return panel;
  }

  function renderCompanyChannels(company) {
    var panel = el('section', 'panel');
    var head = el('div', 'panel-head');
    var title = el('div');
    title.appendChild(el('h2', '', 'Canais da empresa: e-mail e WhatsApp'));
    title.appendChild(el('p', '', 'E-mail e WhatsApp do dono definidos uma vez por empresa e iguais para todas as funcionárias. Nenhuma funcionária tem canal próprio nesta fase.'));
    head.appendChild(title);
    head.appendChild(el('span', 'badge outline', 'somente leitura'));
    panel.appendChild(head);
    var wrap = el('div', 'channel-grid');
    wrap.setAttribute('data-company-channels', company.id);
    wrap.setAttribute('data-identity-services', company.id);
    var services = company.identityServices || null;
    var mailbox = services && services.employeeMailbox ? services.employeeMailbox : { state: 'not-configured', readable: true, addresses: {} };
    var owner = services && services.ownerWhatsappChannel ? services.ownerWhatsappChannel : { state: 'not-configured', readable: true };

    var mailCard = el('div', 'channel-card');
    mailCard.setAttribute('data-identity-service', 'employee-mailbox');
    mailCard.setAttribute('data-service-state', mailbox.state || 'not-configured');
    mailCard.appendChild(el('h3', '', 'E-mail das funcionárias'));
    var mailReadable = mailbox.readable !== false;
    var mailSim = mailReadable && mailbox.state === 'simulated';
    mailCard.appendChild(el('span', 'badge ' + (mailSim ? 'yellow' : 'outline'), mailSim ? 'Simulado · sem caixa real' : 'Não configurado'));
    mailCard.appendChild(el('div', 'small muted', 'Endereço previsto: ' + (mailSim ? 'endereços simulados abaixo, um por funcionária quando informado' : 'não definido')));
    mailCard.appendChild(el('div', 'small muted', mailSim
      ? 'Modo simulado ligado para a empresa; nenhuma caixa real existe e nenhum envio real acontece.'
      : (mailReadable ? 'Nenhuma caixa de e-mail real ou simulada foi informada para esta empresa.' : 'O dado de e-mail recebido pelo Escritório não pôde ser lido com segurança; a ficha mostra "não configurado" e não presume endereço.')));
    if (mailSim) {
      var mailAgents = Object.keys(mailbox.addresses || {});
      if (mailAgents.length) {
        var addrList = el('ul', 'id-list');
        mailAgents.forEach(function (agentId) {
          var found = findAgentInCompany(company, agentId);
          addrList.appendChild(el('li', '', (found ? found.name : agentId) + ': ' + mailbox.addresses[agentId] + ' (simulado, sem caixa real e sem envio real)'));
        });
        mailCard.appendChild(addrList);
      } else {
        mailCard.appendChild(el('div', 'small muted', 'Modo simulado ligado, mas sem endereço simulado informado para as funcionárias.'));
      }
    }
    var mailFacts = el('ul', 'id-list');
    ['Modo simulado: ' + (mailSim ? 'ligado' : 'desligado'), 'Caixa real: desligada', 'Envio real: desligado', 'Ligado de verdade: não'].forEach(function (fact) { mailFacts.appendChild(el('li', '', fact)); });
    mailCard.appendChild(mailFacts);
    mailCard.appendChild(el('div', 'small muted', 'O que falta decisão do Aranha para ligar de verdade:'));
    var mailDecisions = el('ul', 'id-list');
    ['Escolher o provedor de e-mail e o domínio próprio.', 'Autorizar a guarda da chave do provedor no cofre do sistema.', 'Autorizar a ativação em modo de teste e, depois, o envio real.'].forEach(function (item) { mailDecisions.appendChild(el('li', '', item)); });
    mailCard.appendChild(mailDecisions);
    mailCard.appendChild(el('div', 'small muted', 'Nada é ligado de verdade sem decisão explícita do Aranha.'));
    wrap.appendChild(mailCard);

    var ownerCard = el('div', 'channel-card');
    ownerCard.setAttribute('data-identity-service', 'owner-whatsapp-channel');
    ownerCard.setAttribute('data-service-state', owner.state || 'not-configured');
    ownerCard.appendChild(el('h3', '', 'Canal do dono no WhatsApp'));
    var ownerReadable = owner.readable !== false;
    var ownerSim = ownerReadable && owner.state === 'simulated';
    ownerCard.appendChild(el('span', 'badge ' + (ownerSim ? 'yellow' : 'outline'), ownerSim ? 'Simulado · sem vínculo real' : 'Não configurado'));
    ownerCard.appendChild(el('div', 'small muted', ownerSim
      ? 'Canal do dono em modo simulado: nenhum número real está vinculado e nenhuma mensagem é enviada de verdade.'
      : (ownerReadable ? 'Nenhum WhatsApp do dono está vinculado. Não há vínculo real nem envio real.' : 'O dado do canal do dono recebido pelo Escritório não pôde ser lido com segurança; a ficha mostra "não configurado" e não presume vínculo.')));
    var ownerFacts = el('ul', 'id-list');
    ['Modo simulado: ' + (ownerSim ? 'ligado' : 'desligado'), 'Vínculo real: nenhum', 'Envio real: desligado', 'Ligado de verdade: não'].forEach(function (fact) { ownerFacts.appendChild(el('li', '', fact)); });
    ownerCard.appendChild(ownerFacts);
    ownerCard.appendChild(el('div', 'small muted', 'O que falta decisão do Aranha para ligar de verdade:'));
    var ownerDecisions = el('ul', 'id-list');
    ['Escolher um número dedicado de WhatsApp para o dono.', 'Autorizar a conta do provedor e a guarda da credencial no cofre do sistema.', 'Autorizar a ligação de retorno do provedor e a ativação em modo de teste antes de qualquer envio real.'].forEach(function (item) { ownerDecisions.appendChild(el('li', '', item)); });
    ownerCard.appendChild(ownerDecisions);
    ownerCard.appendChild(el('div', 'small muted', 'Nada é ligado de verdade sem decisão explícita do Aranha.'));
    wrap.appendChild(ownerCard);

    panel.appendChild(wrap);
    return panel;
  }

  var exclusionCategoryLabels = {
    financeiro: 'Financeiro', infraestrutura: 'Infraestrutura', agregador: 'Agregador amplo',
    'dados-clinicos': 'Dados clínicos', comunicacao: 'Envio de mensagens', engenharia: 'Engenharia',
    ia: 'Provedor de IA', comercio: 'Comércio/checkout', metodo: 'Método excluído', conteudo: 'Documentos/conteúdo'
  };

  function findCompanyConnector(company, app) {
    var slug = String(app.slug || '').toLowerCase();
    var name = String(app.name || '').toLowerCase();
    var list = company.connectors || [];
    var exact = list.find(function (c) { return String(c.source || '').toLowerCase() === slug; });
    if (exact) return exact;
    var partial = list.find(function (c) {
      var src = String(c.source || '').toLowerCase();
      return src && src.indexOf(slug) >= 0;
    });
    if (partial) return partial;
    return list.find(function (c) {
      var cname = String(c.name || '').toLowerCase();
      return name && cname.indexOf(name) >= 0;
    }) || null;
  }

  function appIcon(app) {
    var tile = el('span', 'app-icon');
    var letter = String((app && app.name) || '?').trim().charAt(0).toUpperCase() || '?';
    if (app && app.icon) {
      var img = document.createElement('img');
      img.src = apiUrl('assets/brands/' + encodeURIComponent(app.icon));
      img.alt = '';
      img.width = 30; img.height = 30;
      img.onerror = function () {
        tile.innerHTML = '';
        tile.appendChild(el('span', 'fallback', letter));
      };
      tile.appendChild(img);
    } else {
      tile.appendChild(el('span', 'fallback', letter));
    }
    return tile;
  }

  function segmentsForApp(app) {
    var list = [];
    (state.packages || []).forEach(function (pkg) {
      var found = (pkg.apps || []).some(function (item) { return item.slug === app.slug && item.kind === app.kind; });
      if (found) list.push(pkg.label);
    });
    return list;
  }

  function methodRiskText(app) {
    var parts = [];
    if (app.methods && app.methods.length) {
      parts.push('método: ' + app.methods.map(function (m) {
        var risk = app.methodRiskTiers && app.methodRiskTiers[m] ? ' (' + app.methodRiskTiers[m] + ')' : '';
        return m + risk;
      }).join(', '));
    }
    if (app.optionalWriteMethod) {
      var writeKey = app.optionalWriteMethodKey || '';
      var writeRisk = writeKey && app.methodRiskTiers && app.methodRiskTiers[writeKey] ? ' (' + app.methodRiskTiers[writeKey] + ')' : '';
      var writeLabel = String(app.optionalWriteMethod).replace(/ \(Ask first\)/i, '');
      parts.push('escrita opcional: ' + writeLabel + writeRisk + ' em Ask first');
    }
    if (app.excludedMethods && app.excludedMethods.length) parts.push('fora do pacote: ' + app.excludedMethods.join(', '));
    return parts.join(' · ');
  }

  function riskBadges(app) {
    var wrap = el('div', 'badges');
    if (app.kind === 'plugin') {
      wrap.appendChild(el('span', 'badge acid', 'Plugin ELUS360'));
      wrap.appendChild(el('span', 'badge green', '8 leituras'));
      wrap.appendChild(el('span', 'badge yellow', '4 escritas em Ask first'));
    } else if (app.access === 'read+approval') {
      wrap.appendChild(el('span', 'badge green', 'Leitura'));
      wrap.appendChild(el('span', 'badge yellow', 'Escrita em Ask first'));
    } else {
      wrap.appendChild(el('span', 'badge green', 'Leitura'));
      if (app.optionalWriteMethod) wrap.appendChild(el('span', 'badge yellow', 'Escrita opcional em Ask first'));
      if (app.access && app.access !== 'read') wrap.appendChild(el('span', 'badge outline', app.access));
    }
    return wrap;
  }

  function connectionMethodAllowed(app, conn) {
    if (app.kind === 'plugin') return true;
    var allowed = (app.methods || []).slice();
    if (app.optionalWriteMethodKey) allowed.push(app.optionalWriteMethodKey);
    if (!conn || !conn.method) return false;
    return allowed.indexOf(conn.method) >= 0;
  }

  function companyAppState(company, app) {
    var conn = findCompanyConnector(company, app);
    var assignment = state.packageAssignments && state.packageAssignments[company.id];
    var assignedSegment = assignment ? assignment.segment : null;
    var assignedPkg = assignedSegment ? (state.packages || []).find(function (p) { return p.id === assignedSegment; }) : null;
    var inAssignedPkg = assignedPkg ? (assignedPkg.apps || []).some(function (item) { return item.slug === app.slug && item.kind === app.kind; }) : false;
    return {
      conn: conn, assignment: assignment, assignedSegment: assignedSegment, assignedPkg: assignedPkg,
      inAssignedPkg: inAssignedPkg, methodOk: app.kind === 'plugin' ? true : connectionMethodAllowed(app, conn)
    };
  }

  function renderCompanyStateRow(company, app, options) {
    options = options || {};
    var st = companyAppState(company, app);
    var row = el('div', 'company-state-row');
    var left = el('div', '');
    left.appendChild(el('span', 'name', company.name));
    if (st.conn) {
      if (app.kind === 'plugin') {
        var active = st.conn.enabled === true && st.conn.status === 'active';
        var pluginLabel = active ? (app.name + ' ativo') : (st.conn.enabled === false ? (app.name + ' desligado') : (app.name + ' ' + (labels[st.conn.status] || st.conn.status)));
        left.appendChild(el('span', 'badge ' + (active ? 'green' : 'yellow'), pluginLabel));
      } else if (!st.methodOk) {
        left.appendChild(el('span', 'badge red', 'método fora do pacote'));
      } else {
        left.appendChild(el('span', 'badge ' + (st.conn.enabled ? 'dark' : 'outline'), st.conn.enabled ? 'ligado' : 'desligado'));
      }
    } else {
      left.appendChild(el('span', 'badge outline', app.kind === 'plugin' ? 'sem conexão ELUS360' : 'sem conexão'));
    }
    row.appendChild(left);
    var right = el('div', '');
    if (options.actions && state.actionsEnabled) {
      if (!st.assignment) {
        right.appendChild(el('span', 'badge outline', 'aplique o pacote na ficha'));
      } else if (!st.inAssignedPkg) {
        right.appendChild(el('span', 'badge outline', 'fora do pacote aplicado'));
      } else if (!st.conn) {
        right.appendChild(el('span', 'badge outline', app.kind === 'plugin' ? 'gere o checkout' : 'requer OAuth/API key no Paperclip'));
      } else if (app.kind === 'plugin') {
        var activePlugin = st.conn.enabled === true && st.conn.status === 'active';
        var pbtn = el('button', 'btn ghost small', activePlugin ? 'Desativar plugin' : 'Ativar plugin');
        pbtn.type = 'button';
        pbtn.setAttribute('data-app-toggle', app.slug);
        pbtn.setAttribute('data-company-id', company.id);
        pbtn.onclick = function () { toggleCompanyPlugin(company, app); };
        right.appendChild(pbtn);
      } else if (!st.methodOk) {
        right.appendChild(el('span', 'badge red', 'bloqueado'));
      } else {
        var cbtn = el('button', 'btn ghost small', st.conn.enabled ? 'Desligar' : 'Ligar');
        cbtn.type = 'button';
        cbtn.setAttribute('data-app-toggle', app.slug);
        cbtn.setAttribute('data-company-id', company.id);
        cbtn.onclick = function () { toggleConnector(company, st.conn); };
        right.appendChild(cbtn);
      }
    }
    row.appendChild(right);
    return row;
  }

  function aranhaDecisionText(item) {
    var keys = item && Array.isArray(item.aranhaDecisions) ? item.aranhaDecisions : [];
    if (!keys.length) return 'nenhuma';
    return keys.map(function (key) {
      return state.aranhaDecisionLabels[key] || key;
    }).join(' · ');
  }

  function liveCatalogText(item) {
    if (item && item.liveCatalog === 'found') {
      var version = state.catalogReference && state.catalogReference.paperclipVersion;
      return 'encontrado no catálogo ao vivo' + (version ? ' (' + version + ')' : '');
    }
    return 'PENDENTE/não encontrado no catálogo ao vivo';
  }

  function renderPluginCard(company, app, options) {
    options = options || {};
    var card = el('article', 'plugin-card');
    card.setAttribute('data-app-card', app.slug);
    var head = el('div', 'plugin-card-head');
    head.appendChild(appIcon(app));
    var heading = el('div', 'plugin-card-title');
    heading.appendChild(el('h3', '', app.name));
    var segs = segmentsForApp(app);
    heading.appendChild(el('div', 'cell-sub', 'Segmentos: ' + (segs.length ? segs.join(' · ') : '—')));
    head.appendChild(heading);
    card.appendChild(head);
    card.appendChild(riskBadges(app));
    card.appendChild(el('p', 'desc', app.descriptionPt || app.justification || ''));
    var meta = methodRiskText(app);
    if (meta) card.appendChild(el('div', 'meta', meta));
    card.appendChild(el('div', 'meta', 'Catálogo ao vivo: ' + liveCatalogText(app)));
    if (app.riskLabel) card.appendChild(el('div', 'meta', 'Risco: ' + app.riskLabel));
    if (app.officeControl && app.officeControl.summary) card.appendChild(el('div', 'meta', 'Escritório por empresa: ' + app.officeControl.summary));
    card.appendChild(el('div', 'meta', 'Decisão do Aranha: ' + aranhaDecisionText(app)));
    if (app.note) card.appendChild(el('div', 'meta', app.note));
    if (app.justification) card.appendChild(el('div', 'just', app.justification));
    var states = el('div', 'company-state-list');
    if (options.companyContext) {
      states.appendChild(el('div', 'meta', 'Estado nesta empresa: ' + options.companyContext.name));
      states.appendChild(renderCompanyStateRow(options.companyContext, app, { actions: options.actions }));
    } else {
      var companies = (state.office && state.office.companies) ? state.office.companies : [];
      states.appendChild(el('div', 'meta', 'Estado por empresa (' + companies.length + ')'));
      if (!companies.length) states.appendChild(el('div', 'small muted', 'Nenhuma empresa no escritório.'));
      companies.forEach(function (item) {
        states.appendChild(renderCompanyStateRow(item, app, { actions: options.actions }));
      });
    }
    card.appendChild(states);
    return card;
  }

  function renderExcludedList(excluded) {
    if (!excluded || !excluded.length) return null;
    var details = document.createElement('details');
    details.style.marginTop = '12px';
    var summary = document.createElement('summary');
    summary.className = 'small muted';
    summary.textContent = 'Fora do pacote por risco (' + excluded.length + ')';
    details.appendChild(summary);
    excluded.forEach(function (item) {
      var row = el('div', 'connector-row');
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', (item.name || item.slug) + (item.method ? ' · ' + item.method : '')));
      var category = exclusionCategoryLabels[item.category] || item.category || null;
      info.appendChild(el('div', 'cell-sub', (category ? category + ' · ' : '') + (item.reason || '')));
      row.appendChild(info);
      row.appendChild(el('span', 'badge red', 'fora'));
      details.appendChild(row);
    });
    return details;
  }

  function renderPendingList(pending) {
    if (!pending || !pending.length) return null;
    var block = el('div', '');
    block.setAttribute('data-pending-catalog', 'true');
    block.style.marginTop = '12px';
    block.appendChild(el('div', 'cell-main', 'Pendente / não encontrado no catálogo ao vivo (' + pending.length + ')'));
    pending.forEach(function (item) {
      var row = el('div', 'connector-row');
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', (item.name || item.slug) + ' · ' + item.slug));
      info.appendChild(el('div', 'cell-sub', item.reason || 'PENDENTE/não encontrado no catálogo ao vivo.'));
      info.appendChild(el('div', 'cell-sub', 'Risco: ' + (item.riskLabel || 'indisponível') + ' · Escritório por empresa: ' + ((item.officeControl && item.officeControl.summary) || 'nada a ligar/desligar')));
      info.appendChild(el('div', 'cell-sub', 'Decisão do Aranha: ' + aranhaDecisionText(item)));
      row.appendChild(info);
      row.appendChild(el('span', 'badge yellow', 'PENDENTE · não encontrado'));
      block.appendChild(row);
    });
    return block;
  }

  function findNicheToolsPackage(pkg) {
    return (state.packages || []).find(function (p) {
      return p.id === pkg.compatibility.toolsPackageId;
    }) || null;
  }

  function findNicheCapacity(companyId, nicheId) {
    var list = (state.nicheCapacities && state.nicheCapacities[companyId]) || [];
    return list.find(function (item) { return item.nichePackageId === nicheId; }) || null;
  }

  function renderNicheToolRows(pkg, capacity) {
    var toolsPkg = findNicheToolsPackage(pkg);
    if (!toolsPkg) return el('div', 'empty', 'Pacote de ferramentas do segmento ausente na última leitura.');
    var wrap = el('div', '');
    toolsPkg.apps.forEach(function (app) {
      var capTool = capacity ? (capacity.tools || []).find(function (t) {
        return t.slug === app.slug && t.kind === app.kind;
      }) : null;
      var row = el('div', 'niche-tool-row');
      row.appendChild(appIcon(app));
      var info = el('div', 'niche-tool-info');
      info.appendChild(el('div', 'cell-main', app.name));
      info.appendChild(riskBadges(app));
      info.appendChild(el('div', 'meta', 'Catálogo ao vivo: ' + liveCatalogText(app)));
      if (app.riskLabel) info.appendChild(el('div', 'meta', 'Risco: ' + app.riskLabel));
      if (app.officeControl && app.officeControl.summary) info.appendChild(el('div', 'meta', 'Escritório por empresa: ' + app.officeControl.summary));
      info.appendChild(el('div', 'meta', 'Decisão do Aranha: ' + aranhaDecisionText(app)));
      if (app.justification) info.appendChild(el('div', 'meta', app.justification));
      if (app.note) info.appendChild(el('div', 'meta', app.note));
      if (capTool) {
        info.appendChild(el('div', 'small muted', capTool.toolReady
          ? 'Ferramenta pronta neste pacote; capacidade de nicho ainda bloqueada.'
          : ('Bloqueado: ' + capTool.blockedBy.join('; '))));
      }
      row.appendChild(info);
      wrap.appendChild(row);
    });
    return wrap;
  }

  function renderNicheCompanyState(company, pkg) {
    var capacity = findNicheCapacity(company.id, pkg.id);
    var row = el('div', 'company-state-row');
    var left = el('div', '');
    left.appendChild(el('span', 'name', company.name));
    left.appendChild(el('span', 'badge ' + (capacity && capacity.effective ? 'green' : 'red'), capacity && capacity.effective ? 'capacidade liberada' : 'capacidade bloqueada'));
    if (capacity) {
      left.appendChild(el('span', 'badge outline', 'ferramentas ' + capacity.layers.tools.ready + '/' + capacity.layers.tools.total));
      left.appendChild(el('span', 'badge ' + (capacity.layers.toolsPackage.ok ? 'green' : 'outline'), capacity.layers.toolsPackage.ok ? 'pacote aplicado' : 'pacote não aplicado'));
    }
    row.appendChild(left);
    var right = el('div', '');
    right.appendChild(el('span', 'badge yellow', 'plano pendente'));
    right.appendChild(el('span', 'badge yellow', 'regras pendentes'));
    right.appendChild(el('span', 'badge yellow', 'teto pendente'));
    row.appendChild(right);
    return row;
  }

  function renderNicheCapacity(company, pkg) {
    var capacity = findNicheCapacity(company.id, pkg.id);
    var box = el('div', 'niche-block');
    box.setAttribute('data-niche-capacity', company.id);
    var head = el('div', 'niche-layer-row');
    head.appendChild(el('b', '', 'Capacidade efetiva nesta empresa'));
    head.appendChild(el('span', 'badge ' + (capacity && capacity.effective ? 'green' : 'red'), capacity && capacity.effective ? 'liberada' : 'bloqueada (fail-closed)'));
    box.appendChild(head);
    if (!capacity) {
      box.appendChild(el('div', 'small muted', 'Capacidade indisponível nesta leitura.'));
      return box;
    }
    box.appendChild(el('div', 'small muted', 'O pacote liberaria a interseção: pacote de nicho ∩ pacote de ferramentas ∩ plugins e conexões ligadas na empresa ∩ plano ∩ regras do dono ∩ teto.'));
    var layers = el('div', 'niche-layer-list');
    var lp1 = el('div', 'niche-layer-row');
    lp1.appendChild(el('span', '', 'Pacote de ferramentas aplicado'));
    lp1.appendChild(el('span', 'badge ' + (capacity.layers.toolsPackage.ok ? 'green' : 'outline'), capacity.layers.toolsPackage.ok ? 'sim' : 'não'));
    layers.appendChild(lp1);
    var lp2 = el('div', 'niche-layer-row');
    lp2.appendChild(el('span', '', 'Plugins e conexões prontos'));
    lp2.appendChild(el('span', 'badge outline', capacity.layers.tools.ready + ' de ' + capacity.layers.tools.total));
    layers.appendChild(lp2);
    var lp3 = el('div', 'niche-layer-row');
    lp3.appendChild(el('span', '', 'Plano do pacote de nicho'));
    lp3.appendChild(el('span', 'badge ' + (capacity.layers.plan.ok ? 'green' : 'yellow'), capacity.layers.plan.ok ? 'aprovado' : 'pendente no backend'));
    layers.appendChild(lp3);
    var lp4 = el('div', 'niche-layer-row');
    lp4.appendChild(el('span', '', 'Regras do dono aprovadas'));
    lp4.appendChild(el('span', 'badge ' + (capacity.layers.ownerRules.ok ? 'green' : 'yellow'), capacity.layers.ownerRules.ok ? 'aprovadas' : ('pendentes: ' + capacity.layers.ownerRules.pending + ' de ' + capacity.layers.ownerRules.required)));
    layers.appendChild(lp4);
    var lp5 = el('div', 'niche-layer-row');
    lp5.appendChild(el('span', '', 'Teto de uso por auxiliar'));
    lp5.appendChild(el('span', 'badge ' + (capacity.layers.usageCap.ok ? 'green' : 'yellow'), capacity.layers.usageCap.ok ? 'aplicado' : 'pendente no backend'));
    layers.appendChild(lp5);
    var lp6 = el('div', 'niche-layer-row');
    lp6.appendChild(el('span', '', 'Ativação do pacote de nicho'));
    lp6.appendChild(el('span', 'badge red', 'indisponível (fail-closed)'));
    layers.appendChild(lp6);
    box.appendChild(layers);
    if (capacity.blockedReasons && capacity.blockedReasons.length) {
      var list = el('ul', '');
      capacity.blockedReasons.forEach(function (reason) { list.appendChild(el('li', '', reason)); });
      box.appendChild(list);
    }
    box.appendChild(el('div', 'small muted', 'O que este pacote liberaria nesta empresa:'));
    box.appendChild(renderNicheToolRows(pkg, capacity));
    return box;
  }

  function renderNichePackageCard(pkg, options) {
    options = options || {};
    var toolsPkg = findNicheToolsPackage(pkg);
    var card = el('article', 'plugin-card niche-card');
    card.setAttribute('data-niche-card', pkg.id);
    var head = el('div', 'plugin-card-head');
    head.appendChild(appIcon({ name: pkg.label }));
    var heading = el('div', 'plugin-card-title');
    heading.appendChild(el('h3', '', pkg.label));
    heading.appendChild(el('div', 'cell-sub', 'Pacote de nicho · versão ' + pkg.version + ' · segmento ' + (toolsPkg ? toolsPkg.label : pkg.segment)));
    head.appendChild(heading);
    card.appendChild(head);
    var badges = el('div', 'badges');
    badges.appendChild(el('span', 'badge acid', 'Equipe interna oculta'));
    badges.appendChild(el('span', 'badge outline', 'v' + pkg.version));
    badges.appendChild(el('span', 'badge red', 'Ativação fail-closed'));
    badges.appendChild(el('span', 'badge yellow', pkg.ownerRules.length + ' regras do dono'));
    card.appendChild(badges);
    card.appendChild(el('p', 'desc', pkg.summary));

    var outcomesBox = el('div', 'niche-block');
    outcomesBox.appendChild(el('h4', '', 'O que o cliente vê (resultados)'));
    var outcomesList = el('ul', '');
    (pkg.outcomes || []).forEach(function (outcome) { outcomesList.appendChild(el('li', '', outcome)); });
    outcomesBox.appendChild(outcomesList);
    outcomesBox.appendChild(el('div', 'small muted', 'Bastidor interno: o cliente vê apenas o resultado, nunca o nome ou o conteúdo da skill.'));
    card.appendChild(outcomesBox);

    var promptBox = el('div', 'niche-block');
    promptBox.appendChild(el('h4', '', 'O que a equipe interna pode fazer'));
    promptBox.appendChild(el('div', '', pkg.prompt.objective));
    promptBox.appendChild(el('h4', '', 'Perguntas de qualificação'));
    var qList = el('ul', '');
    pkg.prompt.qualifyingQuestions.forEach(function (q) { qList.appendChild(el('li', '', q)); });
    promptBox.appendChild(qList);
    promptBox.appendChild(el('h4', '', 'O que nunca faz'));
    var neverList = el('ul', '');
    pkg.prompt.neverDoes.forEach(function (q) { neverList.appendChild(el('li', '', q)); });
    promptBox.appendChild(neverList);
    card.appendChild(promptBox);

    var rulesBox = el('div', 'niche-block');
    rulesBox.appendChild(el('h4', '', 'Regras do dono (slots, sem valor gravado)'));
    pkg.ownerRules.forEach(function (rule) {
      var row = el('div', 'niche-rule');
      var info = el('div', '');
      info.appendChild(el('b', '', rule.label));
      info.appendChild(el('div', 'small muted', rule.detail));
      row.appendChild(info);
      row.appendChild(el('span', 'badge yellow', 'pendente'));
      rulesBox.appendChild(row);
    });
    card.appendChild(rulesBox);

    var limitsBox = el('div', 'niche-block');
    limitsBox.appendChild(el('h4', '', 'Limites e escalonamento'));
    limitsBox.appendChild(el('div', '', 'Teto de uso: pendente de definição comercial e de medição no backend (nunca inventado aqui).'));
    limitsBox.appendChild(el('div', '', 'Tarefa única e rasa, sem plano multi-etapas; até ' + pkg.limits.maxAuxiliaries + ' auxiliares por funcionária.'));
    var escList = el('ul', '');
    pkg.limits.escalation.forEach(function (item) { escList.appendChild(el('li', '', item)); });
    limitsBox.appendChild(escList);
    limitsBox.appendChild(el('div', 'small muted', 'Upsell quando estourar o escopo ou o teto: ' + pkg.limits.upsell));
    card.appendChild(limitsBox);

    var compatBox = el('div', 'niche-block');
    compatBox.appendChild(el('h4', '', 'Ferramentas do pacote e compatibilidade'));
    compatBox.appendChild(el('div', '', 'Pacote de ferramentas: ' + (toolsPkg ? toolsPkg.label : pkg.compatibility.toolsPackageId) + ' (allow-list curada, default-deny).'));
    compatBox.appendChild(el('div', '', 'Plugins incluídos: ELUS360 (plugin do pacote; 4 escritas de CRM em Ask first).'));
    compatBox.appendChild(el('div', '', 'Planos compatíveis: nenhum definido no backend ainda (fail-closed).'));
    compatBox.appendChild(renderNicheToolRows(pkg, null));
    card.appendChild(compatBox);

    if (toolsPkg) {
      var excl = renderExcludedList(toolsPkg.excluded);
      if (excl) card.appendChild(excl);
      var pendingTools = renderPendingList(toolsPkg.pendingCatalog);
      if (pendingTools) card.appendChild(pendingTools);
    }

    var failBox = el('div', 'niche-fail');
    failBox.setAttribute('data-niche-fail-closed', pkg.id);
    failBox.appendChild(el('b', '', 'Ativar/desativar pacote de nicho: indisponível nesta versão (fail-closed). '));
    failBox.appendChild(document.createTextNode('O backend ainda não injeta o pacote na execução, não guarda plano nem regras aprovadas e não mede teto por auxiliar. Nenhum botão é exibido para não simular controle; um toggle aqui só mudaria a tela. O que já é real e auditado é o pacote de ferramentas do segmento e o controle de conexões e plugins na ficha da empresa.'));
    card.appendChild(failBox);

    var states = el('div', 'company-state-list');
    if (options.companyContext) {
      states.appendChild(el('div', 'meta', 'Nesta empresa: ' + options.companyContext.name));
      states.appendChild(renderNicheCapacity(options.companyContext, pkg));
    } else {
      var companies = (state.office && state.office.companies) ? state.office.companies : [];
      states.appendChild(el('div', 'meta', 'Estado por empresa (' + companies.length + ')'));
      if (!companies.length) states.appendChild(el('div', 'small muted', 'Nenhuma empresa no escritório.'));
      companies.forEach(function (item) { states.appendChild(renderNicheCompanyState(item, pkg)); });
      if (companies.length) states.appendChild(el('div', 'small muted', 'Abra a empresa para ver o que o pacote liberaria item a item.'));
    }
    card.appendChild(states);
    return card;
  }

  function renderCompanyNiche(company) {
    var panel = el('section', 'panel');
    var head = el('div', 'panel-head');
    var title = el('div');
    title.appendChild(el('h2', '', 'Pacotes de nicho desta empresa'));
    title.appendChild(el('p', '', 'Prévia honesta do que cada pacote de nicho liberaria nesta empresa. A capacidade efetiva é a interseção de pacote, ferramentas ligadas, plano, regras do dono e teto; enquanto o backend não sustenta a ativação, tudo fica fail-closed e sem botão.'));
    head.appendChild(title);
    head.appendChild(el('span', 'badge red', 'Somente leitura'));
    panel.appendChild(head);
    var packages = state.nichePackages || [];
    if (!packages.length) {
      panel.appendChild(el('div', 'empty', 'Catálogo de pacotes de nicho indisponível nesta leitura.'));
      return panel;
    }
    var grid = el('div', 'niche-grid');
    packages.forEach(function (pkg) {
      grid.appendChild(renderNichePackageCard(pkg, { companyContext: company }));
    });
    panel.appendChild(grid);
    return panel;
  }

  function renderPlugins() {
    var root = $('page-plugins');
    root.innerHTML = '';
    var installed = state.plugins || [];
    var ref = state.catalogReference || null;
    var banner = el('div', 'banner ok');
    var bannerText = ref
      ? ('Lista curada a partir do catálogo do sistema ' + ref.paperclipVersion + ': ' + ref.builtInApps + ' conexões + ' + ref.pluginApps + ' plugin ELUS360 (' + ref.totalEntries + ' itens). Só entra o que está explicitamente listado; leitura é o padrão, escrita em Ask first, e o restante fica bloqueado por padrão.')
      : 'Lista curada do catálogo do sistema: 3 pacotes por segmento. Só entra o que está explicitamente listado; leitura é o padrão, escrita em Ask first, e o restante fica bloqueado por padrão.';
    banner.appendChild(el('div', '', bannerText));
    root.appendChild(banner);
    var nichePackages = state.nichePackages || [];
    var nichePanel = el('section', 'panel');
    var nh = el('div', 'panel-head');
    var nt = el('div');
    nt.appendChild(el('h2', '', 'Pacotes de nicho (equipe interna)'));
    nt.appendChild(el('p', '', 'Camada 2 do desenho de três camadas: receita versionada que só usa o pacote curado de ferramentas do segmento. Ativar/desativar pacote de nicho é fail-closed enquanto o backend não injetar o pacote na execução, não guardar plano e regras do dono e não medir o teto.'));
    nh.appendChild(nt);
    nh.appendChild(el('span', 'badge red', nichePackages.length + ' pacotes · fail-closed'));
    nichePanel.appendChild(nh);
    if (!nichePackages.length) nichePanel.appendChild(el('div', 'empty', 'Catálogo de pacotes de nicho indisponível nesta leitura.'));
    else {
      var nicheGrid = el('div', 'niche-grid');
      nichePackages.forEach(function (pkg) { nicheGrid.appendChild(renderNichePackageCard(pkg, {})); });
      nichePanel.appendChild(nicheGrid);
    }
    root.appendChild(nichePanel);
    var skillsPanel = el('section', 'panel');
    var sh = el('div', 'panel-head');
    var st = el('div');
    st.appendChild(el('h2', '', 'Bastidor interno das skills'));
    st.appendChild(el('p', '', 'Catálogo interno registrado no Paperclip como company skills. O cliente vê apenas os resultados dos pacotes; nunca o nome, o texto ou o arquivo da skill.'));
    sh.appendChild(st);
    var officeSkillList = state.officeSkills || [];
    sh.appendChild(el('span', 'badge outline', officeSkillList.length + ' skills internas'));
    skillsPanel.appendChild(sh);
    var skillsRef = state.officeSkillsCatalogReference || null;
    if (skillsRef) {
      skillsPanel.appendChild(el('div', 'small muted', 'Paperclip conferido ao vivo em ' + skillsRef.observedAt + ' · ' + skillsRef.paperclipVersion + ' · catálogo embutido com ' + skillsRef.builtInCatalogEntries + ' entradas, nenhuma destas três.'));
    }
    if (!officeSkillList.length) skillsPanel.appendChild(el('div', 'empty', 'Catálogo interno de skills indisponível nesta leitura.'));
    officeSkillList.forEach(function (skill) {
      var box = el('div', 'niche-block');
      box.setAttribute('data-office-skill', skill.slug);
      box.appendChild(el('b', '', skill.name));
      box.appendChild(el('div', 'small muted', 'Resultado para o cliente: ' + skill.resultLabel));
      box.appendChild(el('div', '', skill.description));
      var guards = el('ul', '');
      (skill.guardrails || []).forEach(function (item) { guards.appendChild(el('li', '', item)); });
      box.appendChild(guards);
      if (skill.origin) box.appendChild(el('div', 'small muted', 'Origem MIT (adaptação com redação própria): ' + skill.origin.path));
      skillsPanel.appendChild(box);
    });
    root.appendChild(skillsPanel);
    var instPanel = el('section', 'panel');
    var ih = el('div', 'panel-head');
    var it = el('div'); it.appendChild(el('h2', '', 'Plugins instalados no sistema')); it.appendChild(el('p', '', 'Registro do sistema. Plugins internos da Wandora não entram no pacote do cliente.'));
    ih.appendChild(it); instPanel.appendChild(ih);
    if (!installed.length) instPanel.appendChild(el('div', 'empty', 'Nenhum plugin instalado na última leitura.'));
    installed.forEach(function (plugin) {
      var row = el('div', 'installed-plugin-row');
      var isElus = String(plugin.pluginKey || '').indexOf('elus360') >= 0;
      row.appendChild(appIcon({ icon: isElus ? 'api-key-generic.svg' : null, name: isElus ? 'ELUS360' : plugin.pluginKey }));
      var info = el('div', 'grow');
      info.appendChild(el('div', 'cell-main', isElus ? 'ELUS360' : plugin.pluginKey));
      info.appendChild(el('div', 'cell-sub', (isElus ? plugin.pluginKey + ' · ' : '') + 'versão ' + (plugin.version || '—') + (plugin.pluginKey === 'wandora.organization-adapter-v1' ? ' · interno Wandora (fora do cliente)' : ' · conectável por empresa pelo sistema')));
      row.appendChild(info);
      row.appendChild(el('span', 'badge ' + (plugin.status === 'ready' ? 'green' : 'yellow'), plugin.status || '—'));
      instPanel.appendChild(row);
    });
    root.appendChild(instPanel);
    (state.packages || []).forEach(function (pkg) {
      var panel = el('section', 'panel');
      var head = el('div', 'panel-head');
      var title = el('div');
      title.appendChild(el('h2', '', pkg.label));
      title.appendChild(el('p', '', pkg.summary));
      head.appendChild(title);
      head.appendChild(el('span', 'badge acid', pkg.apps.length + ' itens'));
      panel.appendChild(head);
      var grid = el('div', 'plugin-grid');
      pkg.apps.forEach(function (app) {
        grid.appendChild(renderPluginCard(null, app, { actions: true }));
      });
      panel.appendChild(grid);
      var excl = renderExcludedList(pkg.excluded);
      if (excl) panel.appendChild(excl);
      var pending = renderPendingList(pkg.pendingCatalog);
      if (pending) panel.appendChild(pending);
      root.appendChild(panel);
    });
  }

  function renderCompanyPlugins(company) {
    var panel = el('section', 'panel');
    var head = el('div', 'panel-head');
    var title = el('div');
    title.appendChild(el('h2', '', 'Pacotes e plugins desta empresa'));
    title.appendChild(el('p', '', 'Aplicar pacote em teste, ativar/desativar plugins e conexões existentes e gerar checkout ELUS360 (Stripe modo teste). Tudo auditado.'));
    head.appendChild(title);
    panel.appendChild(head);

    var assignment = state.packageAssignments && state.packageAssignments[company.id];
    var packages = state.packages || [];
    if (!packages.length) {
      panel.appendChild(el('div', 'empty', 'Catálogo de pacotes indisponível nesta leitura.'));
      return panel;
    }
    var assigned = assignment ? assignment.segment : null;
    var currentSegment = assigned || state.pluginSegment || packages[0].id;
    var pkg = packages.find(function (p) { return p.id === currentSegment; }) || packages[0];
    currentSegment = pkg.id;

    var controls = el('div', 'connector-row');
    var left = el('div', '');
    left.appendChild(el('div', 'cell-main', 'Pacote do segmento'));
    left.appendChild(el('div', 'cell-sub', assigned ? ('Aplicado em teste: ' + pkg.label + ' · ' + fmtDate(assignment.updatedAt)) : 'Prévia do pacote; ainda não aplicado a esta empresa.'));
    controls.appendChild(left);
    var right = el('div', '');
    var select = el('select');
    packages.forEach(function (p) {
      var opt = el('option', '', p.label);
      opt.value = p.id;
      if (p.id === currentSegment) opt.selected = true;
      select.appendChild(opt);
    });
    select.onchange = function () { state.pluginSegment = select.value; renderCompanyDetail(); };
    right.appendChild(select);
    if (state.actionsEnabled) {
      var apply = el('button', 'btn acid small', 'Aplicar pacote (teste)');
      apply.type = 'button';
      apply.onclick = function () {
        var body = el('div', '');
        body.appendChild(el('p', '', 'Aplicar o pacote "' + pkg.label + '" à empresa ' + company.name + ' em modo teste? A escolha fica registrada na auditoria; não cria cobrança real.'));
        openModal('Aplicar pacote em teste', body, 'Aplicar pacote', false, function () {
          return postAction('internal/v1/platform/actions/company-package', { companyId: company.id, segment: pkg.id }, 'Pacote aplicado em teste e auditado.');
        });
      };
      right.appendChild(apply);
    }
    controls.appendChild(right);
    panel.appendChild(controls);

    var paid = null;
    var clients = state.clients && state.clients.clients ? state.clients.clients : [];
    clients.forEach(function (client) {
      (client.subscriptions || []).forEach(function (sub) {
        if (sub.product === 'elus360' && sub.companyId === company.id && ['active', 'trialing'].indexOf(sub.status) >= 0) paid = sub;
      });
    });
    if (paid) panel.appendChild(el('p', 'small', 'Pagamento de teste identificado para esta empresa: ELUS360 ' + (paid.status || '') + ' · ' + (paid.currentPeriodEnd ? 'próximo ciclo ' + fmtDay(paid.currentPeriodEnd) : 'assinatura ativa')));
    else if (pkg.id === 'clinica') panel.appendChild(el('p', 'small muted', 'Clínica: somente dados comerciais/agenda; prontuários e dados clínicos ficam isolados do CRM e dos agentes.'));

    var pluginGrid = el('div', 'plugin-grid');
    panel.appendChild(pluginGrid);
    pkg.apps.forEach(function (app) {
      pluginGrid.appendChild(renderPluginCard(company, app, { actions: true, packageAssigned: Boolean(assigned), companyContext: company }));
      if (app.kind === 'plugin') {
        var checkoutRow = el('div', 'connector-row');
        var cLeft = el('div', '');
        cLeft.appendChild(el('div', 'cell-main', 'Checkout ELUS360 por empresa (Stripe teste)'));
        cLeft.appendChild(el('div', 'cell-sub', state.stripeCheckoutEnabled
          ? 'Gera uma sessão de Checkout com client_reference_id desta empresa. Com o perfil da empresa, o webhook real de teste também provisiona organização, perfil e Ana no Core; o link de pagamento só é gerado com o perfil completo.'
          : 'Checkout de teste não configurado neste ambiente.'));
        checkoutRow.appendChild(cLeft);
        var cRight = el('div', '');
        var resultBox = el('div', '');
        var profileBox = null;
        if (state.actionsEnabled && state.stripeCheckoutEnabled) {
          var email = document.createElement('input');
          email.type = 'email';
          email.placeholder = 'E-mail do convite (opcional)';
          email.setAttribute('aria-label', 'E-mail do convite');
          email.style.maxWidth = '220px';
          cRight.appendChild(email);
          var go = el('button', 'btn acid small', 'Gerar checkout (teste)');
          go.type = 'button';
          cRight.appendChild(go);
          var goLink = el('button', 'btn small', 'Gerar link de pagamento (teste)');
          goLink.type = 'button';
          cRight.appendChild(goLink);
          profileBox = el('div', '');
          profileBox.style.cssText = 'width:100%;border:1px solid var(--line);border-radius:12px;background:var(--paper);padding:12px 14px;margin:0 0 10px;';
          var toggleLabel = el('label', '');
          toggleLabel.style.cssText = 'display:flex;gap:8px;align-items:flex-start;font-size:.82rem;font-weight:700;cursor:pointer;';
          var toggle = document.createElement('input');
          toggle.type = 'checkbox';
          toggle.setAttribute('data-checkout-profile-enable', 'true');
          toggle.setAttribute('aria-label', 'Incluir perfil da empresa no checkout');
          toggle.style.marginTop = '2px';
          toggleLabel.appendChild(toggle);
          toggleLabel.appendChild(el('span', '', 'Incluir perfil da empresa para provisionamento pós-pagamento (teste)'));
          profileBox.appendChild(toggleLabel);
          profileBox.appendChild(el('div', 'small muted', 'Os dados vão apenas para os metadados da sessão Stripe de teste e para o provisionamento no Core; não são gravados na auditoria.'));
          var profileFields = el('div', 'grid');
          profileFields.hidden = true;
          profileFields.style.cssText = 'grid-template-columns:repeat(auto-fit,minmax(210px,1fr));margin-top:12px;';
          var addProfileField = function (name, label, required, type, placeholder, options, value) {
            var field = el('label', 'field');
            field.style.marginBottom = '0';
            field.appendChild(el('span', '', label + (required ? ' *' : '')));
            var input;
            if (type === 'select') {
              input = document.createElement('select');
              (options || []).forEach(function (opt) {
                var option = document.createElement('option');
                option.value = opt[0];
                option.textContent = opt[1];
                input.appendChild(option);
              });
            } else {
              input = document.createElement('input');
              input.type = type;
            }
            input.setAttribute('data-checkout-profile-field', name);
            input.setAttribute('data-checkout-profile-label', label);
            if (required) input.setAttribute('data-checkout-profile-required', 'true');
            if (placeholder) input.placeholder = placeholder;
            if (value !== undefined) input.value = value;
            field.appendChild(input);
            profileFields.appendChild(field);
          };
          addProfileField('organizationDisplayName', 'Nome da empresa/organização', true, 'text', 'Como aparece para o cliente');
          addProfileField('entityType', 'Tipo de pessoa', true, 'select', null, [['pj', 'Pessoa jurídica (PJ)'], ['pf', 'Pessoa física (PF)']]);
          addProfileField('legalName', 'Razão social / nome completo', true, 'text', '');
          addProfileField('taxId', 'CPF ou CNPJ', true, 'text', 'Somente números');
          addProfileField('responsibleName', 'Responsável', true, 'text', '');
          addProfileField('contactEmail', 'E-mail de contato', true, 'email', 'Também usado no convite');
          addProfileField('phone', 'Telefone/WhatsApp', true, 'tel', 'DDD + número');
          addProfileField('postalCode', 'CEP', true, 'text', 'Somente números');
          addProfileField('addressLine1', 'Endereço', true, 'text', '');
          addProfileField('addressNumber', 'Número', true, 'text', '');
          addProfileField('addressComplement', 'Complemento', false, 'text', 'Opcional');
          addProfileField('district', 'Bairro', true, 'text', '');
          addProfileField('city', 'Cidade', true, 'text', '');
          addProfileField('stateCode', 'UF', true, 'text', 'SP');
          addProfileField('website', 'Site', false, 'text', 'Opcional');
          addProfileField('businessSegment', 'Segmento', false, 'text', 'Opcional');
          addProfileField('timezone', 'Fuso horário', true, 'text', 'America/Sao_Paulo', undefined, 'America/Sao_Paulo');
          profileBox.appendChild(profileFields);
          toggle.onchange = function () {
            profileFields.hidden = !toggle.checked;
            email.disabled = toggle.checked;
            email.style.opacity = toggle.checked ? '.45' : '';
          };
          go.onclick = function () { createCheckout(company, email, profileBox, resultBox, 'checkout'); };
          goLink.onclick = function () { createCheckout(company, email, profileBox, resultBox, 'payment-link'); };
          resultBox.style.marginTop = '8px';
          profileBox.appendChild(resultBox);
        } else {
          cRight.appendChild(el('span', 'badge outline', 'checkout indisponível'));
        }
        checkoutRow.appendChild(cRight);
        panel.appendChild(checkoutRow);
        if (profileBox) panel.appendChild(profileBox);
      }
    });
    var excl = renderExcludedList(pkg.excluded);
    if (excl) panel.appendChild(excl);
    var pending = renderPendingList(pkg.pendingCatalog);
    if (pending) panel.appendChild(pending);
    return panel;
  }

  function readCheckoutProfile(profileBox) {
    var toggle = profileBox ? profileBox.querySelector('[data-checkout-profile-enable]') : null;
    if (!toggle || !toggle.checked) return null;
    var inputs = profileBox.querySelectorAll('[data-checkout-profile-field]');
    var profile = {};
    for (var i = 0; i < inputs.length; i++) {
      var input = inputs[i];
      var name = input.getAttribute('data-checkout-profile-field');
      var label = input.getAttribute('data-checkout-profile-label') || name;
      var required = input.getAttribute('data-checkout-profile-required') === 'true';
      var value = String(input.value || '').trim();
      if (required && !value) throw new Error('Preencha o campo "' + label + '" do perfil da empresa.');
      if (input.type === 'email' && value) {
        var at = value.indexOf('@');
        if (at < 1 || value.indexOf('.', at + 1) < at + 2 || value.indexOf(' ') >= 0) {
          throw new Error('Informe um e-mail de contato válido no perfil da empresa.');
        }
      }
      profile[name] = value || null;
    }
    return profile;
  }

  async function createCheckout(company, emailInput, profileBox, resultBox, mode) {
    if (state.busy) return;
    var isPaymentLink = mode === 'payment-link';
    var companyProfile;
    try {
      companyProfile = readCheckoutProfile(profileBox);
    } catch (error) {
      var profileMessage = error && error.message ? error.message : 'Perfil da empresa inválido.';
      if (resultBox) {
        resultBox.innerHTML = '';
        resultBox.appendChild(el('span', 'small error', profileMessage));
      }
      toast(profileMessage, 'error');
      return;
    }
    if (isPaymentLink && !companyProfile) {
      var requiredMessage = 'Preencha o perfil completo da empresa para gerar o link de pagamento.';
      if (resultBox) {
        resultBox.innerHTML = '';
        resultBox.appendChild(el('span', 'small error', requiredMessage));
      }
      toast(requiredMessage, 'error');
      return;
    }
    state.busy = true;
    resultBox.innerHTML = '';
    resultBox.appendChild(el('span', 'small muted', isPaymentLink ? 'Gerando link de pagamento de teste...' : 'Gerando checkout de teste...'));
    try {
      var checkoutBody = { companyId: company.id };
      if (companyProfile) checkoutBody.companyProfile = companyProfile;
      else checkoutBody.customerEmail = emailInput && emailInput.value.trim() ? emailInput.value.trim() : null;
      var res = await apiFetch(isPaymentLink
        ? 'internal/v1/platform/actions/elus360-payment-link'
        : 'internal/v1/platform/actions/elus360-checkout', {
        method: 'POST',
        body: checkoutBody
      });
      resultBox.innerHTML = '';
      var checkout = isPaymentLink ? (res.result && res.result.paymentLink) : (res.result && res.result.checkout);
      if (checkout && checkout.url) {
        var line = el('div', '');
        line.appendChild(el('span', 'badge acid', 'Stripe modo teste'));
        var link = document.createElement('a');
        link.href = checkout.url;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = isPaymentLink ? ' Abrir link de pagamento (teste)' : ' Abrir checkout de teste';
        line.appendChild(link);
        resultBox.appendChild(line);
        resultBox.appendChild(el('div', 'small muted', (checkout.productName || 'ELUS360') + ' · ' + money(checkout.amountCents, checkout.currency) + (checkout.billingCycle === 'annual' ? ' /ano' : ' /mês') + ' · ' + (isPaymentLink ? 'link ' : 'sessão ') + (isPaymentLink ? checkout.id : checkout.sessionId)));
        if (isPaymentLink) {
          resultBox.appendChild(el('div', 'small muted', 'Link reutilizável com a referência desta empresa e o perfil completo nos metadados. O cliente deve pagar com o e-mail de contato do perfil para o provisionamento no Core criar organização, perfil e Ana.'));
        } else {
          resultBox.appendChild(el('div', 'small muted', companyProfile
            ? 'Perfil de provisionamento incluído (dados fora da auditoria). Use o cartão de teste 4242 4242 4242 4242; o webhook provisiona organização, perfil e Ana no Core.'
            : 'Use o cartão de teste 4242 4242 4242 4242. O webhook real de teste ativa o plugin e envia o convite de acesso.'));
        }
      }
      toast(isPaymentLink ? 'Link de pagamento de teste gerado e auditado.' : 'Checkout de teste gerado e auditado.', 'ok');
      await loadData(true);
    } catch (error) {
      resultBox.innerHTML = '';
      resultBox.appendChild(el('span', 'small', 'Erro: ' + (error && error.message ? error.message : 'falha')));
      toast(error && error.message ? error.message : (isPaymentLink ? 'Falha ao gerar link de pagamento.' : 'Falha ao gerar checkout.'), 'error');
    } finally {
      state.busy = false;
    }
  }

  function renderCompanyDetail() {
    var root = $('page-company');
    root.innerHTML = '';
    var company = findCompany(state.companyId);
    if (!company) {
      root.appendChild(el('div', 'empty', 'Empresa não encontrada na última leitura.'));
      var back = el('button', 'btn ghost', 'Voltar para empresas');
      back.type = 'button'; back.onclick = function () { showPage('companies'); };
      root.appendChild(back);
      return;
    }
    var head = el('div', 'detail-head');
    var left = el('div', '');
    var backBtn = el('button', 'btn ghost small', '← Empresas');
    backBtn.type = 'button'; backBtn.onclick = function () { showPage('companies'); };
    left.appendChild(backBtn);
    var title = el('div', 'detail-title');
    title.style.marginTop = '10px';
    title.appendChild(el('h2', '', company.name));
    if (isTestCompany(company)) title.appendChild(testBadge('TESTE', true));
    title.appendChild(healthPill(company.health));
    title.appendChild(el('span', 'badge ' + (company.status === 'active' ? 'green' : company.status === 'paused' ? 'yellow' : 'red'), labels[company.status] || company.status));
    company.packages.forEach(function (p) { title.appendChild(el('span', 'badge acid', p.label)); });
    left.appendChild(title);
    if (company.health.reasons && company.health.reasons.length) left.appendChild(el('p', 'reasons', 'Atenção: ' + company.health.reasons.join(' · ')));
    var idFold = codeFold((company.prefix ? company.prefix + ' · ' : '') + company.id); if (idFold) left.appendChild(idFold);
    head.appendChild(left);

    var actions = el('div', 'detail-actions');
    if (state.actionsEnabled) {
      if (company.status === 'active') {
        var pauseBtn = el('button', 'btn danger small', 'Pausar empresa');
        pauseBtn.type = 'button'; pauseBtn.onclick = function () { confirmCompanyStatus(company, 'paused'); };
        actions.appendChild(pauseBtn);
      } else if (company.status === 'paused') {
        var releaseBtn = el('button', 'btn acid small', 'Liberar empresa');
        releaseBtn.type = 'button'; releaseBtn.onclick = function () { confirmCompanyStatus(company, 'active'); };
        actions.appendChild(releaseBtn);
      }
    } else {
      actions.appendChild(el('span', 'badge outline', 'Ações indisponíveis'));
    }
    head.appendChild(actions);
    root.appendChild(head);
    if (isTestCompany(company)) {
      var testBanner = el('div', 'test-banner');
      testBanner.appendChild(testBadge('TESTE', true));
      var markerText = (company.testMarkers || []).length ? ' (' + company.testMarkers.join(', ') + ')' : '';
      testBanner.appendChild(el('span', '', 'Empresa de teste' + markerText + ': dados de validação, não é cliente real. Ela continua no Escritório, apenas marcada e fora das contagens reais.'));
      root.appendChild(testBanner);
    }

    var activeTab = state.companyTab || 'console';
    root.appendChild(renderCompanyTabs(company, activeTab));

    if (activeTab === 'console') {
      root.appendChild(renderCompanyConsole(company));
    }

    if (activeTab === 'overview') {
    var kpis = el('div', 'grid kpis');
    var activeConnectors = company.connectors.filter(function (c) { return c.enabled && c.status === 'active'; }).length;
    var pendingApprovals = (company.approvals || []).filter(function (a) { return a.status === 'pending'; }).length;
    var cost = company.costSummary || {};
    addKpi(kpis, 'Agentes', String(company.agents.length), company.agents.filter(function (a) { return a.status === 'paused'; }).length + ' parados');
    addKpi(kpis, 'Conexões ativas', String(activeConnectors), company.connectors.length + ' cadastradas');
    addKpi(kpis, 'Aprovações pendentes', String(pendingApprovals), 'escritas aguardando aprovação');
    addKpi(kpis, 'Custo dos agentes', usd(cost.costTotalCents || 0), (cost.unpricedAgents || 0) + ' agente(s) sem preço');
    addKpi(kpis, 'Tarefas', String(cost.openTasks || 0) + ' abertas', String(cost.doneTasks || 0) + ' concluídas');
    root.appendChild(kpis);

    var orgPanel = el('section', 'panel');
    var oh = el('div', 'panel-head');
    var ot = el('div'); ot.appendChild(el('h2', '', 'Organograma')); ot.appendChild(el('p', '', 'Hierarquia real de reporte dos agentes desta empresa.'));
    oh.appendChild(ot); orgPanel.appendChild(oh);
    var orgRoot = el('div', 'org-tree');
    var orgAux = company.auxiliaries || null;
    if (!orgAux || orgAux.identification !== 'reliable') {
      orgPanel.appendChild(el('div', 'empty', 'Hierarquia não identificável: a leitura atual não mostra o vínculo de gestor (reportsTo).'));
    } else {
      var roots = company.agents.filter(function (a) { return !a.reportsTo; });
      if (!roots.length) orgPanel.appendChild(el('div', 'empty', 'Sem agentes ou hierarquia cadastrada.'));
      else { renderOrgTree(orgRoot, company.agents, null, {}); orgPanel.appendChild(orgRoot); }
      if ((orgAux.unidentified || []).length) orgPanel.appendChild(el('p', 'small muted', orgAux.unidentified.length + ' agente(s) com vínculo não identificável nesta empresa; detalhe em Funcionários.'));
    }
    root.appendChild(orgPanel);
    }

    if (activeTab === 'people') {
    var empPanel = el('section', 'panel');
    var eh = el('div', 'panel-head');
    var et = el('div'); et.appendChild(el('h2', '', 'Funcionários')); et.appendChild(el('p', '', 'Ficha de identidade legível por agente: quem é, instruções, pode/não pode, modelo, ferramentas e plugins, estado real, custo/uso e última atividade.'));
    eh.appendChild(et); empPanel.appendChild(eh);
    var auxInfo = company.auxiliaries || null;
    if (!company.agents.length) empPanel.appendChild(el('div', 'empty', 'Nenhum agente cadastrado nesta empresa.'));
    else {
      var reliableAux = auxInfo && auxInfo.identification === 'reliable';
      if (!reliableAux) empPanel.appendChild(el('div', 'unidentified', 'Auxiliares internos não identificáveis: a leitura atual não mostra o vínculo de gestor (reportsTo). Lista vazia por segurança; nenhum vínculo foi inferido.'));
      var employeeIds = {};
      if (reliableAux) (auxInfo.employees || []).forEach(function (entry) { employeeIds[entry.agentId] = true; });
      var visibleAgents = reliableAux
        ? company.agents.filter(function (a) { return employeeIds[a.id] === true; })
        : company.agents;
      var empGrid = el('div', 'employee-grid');
      visibleAgents.forEach(function (agent) {
        var card = el('div', 'employee');
        var top = el('div', 'employee-head');
        var who = el('div', '');
        who.appendChild(el('h3', '', agent.name));
        who.appendChild(el('div', 'cell-sub', [agent.title, agent.role].filter(Boolean).join(' · ') || 'sem cargo'));
        top.appendChild(who);
        top.appendChild(statusPill(agent.status));
        card.appendChild(top);
        var summaryBits = [];
        if (agent.identity && agent.identity.kindLabel) summaryBits.push(agent.identity.kindLabel);
        if (agent.identity && agent.identity.state) summaryBits.push(agent.identity.state.label);
        if (summaryBits.length) card.appendChild(el('div', 'small muted', summaryBits.join(' · ')));
        card.appendChild(el('div', 'small muted', 'Ficha própria: abra para ver alma/instruções, permissões, modelo, custo, atividade e auxiliares internos.'));
        var foot = el('div', 'employee-foot');
        var usage = agent.tokens ? (fmtTokens(agent.tokens.total) + ' tokens · ' + (agent.costCents ? usd(agent.costCents) : 'não precificado')) : 'sem consumo registrado';
        foot.appendChild(el('span', 'small muted', usage));
        var openCardBtn = el('button', 'btn ghost small', 'Abrir ficha');
        openCardBtn.type = 'button';
        openCardBtn.setAttribute('data-open-employee', agent.id);
        openCardBtn.onclick = function (c, a) { return function () { openEmployee(c.id, a.id); }; }(company, agent);
        foot.appendChild(openCardBtn);
        card.appendChild(foot);
        empGrid.appendChild(card);
      });
      if (visibleAgents.length) empPanel.appendChild(empGrid);
      else if (reliableAux) empPanel.appendChild(el('div', 'empty', 'Nenhuma funcionária com vínculo raiz identificável.'));
      if (reliableAux && (auxInfo.unidentified || []).length > 0) {
        var ubox = el('div', 'unidentified-box');
        ubox.appendChild(el('h3', '', 'Vínculos não identificáveis'));
        ubox.appendChild(el('p', 'small muted', 'Agentes fora do modelo funcionária → auxiliar direta ficam sem atribuição (falha fechada).'));
        var ulist = el('div', 'unidentified-list');
        auxInfo.unidentified.forEach(function (item) {
          var found = findAgentInCompany(company, item.agentId);
          var row = el('div', 'unidentified');
          row.appendChild(el('b', '', found ? found.name : item.agentId));
          var desc = found ? ([found.title, found.role].filter(Boolean).join(' · ') || 'sem função/descrição') : 'agente ausente da leitura';
          var stt = found ? (labels[found.status] || found.status || '—') : '—';
          row.appendChild(document.createTextNode(' · ' + desc + ' · ' + stt + ' · ' + auxiliaryReasonLabel(item.reason)));
          ulist.appendChild(row);
        });
        ubox.appendChild(ulist);
        empPanel.appendChild(ubox);
      }
    }
    root.appendChild(empPanel);
    }

    if (activeTab === 'channels') {
      root.appendChild(renderCompanyChannels(company));
    }

    var connPanel = el('section', 'panel');
    var ch = el('div', 'panel-head');
    var ct = el('div'); ct.appendChild(el('h2', '', 'Conexões liberadas')); ct.appendChild(el('p', '', 'Ferramentas e integrações desta empresa.'));
    ch.appendChild(ct); connPanel.appendChild(ch);
    if (!company.connectors.length) connPanel.appendChild(el('div', 'empty', 'Nenhuma conexão cadastrada.'));
    company.connectors.forEach(function (connector) {
      var row = el('div', 'connector-row');
      var info = el('div', '');
      info.appendChild(el('div', 'cell-main', connector.name));
      var extras = [];
      if (connector.installedAgents !== null && connector.installedAgents !== undefined) extras.push(connector.installedAgents + ' agente(s)');
      if (connector.askFirstTools !== null && connector.askFirstTools !== undefined) extras.push(connector.askFirstTools + ' em aprovação');
      if (connector.source) extras.push(connector.source);
      info.appendChild(el('div', 'cell-sub', extras.join(' · ') || 'sem detalhes adicionais'));
      row.appendChild(info);
      var rightBox = el('div', '');
      rightBox.appendChild(el('span', 'badge ' + (connector.status === 'active' ? 'green' : connector.status === 'error' ? 'red' : 'yellow'), labels[connector.status] || connector.status));
      rightBox.appendChild(el('span', 'badge ' + (connector.enabled ? 'dark' : 'outline'), connector.enabled ? 'habilitado' : 'desligado'));
      var connAssignment = state.packageAssignments && state.packageAssignments[company.id];
      var connPkg = connAssignment ? (state.packages || []).find(function (p) { return p.id === connAssignment.segment; }) : null;
      var connApp = connPkg ? (connPkg.apps || []).find(function (a) {
        return a.kind === 'connector' && String(a.slug || '').toLowerCase() === String(connector.source || '').toLowerCase();
      }) : null;
      if (state.actionsEnabled && connApp) {
        var toggle = el('button', 'btn ghost small', connector.enabled ? 'Desligar' : 'Ligar');
        toggle.type = 'button'; toggle.onclick = function (c) { return function () { toggleConnector(company, c); }; }(connector);
        rightBox.appendChild(toggle);
      } else if (String(connector.source || '').indexOf('elus360') >= 0) {
        rightBox.appendChild(el('span', 'badge outline', 'controle em Pacotes e plugins'));
      } else if (state.actionsEnabled && !connPkg) {
        rightBox.appendChild(el('span', 'badge outline', 'aplique o pacote para controlar'));
      }
      row.appendChild(rightBox);
      connPanel.appendChild(row);
    });
    var costPanel = el('section', 'panel');
    var cph = el('div', 'panel-head');
    var cpt = el('div'); cpt.appendChild(el('h2', '', 'Custo por agente')); cpt.appendChild(el('p', '', 'Tokens e custo reportados pelo Paperclip.'));
    cph.appendChild(cpt); costPanel.appendChild(cph);
    var maxTokens = 0;
    company.agents.forEach(function (a) { if (a.tokens && a.tokens.total > maxTokens) maxTokens = a.tokens.total; });
    if (!company.agents.length) costPanel.appendChild(el('div', 'empty', 'Sem agentes para calcular custo.'));
    company.agents.forEach(function (agent) {
      var row = el('div', 'bar-row');
      row.appendChild(el('span', '', agent.name));
      var track = el('div', 'bar-track');
      var fill = el('div', 'bar-fill' + (agent.costCents ? '' : ' acid'));
      fill.style.width = maxTokens > 0 ? Math.max(2, Math.round(((agent.tokens ? agent.tokens.total : 0) / maxTokens) * 100)) + '%' : '0%';
      track.appendChild(fill); row.appendChild(track);
      row.appendChild(el('span', 'small muted', fmtTokens(agent.tokens ? agent.tokens.total : 0) + ' · ' + (agent.costCents ? usd(agent.costCents) : 'não precificado')));
      costPanel.appendChild(row);
    });
    if (activeTab === 'overview') { root.appendChild(costPanel); }
    if (activeTab === 'connections') {
      root.appendChild(connPanel);
      root.appendChild(renderCompanyPlugins(company));
      root.appendChild(renderCompanyNiche(company));
    }

    if (activeTab === 'history') {
    var approvalsPanel = el('section', 'panel');
    var aph = el('div', 'panel-head');
    var apt = el('div'); apt.appendChild(el('h2', '', 'Aprovações pendentes')); apt.appendChild(el('p', '', 'Escritas aguardando aprovação; financeiro sempre exige confirmação do Aranha.'));
    aph.appendChild(apt); approvalsPanel.appendChild(aph);
    var pending = (company.approvals || []).filter(function (a) { return a.status === 'pending'; });
    if (!pending.length) approvalsPanel.appendChild(el('div', 'empty', 'Nenhuma escrita pendente nesta empresa.'));
    pending.forEach(function (approval) {
      var card = el('div', 'approval-card' + (approval.financial ? ' financial' : ''));
      var aHead = el('div', 'approval-head');
      var aTitle = el('div', '');
      aTitle.appendChild(el('div', 'cell-main', approval.title || 'Aprovação pendente'));
      aTitle.appendChild(el('div', 'cell-sub', [approval.type, approval.requestedByAgentId ? 'solicitado por ' + approval.requestedByAgentId.slice(0, 8) : null, fmtAgo(approval.createdAt)].filter(Boolean).join(' · ')));
      aHead.appendChild(aTitle);
      aHead.appendChild(el('span', 'badge ' + (approval.financial ? 'red' : 'yellow'), approval.financial ? 'Financeira · Aranha' : 'Escrita pendente'));
      card.appendChild(aHead);
      if (approval.summary) card.appendChild(el('div', 'code', approval.summary));
      if (state.actionsEnabled) {
        var approveBtn = el('button', 'btn ' + (approval.financial ? 'danger' : 'acid') + ' small', approval.financial ? 'Aprovar como Aranha' : 'Aprovar escrita');
        approveBtn.type = 'button'; approveBtn.style.marginTop = '10px';
        approveBtn.onclick = function (a) { return function () { approvePending(company, a); }; }(approval);
        card.appendChild(approveBtn);
        var rejectBtn = el('button', 'btn small', 'Recusar escrita');
        rejectBtn.type = 'button'; rejectBtn.style.marginTop = '10px'; rejectBtn.style.marginLeft = '8px';
        rejectBtn.onclick = function (a) { return function () { rejectPending(company, a); }; }(approval);
        card.appendChild(rejectBtn);
      }
      approvalsPanel.appendChild(card);
    });
    root.appendChild(approvalsPanel);

    var historyPanel = el('section', 'panel');
    var hh = el('div', 'panel-head');
    var ht = el('div'); ht.appendChild(el('h2', '', 'Histórico de trabalho')); ht.appendChild(el('p', '', 'Tarefas e entregas recentes dos agentes.'));
    hh.appendChild(ht); historyPanel.appendChild(hh);
    var history = company.workHistory || [];
    if (!history.length) historyPanel.appendChild(el('div', 'empty', 'Nenhum item de histórico na última leitura.'));
    else {
      var hwrap = el('div', 'table-wrap');
      var htable = el('table');
      var hhead = el('thead'); hhead.innerHTML = '<tr><th>Código</th><th>Trabalho</th><th>Status</th><th>Responsável</th><th>Início</th><th>Conclusão</th></tr>';
      htable.appendChild(hhead);
      var hbody = el('tbody');
      history.forEach(function (item) {
        var tr = el('tr');
        tr.appendChild(el('td', 'mono', item.identifier || '—'));
        var tdTitle = el('td');
        tdTitle.appendChild(el('div', 'cell-main', item.title));
        tdTitle.appendChild(el('div', 'cell-sub', 'atualizado ' + fmtAgo(item.updatedAt || item.createdAt)));
        tr.appendChild(tdTitle);
        var tdStatus = el('td'); tdStatus.appendChild(statusPill(item.status, labels[item.status] || item.status)); tr.appendChild(tdStatus);
        tr.appendChild(el('td', '', item.assigneeName || '—'));
        tr.appendChild(el('td', '', fmtDay(item.startedAt || item.createdAt)));
        tr.appendChild(el('td', '', fmtDay(item.completedAt)));
        hbody.appendChild(tr);
      });
      htable.appendChild(hbody); hwrap.appendChild(htable); historyPanel.appendChild(hwrap);
    }
    root.appendChild(historyPanel);
    }
  }

  function renderEmployeeDetail() {
    var root = $('page-employee');
    root.innerHTML = '';
    var company = findCompany(state.companyId);
    var agent = company ? findAgentInCompany(company, state.employeeId) : null;
    if (!company || !agent) {
      root.appendChild(el('div', 'empty', 'Funcionário não encontrado no snapshot atual.'));
      var backMissing = el('button', 'btn ghost', 'Voltar para empresas');
      backMissing.type = 'button'; backMissing.onclick = function () { showPage('companies'); };
      root.appendChild(backMissing);
      return;
    }
    var head = el('div', 'detail-head');
    var left = el('div', '');
    var backBtn = el('button', 'btn ghost small', '← ' + company.name);
    backBtn.type = 'button'; backBtn.onclick = function () { openCompany(company.id, 'people'); };
    left.appendChild(backBtn);
    var title = el('div', 'detail-title');
    title.style.marginTop = '10px';
    title.appendChild(el('h2', '', agent.name));
    if (isTestCompany(company)) title.appendChild(testBadge('TESTE', true));
    title.appendChild(statusPill(agent.status));
    if (agent.identity && agent.identity.kindLabel) title.appendChild(el('span', 'badge ' + (agent.identity.kind === 'visible' ? 'acid' : 'dark'), agent.identity.kindLabel));
    left.appendChild(title);
    left.appendChild(el('p', 'small muted', [agent.title, agent.role].filter(Boolean).join(' · ') || 'sem cargo registrado'));
    left.appendChild(el('p', 'small muted', 'Empresa: ' + company.name + ' · ID ' + agent.id));
    head.appendChild(left);
    var actions = el('div', 'detail-actions');
    if (agent.adapterType === 'wandora_mastra' && state.actionsEnabled) {
      var modelBtn = el('button', 'btn ghost small', 'Trocar modelo');
      modelBtn.type = 'button'; modelBtn.onclick = function () { changeModel(company, agent); };
      actions.appendChild(modelBtn);
    }
    head.appendChild(actions);
    root.appendChild(head);
    var sheetPanel = el('section', 'panel');
    var sheetHead = el('div', 'panel-head');
    var sheetTitle = el('div');
    sheetTitle.appendChild(el('h2', '', 'Ficha de identidade legível'));
    sheetTitle.appendChild(el('p', '', 'Quem é, alma/instruções, pode/não pode, estado real, modelo, ferramentas, custo e última atividade.'));
    sheetHead.appendChild(sheetTitle);
    sheetPanel.appendChild(sheetHead);
    sheetPanel.appendChild(renderIdentitySheet(company, agent));
    root.appendChild(sheetPanel);
    if (agent.identity && agent.identity.kind === 'visible') {
      var auxPanel = el('section', 'panel');
      appendAuxiliaries(auxPanel, company, agent);
      root.appendChild(auxPanel);
    }
  }

  function renderFinance() {
    var root = $('page-finance');
    root.innerHTML = '';
    var billing = state.billing || { configured: false };
    var banner = el('div', 'banner ' + (billing.configured && !billing.error ? 'ok' : billing.error ? 'bad' : 'warn'));
    var text = el('div', '');
    text.appendChild(testBadge('MODO TESTE', true));
    text.appendChild(document.createTextNode(' '));
    if (billing.configured && !billing.error) {
      text.appendChild(el('b', '', 'Stripe em modo teste'));
      text.appendChild(document.createTextNode(' · nenhuma cobrança real foi feita · valores abaixo são de teste, não são receita real'));
    } else if (billing.error) {
      text.appendChild(el('b', '', 'Stripe em modo teste com erro'));
      text.appendChild(document.createTextNode(' · ' + String(billing.error)));
    } else {
      text.appendChild(el('b', '', 'Stripe em modo teste pendente'));
      text.appendChild(document.createTextNode(' · chave secreta de teste não configurada no cofre; nenhum dado de produção foi acessado'));
    }
    banner.appendChild(text);
    if (billing.configured && !billing.error) banner.appendChild(el('span', 'small', 'atualizado ' + fmtDate(billing.generatedAt)));
    root.appendChild(banner);

    if (billing.configured && !billing.error) {
      var grid = el('div', 'finance-grid');
      grid.appendChild(financeCard('Receita do mês', money(billing.revenueMonthCents, billing.currency), billing.paidThisMonth + ' pagamento(s) no mês'));
      grid.appendChild(financeCard('Em atraso', String(billing.overdueCount), money(billing.overdueAmountCents, billing.currency)));
      grid.appendChild(financeCard('Próxima cobrança', billing.nextChargeAt ? fmtDay(billing.nextChargeAt) : '—', billing.nextChargeAt ? fmtDate(billing.nextChargeAt) : 'sem assinatura ativa'));
      grid.appendChild(financeCard('Modo', 'MODO TESTE', 'Sem cobrança real'));
      root.appendChild(grid);
      if (billing.warnings && billing.warnings.length) {
        billing.warnings.forEach(function (w) { root.appendChild(el('p', 'small muted', 'Aviso: ' + w)); });
      }

      var paidPanel = el('section', 'panel');
      var ph = el('div', 'panel-head');
      var pt = el('div'); pt.appendChild(el('h2', '', 'Quem pagou')); pt.appendChild(el('p', '', 'Últimos pagamentos confirmados no Stripe de teste.'));
      ph.appendChild(pt); paidPanel.appendChild(ph);
      if (!billing.paidCustomers || !billing.paidCustomers.length) paidPanel.appendChild(el('div', 'empty', 'Nenhum pagamento confirmado no Stripe de teste.'));
      else {
        var pwrap = el('div', 'table-wrap'); var ptable = el('table');
        var phead = el('thead'); phead.innerHTML = '<tr><th>Cliente</th><th>Valor pago</th><th>Pago em</th><th>Fatura</th></tr>'; ptable.appendChild(phead);
        var pbody = el('tbody');
        billing.paidCustomers.forEach(function (c) {
          var tr = el('tr');
          var td = el('td'); td.appendChild(el('div', 'cell-main', c.name)); td.appendChild(el('div', 'cell-sub', c.email || c.customerId)); tr.appendChild(td);
          tr.appendChild(el('td', '', money(c.amountCents, c.currency)));
          tr.appendChild(el('td', '', fmtDate(c.lastPaidAt)));
          tr.appendChild(el('td', 'mono', c.invoiceId || '—'));
          pbody.appendChild(tr);
        });
        ptable.appendChild(pbody); pwrap.appendChild(ptable); paidPanel.appendChild(pwrap);
      }
      root.appendChild(paidPanel);

      var overduePanel = el('section', 'panel');
      var oh = el('div', 'panel-head');
      var ot = el('div'); ot.appendChild(el('h2', '', 'Quem atrasou')); ot.appendChild(el('p', '', 'Assinaturas e faturas vencidas no Stripe de teste.'));
      oh.appendChild(ot); overduePanel.appendChild(oh);
      if (!billing.overdueCustomers || !billing.overdueCustomers.length) overduePanel.appendChild(el('div', 'empty', 'Nenhum cliente em atraso.'));
      else {
        var owrap = el('div', 'table-wrap'); var otable = el('table');
        var ohead = el('thead'); ohead.innerHTML = '<tr><th>Cliente</th><th>Motivo</th><th>Valor</th><th>Desde</th></tr>'; otable.appendChild(ohead);
        var obody = el('tbody');
        billing.overdueCustomers.forEach(function (c) {
          var tr = el('tr');
          var td = el('td'); td.appendChild(el('div', 'cell-main', c.name)); td.appendChild(el('div', 'cell-sub', c.email || c.customerId)); tr.appendChild(td);
          tr.appendChild(el('td', '', c.reason || '—'));
          tr.appendChild(el('td', '', money(c.amountCents, c.currency)));
          tr.appendChild(el('td', '', fmtDay(c.since)));
          obody.appendChild(tr);
        });
        otable.appendChild(obody); owrap.appendChild(otable); overduePanel.appendChild(owrap);
      }
      root.appendChild(overduePanel);
    }

    var clientsPanel = el('section', 'panel');
    var ch = el('div', 'panel-head');
    var ct = el('div'); ct.appendChild(el('h2', '', 'Clientes e assinaturas')); ct.appendChild(el('p', '', 'Consolidado do Stripe de teste (ou leitura local quando não configurado).'));
    ch.appendChild(ct); clientsPanel.appendChild(ch);
    var clients = state.clients && state.clients.clients ? state.clients.clients : [];
    if (!clients.length) clientsPanel.appendChild(el('div', 'empty', 'Nenhum cliente/assinatura carregado.'));
    else {
      var cwrap = el('div', 'table-wrap'); var ctable = el('table');
      var chead = el('thead'); chead.innerHTML = '<tr><th>Cliente</th><th>Produto</th><th>Plano</th><th>Status</th><th>Valor</th><th>Próxima cobrança / fim</th><th>Situação</th></tr>'; ctable.appendChild(chead);
      var cbody = el('tbody');
      clients.forEach(function (client) {
        (client.subscriptions || []).forEach(function (sub, index) {
          var tr = el('tr');
          var tdName = el('td'); if (index === 0) { tdName.appendChild(el('div', 'cell-main', client.name)); } tr.appendChild(tdName);
          tr.appendChild(el('td', '', sub.productLabel || sub.product));
          tr.appendChild(el('td', '', sub.plan || '—'));
          var tdStatus = el('td'); tdStatus.appendChild(statusPill(sub.status)); tr.appendChild(tdStatus);
          tr.appendChild(el('td', '', money(sub.amountCents, state.billing && state.billing.currency) + (sub.billingCycle === 'annual' ? ' /ano' : sub.billingCycle === 'monthly' ? ' /mês' : '')));
          tr.appendChild(el('td', '', sub.currentPeriodEnd ? fmtDay(sub.currentPeriodEnd) : '—'));
          var tdHealth = el('td'); if (index === 0) tdHealth.appendChild(healthPill(client.health)); tr.appendChild(tdHealth);
          cbody.appendChild(tr);
        });
      });
      ctable.appendChild(cbody); cwrap.appendChild(ctable); clientsPanel.appendChild(cwrap);
    }
    root.appendChild(clientsPanel);
  }

  function renderHealth() {
    var root = $('page-health');
    root.innerHTML = '';
    var realAlerts = state.alerts.filter(function (a) { return a.test !== true; });
    var testAlerts = state.alerts.filter(function (a) { return a.test === true; });
    var red = realAlerts.filter(function (a) { return a.severity === 'red'; }).length;
    var yellow = realAlerts.filter(function (a) { return a.severity === 'yellow'; }).length;
    var kpis = el('div', 'grid kpis');
    addKpi(kpis, 'Alertas críticos', String(red), 'exigem atenção imediata' + (testAlerts.length ? ' · ' + testAlerts.length + ' de teste recolhidos' : ''), red > 0 ? 'acid' : '');
    addKpi(kpis, 'Em atenção', String(yellow), 'acompanhar de perto');
    addKpi(kpis, 'Disco do servidor', state.disk && state.disk.available ? (state.disk.usedPercent.toLocaleString('pt-BR') + '%') : '—', state.disk && state.disk.available ? ((state.disk.freeBytes / 1024 / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB livres') : 'sem leitura');
    addKpi(kpis, 'Última leitura', state.refresh ? fmtAgo(state.refresh.lastSuccessAt) : '—', state.refresh ? ('a cada ' + Math.round((state.refresh.intervalMs || 60000) / 1000) + 's') : 'manual');
    root.appendChild(kpis);

    var panel = el('section', 'panel');
    var ph = el('div', 'panel-head');
    var pt = el('div'); pt.appendChild(el('h2', '', 'Alertas reais')); pt.appendChild(el('p', '', 'Empresa crítica, agente parado, conexão com problema e disco do servidor. Alertas de teste ficam recolhidos abaixo.'));
    ph.appendChild(pt); panel.appendChild(ph);
    renderAlertsList(panel, realAlerts, 0, 'Nenhum alerta real ativo. Tudo operando dentro do esperado.');
    if (testAlerts.length) {
      var testFold = el('details', 'test-fold');
      testFold.appendChild(el('summary', '', 'Alertas de teste (' + testAlerts.length + ') — fora das contagens reais'));
      renderAlertsList(testFold, testAlerts, 0);
      panel.appendChild(testFold);
    }
    root.appendChild(panel);

    var infra = el('section', 'panel');
    var ih = el('div', 'panel-head');
    var it = el('div'); it.appendChild(el('h2', '', 'Status do servidor e da coleta')); it.appendChild(el('p', '', 'Leitura direta do uso de disco e do ciclo de atualização automática.'));
    ih.appendChild(it); infra.appendChild(ih);
    if (state.disk && state.disk.available) {
      infra.appendChild(el('p', 'small', 'Disco: ' + state.disk.usedPercent.toLocaleString('pt-BR') + '% usado · ' + (state.disk.freeBytes / 1024 / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB livres de ' + (state.disk.totalBytes / 1024 / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB · lido em ' + fmtDate(state.disk.checkedAt)));
      var track = el('div', 'disk-bar');
      var fill = el('div', 'disk-fill' + (state.disk.usedPercent >= 92 ? ' red' : state.disk.usedPercent >= 85 ? ' yellow' : ''));
      fill.style.width = Math.min(100, state.disk.usedPercent) + '%';
      track.appendChild(fill); infra.appendChild(track);
    } else infra.appendChild(el('div', 'empty', 'Leitura de disco do servidor indisponível neste ambiente.'));
    if (state.refresh) {
      var refreshBox = el('div', 'kv');
      refreshBox.style.marginTop = '12px';
      refreshBox.appendChild(el('span', '', 'Intervalo: ' + Math.round((state.refresh.intervalMs || 60000) / 1000) + 's'));
      refreshBox.appendChild(el('span', '', 'Última tentativa: ' + fmtDate(state.refresh.lastAttemptAt)));
      refreshBox.appendChild(el('span', '', 'Último sucesso: ' + fmtDate(state.refresh.lastSuccessAt)));
      refreshBox.appendChild(el('span', '', 'Erro: ' + (state.refresh.lastError || 'nenhum')));
      infra.appendChild(refreshBox);
    }
    root.appendChild(infra);
  }

  function renderAudit() {
    var root = $('page-audit');
    root.innerHTML = '';
    var panel = el('section', 'panel');
    var ph = el('div', 'panel-head');
    var pt = el('div'); pt.appendChild(el('h2', '', 'Trilha de auditoria')); pt.appendChild(el('p', '', 'Registro append-only de cada ação de controle: quem, o quê e quando.'));
    ph.appendChild(pt); panel.appendChild(ph);
    if (!state.audit.length) panel.appendChild(el('div', 'empty', 'Nenhuma ação de controle registrada ainda.'));
    else {
      var wrap = el('div', 'table-wrap');
      var table = el('table');
      var thead = el('thead'); thead.innerHTML = '<tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Alvo</th><th>Resumo</th><th>Antes → depois</th><th>Resultado</th></tr>';
      table.appendChild(thead);
      var tbody = el('tbody');
      state.audit.forEach(function (entry) {
        var tr = el('tr');
        tr.appendChild(el('td', '', fmtDate(entry.at)));
        var actorCell = el('td');
        appendActor(actorCell, entry);
        tr.appendChild(actorCell);
        tr.appendChild(el('td', 'mono', entry.action || '—'));
        tr.appendChild(el('td', 'mono', entry.target ? (entry.target.type + ':' + String(entry.target.id).slice(0, 12)) : '—'));
        tr.appendChild(el('td', '', entry.summary || '—'));
        var before = entry.before ? JSON.stringify(entry.before) : '—';
        var after = entry.after ? JSON.stringify(entry.after) : '—';
        tr.appendChild(el('td', 'mono small', before + ' → ' + after));
        var tdB = el('td');
        tdB.appendChild(el('span', 'badge ' + (entry.result === 'ok' ? 'green' : 'red'), entry.result === 'ok' ? 'ok' : (entry.error || 'erro')));
        tr.appendChild(tdB);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody); wrap.appendChild(table); panel.appendChild(wrap);
    }
    root.appendChild(panel);
  }

  function openModal(title, body, confirmLabel, danger, onConfirm) {
    $('modal-title').textContent = title;
    var bodyNode = $('modal-body');
    bodyNode.innerHTML = '';
    bodyNode.appendChild(body);
    var confirm = $('modal-confirm');
    confirm.textContent = confirmLabel || 'Confirmar';
    confirm.className = 'btn ' + (danger ? 'danger' : 'acid');
    var cancel = $('modal-cancel');
    cancel.textContent = 'Cancelar';
    $('modal').hidden = false;
    confirm.onclick = async function () {
      confirm.disabled = true;
      try { await onConfirm(); $('modal').hidden = true; }
      finally { confirm.disabled = false; }
    };
    cancel.onclick = function () { $('modal').hidden = true; };
  }

  function modalField(labelText, control) {
    var wrap = el('label', 'field');
    wrap.appendChild(el('span', '', labelText));
    wrap.appendChild(control);
    return wrap;
  }

  async function postAction(path, payload, successMessage) {
    state.busy = true;
    try {
      await apiFetch(path, { method: 'POST', body: payload });
      toast(successMessage, 'ok');
      await loadData(true);
      renderCurrent();
    } catch (error) {
      toast(error && error.message ? error.message : 'Falha na ação.', 'error');
      await loadData(true);
    } finally {
      state.busy = false;
    }
  }

  function confirmCompanyStatus(company, status) {
    var body = el('div', '');
    body.appendChild(el('p', '', (status === 'paused' ? 'Pausar' : 'Liberar') + ' a empresa "' + company.name + '"? A ação é registrada na auditoria com seu e-mail e horário.'));
    if (status === 'paused') body.appendChild(el('p', 'small', 'Empresas pausadas saem de operação até serem liberadas novamente.'));
    openModal(status === 'paused' ? 'Pausar empresa' : 'Liberar empresa', body, status === 'paused' ? 'Pausar empresa' : 'Liberar empresa', status === 'paused', function () {
      return postAction('internal/v1/platform/actions/company-status', { companyId: company.id, status: status }, status === 'paused' ? 'Empresa pausada e auditada.' : 'Empresa liberada e auditada.');
    });
  }

  function changeModel(company, agent) {
    var body = el('div', '');
    body.appendChild(el('p', '', 'Escolha o novo modelo para ' + agent.name + '. A chave em custódia é preservada; a troca entra na auditoria.'));
    var select = el('select');
    var current = agent.model ? agent.model.providerId + '/' + agent.model.modelId : '';
    var found = false;
    state.allowedModels.forEach(function (m) {
      var key = m.providerId + '/' + m.modelId;
      var option = el('option', '', m.providerId + ' / ' + m.modelId);
      option.value = key;
      if (key === current) { option.selected = true; found = true; }
      select.appendChild(option);
    });
    if (!found && state.allowedModels.length) select.selectedIndex = 0;
    body.appendChild(modalField('Modelo aprovado', select));
    openModal('Trocar modelo de ' + agent.name, body, 'Salvar modelo', false, function () {
      var parts = select.value.split('/');
      return postAction('internal/v1/platform/actions/agent-model', { agentId: agent.id, providerId: parts[0], modelId: parts.slice(1).join('/') }, 'Modelo atualizado e auditado.');
    });
  }

  function toggleCompanyPlugin(company, app) {
    var conn = findCompanyConnector(company, app);
    if (!conn) {
      toast('Plugin sem conexão nesta empresa. Gere o checkout de teste primeiro.', 'error');
      return;
    }
    var next = !conn.enabled;
    var body = el('div', '');
    body.appendChild(el('p', '', (next ? 'Ativar' : 'Desativar') + ' o plugin "' + app.name + '" em ' + company.name + '? A ação registra quem, o quê e quando na auditoria.'));
    body.appendChild(el('p', 'small', next ? 'As 4 escritas de CRM continuam em Ask first (aprovação no Paperclip). Nenhuma escrita financeira ou envio de mensagens é habilitado.' : 'O plugin fica desligado para todos os agentes desta empresa; as 4 escritas de CRM continuam em Ask first ao reativar.'));
    openModal(next ? 'Ativar plugin' : 'Desativar plugin', body, next ? 'Ativar plugin' : 'Desativar plugin', !next, function () {
      return postAction('internal/v1/platform/actions/company-plugin', { companyId: company.id, pluginSlug: app.slug, enabled: next }, next ? 'Plugin ativado e auditado.' : 'Plugin desativado e auditado.');
    });
  }

  function toggleConnector(company, connector) {
    var next = !connector.enabled;
    var body = el('div', '');
    body.appendChild(el('p', '', (next ? 'Ligar' : 'Desligar') + ' a conexão "' + connector.name + '" em ' + company.name + '? A ação fica registrada na auditoria com quem, o quê e quando.'));
    if (next) body.appendChild(el('p', 'small', 'Ao ligar, o Escritório confere no Paperclip se o método está no pacote curado e se toda escrita está em Ask first (e ferramenta destrutiva bloqueada). Sem essa guarda, a ação falha fechada e nada é alterado.'));
    openModal(next ? 'Ligar conexão' : 'Desligar conexão', body, next ? 'Ligar conexão' : 'Desligar conexão', !next, function () {
      return postAction('internal/v1/platform/actions/connector-enabled', { companyId: company.id, connectionId: connector.id, enabled: next }, next ? 'Conexão ligada e auditada.' : 'Conexão desligada e auditada.');
    });
  }

  function rejectPending(company, approval) {
    var body = el('div', '');
    body.appendChild(el('p', '', 'Recusar a escrita pendente "' + (approval.title || approval.type || 'aprovação') + '" em ' + company.name + '? Nada será gravado nem executado; a decisão fica auditada.'));
    var note = el('textarea');
    note.rows = 3; note.placeholder = 'Nota de decisão (opcional)'; note.maxLength = 4000;
    body.appendChild(modalField('Nota de decisão', note));
    openModal('Recusar escrita pendente', body, 'Recusar escrita', false, function () {
      return postAction('internal/v1/platform/actions/approval-reject', {
        approvalId: approval.id,
        companyId: company.id,
        decisionNote: note.value.trim() || null
      }, 'Escrita recusada e auditada.');
    });
  }

  function approvePending(company, approval) {
    var body = el('div', '');
    body.appendChild(el('p', '', 'Aprovar a escrita pendente "' + (approval.title || approval.type || 'aprovação') + '" em ' + company.name + '?'));
    var note = el('textarea');
    note.rows = 3; note.placeholder = 'Nota de decisão (opcional)'; note.maxLength = 4000;
    body.appendChild(modalField('Nota de decisão', note));
    var checkbox = null;
    if (approval.financial) {
      var check = el('label', 'check');
      checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      check.appendChild(checkbox);
      check.appendChild(el('span', '', 'Confirmo como Aranha que esta é uma escrita financeira supervisionada e autorizo a aprovação.'));
      body.appendChild(check);
    }
    openModal(approval.financial ? 'Aprovar escrita financeira' : 'Aprovar escrita pendente', body, approval.financial ? 'Aprovar como Aranha' : 'Aprovar escrita', approval.financial, function () {
      if (approval.financial && !checkbox.checked) {
        toast('Marque a confirmação do Aranha para escrita financeira.', 'error');
        return Promise.reject(new Error('confirmation-required'));
      }
      return postAction('internal/v1/platform/actions/approval-approve', {
        approvalId: approval.id,
        companyId: company.id,
        decisionNote: note.value.trim() || null,
        aranhaConfirmed: approval.financial ? true : false
      }, approval.financial ? 'Escrita financeira aprovada como Aranha e auditada.' : 'Escrita aprovada e auditada.');
    });
    $('modal-confirm').onclick = async function () {
      if (approval.financial && !checkbox.checked) {
        toast('Marque a confirmação do Aranha para escrita financeira.', 'error');
        return;
      }
      var btn = $('modal-confirm');
      btn.disabled = true;
      try {
        await postAction('internal/v1/platform/actions/approval-approve', {
          approvalId: approval.id,
          companyId: company.id,
          decisionNote: note.value.trim() || null,
          aranhaConfirmed: approval.financial ? true : false
        }, approval.financial ? 'Escrita financeira aprovada como Aranha e auditada.' : 'Escrita aprovada e auditada.');
        $('modal').hidden = true;
      } finally { btn.disabled = false; }
    };
  }

  async function login(event) {
    if (event) event.preventDefault();
    setMessage('Autenticando...', '');
    var email = $('email').value.trim();
    var password = $('password').value;
    if (!email || !password) { setMessage('Informe e-mail e senha do administrador.', 'error'); return; }
    $('login').disabled = true;
    try {
      var response = await fetch(apiUrl('internal/v1/platform/auth/login'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email, password: password }),
        cache: 'no-store'
      });
      var body = await response.json().catch(function () { return {}; });
      if (!response.ok) {
        if (response.status === 401) throw new Error('E-mail ou senha inválidos.');
        if (response.status === 403) throw new Error('Esta conta não está autorizada como administrador da Wandora.');
        if (response.status === 503) throw new Error('Autenticação indisponível agora. Tente novamente.');
        throw new Error('Falha no login: ' + (body.error || ('HTTP ' + response.status)));
      }
      if (!body.accessToken) throw new Error('Resposta de login inválida.');
      state.accessToken = body.accessToken;
      state.operatorEmail = body.email || email;
      $('password').value = '';
      $('login-view').hidden = true;
      $('app').hidden = false;
      setMessage('Administrador conectado. Sessão em memória.', '');
      await loadData();
      showPage('overview');
    } catch (error) {
      clearSession();
      setMessage(error && error.message ? error.message : 'Falha no login.', 'error');
    } finally {
      $('login').disabled = false;
    }
  }

  async function manualRefresh() {
    if (!state.accessToken) return;
    $('refresh-btn').disabled = true;
    try {
      if (state.refresh) await apiFetch('internal/v1/platform/refresh', { method: 'POST', body: {} });
      await loadData(true);
      toast('Dados atualizados.', 'ok');
      renderCurrent();
    } catch (error) {
      toast(error && error.message ? error.message : 'Falha ao atualizar.', 'error');
    } finally { $('refresh-btn').disabled = false; }
  }

  $('login-form').addEventListener('submit', login);
  $('logout').addEventListener('click', function () {
    clearSession();
    setMessage('Sessão encerrada.', '');
  });
  $('refresh-btn').addEventListener('click', manualRefresh);
  var navItems = document.querySelectorAll('.nav-item');
  for (var n = 0; n < navItems.length; n++) {
    navItems[n].addEventListener('click', function (event) {
      var page = event.currentTarget.getAttribute('data-page');
      showPage(page);
    });
  }
  $('modal-cancel').addEventListener('click', function () { $('modal').hidden = true; });
  $('modal').addEventListener('click', function (event) { if (event.target === $('modal')) $('modal').hidden = true; });
  state.pollTimer = setInterval(function () {
    if (state.accessToken && !state.busy && $('modal').hidden && document.visibilityState === 'visible') loadData(true);
  }, 60000);
})();
</script>
</body>
</html>`;

export function createPlatformAdminServer(config, options = {}) {
  const verifier = config.auth
    ? new PlatformOperatorVerifier({ ...config.auth, ...(options.now ? { now: options.now } : {}) })
    : undefined;
  const cfAccessVerifier = config.auth && config.cloudflareAccess
    ? new CloudflareAccessVerifier({
      ...config.cloudflareAccess,
      fetchImpl: config.cloudflareAccess.fetchImpl ?? options.fetchImpl ?? fetch,
      ...(options.now ? { now: options.now } : {}),
    })
    : undefined;
  const refresher = createOfficeRefresher(config, {
    fetchImpl: options.fetchImpl ?? fetch,
    now: options.now ?? (() => new Date()),
    logger: options.logger ?? console,
  });
  if (options.stateOverrides && typeof options.stateOverrides === 'object') {
    if (options.stateOverrides.disk !== undefined) refresher.state.disk = options.stateOverrides.disk;
    if (options.stateOverrides.billing !== undefined) refresher.state.billing = options.stateOverrides.billing;
    if (options.stateOverrides.alerts !== undefined) refresher.state.alerts = options.stateOverrides.alerts;
    if (options.stateOverrides.refresh) Object.assign(refresher.state.refresh, options.stateOverrides.refresh);
  }
  const auditFile = config.dataDir ? join(config.dataDir, 'audit.jsonl') : null;
  const auditNow = () => {
    const value = options.now ? options.now() : new Date();
    return value instanceof Date ? value : new Date(value);
  };

  async function appendServiceAudit(service, { action, target, summary, result = 'ok', error = null }) {
    if (!auditFile) throw Object.assign(new Error('audit-unavailable'), { code: 'audit-unavailable' });
    const entry = buildServiceAuditEntry({
      service: service?.service ?? 'atlas-service-token',
      action, target, summary, result, error, now: auditNow,
    });
    await appendAudit(auditFile, entry);
    return entry;
  }

  async function denyServiceWrite(request, response, url, servicePrincipal) {
    try {
      await appendServiceAudit(servicePrincipal, {
        action: 'service-token.write.denied',
        target: { type: 'platform-admin-route', method: request.method, path: url.pathname },
        summary: 'Escrita recusada: service token do Atlas é somente leitura',
        result: 'denied',
        error: 'service-token-read-only',
      });
    } catch { /* fail-closed: a escrita continua negada mesmo sem auditoria */ }
    json(response, 403, { error: 'service-token-read-only' });
  }
  const actionService = config.paperclip && config.dataDir
    ? createActionService({
      apiBase: config.paperclip.apiBase,
      getToken: () => readOperatorToken(config.paperclip.authFile, config.paperclip.apiBase),
      auditFile,
      stripe: config.stripe ?? null,
      dataDir: config.dataDir ?? null,
      elus360ActivationStateFile: config.elus360ActivationStateFile ?? null,
      elusBridgeToken: config.elusBridgeToken ?? null,
      fetchImpl: options.fetchImpl ?? fetch,
      now: options.now ?? (() => new Date()),
    })
    : null;

  function readBoundedJson(request, limit = 8192) {
    return new Promise((resolve, reject) => {
      let size = 0;
      let tooLarge = false;
      const chunks = [];
      request.on('data', (chunk) => {
        size += chunk.length;
        if (size > limit) {
          tooLarge = true;
          chunks.length = 0;
          return;
        }
        chunks.push(chunk);
      });
      request.on('end', () => {
        if (tooLarge) {
          reject(Object.assign(new Error('payload-too-large'), { code: 'payload-too-large' }));
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(Object.assign(new Error('invalid-json'), { code: 'invalid-json' }));
        }
      });
      request.on('error', () => reject(Object.assign(new Error('request-error'), { code: 'request-error' })));
    });
  }

  async function readJsonBody(request, response) {
    const contentType = request.headers['content-type'] ?? '';
    if (!/^application\/json\b/i.test(contentType)) {
      json(response, 400, { error: 'invalid-request' });
      return null;
    }
    try {
      const body = await readBoundedJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        json(response, 400, { error: 'invalid-request' });
        return null;
      }
      return body;
    } catch (error) {
      json(response, error.code === 'payload-too-large' ? 413 : 400, { error: error.code === 'payload-too-large' ? 'payload-too-large' : 'invalid-request' });
      return null;
    }
  }

  async function login(request, response) {
    const contentType = request.headers['content-type'] ?? '';
    if (!/^application\/json\b/i.test(contentType)) {
      json(response, 400, { error: 'invalid-request' });
      return;
    }
    let body;
    try {
      body = await readBoundedJson(request);
    } catch (error) {
      json(response, error.code === 'payload-too-large' ? 413 : 400, { error: error.code === 'payload-too-large' ? 'payload-too-large' : 'invalid-request' });
      return;
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || typeof body.email !== 'string' || typeof body.password !== 'string') {
      json(response, 400, { error: 'invalid-request' });
      return;
    }
    const email = body.email.trim();
    if (email.length < 3 || email.length > 320 || !email.includes('@') || body.password.length < 1 || body.password.length > 1024) {
      json(response, 400, { error: 'invalid-request' });
      return;
    }
    if (!config.auth?.tokenUrl || !config.auth?.publishableKey) {
      json(response, 503, { error: 'authentication-unavailable' });
      return;
    }
    let upstream;
    try {
      upstream = await (config.auth.fetchImpl ?? fetch)(config.auth.tokenUrl, {
        method: 'POST',
        headers: {
          apikey: config.auth.publishableKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ email, password: body.password }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      json(response, 503, { error: 'authentication-unavailable' });
      return;
    }
    if (!upstream.ok) {
      if ([400, 401, 422].includes(upstream.status)) json(response, 401, { error: 'invalid-credentials' });
      else json(response, 503, { error: 'authentication-unavailable' });
      return;
    }
    let payload;
    try {
      payload = await upstream.json();
    } catch {
      json(response, 503, { error: 'authentication-unavailable' });
      return;
    }
    const accessToken = typeof payload?.access_token === 'string' ? payload.access_token : null;
    if (!accessToken || accessToken.length > 8192) {
      json(response, 503, { error: 'authentication-unavailable' });
      return;
    }
    try {
      await verifier.verify(`Bearer ${accessToken}`);
    } catch (error) {
      if (error instanceof PlatformAuthError) {
        if (error.code === 'forbidden') json(response, 403, { error: 'forbidden' });
        else if (error.code === 'jwks-unavailable') json(response, 503, { error: 'authentication-unavailable' });
        else json(response, 401, { error: 'unauthorized' });
        return;
      }
      json(response, 500, { error: 'internal-error' });
      return;
    }
    const expiresIn = Number.isFinite(payload.expires_in) && payload.expires_in > 0 ? payload.expires_in : 3600;
    const expiresAt = Number.isInteger(payload.expires_at) && payload.expires_at > 0 ? payload.expires_at * 1000 : Date.now() + expiresIn * 1000;
    const upstreamEmail = typeof payload.user?.email === 'string' ? payload.user.email.trim().slice(0, 320) : '';
    json(response, 200, { accessToken, expiresAt, email: upstreamEmail || email });
  }

  async function authorize(request, response, servicePrincipal, audit) {
    if (servicePrincipal) {
      if (request.method !== 'GET') {
        await denyServiceWrite(request, response, new URL(request.url ?? '/', 'http://platform-admin.internal'), servicePrincipal);
        return null;
      }
      try {
        await appendServiceAudit(servicePrincipal, {
          action: audit.action,
          target: { type: 'platform-admin-route', method: request.method, path: audit.path },
          summary: 'Leitura do Escritório autenticada por service token',
          result: 'ok',
        });
      } catch {
        json(response, 503, { error: 'audit-unavailable' });
        return null;
      }
      return servicePrincipal;
    }
    try {
      return await verifier.verify(request.headers.authorization);
    } catch (error) {
      if (error instanceof PlatformAuthError) {
        if (error.code === 'jwks-unavailable') json(response, 503, { error: 'authentication-unavailable' });
        else if (error.code === 'forbidden') json(response, 403, { error: 'forbidden' });
        else json(response, 401, { error: 'unauthorized' });
        return null;
      }
      json(response, 500, { error: 'internal-error' });
      return null;
    }
  }

  const resolveSnapshotPath = async () => {
    if (config.dataDir) {
      try {
        await loadOfficeSnapshot(refresher.snapshotPath);
        return refresher.snapshotPath;
      } catch {
        /* fall through to static snapshot while the first live refresh is pending */
      }
    }
    return config.clientsFile;
  };

  async function serveSnapshot(response, loader, SourceError) {
    try {
      const filePath = await resolveSnapshotPath();
      json(response, 200, await loader(filePath));
    } catch (error) {
      if (error instanceof SourceError) {
        const status = error.code.endsWith('-invalid') ? 500 : 503;
        json(response, status, { error: error.code });
        return;
      }
      json(response, 500, { error: 'internal-error' });
    }
  }

  async function serveOffice(response) {
    try {
      const filePath = await resolveSnapshotPath();
      const data = await loadOfficeSnapshot(filePath);
      const disk = refresher.state.disk;
      const billing = refresher.state.billing;
      const alerts = refresher.state.refresh.lastSuccessAt
        ? refresher.state.alerts
        : computeAlerts(data, { disk, billing });
      let packageAssignments = {};
      try {
        packageAssignments = await readPackageAssignments(config.dataDir);
      } catch {
        packageAssignments = {};
      }
      const nicheCapacities = Object.fromEntries(data.companies.map((company) => [
        company.id,
        evaluateCompanyNichePackages({ company, packageAssignments }),
      ]));
      const auditSource = await readAuditStrict(auditFile, 500);
      const companies = data.companies.map((company) => {
        const companyConsole = buildCompanyConsole(company, { nicheCapacities: nicheCapacities[company.id] });
        const companyChecklist = buildCompanyChecklist(company);
        const companyAuditHistory = buildCompanyAuditHistory({ company, auditSource });
        return {
          ...company,
          companyConsole,
          companyChecklist,
          companyAuditHistory,
          companySummary: buildCompanySummary({
            checklist: companyChecklist,
            auditHistory: companyAuditHistory,
            usage: companyConsole.usage,
          }),
        };
      });
      json(response, 200, {
        ...data,
        companies,
        plugins: data.plugins ?? [],
        packages: PACKAGES,
        catalogReference: CATALOG_REFERENCE,
        aranhaDecisionLabels: ARANHA_DECISION_LABELS,
        nichePackages: NICHE_PACKAGES,
        nicheCatalogReference: NICHE_CATALOG_REFERENCE,
        officeSkills: OFFICE_SKILLS.map((skill) => ({
          slug: skill.slug,
          name: skill.name,
          resultLabel: skill.resultLabel,
          description: skill.description,
          guardrails: skill.guardrails,
          clientVisible: skill.clientVisible,
          origin: { path: skill.origin.path, license: skill.origin.license },
        })),
        officeSkillsCatalogReference: SKILL_CATALOG_REFERENCE,
        nicheCapacities,
        packageAssignments,
        billing,
        disk: disk ?? null,
        alerts,
        refresh: refresher.state.refresh,
        actionsEnabled: Boolean(actionService),
        allowedModels: ALLOWED_MODELS,
        stripeCheckoutEnabled: Boolean(config.stripe?.secretKey && config.stripe?.elus360PriceId),
      });
    } catch (error) {
      if (error instanceof OfficeSourceError) {
        const status = error.code.endsWith('-invalid') ? 500 : 503;
        json(response, status, { error: error.code });
        return;
      }
      json(response, 500, { error: 'internal-error' });
    }
  }

  async function handleAction(request, response, actor, actionName) {
    if (!actionService) {
      json(response, 503, { error: 'actions-unavailable' });
      return;
    }
    const body = await readJsonBody(request, response);
    if (!body) return;
    try {
      let outcome;
      if (actionName === 'company-status') {
        outcome = await actionService.setCompanyStatus({ actor, companyId: body.companyId, status: body.status });
      } else if (actionName === 'agent-model') {
        outcome = await actionService.setAgentModel({ actor, agentId: body.agentId, providerId: body.providerId, modelId: body.modelId });
      } else if (actionName === 'connector-enabled') {
        outcome = await actionService.setConnectorEnabled({ actor, companyId: body.companyId, connectionId: body.connectionId, enabled: body.enabled });
      } else if (actionName === 'approval-approve') {
        outcome = await actionService.approveApproval({
          actor,
          approvalId: body.approvalId,
          companyId: typeof body.companyId === 'string' ? body.companyId : null,
          decisionNote: body.decisionNote ?? null,
          aranhaConfirmed: body.aranhaConfirmed === true,
        });
      } else if (actionName === 'approval-reject') {
        outcome = await actionService.rejectApproval({
          actor,
          approvalId: body.approvalId,
          companyId: typeof body.companyId === 'string' ? body.companyId : null,
          decisionNote: body.decisionNote ?? null,
        });
      } else if (actionName === 'elus360-checkout') {
        outcome = await actionService.createElus360Checkout({
          actor,
          companyId: body.companyId,
          customerEmail: typeof body.customerEmail === 'string' && body.customerEmail.trim() ? body.customerEmail : null,
          companyProfile: body.companyProfile && typeof body.companyProfile === 'object' && !Array.isArray(body.companyProfile)
            ? body.companyProfile
            : null,
        });
      } else if (actionName === 'elus360-payment-link') {
        outcome = await actionService.createElus360PaymentLink({
          actor,
          companyId: body.companyId,
          customerEmail: typeof body.customerEmail === 'string' && body.customerEmail.trim() ? body.customerEmail : null,
          companyProfile: body.companyProfile && typeof body.companyProfile === 'object' && !Array.isArray(body.companyProfile)
            ? body.companyProfile
            : null,
        });
      } else if (actionName === 'company-package') {
        outcome = await actionService.setCompanyPackage({ actor, companyId: body.companyId, segment: body.segment });
      } else if (actionName === 'company-plugin') {
        outcome = await actionService.setCompanyPlugin({ actor, companyId: body.companyId, pluginSlug: body.pluginSlug, enabled: body.enabled });
      } else {
        json(response, 404, { error: 'not-found' });
        return;
      }
      let refreshed = false;
      if (config.paperclip && config.dataDir && options.refreshAfterAction !== false) {
        const result = await refresher.refresh();
        refreshed = result.ok === true;
      }
      json(response, 200, { ok: true, result: outcome.result, audit: outcome.audit, refreshed });
    } catch (error) {
      if (error instanceof ActionError) {
        json(response, error.status, { error: error.code, message: error.message });
        return;
      }
      json(response, 500, { error: 'internal-error' });
    }
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://platform-admin.internal');
    let servicePrincipal = null;
    if (cfAccessVerifier) {
      const assertion = request.headers['cf-access-jwt-assertion'];
      if (typeof assertion === 'string' && assertion) {
        let verifyAssertion = true;
        const parts = assertion.split('.');
        if (parts.length === 3) {
          try {
            const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
            // Token humano do Access tem sub não vazio; só o service token tem sub vazio.
            // O payload sem verificação só decide se valida; nunca vira identidade.
            if (payload && typeof payload === 'object' && typeof payload.sub === 'string' && payload.sub.length > 0) {
              verifyAssertion = false;
            }
          } catch { verifyAssertion = true; }
        }
        if (verifyAssertion) {
          try {
            const identity = await cfAccessVerifier.verify(assertion);
            if (identity.kind === 'service') servicePrincipal = identity;
          } catch (error) {
            if (error instanceof PlatformAuthError) {
              if (error.code === 'jwks-unavailable') json(response, 503, { error: 'authentication-unavailable' });
              else if (error.code === 'forbidden') json(response, 403, { error: 'forbidden' });
              else json(response, 401, { error: 'unauthorized' });
              return;
            }
            json(response, 500, { error: 'internal-error' });
            return;
          }
        }
      }
    }

    if (servicePrincipal && request.method !== 'GET') {
      await denyServiceWrite(request, response, url, servicePrincipal);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/healthz') {
      json(response, 200, { status: 'healthy' });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/readyz') {
      json(response, config.auth ? 200 : 503, { status: config.auth ? 'ready' : 'standby' });
      return;
    }

    if (url.pathname.startsWith('/assets/brands/')) {
      if (request.method !== 'GET') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      let fileName;
      try { fileName = decodeURIComponent(url.pathname.slice('/assets/brands/'.length)); } catch { fileName = ''; }
      if (!BRAND_ICON_FILES.has(fileName)) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      let body;
      try {
        body = await readFile(join(BRANDS_DIR, fileName));
      } catch {
        json(response, 404, { error: 'not-found' });
        return;
      }
      response.writeHead(200, {
        'content-type': 'image/svg+xml; charset=utf-8',
        'content-length': body.length,
        'cache-control': 'public, max-age=3600',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      });
      response.end(body);
      return;
    }

    if (url.pathname === '/' || url.pathname === '/admin') {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'GET') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      html(response, 200, ADMIN_PAGE);
      return;
    }

    if (url.pathname === '/internal/v1/platform/auth/login') {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'POST') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      await login(request, response);
      return;
    }

    if (url.pathname === '/internal/v1/platform/session') {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'GET') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      const principal = await authorize(request, response, servicePrincipal, { action: 'service-token.session.read', path: url.pathname });
      if (!principal) return;
      json(response, 200, { platformOperator: true, ...(principal.serviceToken ? { readOnly: true } : {}) });
      return;
    }

    if (url.pathname === '/internal/v1/platform/clients') {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'GET') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      if (!(await authorize(request, response, servicePrincipal, { action: 'service-token.clients.read', path: url.pathname }))) return;
      await serveSnapshot(response, loadClientsSnapshot, ClientsSourceError);
      return;
    }

    if (url.pathname === '/internal/v1/platform/office') {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'GET') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      if (!(await authorize(request, response, servicePrincipal, { action: 'service-token.office.read', path: url.pathname }))) return;
      await serveOffice(response);
      return;
    }

    if (url.pathname === '/internal/v1/platform/audit') {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'GET') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      if (!(await authorize(request, response, servicePrincipal, { action: 'service-token.audit.read', path: url.pathname }))) return;
      const limit = Number(url.searchParams.get('limit') ?? 200);
      json(response, 200, { entries: await readAudit(auditFile, limit) });
      return;
    }

    if (url.pathname === '/internal/v1/platform/refresh') {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'POST') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      if (!(await authorize(request, response, servicePrincipal, { action: 'service-token.write.denied', path: url.pathname }))) return;
      if (!config.paperclip || !config.dataDir) {
        json(response, 503, { error: 'refresh-unavailable' });
        return;
      }
      const result = await refresher.refresh();
      json(response, result.ok ? 200 : 502, result);
      return;
    }

    if (url.pathname === '/internal/v1/platform/intake/elus360-hire') {
      if (!verifier || !config.hireIntake?.token || !actionService) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'POST') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      if (!verifyHireIntakeToken(request.headers.authorization, config.hireIntake.token)) {
        json(response, 401, { error: 'unauthorized' });
        return;
      }
      const body = await readJsonBody(request, response);
      if (!body) return;
      const headerKey = typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'].trim() : '';
      const bodyKey = typeof body.requestKey === 'string' ? body.requestKey.trim() : '';
      if (headerKey && bodyKey && headerKey !== bodyKey) {
        json(response, 400, { error: 'invalid-request' });
        return;
      }
      const requestKey = headerKey || bodyKey;
      try {
        const outcome = await actionService.createElus360Hire({
          actor: HIRE_INTAKE_ACTOR,
          requestKey,
          name: body.name,
          companyName: body.companyName,
          email: body.email,
          website: typeof body.website === 'string' ? body.website : '',
          companyProfile: body.companyProfile && typeof body.companyProfile === 'object' && !Array.isArray(body.companyProfile)
            ? body.companyProfile
            : null,
        });
        json(response, 200, { ok: true, result: outcome.result, replayed: outcome.replayed === true });
      } catch (error) {
        if (error instanceof ActionError) {
          json(response, error.status, { error: error.code, message: error.message });
          return;
        }
        json(response, 500, { error: 'internal-error' });
      }
      return;
    }

    if (url.pathname.startsWith('/internal/v1/platform/actions/')) {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'POST') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      const actor = await authorize(request, response, servicePrincipal, { action: 'service-token.write.denied', path: url.pathname });
      if (!actor) return;
      const actionName = url.pathname.slice('/internal/v1/platform/actions/'.length);
      if (!['company-status', 'agent-model', 'connector-enabled', 'approval-approve', 'approval-reject', 'elus360-checkout', 'elus360-payment-link', 'company-package', 'company-plugin'].includes(actionName)) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      await handleAction(request, response, actor, actionName);
      return;
    }

    json(response, 404, { error: 'not-found' });
  });

  server.on('close', () => refresher.stop());
  if (config.paperclip && config.dataDir && options.refreshEnabled !== false) refresher.start();
  return server;
}
