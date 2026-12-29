export const ELUS360_SLUG = 'plugin-77616e646f72612e656c75733336302d7631-elus360';

export const ELUS360_TOOLS = Object.freeze({
  read: [
    'elus360_count_conversations',
    'elus360_list_conversations',
    'elus360_get_conversation',
    'elus360_get_conversation_history',
    'elus360_count_leads',
    'elus360_list_leads',
    'elus360_list_human_cases',
    'elus360_get_human_case',
  ],
  approval: [
    'elus360_assign_conversation',
    'elus360_create_task',
    'elus360_update_lead',
    'elus360_move_lead_stage',
  ],
});

// Verified against the live Paperclip catalog on 2026-12-29:
// GET /api/health (v2026.1221.0, commit f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7)
// and GET /api/companies/:companyId/tools/gallery read with the operator
// credential kept in Paperclip custody. The token was not copied or printed.
export const CATALOG_REFERENCE = Object.freeze({
  observedAt: '2026-12-29',
  paperclipVersion: 'v2026.1221.0',
  paperclipCommit: 'f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7',
  endpoint: '/api/companies/:companyId/tools/gallery',
  readMethod: 'GET /api/health e GET /api/companies/:companyId/tools/gallery autenticados pela credencial de operador em custódia do Paperclip, sem expor o token; documentação lida em guidanceMd, warnings e capabilityProfile do próprio catálogo.',
  builtInApps: 101,
  pluginApps: 1,
  totalLiveEntries: 102,
  totalEntries: 102,
  defaultPolicy: 'default-deny: somente apps e métodos explicitamente listados entram em um pacote',
});

export const ARANHA_DECISIONS = Object.freeze({
  custo: 'Custo: cobrança real ou plano fora do modo teste (sem preço inventado; Stripe segue somente teste).',
  'oauth-terceiro': 'OAuth de terceiro: exige cliente OAuth e callback do provedor, fora do modo teste.',
  'verificacao-provedor': 'Verificação de provedor: exige conferir aviso e requisito do provedor no catálogo ao vivo (ex.: Developer Preview, loja pública).',
});

export const ARANHA_DECISION_LABELS = Object.freeze({
  custo: 'custo',
  'oauth-terceiro': 'OAuth de terceiro',
  'verificacao-provedor': 'verificação de provedor',
});

const CONNECTOR_OFFICE_CONTROL = Object.freeze({
  canToggle: true,
  action: 'connector.enabled',
  scope: 'por empresa',
  summary: 'O Escritório pode ligar/desligar o conector por empresa (connector.enabled) com pacote aplicado, conector da própria empresa, método curado, catálogo válido e Ask first/block; desligar só reduz capacidade.',
});

const ELUS360_OFFICE_CONTROL = Object.freeze({
  canToggle: true,
  action: 'company.plugin',
  scope: 'por empresa',
  summary: 'O Escritório pode ativar/desativar o plugin ELUS360 por empresa (company.plugin) com pacote aplicado, conexão ELUS360 da própria empresa e as 4 escritas de CRM em Ask first.',
});

const PENDING_OFFICE_CONTROL = Object.freeze({
  canToggle: false,
  action: null,
  scope: null,
  summary: 'Nada a ligar/desligar no Escritório: item não existe no catálogo ao vivo.',
});

const READ_WRITE_ASK_FIRST_RISK = Object.freeze({ read: true, write: 'ask-first' });
const GOOGLE_DECISIONS = Object.freeze(['oauth-terceiro', 'verificacao-provedor']);
const SHOPIFY_DECISIONS = Object.freeze(['verificacao-provedor']);
const ELUS_DECISIONS = Object.freeze(['custo']);

const GOOGLE_CALENDAR_META = Object.freeze({
  liveCatalog: 'found',
  risk: READ_WRITE_ASK_FIRST_RISK,
  riskLabel: 'Leitura por padrão; escrita opcional (customer-write-oauth, S4) em Ask first.',
  officeControl: CONNECTOR_OFFICE_CONTROL,
  aranhaDecisions: GOOGLE_DECISIONS,
});

const GOOGLE_SHEETS_META = Object.freeze({
  liveCatalog: 'found',
  risk: READ_WRITE_ASK_FIRST_RISK,
  riskLabel: 'Leitura por padrão; escrita opcional (customer-write-oauth, S4) em Ask first; método local sem autenticação fica fora.',
  officeControl: CONNECTOR_OFFICE_CONTROL,
  aranhaDecisions: GOOGLE_DECISIONS,
});

