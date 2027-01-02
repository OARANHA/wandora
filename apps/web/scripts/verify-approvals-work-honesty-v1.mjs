import { readFile } from 'node:fs/promises';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function expectRejects(promise, pattern, message) {
  let thrown = null;
  try {
    await promise;
  } catch (error) {
    thrown = error;
  }
  if (!(thrown instanceof Error) || !pattern.test(thrown.message)) throw new Error(message);
}

async function loadTsModule(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

const ORG_A = '00000000-0000-0000-4000-8000-0000000000a1';
const ORG_B = '00000000-0000-0000-4000-8000-0000000000b1';
const EMP_A = '30000000-0000-0000-4000-8000-0000000000a1';
const EMP_UNLINKED = '30000000-0000-0000-4000-8000-0000000000b1';
const EMP_B = '30000000-0000-0000-4000-8000-0000000000c1';
const NOW = '2026-12-28T12:00:00.000Z';

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return body; },
  };
}

const approvalsModule = await loadTsModule('../src/approvalsQueue.ts');
const { loadApprovalsQueue } = approvalsModule;

const approvalCalls = [];
const loadedQueue = await loadApprovalsQueue({
  organizationId: ORG_A,
  authFetch: async (url) => {
    approvalCalls.push(url);
    return jsonResponse(200, {
      items: [{ proposalId: '70000000-0000-0000-4000-8000-0000000000a1', source: 'send-proposal' }],
      paperclipUnavailable: false,
    });
  },
});
assert(approvalCalls.length === 1, 'approvals_single_request_expected');
assert(approvalCalls[0] === `/api/v1/organizations/${ORG_A}/approvals`, 'approvals_route_mismatch');
assert(loadedQueue.items.length === 1, 'approvals_items_must_survive');
assert(loadedQueue.paperclipUnavailable === false, 'approvals_paperclip_flag_mismatch');

await expectRejects(
  loadApprovalsQueue({
    organizationId: ORG_A,
    authFetch: async () => jsonResponse(404, { error: 'not-found' }),
  }),
  /fila de aprovações ainda não está disponível/i,
  'approvals_404_must_not_render_false_empty_list',
);
await expectRejects(
  loadApprovalsQueue({
    organizationId: ORG_A,
    authFetch: async () => jsonResponse(403, { error: 'forbidden' }),
  }),
  /Somente o dono ou administrador/i,
  'approvals_403_must_fail_closed',
);
await expectRejects(
  loadApprovalsQueue({
    organizationId: ORG_A,
    authFetch: async () => jsonResponse(503, { error: 'unavailable' }),
  }),
  /Não foi possível carregar a fila de aprovações/i,
  'approvals_503_must_fail_closed',
);
await expectRejects(
  loadApprovalsQueue({
    organizationId: ORG_A,
    authFetch: async () => jsonResponse(200, {}),
  }),
  /resposta da fila de aprovações veio incompleta/i,
  'approvals_malformed_payload_must_fail_closed',
);

const workModule = await loadTsModule('../src/workOverview.ts');
const { loadSupervisedWorkOverview, supervisedWorkCounts } = workModule;

