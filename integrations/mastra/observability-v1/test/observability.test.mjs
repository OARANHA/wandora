import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.MASTRA_TELEMETRY_DISABLED = 'true';
const realFetch = globalThis.fetch;
let fetchAttempts = 0;
globalThis.fetch = async (url) => {
  fetchAttempts += 1;
  throw new Error(`outbound network blocked in Mastra observability CI: ${String(url)}`);
};
after(() => { globalThis.fetch = realFetch; });

const { z } = await import('zod');
const { createStep, createWorkflow } = await import('@mastra/core/workflows');
const {
  REDACTION_POLICY,
  REDACTED,
  SENSITIVE_FIELDS,
  WandoraRedactionProcessor,
  SelfHostedJsonlExporter,
  OBSERVABILITY_SCHEMA_VERSION,
  sanitizeExportedSpan,
  createWandoraTracedMastra,
} = await import('../src/observability.mjs');

const SECRETS = [
  'PROMPT-CONFIDENCIAL-CLIENTE',
  'RESPOSTA-CONFIDENCIAL-ANA',
  'maria@example.test',
  '+5511999998888',
  'sk-live-secret-token-1234567890',
  'ARGUMENTO-SENSIVEL-DO-TOOL',
  'RESULTADO-SENSIVEL-DA-FERRAMENTA',
  'STACK-COM-CAMINHO-PRIVADO',
  'CONTEXTO-REQUEST-SENSIVEL',
];

function syntheticSpan() {
  const start = new Date('2026-12-27T12:00:00.000Z');
  const end = new Date('2026-12-27T12:00:01.250Z');
  return {
    id: 'span-abc_123',
    traceId: 'a'.repeat(32),
    parentSpanId: 'parent-1',
    name: 'tool_call:elus360_list_conversations',
    type: 'tool_call',
    startTime: start,
    endTime: end,
    isRootSpan: false,
    isEvent: false,
    input: {
      prompt: `PROMPT-CONFIDENCIAL-CLIENTE ${SECRETS[2]} ${SECRETS[3]}`,
      arguments: { token: SECRETS[4], detail: SECRETS[5] },
    },
    output: {
      content: `RESPOSTA-CONFIDENCIAL-ANA ${SECRETS[6]}`,
    },
    requestContext: { email: SECRETS[2], prompt: SECRETS[0] },
    attributes: {
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
      provider: 'deepinfra',
      toolName: 'elus360_list_conversations',
      success: true,
      usage: { inputTokens: 120, outputTokens: 42, cachedInputTokens: 80, totalTokens: 162 },
      prompt: SECRETS[0],
      instructions: SECRETS[0],
      availableTools: [{ name: 'x', description: SECRETS[1] }],
      arguments: { secret: SECRETS[5] },
      authorization: SECRETS[4],
    },
    metadata: {
      runId: 'run-123',
      workflowId: 'wf-observability',
      toolName: 'elus360_list_conversations',
      secret: SECRETS[4],
      contact: SECRETS[2],
      conversationId: 'conversation-private-id',
      nested: { prompt: SECRETS[0] },
    },
    errorInfo: {
      name: 'Error',
      message: `falhou com ${SECRETS[0]}`,
      stack: `Error: ${SECRETS[7]}`,
      code: 'ERR_SAFE_CODE',
      details: { token: SECRETS[4] },
    },
    tags: ['cliente:maria'],
    entityId: 'agent-private-id',
    entityName: 'Ana',
    entityVersionId: 'v1',
    isInternal: false,
  };
}

