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

const ELUS360_ITEM = Object.freeze({
  slug: ELUS360_SLUG,
  name: 'ELUS360',
  kind: 'plugin',
  access: 'read+approval',
  readTools: 8,
  approvalTools: 4,
  writePolicy: 'As 4 escritas de CRM ficam em Ask first no Paperclip; financeiro, envio de mensagens e publicação não existem nesta superfície.',
  justification: 'CRM e atendimento comercial da própria empresa. É o único plugin conectável por empresa sem credencial externa de terceiro, usando o segredo wandora.elus360.bridge-token em custódia do Paperclip.',
  billing: 'elus360-checkout-test',
  activation: 'checkout-test',
});

const GOOGLE_JUSTIFICATION = 'Usado pela operação da empresa cliente (agenda, planilhas, documentos ou e-mail). Só entra pelo método granular com OAuth do próprio cliente (customer-*-oauth); nunca pelo Google Workspace Closed Beta. Leitura é o padrão; escrita só entra com Ask first e aprovação do dono.';

const GLOBAL_EXCLUSIONS = Object.freeze([
  { slug: 'stripe', name: 'Stripe (MCP)', reason: 'Risk tier S4 e superfície financeira (pagamentos, faturas, reembolsos). Cobrança e dados financeiros ficam fora dos agentes e só no painel superadmin em modo teste.' },
  { slug: 'google-workspace-closed-beta', name: 'Google Workspace Closed Beta', reason: 'Risk tier S4 e escopo agregado amplo; preferir conectores granulares com OAuth do cliente.' },
  { slug: 'gmail', method: 'customer-archive-oauth', reason: 'Método inclui leitura e arquivamento de threads; envio/arquivamento automático não entra em pacote inicial.' },
  { slug: 'zapier', name: 'Zapier', reason: 'URL MCP gerada pelo provedor dá acesso amplo e opaco a milhares de ações; sem relação de ferramentas revisada por empresa.' },
  { slug: 'composio', name: 'Composio', reason: 'Agregador de toolkits sem catálogo revisado por empresa; risco de ferramentas desconhecidas.' },
  { slug: 'arcade', name: 'Arcade', reason: 'Agregador MCP amplo sem catálogo de ferramentas revisado para os segmentos.' },
  { slug: 'executor', name: 'Executor', reason: 'Agregador/executor MCP amplo; fora da allow-list de ferramentas revisadas.' },
  { slug: 'agentmail', name: 'AgentMail', reason: 'Cria caixa de e-mail e canal de envio automático; envio de mensagens exige gate próprio e não entra no pacote inicial.' },
  { slug: 'resend', name: 'Resend', reason: 'Risk tier S4 e envio transacional; não habilitar para agentes nesta fase.' },
  { slug: 'shopify', method: 'ucp-commerce', reason: 'Inclui catálogo, carrinho e checkout; escrita comercial/financeira sem aprovação revisada fica fora.' },
  { slug: 'supabase', name: 'Supabase', reason: 'Risk tier S4; acesso direto a banco/segredos de infraestrutura não é ferramenta de negócio do cliente.' },
  { slug: 'aws', name: 'AWS', reason: 'Risk tier S4; credencial de nuvem/infraestrutura fica fora de pacotes de negócio.' },
  { slug: '1password', name: '1Password', reason: 'Risk tier S4; cofre de senhas não pode ser exposto a agentes.' },
  { slug: 'github', name: 'GitHub', reason: 'Ferramenta de engenharia, não de operação dos segmentos elétrica/comércio/clínica.' },
  { slug: 'openai', name: 'OpenAI', reason: 'Provedor de modelo; a IA incluída do ELUS360 é oculta do cliente e não é conectável como plugin de negócio.' },
  { slug: 'anthropic', name: 'Anthropic (Claude)', reason: 'Provedor de modelo; a IA incluída do ELUS360 é oculta do cliente e não é conectável como plugin de negócio.' },
  { slug: 'google-drive', name: 'Google Drive (clínica)', reason: 'Pode conter documentos clínicos/prontuários; fica fora do pacote de clínica para preservar isolamento de dados sensíveis.' },
  { slug: 'google-docs', name: 'Google Docs (clínica)', reason: 'Pode conter prontuários/documentos clínicos; fica fora do pacote de clínica.' },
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
        slug: 'google-calendar', name: 'Google Agenda', kind: 'connector', access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-write-oauth (Ask first)',
        justification: 'Agenda de visitas e compromissos técnicos: leitura por padrão; criação/edição só em Ask first e com OAuth do cliente.',
      }),
      Object.freeze({
        slug: 'google-sheets', name: 'Google Sheets', kind: 'connector', access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-write-oauth (Ask first)',
        justification: 'Planilhas de orçamentos, materiais e escala: leitura por padrão; escrita só em Ask first.',
      }),
      Object.freeze({
        slug: 'gmail', name: 'Gmail', kind: 'connector', access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-draft-oauth (Ask first)',
        justification: 'Caixa compartilhada para pedidos e orçamentos: leitura por padrão; rascunhos só em Ask first; sem envio nem arquivamento.',
      }),
    ]),
    excluded: Object.freeze([
      ...GLOBAL_EXCLUSIONS,
      { slug: 'google-drive', reason: 'Documentos de clientes e contratos ampliam a exposição; não é necessário para o pacote inicial de serviços.' },
      { slug: 'whatsapp', reason: 'Não há conector WhatsApp aprovado no catálogo Paperclip atual; canal de mensagem exige gate próprio.' },
    ]),
  }),
  Object.freeze({
    id: 'loja-comercio',
    label: 'Loja / Comércio',
    summary: 'Atendimento, catálogo, pedidos, planilhas e rotina de loja.',
    apps: Object.freeze([
      Object.freeze({ ...ELUS360_ITEM, note: SHARED_ELUS_NOTE }),
      Object.freeze({
        slug: 'shopify', name: 'Shopify Storefront', kind: 'connector', access: 'read',
        methods: ['storefront-mcp'], optionalWriteMethod: null,
        justification: 'Somente Storefront MCP (políticas, FAQ e compatibilidade de loja), auth none e risk S3; UCP commerce (cart/checkout) fica excluído.',
      }),
      Object.freeze({
        slug: 'google-sheets', name: 'Google Sheets', kind: 'connector', access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-write-oauth (Ask first)',
        justification: 'Controle de estoque, pedidos e preços: leitura por padrão; escrita só em Ask first.',
      }),
      Object.freeze({
        slug: 'gmail', name: 'Gmail', kind: 'connector', access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-draft-oauth (Ask first)',
        justification: 'Pedidos e pós-venda: leitura por padrão; rascunhos só em Ask first; sem envio nem arquivamento.',
      }),
    ]),
    excluded: Object.freeze([
      ...GLOBAL_EXCLUSIONS,
      { slug: 'google-drive', reason: 'Não é necessário para operação de loja no pacote inicial.' },
    ]),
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
        slug: 'google-calendar', name: 'Google Agenda', kind: 'connector', access: 'read',
        methods: ['customer-read-oauth'], optionalWriteMethod: 'customer-write-oauth (Ask first)',
        justification: 'Agenda de atendimento e horários: leitura por padrão; remarcações/novos eventos só em Ask first e com OAuth da clínica.',
      }),
    ]),
    excluded: Object.freeze([
      ...GLOBAL_EXCLUSIONS,
      { slug: 'gmail', name: 'Gmail (clínica)', reason: 'Correspondência pode conter dados clínicos de pacientes; não expor ao agente no pacote inicial.' },
      { slug: 'google-sheets', name: 'Google Sheets (clínica)', reason: 'Planilhas podem conter dados de pacientes; fora do pacote inicial.' },
      { slug: 'google-drive', name: 'Google Drive (clínica)', reason: 'Documentos clínicos e prontuários ficam isolados no sistema clínico, fora do CRM e dos agentes.' },
      { slug: 'google-docs', name: 'Google Docs (clínica)', reason: 'Documentos clínicos e prontuários ficam isolados no sistema clínico, fora do CRM e dos agentes.' },
      { slug: 'whatsapp', reason: 'Não há conector WhatsApp aprovado no catálogo Paperclip atual; canal clínico exige governança própria.' },
    ]),
  }),
]);

export const PACKAGE_IDS = Object.freeze(PACKAGES.map((item) => item.id));

export function findPackage(id) {
  return PACKAGES.find((item) => item.id === id) ?? null;
}

export function packageForApp(segmentId, slug) {
  const pkg = findPackage(segmentId);
  if (!pkg) return null;
  return pkg.apps.find((item) => item.slug === slug) ?? null;
}