const GMAIL_META = Object.freeze({
  liveCatalog: 'found',
  risk: READ_WRITE_ASK_FIRST_RISK,
  riskLabel: 'Leitura por padrão; rascunho opcional (customer-draft-oauth, S4) em Ask first; sem envio nem arquivamento.',
  officeControl: CONNECTOR_OFFICE_CONTROL,
  aranhaDecisions: GOOGLE_DECISIONS,
});

const SHOPIFY_META = Object.freeze({
  liveCatalog: 'found',
  risk: READ_WRITE_ASK_FIRST_RISK,
  riskLabel: 'Leitura da vitrine pública; ferramentas de carrinho do comprador em Ask first quando classificadas como escrita; sem Admin API nem checkout UCP.',
  officeControl: CONNECTOR_OFFICE_CONTROL,
  aranhaDecisions: SHOPIFY_DECISIONS,
});

const PENDING_WHATSAPP = Object.freeze({
  slug: 'whatsapp',
  name: 'WhatsApp (canal de mensagem)',
  liveCatalog: 'not-found',
  status: 'PENDENTE/não encontrado',
  risk: null,
  riskLabel: 'Indisponível: não existe no catálogo ao vivo.',
  officeControl: PENDING_OFFICE_CONTROL,
  aranhaDecisions: Object.freeze(['verificacao-provedor']),
  reason: 'PENDENTE/não encontrado no catálogo ao vivo v2026.1221.0: nenhum app com slug whatsapp. Não aparece como disponível e não há conector para ligar; só entra se existir conector revisado e decisão do Aranha sobre provedor/canal.',
});

const PENDING_SHOPIFY_ADMIN = Object.freeze({
  slug: 'shopify-admin',
  name: 'Shopify Admin (pedidos, produtos e clientes)',
  liveCatalog: 'not-found',
  status: 'PENDENTE/não encontrado',
  risk: null,
  riskLabel: 'Indisponível: não existe no catálogo ao vivo.',
  officeControl: PENDING_OFFICE_CONTROL,
  aranhaDecisions: Object.freeze(['verificacao-provedor']),
  reason: 'PENDENTE/não encontrado no catálogo ao vivo v2026.1221.0: o app shopify traz só storefront-mcp e ucp-commerce, sem Admin API. Pedidos, produtos e clientes da loja seguem fora até existir conector revisado.',
});

const ELUS360_ITEM = Object.freeze({
  slug: ELUS360_SLUG,
  name: 'ELUS360',
  kind: 'plugin',
  icon: 'api-key-generic.svg',
  access: 'read+approval',
  liveCatalog: 'found',
  risk: READ_WRITE_ASK_FIRST_RISK,
  riskLabel: 'Leitura (8 ferramentas) + escrita de CRM (4 ferramentas) em Ask first; nenhuma ferramenta destrutiva ou financeira.',
  officeControl: ELUS360_OFFICE_CONTROL,
  aranhaDecisions: ELUS_DECISIONS,
  methods: ['bridge'],
  methodRiskTiers: { bridge: 'S3' },
  readTools: 8,
  approvalTools: 4,
  descriptionPt: 'Atendimento e CRM da própria empresa: consulta conversas, leads e casos humanos; as 4 escritas de CRM só acontecem com aprovação no Paperclip.',
  writePolicy: 'As 4 escritas de CRM ficam em Ask first no Paperclip; financeiro, envio de mensagens e publicação não existem nesta superfície.',
  justification: 'CRM e atendimento comercial da própria empresa. É o único plugin conectável por empresa sem credencial externa de terceiro, usando o segredo wandora.elus360.bridge-token em custódia do Paperclip.',
  billing: 'elus360-checkout-test',
  activation: 'checkout-test',
});

const GOOGLE_JUSTIFICATION = 'Usado pela operação da empresa cliente (agenda, planilhas, documentos ou e-mail). Só entra pelo método granular com OAuth do próprio cliente (customer-*-oauth); nunca pelo Google Workspace Closed Beta. Leitura é o padrão; escrita só entra com Ask first e aprovação do dono.';

