import { createServer } from 'node:http';
import { PlatformAuthError, PlatformOperatorVerifier } from './auth.mjs';
import { ClientsSourceError, loadClientsSnapshot } from './clients.mjs';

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
  });
  response.end(body);
};

const ADMIN_PAGE = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wandora · Admin de clientes</title>
<style>
  :root { color-scheme: light; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; background: #f6f3e9; color: #121212; }
  main { max-width: 1080px; margin: 0 auto; padding: 32px 20px 64px; }
  h1 { margin: 0 0 4px; font-size: 1.7rem; }
  .sub { color: #666; margin: 0 0 22px; font-size: .95rem; }
  .panel { background: #fff; border: 1px solid #d9d4c6; border-radius: 12px; padding: 18px; margin-bottom: 18px; }
  .auth { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  input[type=password] { flex: 1 1 320px; padding: 10px 12px; border: 1px solid #bdb7a6; border-radius: 8px; font: inherit; }
  button { padding: 10px 14px; border: 0; border-radius: 8px; background: #121212; color: #fff; font-weight: 700; cursor: pointer; }
  button.secondary { background: transparent; color: #121212; border: 1px solid #bdb7a6; }
  button:disabled { opacity: .45; cursor: default; }
  .filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 14px; }
  table { width: 100%; border-collapse: collapse; font-size: .93rem; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #ece8dc; vertical-align: top; }
  th { font-size: .72rem; letter-spacing: .08em; text-transform: uppercase; color: #666; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: 0; }
  .green { background: #1f9d55; } .yellow { background: #e0a100; } .red { background: #d8342f; }
  .muted { color: #777; } .error { color: #b42318; white-space: pre-wrap; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-bottom: 18px; }
  .card { background: #fff; border: 1px solid #d9d4c6; border-radius: 10px; padding: 12px 14px; }
  .card b { display: block; font-size: 1.5rem; margin-top: 4px; }
  .small { font-size: .8rem; color: #666; }
</style>
</head>
<body>
<main>
  <h1>Wandora · Admin de clientes</h1>
  <p class="sub">Somente leitura · Funcionário Digital e ELUS360 · assinaturas e saúde</p>
  <section class="panel autenticacao">
    <div class="auth">
      <input id="token" type="password" autocomplete="off" placeholder="Token de operador (Supabase JWT)" aria-label="Token de operador">
      <button id="load" type="button">Carregar</button>
      <button id="clear" type="button" class="secondary">Limpar token</button>
    </div>
    <p id="message" class="small muted">O token fica apenas na memória desta aba. Nenhuma ação de escrita existe nesta tela.</p>
  </section>
  <section id="content" hidden>
    <div class="cards" id="summary"></div>
    <div class="filters" id="filters"></div>
    <div class="panel" style="overflow-x:auto">
      <table>
        <thead><tr><th>Cliente</th><th>Produto</th><th>Assinatura</th><th>Status</th><th>Próxima cobrança / fim</th><th>Saúde</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>
    <p id="generated" class="small muted"></p>
  </section>
</main>
<script>
(() => {
  const $ = (id) => document.getElementById(id);
  const labels = { green: 'Saudável', yellow: 'Atenção', red: 'Crítico', active: 'Ativa', trialing: 'Em teste', past_due: 'Em atraso', unpaid: 'Não paga', canceled: 'Cancelada', incomplete: 'Incompleta', incomplete_expired: 'Incompleta expirada', paused: 'Pausada' };
  const money = (cents) => cents === null || cents === undefined ? '—' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  let data = null;
  let filter = 'all';

  function render() {
    if (!data) return;
    $('summary').innerHTML = [
      ['Clientes', data.summary.clients],
      ['Funcionário Digital', data.summary.subscriptionsByProduct['funcionario-digital']],
      ['ELUS360', data.summary.subscriptionsByProduct.elus360],
      ['Saudável', data.summary.health.green],
      ['Atenção', data.summary.health.yellow],
      ['Crítico', data.summary.health.red],
    ].map(([label, value]) => '<div class="card"><span class="small">' + label + '</span><b>' + Number(value) + '</b></div>').join('');

    const products = [{ key: 'all', label: 'Todos' }, ...data.products];
    $('filters').innerHTML = '';
    for (const product of products) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = product.label;
      button.setAttribute('aria-pressed', String(filter === product.key));
      button.style.outline = filter === product.key ? '2px solid #121212' : '';
      button.onclick = () => { filter = product.key; render(); };
      $('filters').appendChild(button);
    }

    const rows = $('rows');
    rows.innerHTML = '';
    const visible = data.clients.filter((client) => filter === 'all' || client.subscriptions.some((sub) => sub.product === filter));
    if (!visible.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6; td.className = 'muted'; td.textContent = 'Nenhum cliente para este filtro.';
      tr.appendChild(td); rows.appendChild(tr);
    }
    for (const client of visible) {
      const subs = client.subscriptions.filter((sub) => filter === 'all' || sub.product === filter);
      if (!subs.length) continue;
      subs.forEach((sub, index) => {
        const tr = document.createElement('tr');
        const cells = [
          index === 0 ? client.name : '',
          sub.productLabel,
          [sub.plan, sub.billingCycle === 'annual' ? 'Anual' : sub.billingCycle === 'monthly' ? 'Mensal' : null, money(sub.amountCents)].filter(Boolean).join(' · ') || '—',
          labels[sub.status] || sub.status,
          sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString('pt-BR') : '—',
        ];
        for (const value of cells) { const td = document.createElement('td'); td.textContent = value; tr.appendChild(td); }
        const health = document.createElement('td');
        if (index === 0) {
          const dot = document.createElement('span'); dot.className = 'dot ' + client.health.status; health.appendChild(dot);
          health.appendChild(document.createTextNode(client.health.label));
        }
        tr.appendChild(health);
        rows.appendChild(tr);
      });
    }
    $('generated').textContent = 'Snapshot gerado em ' + new Date(data.generatedAt).toLocaleString('pt-BR') + ' · somente leitura';
  }

  async function load() {
    const token = $('token').value.trim();
    const message = $('message');
    if (!token) { message.className = 'small error'; message.textContent = 'Informe o token de operador.'; return; }
    message.className = 'small muted'; message.textContent = 'Carregando...';
    try {
      const response = await fetch('/internal/v1/platform/clients', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || ('HTTP ' + response.status));
      data = body;
      $('content').hidden = false;
      $('message').textContent = 'Dados carregados em modo somente leitura.';
      render();
    } catch (error) {
      $('content').hidden = true;
      message.className = 'small error';
      message.textContent = 'Falha ao carregar: ' + (error && error.message ? error.message : 'erro desconhecido');
    }
  }

  $('load').addEventListener('click', load);
  $('token').addEventListener('keydown', (event) => { if (event.key === 'Enter') load(); });
  $('clear').addEventListener('click', () => { $('token').value = ''; data = null; $('content').hidden = true; $('message').className = 'small muted'; $('message').textContent = 'Token limpo da memória desta aba.'; });
})();
</script>
</body>
</html>`;

export function createPlatformAdminServer(config) {
  const verifier = config.auth ? new PlatformOperatorVerifier(config.auth) : undefined;

  async function authorize(request, response) {
    try {
      await verifier.verify(request.headers.authorization);
      return true;
    } catch (error) {
      if (error instanceof PlatformAuthError) {
        if (error.code === 'jwks-unavailable') json(response, 503, { error: 'authentication-unavailable' });
        else if (error.code === 'forbidden') json(response, 403, { error: 'forbidden' });
        else json(response, 401, { error: 'unauthorized' });
        return false;
      }
      json(response, 500, { error: 'internal-error' });
      return false;
    }
  }

  return createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://platform-admin.internal');

    if (request.method === 'GET' && url.pathname === '/healthz') {
      json(response, 200, { status: 'healthy' });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/readyz') {
      json(response, config.auth ? 200 : 503, { status: config.auth ? 'ready' : 'standby' });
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

    if (url.pathname === '/internal/v1/platform/session') {
      if (!verifier) {
        json(response, 404, { error: 'not-found' });
        return;
      }
      if (request.method !== 'GET') {
        json(response, 405, { error: 'method-not-allowed' });
        return;
      }
      if (!(await authorize(request, response))) return;
      json(response, 200, { platformOperator: true });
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
      if (!(await authorize(request, response))) return;
      try {
        json(response, 200, await loadClientsSnapshot(config.clientsFile));
      } catch (error) {
        if (error instanceof ClientsSourceError) {
          const status = error.code === 'clients-source-invalid' ? 500 : 503;
          json(response, status, { error: error.code });
          return;
        }
        json(response, 500, { error: 'internal-error' });
      }
      return;
    }

    json(response, 404, { error: 'not-found' });
  });
}