const partialCalls = [];
const partialOverview = await loadSupervisedWorkOverview({
  organizationId: ORG_A,
  authFetch: async (url) => {
    partialCalls.push(url);
    if (url === `/api/v1/organizations/${ORG_A}/digital-employees`) {
      return jsonResponse(200, {
        items: [
          { id: EMP_A, name: 'Ana A', work: { available: true } },
          { id: EMP_UNLINKED, name: 'Ana Sem Vínculo', work: { available: false } },
          { id: EMP_B, name: 'Ana B', work: { available: true } },
        ],
      });
    }
    if (url === `/api/v1/organizations/${ORG_A}/digital-employees/${EMP_A}/work`) {
      return jsonResponse(200, {
        items: [{
          id: '40000000-0000-0000-4000-8000-0000000000a1',
          employeeId: EMP_A,
          title: 'Trabalho A',
          description: 'Descrição A',
          state: 'review-ready',
          result: { summary: 'Resumo A', model: 'model-a' },
          createdAt: NOW,
          updatedAt: NOW,
        }],
      });
    }
    if (url === `/api/v1/organizations/${ORG_A}/digital-employees/${EMP_B}/work`) {
      return jsonResponse(503, { error: 'unavailable' });
    }
    throw new Error(`unexpected_url:${url}`);
  },
});
assert(!partialCalls.some((url) => url.includes(EMP_UNLINKED)), 'unlinked_employee_must_not_be_requested');
assert(partialOverview.items.length === 1, 'partial_failure_must_keep_loaded_work');
assert(partialOverview.items[0]?.employeeName === 'Ana A', 'partial_failure_employee_name_mismatch');
assert(partialOverview.unavailableEmployees.length === 2, 'partial_failure_must_report_both_unavailable');
assert(partialOverview.unavailableEmployees.every((item) => typeof item.message === 'string' && item.message.length > 0), 'plain_language_message_required');
assert(!JSON.stringify(partialOverview).includes(ORG_B), 'work_overview_cross_company_leak');

const partialCounts = supervisedWorkCounts(partialOverview, { loading: false, error: false });
assert(partialCounts.running === null && partialCounts.reviewReady === null && partialCounts.uncertain === null, 'partial_counts_must_not_show_false_numbers');
assert(partialCounts.authoritative === false, 'partial_counts_must_be_marked_incomplete');
assert(/incompleta/i.test(partialCounts.note ?? ''), 'partial_counts_need_honest_note');

const emptyButUnavailable = await loadSupervisedWorkOverview({
  organizationId: ORG_A,
  authFetch: async (url) => {
    if (url.endsWith('/digital-employees')) {
      return jsonResponse(200, { items: [{ id: EMP_UNLINKED, name: 'Ana Sem Vínculo', work: { available: false } }] });
    }
    throw new Error(`unexpected_url:${url}`);
  },
});
const emptyCounts = supervisedWorkCounts(emptyButUnavailable, { loading: false, error: false });
assert(emptyButUnavailable.items.length === 0, 'all_unavailable_must_not_invent_items');
assert(emptyCounts.running === null && emptyCounts.reviewReady === null && emptyCounts.uncertain === null, 'all_unavailable_counts_must_not_be_zero');

const loadingCounts = supervisedWorkCounts(undefined, { loading: true, error: false });
const errorCounts = supervisedWorkCounts(undefined, { loading: false, error: true });
assert(loadingCounts.running === null && loadingCounts.reviewReady === null && loadingCounts.uncertain === null, 'loading_counts_must_not_be_zero');
assert(errorCounts.running === null && errorCounts.reviewReady === null && errorCounts.uncertain === null, 'error_counts_must_not_be_zero');
assert(errorCounts.authoritative === false, 'error_counts_must_be_non_authoritative');

const emptySuccess = await loadSupervisedWorkOverview({
  organizationId: ORG_A,
  authFetch: async (url) => {
    if (url.endsWith('/digital-employees')) return jsonResponse(200, { items: [] });
    throw new Error(`unexpected_url:${url}`);
  },
});
const emptySuccessCounts = supervisedWorkCounts(emptySuccess, { loading: false, error: false });
assert(emptySuccessCounts.authoritative === true, 'empty_success_counts_must_be_authoritative');
assert(emptySuccessCounts.running === 0 && emptySuccessCounts.reviewReady === 0 && emptySuccessCounts.uncertain === 0, 'authoritative_zero_is_allowed_only_on_success');