test('sanitizeExportedSpan aplica allowlist e nunca deixa prompt, resposta, argumentos, segredo ou PII saírem', () => {
  const span = syntheticSpan();
  const safe = sanitizeExportedSpan(span);
  const serialized = JSON.stringify(safe);
  for (const secret of SECRETS) {
    assert.equal(serialized.includes(secret), false, `segredo vazou: ${secret}`);
  }
  assert.equal(serialized.includes('conversation-private-id'), false);
  assert.equal(serialized.includes('agent-private-id'), false);
  assert.equal(serialized.includes('cliente:maria'), false);
  assert.equal(serialized.includes('Ana'), false);
  assert.equal(safe.policy, REDACTION_POLICY);
  assert.equal(safe.id, 'span-abc_123');
  assert.equal(safe.traceId, 'a'.repeat(32));
  assert.equal(safe.parentSpanId, 'parent-1');
  assert.equal(safe.name, 'tool_call:elus360_list_conversations');
  assert.equal(safe.type, 'tool_call');
  assert.equal(safe.durationMs, 1250);
  assert.deepEqual(safe.input, { redacted: true });
  assert.deepEqual(safe.output, { redacted: true });
  assert.deepEqual(safe.requestContext, { redacted: true });
  assert.deepEqual(safe.attributes, {
    usage: { inputTokens: 120, outputTokens: 42, cachedInputTokens: 80, totalTokens: 162 },
    model: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
    provider: 'deepinfra',
    toolName: 'elus360_list_conversations',
    success: true,
  });
  assert.deepEqual(safe.metadata, {
    runId: 'run-123',
    workflowId: 'wf-observability',
    toolName: 'elus360_list_conversations',
  });
  assert.deepEqual(safe.error, { redacted: true, name: 'Error', code: 'ERR_SAFE_CODE' });
  assert.equal(Object.hasOwn(safe, 'tags'), false);
  assert.equal(Object.hasOwn(safe, 'entityId'), false);
  assert.equal(Object.hasOwn(safe, 'entityName'), false);
  assert.throws(() => sanitizeExportedSpan(null), /span must be an object/);
});

test('WandoraRedactionProcessor muta o span no lugar, remove conteúdo e preserva apenas estrutura segura', async () => {
  const processor = new WandoraRedactionProcessor();
  const span = syntheticSpan();
  const result = processor.process(span);
  assert.equal(result, span);
  const serialized = JSON.stringify(result);
  for (const secret of SECRETS) assert.equal(serialized.includes(secret), false);
  assert.deepEqual(result.input, { redacted: true });
  assert.deepEqual(result.output, { redacted: true });
  assert.deepEqual(result.requestContext, { redacted: true });
  assert.equal(result.errorInfo.code, 'ERR_SAFE_CODE');
  assert.equal(result.tags, undefined);
  assert.equal(result.entityId, undefined);
  assert.equal(processor.process(undefined), undefined);
  assert.equal(processor.process(null), null);
  await processor.shutdown();

  // JSON strings e objetos aninhados também são filtrados sem parsing inseguro.
  const withJson = {
    id: 's2', traceId: 'b'.repeat(32), name: 'name-with spaces and maria@example.test', type: 'GENERIC!',
    input: JSON.stringify({ prompt: SECRETS[0], authorization: SECRETS[4] }),
    attributes: { usage: { inputTokens: '999', secret: SECRETS[4] }, nested: { prompt: SECRETS[0] } },
    metadata: { runId: `run com espaço ${SECRETS[0]}`, success: true, count: 3 },
  };
  const filtered = sanitizeExportedSpan(withJson);
  const filteredText = JSON.stringify(filtered);
  assert.equal(filteredText.includes(SECRETS[0]), false);
  assert.equal(filteredText.includes(SECRETS[4]), false);
  assert.equal(filtered.type, 'unknown');
  assert.equal(filtered.name, 'unknown');
  assert.equal(filtered.attributes, undefined);
  assert.deepEqual(filtered.metadata, { success: true });
});