const GLOBAL_EXCLUSIONS = Object.freeze([
  { slug: 'stripe', name: 'Stripe (MCP)', category: 'financeiro', reason: 'Risco S4 e superfície financeira (pagamentos, faturas, reembolsos). Cobrança e dados financeiros ficam fora dos agentes e só no painel do administrador em modo teste.' },
  { slug: 'google-workspace-closed-beta', name: 'Google Workspace Closed Beta', category: 'agregador', reason: 'Risco S4 e escopo agregado amplo (Gmail, Drive, Docs, Sheets, Slides e Agenda); preferir conexões individuais com OAuth do cliente.' },
  { slug: 'google-workspace-search', name: 'Google Workspace Search', category: 'agregador', reason: 'Busca agregada em Gmail, Drive, Agenda e Chat com um único OAuth; amplia demais o alcance e pode varrer conversas e documentos clínicos.' },
  { slug: 'zapier', name: 'Zapier', category: 'agregador', reason: 'URL MCP gerada pelo provedor dá acesso amplo e opaco a milhares de ações; sem relação de ferramentas revisada por empresa.' },
  { slug: 'composio', name: 'Composio', category: 'agregador', reason: 'Agregador de toolkits sem catálogo revisado por empresa; risco de ferramentas desconhecidas.' },
  { slug: 'arcade', name: 'Arcade', category: 'agregador', reason: 'Agregador MCP amplo sem catálogo de ferramentas revisado para os segmentos.' },
  { slug: 'executor', name: 'Executor', category: 'agregador', reason: 'Agregador/executor MCP amplo; fora da allow-list de ferramentas revisadas.' },
  { slug: 'make', name: 'Make', category: 'agregador', reason: 'Automação ampla via MCP hospedado, sem allow-list de ações revisada por empresa.' },
  { slug: 'browser-use-cloud', name: 'Browser Use Cloud', category: 'agregador', reason: 'Automação de navegador na nuvem com ações amplas em sites arbitrários; fora do pacote inicial.' },
  { slug: 'windsor-ai', name: 'Windsor.ai', category: 'agregador', reason: 'Risco S4 e consulta agregada de marketing, analytics, CRM e warehouse; amplia dados além do escopo do segmento.' },
  { slug: 'gmail', method: 'customer-archive-oauth', category: 'metodo', reason: 'Método inclui leitura e arquivamento de threads; envio/arquivamento automático não entra em pacote inicial.' },
  { slug: 'google-sheets', method: 'local', category: 'metodo', reason: 'Método local_stdio sem autenticação e sem OAuth do cliente; fora da curadoria.' },
  { slug: 'shopify', method: 'ucp-commerce', category: 'comercio', reason: 'Inclui catálogo, carrinho e checkout; escrita comercial/financeira sem aprovação revisada fica fora.' },
  { slug: 'agentmail', name: 'AgentMail', category: 'comunicacao', reason: 'Cria caixa de e-mail e canal de envio automático; envio de mensagens exige gate próprio e não entra no pacote inicial.' },
  { slug: 'resend', name: 'Resend', category: 'comunicacao', reason: 'Risco S4 e envio transacional; não habilitar para agentes nesta fase.' },
  { slug: 'linkedin', name: 'LinkedIn', category: 'comunicacao', reason: 'Risco S4 e publicação/remoção de posts; publicação externa exige governança própria.' },
  { slug: 'buffer', name: 'Buffer', category: 'comunicacao', reason: 'Risco S4 e agendamento/publicação em redes sociais; fora do pacote inicial.' },
  { slug: 'supabase', name: 'Supabase', category: 'infraestrutura', reason: 'Risco S4; acesso direto a banco/segredos de infraestrutura não é ferramenta de negócio do cliente.' },
  { slug: 'aws', name: 'AWS', category: 'infraestrutura', reason: 'Risco S4; credencial de nuvem/infraestrutura fica fora de pacotes de negócio.' },
  { slug: '1password', name: '1Password', category: 'infraestrutura', reason: 'Risco S4; cofre de senhas não pode ser exposto a agentes.' },
  { slug: 'railway', name: 'Railway', category: 'infraestrutura', reason: 'Risco S4; deploy, logs e comandos em containers de infraestrutura ficam fora de pacotes de negócio.' },
  { slug: 'vercel', name: 'Vercel', category: 'infraestrutura', reason: 'Risco S4; deploy e variáveis de ambiente/domínios ficam fora de pacotes de negócio.' },
  { slug: 'cloudflare', name: 'Cloudflare', category: 'infraestrutura', reason: 'Risco S3; configuração de borda/DNS/infraestrutura fica fora de pacotes de negócio.' },
  { slug: 'netlify', name: 'Netlify', category: 'infraestrutura', reason: 'Risco S3; deploy e configuração de sites fica fora de pacotes de negócio.' },
  { slug: 'neon', name: 'Neon', category: 'infraestrutura', reason: 'Risco S4; projetos Postgres, branches e SQL ficam fora de pacotes de negócio.' },
  { slug: 'daytona', name: 'Daytona', category: 'infraestrutura', reason: 'Risco S4; sandboxes, arquivos e comandos de infraestrutura ficam fora de pacotes de negócio.' },
  { slug: 'unikraft', name: 'Unikraft', category: 'infraestrutura', reason: 'Risco S4; instâncias, volumes e comandos de nuvem ficam fora de pacotes de negócio.' },
  { slug: 'pagerduty', name: 'PagerDuty', category: 'infraestrutura', reason: 'Risco S4; alertas e incidentes de infraestrutura ficam fora de pacotes de negócio.' },
  { slug: 'clickhouse', name: 'ClickHouse', category: 'infraestrutura', reason: 'Risco S4; banco analítico de infraestrutura fica fora de pacotes de negócio.' },
  { slug: 'github', name: 'GitHub', category: 'engenharia', reason: 'Ferramenta de engenharia, não de operação dos segmentos elétrica/comércio/clínica.' },
  { slug: 'github-code-review-bot', name: 'GitHub Code Review Bot', category: 'engenharia', reason: 'Revisão de código e menções em pull requests; fora da operação dos três segmentos.' },
  { slug: 'openai', name: 'OpenAI', category: 'ia', reason: 'Provedor de modelo; a IA incluída do ELUS360 é oculta do cliente e não é conectável como plugin de negócio.' },
  { slug: 'anthropic', name: 'Anthropic (Claude)', category: 'ia', reason: 'Provedor de modelo; a IA incluída do ELUS360 é oculta do cliente e não é conectável como plugin de negócio.' },
  { slug: 'openrouter', name: 'OpenRouter', category: 'ia', reason: 'Provedor/roteador de modelos; a IA incluída do ELUS360 é oculta do cliente.' },
  { slug: 'xai', name: 'Grok (xAI)', category: 'ia', reason: 'Provedor de modelo; a IA incluída do ELUS360 é oculta do cliente.' },
  { slug: 'bedrock', name: 'Amazon Bedrock', category: 'ia', reason: 'Provedor de modelo; a IA incluída do ELUS360 é oculta do cliente.' },
  { slug: 'github-copilot', name: 'GitHub Copilot', category: 'ia', reason: 'Provedor de modelo/agente de código; fora da operação dos três segmentos.' },
  { slug: 'antigravity', name: 'Antigravity', category: 'ia', reason: 'Provedor de modelo; a IA incluída do ELUS360 é oculta do cliente.' },
]);

