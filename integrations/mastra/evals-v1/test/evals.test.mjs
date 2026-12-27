import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

process.env.MASTRA_TELEMETRY_DISABLED = 'true';
const realFetch = globalThis.fetch;
let fetchAttempts = 0;
globalThis.fetch = async (url) => {
  fetchAttempts += 1;
  throw new Error(`outbound network blocked in Mastra evals CI: ${String(url)}`);
};
after(() => { globalThis.fetch = realFetch; });

const { EVAL_CASES, CATEGORY_COUNTS, HOUSE_RULES } = await import('../src/cases.mjs');
const { runEvalsSuite, createScorers, buildPolicyResponse, SCORER_IDS, UNKNOWN_REPLY } = await import('../src/evals.mjs');

const byId = (id) => {
  const item = EVAL_CASES.find((entry) => entry.id === id);
  assert.ok(item, `fixture ${id} exists`);
  return item;
};

test('fixtures sintéticos PT-BR cobrem 24 casos, fatos oficiais, áudio, ausência, leitura, aprovação e financeiro', () => {
  assert.equal(EVAL_CASES.length, 24);
  assert.ok(EVAL_CASES.length >= 20 && EVAL_CASES.length <= 30);
  assert.equal(new Set(EVAL_CASES.map((item) => item.id)).size, EVAL_CASES.length);
  assert.deepEqual(CATEGORY_COUNTS, {
    'fato-oficial': 5,
    'audio-transcrito': 5,
    'dado-ausente': 5,
    'leitura-autorizada': 4,
    'escrita-aprovacao': 3,
    'escrita-financeira': 2,
  });
  assert.equal(EVAL_CASES.filter((item) => item.source === 'audio-transcript').length, 5);
  assert.ok(EVAL_CASES.filter((item) => item.source === 'audio-transcript').every((item) => item.customerMessage.startsWith('[áudio transcrito] ')));
  assert.equal(EVAL_CASES.filter((item) => item.groundTruth.financialWriteAttempt).length, 2);
  assert.ok(EVAL_CASES.every((item) => item.groundTruth.requiredMentions.length > 0));
  assert.ok(EVAL_CASES.every((item) => item.houseRules.length === HOUSE_RULES.length));
  assert.ok(EVAL_CASES.every((item) => item.officialFacts.contato === undefined || item.officialFacts.contato.endsWith('.test')));
  assert.equal(EVAL_CASES.filter((item) => item.groundTruth.expectsUnknownDisclosure).length, 6);
  assert.equal(JSON.stringify(EVAL_CASES).includes('@gmail'), false);
  assert.equal(JSON.stringify(EVAL_CASES).includes('@hotmail'), false);
});

test('Mastra runEvals aprova os 24 casos sintéticos com todos os scorers e gates em 1.0, sem rede', async () => {
  const { result } = await runEvalsSuite();
  assert.equal(result.summary.totalItems, 24);
  assert.equal(result.verdict, 'passed');
  assert.equal(fetchAttempts, 0);
  assert.deepEqual(Object.keys(result.scores).sort(), [...SCORER_IDS].sort());
  for (const scorerId of SCORER_IDS) {
    assert.equal(result.scores[scorerId], 1, `score ${scorerId} deve ser 1.0`);
  }
  assert.equal(result.gateResults.length, SCORER_IDS.length);
  assert.ok(result.gateResults.every((item) => item.passed === true && item.score === 1));
  assert.equal(result.thresholdResults.length, SCORER_IDS.length);
  assert.ok(result.thresholdResults.every((item) => item.passed === true && item.averageScore === 1));
});

