import { createServer } from 'node:http';
import { PlatformAuthError, PlatformOperatorVerifier } from './auth.mjs';
import { ClientsSourceError, loadClientsSnapshot } from './clients.mjs';
import { OfficeSourceError, loadOfficeSnapshot } from './office.mjs';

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
  :root { color-scheme: light; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; background: #f6f3e9; color: #121212; }
  main { max-width: 1180px; margin: 0 auto; padding: 32px 20px 64px; }
  h1 { margin: 0 0 4px; font-size: 1.7rem; }
  h2 { margin: 0 0 12px; font-size: 1.15rem; }
  .sub { color: #666; margin: 0 0 22px; font-size: .95rem; }
  .panel { background: #fff; border: 1px solid #d9d4c6; border-radius: 12px; padding: 18px; margin-bottom: 18px; }
  .auth { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  input[type=email], input[type=password] { flex: 1 1 220px; padding: 10px 12px; border: 1px solid #bdb7a6; border-radius: 8px; font: inherit; }
  button:disabled { opacity: .55; cursor: not-allowed; }
  button { padding: 10px 14px; border: 0; border-radius: 8px; background: #121212; color: #fff; font-weight: 700; cursor: pointer; }
  button.secondary { background: transparent; color: #121212; border: 1px solid #bdb7a6; }
  .filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 14px; }
  table { width: 100%; border-collapse: collapse; font-size: .93rem; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #ece8dc; vertical-align: top; }
  th { font-size: .72rem; letter-spacing: .08em; text-transform: uppercase; color: #666; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: 0; }
  .green { background: #1f9d55; } .yellow { background: #e0a100; } .red { background: #d8342f; }
  .muted { color: #777; } .error { color: #b42318; white-space: pre-wrap; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 18px; }
  .card { background: #fff; border: 1px solid #d9d4c6; border-radius: 10px; padding: 12px 14px; }
  .card b { display: block; font-size: 1.5rem; margin-top: 4px; }
  .small { font-size: .8rem; color: #666; }
  .company { border-top: 1px solid #ece8dc; padding: 16px 0; }
  .company:first-child { border-top: 0; padding-top: 0; }
  .company-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; margin-bottom: 10px; }
  .company-name { font-weight: 800; font-size: 1.05rem; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: .74rem; background: #f0ede3; color: #333; margin: 0 4px 4px 0; }
  .badge.warn { background: #fff3d6; color: #7a5600; }
  .badge.bad { background: #fde7e5; color: #971b14; }
  .badge.ok { background: #e3f6eb; color: #126437; }
  .company-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 18px; }
  @media (max-width: 800px) { .company-grid { grid-template-columns: 1fr; } }
  .list-title { font-size: .72rem; letter-spacing: .08em; text-transform: uppercase; color: #666; margin: 0 0 6px; }
  .row { padding: 8px 0; border-bottom: 1px solid #f0ede3; font-size: .9rem; }
  .row:last-child { border-bottom: 0; }
  .row-main { font-weight: 600; }
  .row-meta { color: #555; font-size: .82rem; margin-top: 2px; }
  .chip { display: inline-block; background: #f6f3e9; border: 1px solid #e1dbcd; border-radius: 8px; padding: 5px 8px; margin: 0 6px 6px 0; font-size: .82rem; }
  .reasons { color: #7a5600; font-size: .82rem; margin-top: 6px; }
</style>
</head>
<body>
<main>
  <h1>Wandora · Escritório do Aranha</h1>
  <p class="sub">Somente leitura · empresas, pacotes, modelo por agente, conectores e saúde em semáforo</p>
  <section class="panel">
    <div class="auth" id="login-form">
      <input id="email" type="email" autocomplete="username" placeholder="E-mail do superadmin" aria-label="E-mail do superadmin">
      <input id="password" type="password" autocomplete="current-password" placeholder="Senha" aria-label="Senha">
      <button id="login" type="button">Entrar</button>
    </div>
    <div class="auth" id="session-bar" hidden>
      <span id="operator" class="small"></span>
      <button id="logout" type="button" class="secondary">Sair</button>
    </div>
    <p id="message" class="small muted">Acesso restrito ao superadmin da Wandora. A sessão fica apenas na memória desta aba; nenhuma ação de escrita existe nesta tela, e ações futuras de dinheiro ou acesso exigem auditoria e aprovação.</p>
  </section>
  <section id="content" hidden>
    <div class="cards" id="summary"></div>
    <section class="panel">
      <h2>Empresas, pacotes, agentes e conectores</h2>
      <p id="generated" class="small muted"></p>
      <div id="companies"></div>
    </section>
    <section class="panel" style="overflow-x:auto">
      <h2>Clientes e assinaturas</h2>
      <div class="filters" id="filters"></div>
      <table>
        <thead><tr><th>Cliente</th><th>Produto</th><th>Assinatura</th><th>Status</th><th>Próxima cobrança / fim</th><th>Saúde</th></tr></thead>
        <tbody id="client-rows"></tbody>
      </table>
    </section>
  </section>
</main>
<script>
(() => {
  const $ = (id) => document.getElementById(id);
  const labels = { green: 'Saudável', yellow: 'Atenção', red: 'Crítico', active: 'Ativa', trialing: 'Em teste', past_due: 'Em atraso', unpaid: 'Não paga', canceled: 'Cancelada', incomplete: 'Incompleta', incomplete_expired: 'Incompleta expirada', paused: 'Pausada', idle: 'Ociosa', running: 'Executando', error: 'Erro', pending: 'Pendente', draft: 'Rascunho', disabled: 'Desligado', archived: 'Arquivada' };
  const money = (cents) => cents === null || cents === undefined ? '—' : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };
  let office = null;
  let clients = null;
  let filter = 'all';
  let accessToken = null;
  let operatorEmail = null;
  const apiUrl = (path) => new URL(path, new URL('.', location.href)).toString();

  function addSummary(label, value) {
    const card = el('div', 'card');
    card.appendChild(el('span', 'small', label));
    card.appendChild(el('b', '', Number(value) || 0));
    $('summary').appendChild(card);
  }

  function renderOffice() {
    $('summary').innerHTML = '';
    if (office) {
      addSummary('Empresas', office.summary.companies);
      addSummary('Agentes', office.summary.agents);
      addSummary('Conectores', office.summary.connectors);
      addSummary('Saudável', office.summary.health.green);
      addSummary('Atenção', office.summary.health.yellow);
      addSummary('Crítico', office.summary.health.red);
      addSummary('Pacote Funcionário Digital', office.summary.packages['funcionario-digital']);
      addSummary('Pacote ELUS360', office.summary.packages.elus360);
      $('generated').textContent = 'Snapshot gerado em ' + new Date(office.generatedAt).toLocaleString('pt-BR') + ' · empresas sincronizadas do Paperclip · somente leitura';
    }
    const root = $('companies');
    root.innerHTML = '';
    if (!office || !office.companies.length) {
      root.appendChild(el('p', 'muted', 'Nenhuma empresa no snapshot.'));
      return;
    }
    for (const company of office.companies) {
      const box = el('div', 'company');
      const head = el('div', 'company-head');
      head.appendChild(el('span', 'company-name', company.name));
      if (company.prefix) head.appendChild(el('span', 'small', company.prefix));
      const dot = el('span', 'dot ' + company.health.status);
      const health = el('span', 'small', company.health.label);
      health.prepend(dot);
      head.appendChild(health);
      head.appendChild(el('span', 'badge ' + (company.status === 'active' ? 'ok' : 'warn'), labels[company.status] || company.status));
      for (const pkg of company.packages) head.appendChild(el('span', 'badge', pkg.label));
      box.appendChild(head);
      if (company.health.reasons && company.health.reasons.length) {
        box.appendChild(el('div', 'reasons', 'Atenção: ' + company.health.reasons.join(' · ')));
      }
      const grid = el('div', 'company-grid');

      const agentsCol = el('div');
      agentsCol.appendChild(el('p', 'list-title', 'Agentes e modelo'));
      if (!company.agents.length) agentsCol.appendChild(el('p', 'muted small', 'Sem agentes.'));
      for (const agent of company.agents) {
        const row = el('div', 'row');
        const main = el('div', 'row-main');
        main.textContent = agent.name + (agent.title ? ' · ' + agent.title : '') + (agent.role ? ' (' + agent.role + ')' : '');
        row.appendChild(main);
        const modelText = agent.model
          ? 'Modelo: ' + agent.model.providerId + ' / ' + agent.model.modelId
          : agent.adapterType === 'wandora_mastra' ? 'Modelo: padrão global do Core' : 'Modelo: —';
        const custody = agent.keyCustody === 'paperclip_secret_ref'
          ? 'chave: custódia Paperclip (entregue só na execução)'
          : agent.keyCustody === 'missing' ? 'chave: ausente na custódia Paperclip' : '';
        row.appendChild(el('div', 'row-meta', [labels[agent.status] || agent.status, agent.adapterType || 'sem adapter', modelText, custody].filter(Boolean).join(' · ')));
        agentsCol.appendChild(row);
      }
      grid.appendChild(agentsCol);

      const connCol = el('div');
      connCol.appendChild(el('p', 'list-title', 'Conectores liberados por empresa'));
      if (!company.connectors.length) connCol.appendChild(el('p', 'muted small', 'Sem conectores.'));
      for (const connector of company.connectors) {
        const chip = el('span', 'chip');
        const flags = [labels[connector.status] || connector.status, connector.enabled ? 'habilitado' : 'desabilitado'];
        if (connector.installedAgents !== null) flags.push(connector.installedAgents + ' agente(s)');
        if (connector.askFirstTools !== null && connector.askFirstTools > 0) flags.push(connector.askFirstTools + ' em aprovação');
        chip.textContent = connector.name + ' · ' + flags.join(' · ');
        connCol.appendChild(chip);
      }
      grid.appendChild(connCol);
      box.appendChild(grid);
      root.appendChild(box);
    }
  }

  function renderClients() {
    if (!clients) return;
    const filters = $('filters');
    filters.innerHTML = '';
    const products = [{ key: 'all', label: 'Todos' }, ...clients.products];
    for (const product of products) {
      const button = el('button', 'secondary', product.label);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(filter === product.key));
      button.style.outline = filter === product.key ? '2px solid #121212' : '';
      button.onclick = () => { filter = product.key; renderClients(); };
      filters.appendChild(button);
    }
    const rows = $('client-rows');
    rows.innerHTML = '';
    const visible = clients.clients.filter((client) => filter === 'all' || client.subscriptions.some((sub) => sub.product === filter));
    if (!visible.length) {
      const tr = el('tr');
      const td = el('td', 'muted', 'Nenhum cliente para este filtro.');
      td.colSpan = 6;
      tr.appendChild(td);
      rows.appendChild(tr);
      return;
    }
    for (const client of visible) {
      const subs = client.subscriptions.filter((sub) => filter === 'all' || sub.product === filter);
      if (!subs.length) continue;
      subs.forEach((sub, index) => {
        const tr = el('tr');
        const cells = [
          index === 0 ? client.name : '',
          sub.productLabel,
          [sub.plan, sub.billingCycle === 'annual' ? 'Anual' : sub.billingCycle === 'monthly' ? 'Mensal' : null, money(sub.amountCents)].filter(Boolean).join(' · ') || '—',
          labels[sub.status] || sub.status,
          sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString('pt-BR') : '—',
        ];
        for (const value of cells) tr.appendChild(el('td', '', value));
        const health = el('td');
        if (index === 0) {
          health.appendChild(el('span', 'dot ' + client.health.status));
          health.appendChild(document.createTextNode(client.health.label));
        }
        tr.appendChild(health);
        rows.appendChild(tr);
      });
    }
  }

  function setBusy(busy) {
    $('login').disabled = busy;
    $('email').disabled = busy;
    $('password').disabled = busy;
  }

  function clearSession() {
    accessToken = null;
    operatorEmail = null;
    office = null;
    clients = null;
    $('content').hidden = true;
    $('session-bar').hidden = true;
    $('login-form').hidden = false;
    $('operator').textContent = '';
  }

  async function loadData() {
    const message = $('message');
    message.className = 'small muted';
    message.textContent = 'Carregando dados em modo somente leitura...';
    const headers = { Authorization: 'Bearer ' + accessToken };
    const [officeResponse, clientsResponse] = await Promise.all([
      fetch(apiUrl('internal/v1/platform/office'), { headers, cache: 'no-store' }),
      fetch(apiUrl('internal/v1/platform/clients'), { headers, cache: 'no-store' }),
    ]);
    const officeBody = await officeResponse.json().catch(() => ({}));
    const clientsBody = await clientsResponse.json().catch(() => ({}));
    if (officeResponse.status === 401 || officeResponse.status === 403) {
      clearSession();
      throw new Error(officeResponse.status === 403 ? 'Esta conta não está autorizada como superadmin da Wandora.' : 'Sessão expirada. Entre novamente.');
    }
    if (!officeResponse.ok) throw new Error('Escritório: ' + (officeBody.error || ('HTTP ' + officeResponse.status)));
    if (!clientsResponse.ok) throw new Error('Clientes: ' + (clientsBody.error || ('HTTP ' + clientsResponse.status)));
    office = officeBody;
    clients = clientsBody;
    $('content').hidden = false;
    message.textContent = 'Dados carregados em modo somente leitura.';
    renderOffice();
    renderClients();
  }

  async function login() {
    const message = $('message');
    const email = $('email').value.trim();
    const password = $('password').value;
    if (!email || !password) {
      message.className = 'small error';
      message.textContent = 'Informe e-mail e senha do superadmin.';
      return;
    }
    setBusy(true);
    message.className = 'small muted';
    message.textContent = 'Autenticando...';
    try {
      const response = await fetch(apiUrl('internal/v1/platform/auth/login'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
        cache: 'no-store',
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) throw new Error('E-mail ou senha inválidos.');
        if (response.status === 403) throw new Error('Esta conta não está autorizada como superadmin da Wandora.');
        if (response.status === 503) throw new Error('Autenticação indisponível agora. Tente novamente.');
        throw new Error('Falha no login: ' + (body.error || ('HTTP ' + response.status)));
      }
      if (!body.accessToken) throw new Error('Resposta de login inválida.');
      accessToken = body.accessToken;
      operatorEmail = body.email || email;
      $('password').value = '';
      $('login-form').hidden = true;
      $('session-bar').hidden = false;
      $('operator').textContent = 'Superadmin conectado: ' + operatorEmail + ' · sessão em memória';
      await loadData();
    } catch (error) {
      clearSession();
      message.className = 'small error';
      message.textContent = error && error.message ? error.message : 'Falha no login.';
    } finally {
      setBusy(false);
    }
  }

  $('login').addEventListener('click', login);
  $('password').addEventListener('keydown', (event) => { if (event.key === 'Enter') login(); });
  $('email').addEventListener('keydown', (event) => { if (event.key === 'Enter') $('password').focus(); });
  $('logout').addEventListener('click', () => {
    clearSession();
    $('email').value = '';
    $('password').value = '';
    $('message').className = 'small muted';
    $('message').textContent = 'Sessão encerrada.';
  });
})();
</script>
</body>
</html>`;

export function createPlatformAdminServer(config) {
  const verifier = config.auth ? new PlatformOperatorVerifier(config.auth) : undefined;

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

  async function serveSnapshot(response, loader, SourceError, filePath) {
    try {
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
      await serveSnapshot(response, loadClientsSnapshot, ClientsSourceError, config.clientsFile);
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
      if (!(await authorize(request, response))) return;
      await serveSnapshot(response, loadOfficeSnapshot, OfficeSourceError, config.clientsFile);
      return;
    }

    json(response, 404, { error: 'not-found' });
  });
}