test('SelfHostedJsonlExporter grava apenas span_ended redigido, rotaciona de forma limitada e falha fechado em escrita', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wandora-obsv-'));
  try {
    const exporter = new SelfHostedJsonlExporter({
      directory: dir,
      clock: () => new Date('2026-12-27T12:00:00.000Z'),
      maxBytes: 450,
      maxFiles: 2,
    });
    await exporter.exportTracingEvent({ type: 'span_started', exportedSpan: syntheticSpan() });
    await exporter.exportTracingEvent({ type: 'span_updated', exportedSpan: syntheticSpan() });
    await exporter.exportTracingEvent(null);
    await exporter.exportTracingEvent({ type: 'span_ended', exportedSpan: null }); // sanitização falha fechada
    await exporter.flush();
    assert.equal(exporter.stats.writtenCount, 0);
    assert.equal(exporter.stats.droppedCount, 1);
    assert.equal(exporter.stats.lastErrorCode, 'write-failed');
    await assert.rejects(() => stat(exporter.filePath), /ENOENT/);

    for (let index = 0; index < 6; index += 1) {
      const span = syntheticSpan();
      span.id = `span-${index}`;
      await exporter.exportTracingEvent({ type: 'span_ended', exportedSpan: span });
    }
    await exporter.flush();
    await exporter.shutdown();
    const firstLine = JSON.parse((await readFile(exporter.filePath, 'utf8')).trim().split('\n')[0]);
    assert.equal(firstLine.schemaVersion, OBSERVABILITY_SCHEMA_VERSION);
    assert.equal(firstLine.policy, REDACTION_POLICY);
    assert.equal(firstLine.eventType, 'span_ended');
    const files = (await readdir(dir)).sort();
    assert.ok(files.includes('spans.jsonl'));
    assert.ok(files.includes('spans.jsonl.1'));
    assert.ok(files.includes('spans.jsonl.2'));
    assert.equal(files.includes('spans.jsonl.3'), false);
    assert.ok(files.length <= 3);
    for (const file of files) {
      const content = await readFile(path.join(dir, file), 'utf8');
      for (const secret of SECRETS) assert.equal(content.includes(secret), false, `segredo vazou em ${file}`);
      for (const line of content.trim().split('\n').filter(Boolean)) {
        const record = JSON.parse(line);
        assert.equal(record.eventType, 'span_ended');
        assert.equal(record.span.policy, REDACTION_POLICY);
      }
    }
    assert.equal((await stat(exporter.filePath)).mode & 0o777, 0o600);
    assert.equal(exporter.stats.writtenCount, 6);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  assert.throws(() => new SelfHostedJsonlExporter({ directory: '' }), /directory is required/);
  assert.throws(() => new SelfHostedJsonlExporter({ directory: '/tmp', fileName: '../escape' }), /plain file name/);
  const base = await mkdtemp(path.join(tmpdir(), 'wandora-obsv-fail-'));
  try {
    const notDir = path.join(base, 'not-a-directory');
    await writeFile(notDir, 'x');
    await chmod(notDir, 0o600);
    const failed = new SelfHostedJsonlExporter({ directory: notDir });
    await failed.exportTracingEvent({ type: 'span_ended', exportedSpan: syntheticSpan() });
    await failed.flush();
    assert.equal(failed.stats.writtenCount, 0);
    assert.equal(failed.stats.droppedCount, 1);
    assert.equal(failed.stats.lastErrorCode, 'write-failed');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('integração real: workflow Mastra com Observability + exporter self-hosted não exporta prompt/resposta/PII e não abre rede', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wandora-obsv-int-'));
  const inputSchema = z.object({ prompt: z.string(), token: z.string() });
  const outputSchema = z.object({ reply: z.string(), secret: z.string() });
  const workflow = createWorkflow({
    id: 'wandora-observability-test-v1',
    inputSchema,
    outputSchema,
  }).then(createStep({
    id: 'wandora-observability-step-v1',
    inputSchema,
    outputSchema,
    execute: async ({ inputData }) => ({
      reply: `RESPOSTA-CONFIDENCIAL-ANA ${inputData.prompt}`,
      secret: inputData.token,
    }),
  })).commit();
  const { mastra, observability, exporter } = await createWandoraTracedMastra({
    workflows: { observabilidadeTeste: workflow },
    directory: dir,
    maxBytes: 100_000,
    maxFiles: 2,
  });
  try {
    const run = await mastra.getWorkflow('observabilidadeTeste').createRun();
    const result = await run.start({
      inputData: {
        prompt: 'PROMPT-CONFIDENCIAL-CLIENTE maria@example.test +5511999998888',
        token: 'sk-live-secret-token-1234567890',
      },
    });
    assert.equal(result.status, 'success');
    await observability.flush();
    const content = await readFile(exporter.filePath, 'utf8');
    const lines = content.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
    assert.ok(lines.length >= 1, 'workflow deve gerar pelo menos um span');
    for (const secret of SECRETS.slice(0, 5)) {
      assert.equal(content.includes(secret), false, `conteúdo vazou no JSONL: ${secret}`);
    }
    assert.ok(lines.some((line) => line.span.type === 'workflow_run' || line.span.type === 'workflow_step'));
    assert.ok(lines.some((line) => line.span.type === 'workflow_step'
      && line.span.input?.redacted === true
      && line.span.output?.redacted === true));
    assert.ok(lines.every((line) => line.schemaVersion === OBSERVABILITY_SCHEMA_VERSION));
    assert.ok(lines.every((line) => line.policy === REDACTION_POLICY));
    assert.equal(fetchAttempts, 0);
  } finally {
    await observability.shutdown();
    await rm(dir, { recursive: true, force: true });
  }
});

test('módulo não adiciona Studio, memória, exporter externo, OTel ou rede; dependências ficam fixadas', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@mastra/core', '@mastra/observability', 'zod']);
  assert.equal(pkg.dependencies['@mastra/core'], '1.66.0');
  assert.equal(pkg.dependencies['@mastra/observability'], '1.25.3');
  assert.equal(pkg.dependencies.zod, '4.6.4');
  assert.equal(pkg.devDependencies, undefined);
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(lock.packages['node_modules/@mastra/core'].version, '1.66.0');
  assert.equal(lock.packages['node_modules/@mastra/observability'].version, '1.25.3');
  for (const forbidden of [
    'node_modules/@mastra/memory', 'node_modules/@mastra/studio', 'node_modules/@mastra/otel-exporter',
    'node_modules/@mastra/langfuse', 'node_modules/@mastra/braintrust', 'node_modules/@mastra/arize',
    'node_modules/mastra',
  ]) {
    assert.equal(lock.packages[forbidden], undefined, `lock não pode conter ${forbidden}`);
  }
  const sourceDir = new URL('../src/', import.meta.url);
  const files = await readdir(sourceDir);
  let combined = '';
  for (const file of files.filter((name) => name.endsWith('.mjs'))) {
    combined += await readFile(new URL(file, sourceDir), 'utf8');
  }
  assert.match(combined, /process\.env\.MASTRA_TELEMETRY_DISABLED = 'true';/);
  for (const forbidden of [
    /@mastra\/(memory|studio|otel-exporter|langfuse|braintrust|arize)/,
    /MastraPlatformExporter|MastraStorageExporter|OtelExporter|LangfuseExporter|ConsoleExporter/,
    /mastra dev/i,
    /fetch\s*\(/,
    /https?:\/\//i,
    /node:(http|https|net|tls|dgram)/,
  ]) {
    assert.equal(forbidden.test(combined), false, `proibido no código: ${forbidden}`);
  }
  assert.match(combined, /SensitiveDataFilter/);
  assert.match(combined, /SelfHostedJsonlExporter/);
  assert.ok(SENSITIVE_FIELDS.includes('prompt') && SENSITIVE_FIELDS.includes('response'));
  assert.equal(REDACTED, '[REDACTED]');
  assert.equal(process.env.MASTRA_TELEMETRY_DISABLED, 'true');
  assert.equal(fetchAttempts, 0);
});