await expectRejects(
  loadSupervisedWorkOverview({
    organizationId: ORG_A,
    authFetch: async () => jsonResponse(403, { error: 'forbidden' }),
  }),
  /acesso a esta empresa não está ativo/i,
  'work_403_must_fail_closed',
);
await expectRejects(
  loadSupervisedWorkOverview({
    organizationId: ORG_A,
    authFetch: async () => jsonResponse(500, { error: 'internal-error' }),
  }),
  /Não conseguimos carregar sua equipe agora/i,
  'work_employees_error_must_use_plain_language',
);

const isolationCalls = [];
const isolationOverview = await loadSupervisedWorkOverview({
  organizationId: ORG_B,
  authFetch: async (url) => {
    isolationCalls.push(url);
    if (url === `/api/v1/organizations/${ORG_B}/digital-employees`) {
      return jsonResponse(200, { items: [{ id: EMP_B, name: 'Ana B', work: { available: true } }] });
    }
    if (url === `/api/v1/organizations/${ORG_B}/digital-employees/${EMP_B}/work`) {
      return jsonResponse(200, { items: [] });
    }
    throw new Error(`unexpected_url:${url}`);
  },
});
assert(isolationCalls.every((url) => url.includes(ORG_B) && !url.includes(ORG_A)), 'work_isolation_must_only_call_selected_company');
assert(isolationOverview.items.length === 0 && isolationOverview.unavailableEmployees.length === 0, 'work_isolation_success_mismatch');

const workPage = await readFile(new URL('../src/pages/WorkPage.tsx', import.meta.url), 'utf8');
const approvalsPage = await readFile(new URL('../src/pages/ApprovalsPage.tsx', import.meta.url), 'utf8');
const workHelper = await readFile(new URL('../src/workOverview.ts', import.meta.url), 'utf8');

for (const fragment of [
  'loadSupervisedWorkOverview',
  'supervisedWorkCounts',
  'value={workCounts.running ?? \'—\'}',
  'Parte da equipe não carregou agora',
  'NÃO CONSEGUIMOS MOSTRAR OS TRABALHOS AGORA.',
  'Não conseguimos carregar os trabalhos agora',
  'O envio automático está desligado neste ambiente.',
]) {
  if (!workPage.includes(fragment)) throw new Error(`work_page_honesty_missing:${fragment}`);
}
if (workPage.includes('Promise.all(')) throw new Error('work_page_all_or_nothing_promise_all_forbidden');
if (!workHelper.includes('Promise.allSettled')) throw new Error('work_helper_must_isolate_with_allSettled');
if (!workHelper.includes('employee.work?.available === false')) throw new Error('work_helper_must_check_work_available');

for (const fragment of [
  'loadApprovalsQueue',
  'O envio automático está desligado neste ambiente.',
]) {
  if (!approvalsPage.includes(fragment)) throw new Error(`approvals_page_honesty_missing:${fragment}`);
}
if (approvalsPage.includes('items: [], unavailable: true')) throw new Error('approvals_404_false_empty_mapping_forbidden');

function userVisibleCopy(source) {
  const copy = [];
  const literal = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
  for (const match of source.matchAll(literal)) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    if (/[A-Za-zÀ-ÿ]/.test(value) && (/\s/.test(value) || /[À-ÿ]/.test(value))) copy.push(value);
  }
  for (const match of source.matchAll(/>([^<>{}]+)</g)) {
    const value = match[1];
    if (/[A-Za-zÀ-ÿ]/.test(value)) copy.push(value);
  }
  return copy;
}

for (const copy of userVisibleCopy(approvalsPage)) {
  if (/\bpaperclip\b/i.test(copy)) {
    throw new Error(`approvals_page_internal_engine_name_leaked:${copy.trim().slice(0, 80)}`);
  }
}
for (const fragment of [
  'Não foi possível confirmar a gravação no CRM com segurança.',
  'Não foi possível concluir a decisão no CRM.',
  'Aprovação registrada, mas a gravação no CRM falhou.',
  'Aprovação registrada; a gravação no CRM ainda está pendente.',
  'Aprovar grava a alteração no CRM uma única vez.',
]) {
  if (!approvalsPage.includes(fragment)) throw new Error(`approvals_page_plain_language_copy_missing:${fragment}`);
}