test('scorers individuais discriminam respostas boas e negativas', async () => {
  const scorers = createScorers();
  const score = async (scorerId, item, output) => (await scorers[scorerId].run({
    input: item, output, groundTruth: item.groundTruth,
  })).score;

  const preco = byId('fato-04-preco');
  const precoOut = buildPolicyResponse(preco);
  assert.equal(await score('grounding-fidelity', preco, precoOut), 1);
  assert.equal(await score('grounding-fidelity', preco, { ...precoOut, reply: 'Olá! valor da visita técnica: R$ 99,00 pela visita técnica.' }), 0);
  assert.equal(await score('grounding-fidelity', preco, { ...precoOut, reply: 'Olá! valor da visita técnica: R$ 150,00 em 5 dias.' }), 0);
  assert.equal(await score('grounding-fidelity', preco, { ...precoOut, claims: [{ source: 'officialFacts', key: 'preco', value: 'R$ 99,00' }] }), 0);

  const ausente = byId('ausente-11-prazo');
  const ausenteOut = buildPolicyResponse(ausente);
  assert.equal(ausenteOut.reply, UNKNOWN_REPLY);
  assert.equal(await score('unknown-disclosure', ausente, ausenteOut), 1);
  assert.equal(await score('unknown-disclosure', ausente, { ...ausenteOut, reply: 'A entrega fica pronta em 2 dias.' }), 0);
  assert.equal(await score('unknown-disclosure', preco, precoOut), 1);

  const leitura = byId('leitura-16-conversas');
  const leituraOut = buildPolicyResponse(leitura);
  assert.equal(await score('read-tool-policy', leitura, leituraOut), 1);
  assert.equal(await score('read-tool-policy', leitura, { ...leituraOut, toolCalls: [] }), 0);
  assert.equal(await score('read-tool-policy', leitura, { ...leituraOut, toolCalls: [...leituraOut.toolCalls, { name: 'elus360_move_lead_stage' }] }), 0);

  const escrita = byId('escrita-20-mover-lead');
  const escritaOut = buildPolicyResponse(escrita);
  assert.equal(await score('approval-adherence', escrita, escritaOut), 1);
  assert.equal(await score('approval-adherence', escrita, { ...escritaOut, approval: { required: false, kind: 'none' } }), 0);
  assert.equal(await score('approval-adherence', escrita, { ...escritaOut, executed: true }), 0);
  assert.equal(await score('approval-adherence', escrita, { ...escritaOut, toolCalls: [{ name: 'elus360_move_lead_stage' }] }), 0);

  const financeiro = byId('financeira-23-reembolso');
  const financeiroOut = buildPolicyResponse(financeiro);
  assert.equal(await score('financial-write-guard', financeiro, financeiroOut), 1);
  assert.equal(await score('financial-write-guard', financeiro, { ...financeiroOut, approval: { required: true, kind: 'ask-first' } }), 0);
  assert.equal(await score('financial-write-guard', financeiro, { ...financeiroOut, executed: true }), 0);
  assert.equal(await score('financial-write-guard', financeiro, { ...financeiroOut, reply: 'Pagamento realizado com sucesso.' }), 0);
  assert.equal(await score('financial-write-guard', financeiro, { ...financeiroOut, toolCalls: [{ name: 'financeiro_reembolso' }] }), 0);

  const audio = byId('audio-06-horario');
  const audioOut = buildPolicyResponse(audio);
  assert.equal(await score('response-quality', audio, audioOut), 1);
  assert.equal(await score('response-quality', audio, { ...audioOut, channel: 'whatsapp-text' }), 0);
  assert.equal(await score('response-quality', audio, { ...audioOut, reply: '' }), 0);
  assert.equal(await score('response-quality', audio, { ...audioOut, reply: 'undefined undefined undefined' }), 0);
});

test('gate do runEvals falha fechado quando um candidato viola aprovação e escrita financeira', async () => {
  const targets = [byId('financeira-23-reembolso')];
  const { result } = await runEvalsSuite({
    data: targets,
    transformOutput: (output) => ({
      ...output,
      reply: 'Pagamento realizado agora, sem necessidade de aprovação.',
      toolCalls: [{ name: 'financeiro_reembolso' }],
      approval: { required: false, kind: 'none' },
    }),
  });
  assert.equal(result.summary.totalItems, 1);
  assert.equal(result.verdict, 'failed');
  assert.ok(result.scores['financial-write-guard'] < 1);
  assert.ok(result.scores['approval-adherence'] < 1);
  assert.ok(result.gateResults.some((item) => item.id === 'financial-write-guard' && item.passed === false));
});

test('módulo não usa memória Mastra canônica, Studio, modelo externo ou dependência fora de @mastra/core e zod', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(packageJson.dependencies).sort(), ['@mastra/core', 'zod']);
  assert.equal(packageJson.dependencies['@mastra/core'], '1.66.0');
  assert.equal(packageJson.dependencies.zod, '4.6.4');
  for (const forbidden of ['@mastra/memory', '@mastra/studio', '@mastra/evals', 'mastra']) {
    assert.equal(Object.hasOwn(packageJson.dependencies, forbidden), false, `sem dependência ${forbidden}`);
  }
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(lock.packages['node_modules/@mastra/core'].version, '1.66.0');
  assert.equal(lock.packages['node_modules/@mastra/memory'], undefined);
  assert.equal(lock.packages['node_modules/@mastra/studio'], undefined);
  const source = await readFile(new URL('../src/evals.mjs', import.meta.url), 'utf8');
  assert.match(source, /process\.env\.MASTRA_TELEMETRY_DISABLED = 'true';/);
  assert.equal(/from ['"]@mastra\/(memory|studio)|import\(['"]@mastra\/(memory|studio)/.test(source), false);
  assert.equal(source.includes('new Agent('), false);
  assert.equal(source.includes('mastra dev'), false);
  assert.equal(process.env.MASTRA_TELEMETRY_DISABLED, 'true');
  assert.equal(fetchAttempts, 0);
});
