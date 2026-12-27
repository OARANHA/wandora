import type { ConnectorToolRunContext, PluginContext } from '@paperclipai/plugin-sdk';
import { definePlugin, runWorker } from '@paperclipai/plugin-sdk';
import { Elus360AdapterError, TOOL_DEFINITIONS, executeElus360Tool } from './elus360.js';

type SecretRef = { type: 'secret_ref'; secretId: string; version?: number | 'latest' };

function isSecretRef(value: unknown): value is SecretRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const versionValid = record.version === undefined
    || record.version === 'latest'
    || (typeof record.version === 'number' && Number.isInteger(record.version) && record.version > 0);
  return record.type === 'secret_ref'
    && typeof record.secretId === 'string'
    && record.secretId.trim().length > 0
    && versionValid;
}

async function resolveBridgeToken(ctx: PluginContext, runCtx: ConnectorToolRunContext): Promise<string> {
  const config = await ctx.config.get(runCtx.companyId);
  const ref = config?.bridgeToken;
  if (!isSecretRef(ref)) {
    throw new Elus360AdapterError('missing-credential', 'ELUS360 bridge token secret reference is not configured.');
  }
  const value = await ctx.secrets.resolve(ref, { companyId: runCtx.companyId, configPath: 'bridgeToken' });
  if (typeof value !== 'string' || !value.trim()) {
    throw new Elus360AdapterError('missing-credential', 'ELUS360 bridge token is not configured.');
  }
  return value;
}

const plugin = definePlugin({
  multiCompanyConfig: true,
  async setup(ctx: PluginContext) {
    for (const tool of TOOL_DEFINITIONS) {
      ctx.connectors.register('elus360', tool.name, async (params, runCtx) => {
        let result: unknown;
        try {
          const token = await resolveBridgeToken(ctx, runCtx);
          result = await executeElus360Tool(tool.name, params, {
            token,
            fetch: (input, init) => ctx.http.fetch(input, init),
          });
        } catch (error) {
          if (error instanceof Elus360AdapterError) {
            ctx.logger.warn('wandora_elus360_tool_error', { tool: tool.name, code: error.code });
            throw new Error(`elus360_${error.code}`);
          }
          ctx.logger.warn('wandora_elus360_tool_error', { tool: tool.name, code: 'internal-error' });
          throw new Error('elus360_internal-error');
        }

        if (tool.risk !== 'read') {
          try {
            await ctx.activity.log({
              companyId: runCtx.companyId,
              message: `ELUS360 supervised write executed after gateway authorization: ${tool.name}`,
              entityType: 'tool_connection',
              entityId: runCtx.connection.id,
              metadata: { tool: tool.name, risk: tool.risk },
            });
          } catch {
            ctx.logger.warn('wandora_elus360_activity_log_failed', { tool: tool.name });
          }
        }

        return { content: JSON.stringify(result), data: result };
      });
    }
    ctx.logger.info('wandora_elus360_plugin_ready', { tools: TOOL_DEFINITIONS.length });
  },
  async onHealth() {
    return { status: 'ok', message: 'Wandora ELUS360 V1 ready' };
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