const SHARED_ELUS_NOTE = 'Leitura de conversas, leads e casos humanos; 4 escritas de CRM somente com aprovação no Paperclip. Sem financeiro, sem envio de mensagens, sem IA visível.';

export const PACKAGES = Object.freeze([
  Object.freeze({
    id: 'eletrica-servicos',
    label: 'Elétrica / Serviços',
    summary: 'Orçamento, agenda de visitas, clientes e acompanhamento de serviços.',
    apps: Object.freeze([
      Object.freeze({ ...ELUS360_ITEM, note: SHARED_ELUS_NOTE }),
      Object.freeze({
        ...GOOGLE_CALENDAR_META,
        slug: 'google-calendar', name: 'Google Agenda', kind: 'connector', icon: 'google-calendar.svg',
        access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-write-oauth (Ask first)', optionalWriteMethodKey: 'customer-write-oauth',
        methodRiskTiers: { 'customer-read-oauth': 'S3', 'customer-write-oauth': 'S4' },
        descriptionPt: 'Agenda de visitas e compromissos técnicos. Lê os eventos; criar, editar ou apagar evento só com aprovação e OAuth da própria empresa.',
        writePolicy: 'Escrita opcional (customer-write-oauth, risco S4) só com Ask first no Paperclip; ferramenta destrutiva exige bloqueio antes de ligar.',
        justification: 'Agenda de visitas e compromissos técnicos: leitura por padrão; criação/edição só em Ask first e com OAuth do cliente.',
      }),
      Object.freeze({
        ...GOOGLE_SHEETS_META,
        slug: 'google-sheets', name: 'Google Sheets', kind: 'connector', icon: 'google-sheets.svg',
        access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-write-oauth (Ask first)', optionalWriteMethodKey: 'customer-write-oauth',
        methodRiskTiers: { 'customer-read-oauth': 'S3', 'customer-write-oauth': 'S4' },
        excludedMethods: ['local'],
        descriptionPt: 'Planilhas de orçamentos, materiais e escala. Lê os dados; editar células só com aprovação e OAuth da própria empresa. O método local sem autenticação fica fora.',
        writePolicy: 'Escrita opcional (customer-write-oauth, risco S4) só com Ask first; método local (local_stdio sem auth) fica fora do pacote.',
        justification: 'Planilhas de orçamentos, materiais e escala: leitura por padrão; escrita só em Ask first.',
      }),
      Object.freeze({
        ...GMAIL_META,
        slug: 'gmail', name: 'Gmail', kind: 'connector', icon: 'gmail.svg',
        access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-draft-oauth (Ask first)', optionalWriteMethodKey: 'customer-draft-oauth',
        methodRiskTiers: { 'customer-read-oauth': 'S3', 'customer-draft-oauth': 'S4' },
        excludedMethods: ['customer-archive-oauth'],
        descriptionPt: 'Caixa compartilhada de pedidos e orçamentos. Lê mensagens; criar rascunho só com aprovação. Não envia, não arquiva e não apaga e-mails.',
        writePolicy: 'Rascunho (customer-draft-oauth, risco S4) só com Ask first; arquivamento (customer-archive-oauth) e envio ficam fora.',
        justification: 'Caixa compartilhada para pedidos e orçamentos: leitura por padrão; rascunhos só em Ask first; sem envio nem arquivamento.',
      }),
    ]),
    excluded: Object.freeze([
      ...GLOBAL_EXCLUSIONS,
      { slug: 'google-drive', name: 'Google Drive', category: 'conteudo', reason: 'Documentos de clientes e contratos ampliam a exposição; não é necessário para o pacote inicial de serviços.' },
      { slug: 'google-docs', name: 'Google Docs', category: 'conteudo', reason: 'Documentos e contratos ampliam a exposição; não é necessário para o pacote inicial de serviços.' },
    ]),
    pendingCatalog: Object.freeze([PENDING_WHATSAPP]),
  }),
  Object.freeze({
    id: 'loja-comercio',
    label: 'Loja / Comércio',
    summary: 'Atendimento, catálogo, pedidos, planilhas e rotina de loja.',
    apps: Object.freeze([
      Object.freeze({ ...ELUS360_ITEM, note: SHARED_ELUS_NOTE }),
      Object.freeze({
        ...SHOPIFY_META,
        slug: 'shopify', name: 'Shopify Storefront', kind: 'connector', icon: 'shopify.svg',
        access: 'read+approval',
        methods: ['storefront-mcp'],
        methodRiskTiers: { 'storefront-mcp': 'S3' },
        excludedMethods: ['ucp-commerce'],
        descriptionPt: 'Vitrine pública da loja: consulta catálogo, políticas e perguntas frequentes. Ferramentas de carrinho do comprador contam como escrita e só ligam com Ask first; não acessa Admin, pedidos, produtos ou clientes.',
        writePolicy: 'Somente Storefront MCP (vitrine pública, auth none, risco S3). Ferramentas de carrinho da vitrine exigem Ask first quando o catálogo as classificar como escrita; UCP commerce (checkout) fica fora.',
        justification: 'Somente Storefront MCP (vitrine pública, auth none e risco S3): catálogo, políticas e compatibilidade; não gerencia produtos, pedidos ou clientes nem acessa o Admin. UCP commerce (carrinho/checkout) fica excluído.',
      }),
      Object.freeze({
        ...GOOGLE_SHEETS_META,
        slug: 'google-sheets', name: 'Google Sheets', kind: 'connector', icon: 'google-sheets.svg',
        access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-write-oauth (Ask first)', optionalWriteMethodKey: 'customer-write-oauth',
        methodRiskTiers: { 'customer-read-oauth': 'S3', 'customer-write-oauth': 'S4' },
        excludedMethods: ['local'],
        descriptionPt: 'Planilhas de estoque, pedidos e preços. Lê os dados; editar células só com aprovação e OAuth da própria empresa. O método local sem autenticação fica fora.',
        writePolicy: 'Escrita opcional (customer-write-oauth, risco S4) só com Ask first; método local (local_stdio sem auth) fica fora do pacote.',
        justification: 'Controle de estoque, pedidos e preços: leitura por padrão; escrita só em Ask first.',
      }),
      Object.freeze({
        ...GMAIL_META,
        slug: 'gmail', name: 'Gmail', kind: 'connector', icon: 'gmail.svg',
        access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-draft-oauth (Ask first)', optionalWriteMethodKey: 'customer-draft-oauth',
        methodRiskTiers: { 'customer-read-oauth': 'S3', 'customer-draft-oauth': 'S4' },
        excludedMethods: ['customer-archive-oauth'],
        descriptionPt: 'Caixa compartilhada de pedidos e pós-venda. Lê mensagens; criar rascunho só com aprovação. Não envia, não arquiva e não apaga e-mails.',
        writePolicy: 'Rascunho (customer-draft-oauth, risco S4) só com Ask first; arquivamento (customer-archive-oauth) e envio ficam fora.',
        justification: 'Pedidos e pós-venda: leitura por padrão; rascunhos só em Ask first; sem envio nem arquivamento.',
      }),
    ]),
    excluded: Object.freeze([
      ...GLOBAL_EXCLUSIONS,
      { slug: 'google-drive', name: 'Google Drive', category: 'conteudo', reason: 'Não é necessário para operação de loja no pacote inicial.' },
      { slug: 'google-docs', name: 'Google Docs', category: 'conteudo', reason: 'Não é necessário para operação de loja no pacote inicial.' },
    ]),
    pendingCatalog: Object.freeze([PENDING_WHATSAPP, PENDING_SHOPIFY_ADMIN]),
  }),
  Object.freeze({
    id: 'clinica',
    label: 'Clínica',
    summary: 'Front office e relacionamento comercial com dados clínicos isolados do CRM e dos agentes.',
    apps: Object.freeze([
      Object.freeze({
        ...ELUS360_ITEM,
        note: 'Somente atendimento comercial e leads; prontuários e dados clínicos nunca entram no ELUS360/CRM nem nos agentes.',
      }),
      Object.freeze({
        ...GOOGLE_CALENDAR_META,
        slug: 'google-calendar', name: 'Google Agenda', kind: 'connector', icon: 'google-calendar.svg',
        access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-write-oauth (Ask first)', optionalWriteMethodKey: 'customer-write-oauth',
        methodRiskTiers: { 'customer-read-oauth': 'S3', 'customer-write-oauth': 'S4' },
        descriptionPt: 'Agenda de atendimento e horários. Lê os eventos; remarcações e novos eventos só com aprovação e OAuth da própria clínica.',
        writePolicy: 'Escrita opcional (customer-write-oauth, risco S4) só com Ask first no Paperclip; ferramenta destrutiva exige bloqueio antes de ligar.',
        justification: 'Agenda de atendimento e horários: leitura por padrão; remarcações/novos eventos só em Ask first e com OAuth da clínica.',
      }),
    ]),
    excluded: Object.freeze([
      ...GLOBAL_EXCLUSIONS,
      { slug: 'gmail', name: 'Gmail (clínica)', category: 'dados-clinicos', reason: 'Correspondência pode conter dados clínicos de pacientes; não expor ao agente no pacote inicial.' },
      { slug: 'google-sheets', name: 'Google Sheets (clínica)', category: 'dados-clinicos', reason: 'Planilhas podem conter dados de pacientes; fora do pacote inicial.' },
      { slug: 'google-drive', name: 'Google Drive (clínica)', category: 'dados-clinicos', reason: 'Documentos clínicos e prontuários ficam isolados no sistema clínico, fora do CRM e dos agentes.' },
      { slug: 'google-docs', name: 'Google Docs (clínica)', category: 'dados-clinicos', reason: 'Documentos clínicos e prontuários ficam isolados no sistema clínico, fora do CRM e dos agentes.' },
      { slug: 'google-chat', name: 'Google Chat (clínica)', category: 'dados-clinicos', reason: 'Inclui envio de mensagens e conversas que podem citar pacientes; fora do pacote clínico.' },
      { slug: 'google-slides', name: 'Google Slides (clínica)', category: 'dados-clinicos', reason: 'Apresentações podem conter dados clínicos; fora do pacote inicial.' },
      { slug: 'google-people', name: 'Google People (clínica)', category: 'dados-clinicos', reason: 'Contatos podem incluir dados pessoais de pacientes; fora do pacote inicial.' },
    ]),
    pendingCatalog: Object.freeze([PENDING_WHATSAPP]),
  }),
]);