const plainCopyFiles = {
  'ApprovalsPage.tsx': 'src/pages/ApprovalsPage.tsx',
  'CompanyPage.tsx': 'src/pages/CompanyPage.tsx',
  'OfficePage.tsx': 'src/pages/OfficePage.tsx',
  'WorkPage.tsx': 'src/pages/WorkPage.tsx',
  'StartPage.tsx': 'src/pages/StartPage.tsx',
  'TeamPage.tsx': 'src/pages/TeamPage.tsx',
  'ConversationsPage.tsx': 'src/pages/ConversationsPage.tsx',
  'InviteAcceptancePage.tsx': 'src/pages/InviteAcceptancePage.tsx',
  'RecoveryAccessPage.tsx': 'src/pages/RecoveryAccessPage.tsx',
  'DigitalEmployeeDevelopmentPanel.tsx': 'src/components/DigitalEmployeeDevelopmentPanel.tsx',
  'TeachEmployeeFromWork.tsx': 'src/components/TeachEmployeeFromWork.tsx',
  'DigitalEmployeeWorkPanel.tsx': 'src/components/DigitalEmployeeWorkPanel.tsx',
  'customerGroundingOperation.ts': 'src/customerGroundingOperation.ts',
  'customerWorkOperation.ts': 'src/customerWorkOperation.ts',
  'auth.ts': 'src/auth.ts',
  'groundingSourceStorage.ts': 'src/groundingSourceStorage.ts',
  'LoginPage.tsx': 'src/pages/LoginPage.tsx',
  'OwnerFirstStepsCard.tsx': 'src/components/OwnerFirstStepsCard.tsx',
  'OwnerDaySummaryCard.tsx': 'src/components/OwnerDaySummaryCard.tsx',
  'ownerDaySummary.ts': 'src/ownerDaySummary.ts',
  'ownerScreenReads.ts': 'src/ownerScreenReads.ts',
};
const plainCopySource = {};
for (const [label, path] of Object.entries(plainCopyFiles)) {
  plainCopySource[label] = await readFile(new URL(`../${path}`, import.meta.url), 'utf8');
}

const jargonInOwnerCopy = /\b(paperclip|mastra|owner|admin|canônic[oa]s?|reconcilia\w*|modelo|provedor|servidor|core|plugin|token|llm|tenant\w*|webhook\w*|api|stack|deploy\w*|endpoint\w*|payload\w*|journal|polic(?:y|ies)|prompt\w*|embedding\w*|rag|build|provisionad\w*)\b/i;
for (const [label, source] of Object.entries(plainCopySource)) {
  for (const copy of userVisibleCopy(source)) {
    const hit = jargonInOwnerCopy.exec(copy);
    if (hit) {
      throw new Error(`owner_screen_jargon_leaked:${label}:${hit[0]}:${copy.trim().slice(0, 80)}`);
    }
  }
}

