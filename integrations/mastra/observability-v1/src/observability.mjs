// Self-hosted, allowlist-redacted Mastra observability for Wandora.
// No prompt/response content, no Studio, no Mastra memory, no external export.
// Caller supplies a local directory; no network endpoint is accepted.

process.env.MASTRA_TELEMETRY_DISABLED = 'true';

const { Observability, SensitiveDataFilter } = await import('@mastra/observability');
const { WandoraRedactionProcessor, REDACTION_POLICY } = await import('./redaction.mjs');
const {
  SelfHostedJsonlExporter,
  DEFAULT_FILE_NAME,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_FILES,
} = await import('./exporter.mjs');

export { REDACTION_POLICY };
export { WandoraRedactionProcessor, sanitizeExportedSpan, REDACTED } from './redaction.mjs';
export { SelfHostedJsonlExporter, OBSERVABILITY_SCHEMA_VERSION } from './exporter.mjs';

// Defense in depth: even if an upstream span carries credential-like fields,
// the official filter runs after the Wandora allowlist processor.
export const SENSITIVE_FIELDS = Object.freeze([
  'password', 'token', 'secret', 'apikey', 'secretkey', 'accesskey', 'auth', 'authorization',
  'bearer', 'bearertoken', 'jwt', 'credential', 'clientsecret', 'privatekey', 'refresh', 'ssn',
  'prompt', 'instructions', 'response', 'messages', 'message', 'input', 'output', 'content',
  'body', 'text', 'arguments', 'args', 'result', 'results', 'data', 'stack', 'details',
  'requestcontext', 'metadata', 'contact', 'email', 'phone', 'telefone', 'cpf', 'cnpj',
]);

export function buildWandoraObservability({ directory, ...exporterOptions } = {}) {
  const exporter = new SelfHostedJsonlExporter({ directory, ...exporterOptions });
  const processor = new WandoraRedactionProcessor();
  const filter = new SensitiveDataFilter({
    sensitiveFields: [...SENSITIVE_FIELDS],
    redactionToken: '[REDACTED]',
    redactionStyle: 'full',
  });
  const observability = new Observability({
    configs: {
      wandora: {
        serviceName: 'wandora-core',
        sampling: { type: 'always' },
        exporters: [exporter],
        spanOutputProcessors: [processor, filter],
        includeInternalSpans: false,
        serializationOptions: {
          maxStringLength: 256,
          maxDepth: 2,
          maxArrayLength: 10,
          maxObjectKeys: 20,
        },
      },
    },
    sensitiveDataFilter: false,
  });
  return { observability, exporter, processor, filter };
}

export async function createWandoraTracedMastra({ workflows, directory, ...exporterOptions } = {}) {
  if (!workflows || typeof workflows !== 'object') {
    throw new TypeError('workflows must be an object');
  }
  const { Mastra } = await import('@mastra/core/mastra');
  const { observability, exporter, processor, filter } = buildWandoraObservability({ directory, ...exporterOptions });
  const mastra = new Mastra({ workflows, observability });
  return { mastra, observability, exporter, processor, filter };
}