function assertValidCuratedCatalog() {
  const allowedDecisions = new Set(Object.keys(ARANHA_DECISIONS));
  for (const pkg of PACKAGES) {
    if (!Array.isArray(pkg.pendingCatalog)) throw new Error(`Curated package ${pkg.id} must declare pendingCatalog.`);
    const appSlugs = new Set(pkg.apps.map((app) => app.slug));
    for (const app of pkg.apps) {
      if (app.liveCatalog !== 'found') throw new Error(`Curated app ${app.slug} must be verified in the live catalog.`);
      if (!app.risk || app.risk.read !== true || app.risk.write !== 'ask-first') {
        throw new Error(`Curated app ${app.slug} must declare read risk and Ask first write risk.`);
      }
      if (!app.riskLabel || typeof app.riskLabel !== 'string') throw new Error(`Curated app ${app.slug} must declare a risk label.`);
      if (!app.officeControl || app.officeControl.canToggle !== true) {
        throw new Error(`Curated app ${app.slug} must declare its per-company office control.`);
      }
      const expectedAction = app.kind === 'plugin' ? 'company.plugin' : 'connector.enabled';
      if (app.officeControl.action !== expectedAction) {
        throw new Error(`Curated app ${app.slug} has an invalid office control action.`);
      }
      if (!Array.isArray(app.aranhaDecisions) || !app.aranhaDecisions.length) {
        throw new Error(`Curated app ${app.slug} must declare what depends on Aranha.`);
      }
      for (const key of app.aranhaDecisions) {
        if (!allowedDecisions.has(key)) throw new Error(`Curated app ${app.slug} has an unknown Aranha decision key.`);
      }
    }
    for (const item of pkg.pendingCatalog) {
      if (item.liveCatalog !== 'not-found') throw new Error(`Pending catalog item ${item.slug} must be marked as not found.`);
      if (appSlugs.has(item.slug)) throw new Error(`Pending catalog item ${item.slug} cannot be offered as available.`);
      if (!item.officeControl || item.officeControl.canToggle !== false || item.officeControl.action !== null) {
        throw new Error(`Pending catalog item ${item.slug} cannot be toggled in the office.`);
      }
      if (!item.reason || !item.reason.includes('PENDENTE/não encontrado')) {
        throw new Error(`Pending catalog item ${item.slug} must carry an explicit pending reason.`);
      }
      for (const key of item.aranhaDecisions || []) {
        if (!allowedDecisions.has(key)) throw new Error(`Pending catalog item ${item.slug} has an unknown Aranha decision key.`);
      }
    }
  }
}

assertValidCuratedCatalog();

export const PACKAGE_IDS = Object.freeze(PACKAGES.map((item) => item.id));

export function findPackage(id) {
  return PACKAGES.find((item) => item.id === id) ?? null;
}

export function packageForApp(segmentId, slug) {
  const pkg = findPackage(segmentId);
  if (!pkg) return null;
  return pkg.apps.find((item) => item.slug === slug) ?? null;
}

export function allowedConnectionMethods(app) {
  if (!app || typeof app !== 'object') return [];
  const methods = Array.isArray(app.methods) ? [...app.methods] : [];
  if (typeof app.optionalWriteMethodKey === 'string' && app.optionalWriteMethodKey) {
    methods.push(app.optionalWriteMethodKey);
  }
  return [...new Set(methods.filter((method) => typeof method === 'string' && method))];
}