const requiredPlainCopy = {
  'CompanyPage.tsx': [
    'nada que a assistente propuser vira regra oficial sozinho.',
  ],
  'customerGroundingOperation.ts': [
    'precisa ser conferido com segurança.',
  ],
  'OfficePage.tsx': [
    'A conexão real pelo QR Code é feita no primeiro acesso, passo 3',
    'precisa da confirmação do WhatsApp para gravar o vínculo',
    'Nesta tela nada é enviado.',
  ],
  'WorkPage.tsx': [
    'Somente o dono ou administrador pode enviar respostas nesta versão.',
    'A confirmação anterior não vale mais. Atualize Trabalho e revise novamente.',
    'Atualize Trabalho para carregar a confirmação antes de enviar.',
    'confirmação final com o destinatário e o texto exatos.',
    'Confira o destinatário e a mensagem exatos.',
    'até o envio anterior ser conferido com segurança.',
  ],
  'StartPage.tsx': [
    'Somente o dono ou administrador pode contratar um funcionário digital.',
    'Somente o dono ou administrador pode contratar um funcionário digital para',
  ],
  'ApprovalsPage.tsx': [
    'Somente o dono ou administrador pode decidir aprovações nesta empresa.',
    'A confirmação anterior não vale mais. Atualize a fila e revise novamente.',
    'até o envio anterior ser conferido com segurança.',
    'ELUS360 · {item.toolLabel}',
  ],
  'TeamPage.tsx': [
    'A ativação precisa ser conferida antes de tentar novamente.',
    'regras e política aprovadas para sustentá-los.',
  ],
  'DigitalEmployeeDevelopmentPanel.tsx': [
    'Somente o dono ou administrador pode desenvolver esta funcionária.',
    'Esta alteração precisa ser conferida antes de uma nova tentativa.',
  ],
  'TeachEmployeeFromWork.tsx': [
    'Somente o dono ou administrador pode aprovar um aprendizado.',
    'Esta aprovação precisa ser conferida antes de uma nova tentativa.',
  ],
  'DigitalEmployeeWorkPanel.tsx': [
    'para conferir o resultado com segurança.',
    'Este trabalho precisa ser conferido. Não crie outra solicitação;',
  ],
  'customerWorkOperation.ts': [
    'está inválida e precisa ser conferida com segurança.',
  ],
  'ConversationsPage.tsx': [
    'As conversas registradas da empresa aparecerão aqui quando existirem.',
    'Esta visão mostra apenas as 100 mensagens mais recentes.',
    'Quando houver mensagens nesta conversa, elas aparecerão aqui.',
    'sem depender de outra ferramenta de mensagens',
    'Veja as conversas registradas da empresa',
  ],
  'InviteAcceptancePage.tsx': [
    'A Wandora não recebe sua senha. Ela é definida diretamente no serviço de acesso da conta.',
  ],
  'RecoveryAccessPage.tsx': [
    'Sua conta só será liberada na Wandora depois que o serviço de acesso confirmar a nova senha.',
  ],
  'auth.ts': [
    'A sessão recebida do serviço de acesso da conta é inválida.',
    'O acesso à Wandora ainda não foi configurado.',
  ],
  'groundingSourceStorage.ts': [
    'O envio de arquivos ainda não foi configurado.',
  ],
  'LoginPage.tsx': [
    'Acesso somente para contas liberadas pela Wandora',
  ],
  'OwnerFirstStepsCard.tsx': [
    'O QUE JÁ ESTÁ PRONTO E O QUE FALTA.',
    'Não foi possível confirmar tudo agora. Nada foi marcado como pronto sem confirmação.',
    'Esta visão só mostra o que já existe no sistema: não envia, não aprova e não altera nada.',
  ],
  'OwnerDaySummaryCard.tsx': [
    'O SEU DIA, EM RESUMO.',
    'Esta visão só mostra o que as leituras já existentes confirmam. Não envia, não aprova e não altera nada.',
  ],
};
for (const [label, fragments] of Object.entries(requiredPlainCopy)) {
  const source = plainCopySource[label];
  for (const fragment of fragments) {
    if (!source.includes(fragment)) throw new Error(`owner_screen_plain_copy_missing:${label}:${fragment}`);
  }
}

if (!plainCopySource['ApprovalsPage.tsx'].includes("source: 'paperclip'")) {
  throw new Error('approvals_internal_source_identifier_changed');
}
if (!plainCopySource['StartPage.tsx'].includes("activeOrganization.role !== 'owner' && activeOrganization.role !== 'admin'")) {
  throw new Error('start_page_role_identifier_changed');
}
if (!plainCopySource['TeamPage.tsx'].includes("hire?.state === 'reconciliation-required'")) {
  throw new Error('team_page_internal_state_identifier_changed');
}

console.log('WANDORA_WEB_APPROVALS_WORK_HONESTY_V1_OK');
