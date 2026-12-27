import type { PaperclipPluginManifestV1 } from '@paperclipai/plugin-sdk';
import {
  ELUS360_READ_TOOL_NAMES,
  ELUS360_WRITE_TOOL_NAMES,
  TOOL_DEFINITIONS,
} from './elus360.js';

const manifest: PaperclipPluginManifestV1 = {
  id: 'wandora.elus360-v1',
  apiVersion: 1,
  version: '0.1.0',
  displayName: 'Wandora ELUS360 V1',
  description: 'Conector ELUS360 instalável por empresa no Paperclip: leitura de conversas, leads e casos, com escritas de CRM sujeitas a aprovação do dono.',
  author: 'Wandora',
  categories: ['connector'],
  // O host v2026.1221.0 informa versão com prefixo "v" e o comparador de
  // minimumHostVersion do loader rejeita o prefixo; a compatibilidade fica
  // fixada em compatibility.json (commit/imagem Paperclip) e validada no CI.
  capabilities: ['connectors.provide', 'http.outbound', 'activity.log.write', 'secrets.read-ref'],
  entrypoints: { worker: './dist/worker.js' },
  instanceConfigSchema: {
    type: 'object',
    required: ['bridgeToken'],
    properties: {
      bridgeToken: {
        format: 'secret-ref',
        title: 'Token da ponte ELUS360',
        description: 'Referência ao segredo company-scoped wandora.elus360.bridge-token. O valor bruto nunca fica na configuração do plugin.',
      },
    },
    additionalProperties: false,
  },
  apps: [
    {
      schemaVersion: 1,
      slug: 'elus360',
      name: 'ELUS360',
      description: 'Leitura supervisionada do atendimento no ELUS360 e escritas de CRM que só executam depois de aprovação do dono no Paperclip. Não expõe escrita financeira nem envio de mensagens.',
      categories: ['communication', 'data'],
      branding: { logoUrl: '/brands/apps/api-key-generic.svg' },
      urlPatterns: ['https://elus.wandora.com.br/*'],
      docsUrl: 'https://elus.wandora.com.br',
      reviewedTools: {
        reviewedAt: '2026-12-27',
        sourceUrl: 'https://elus.wandora.com.br',
        read: [...ELUS360_READ_TOOL_NAMES],
        write: [...ELUS360_WRITE_TOOL_NAMES],
        destructive: [],
        unlisted: 'destructive',
        quarantineNewEntries: true,
      },
      methods: [
        {
          key: 'bridge',
          label: 'Conectar ELUS360 pela custódia do Paperclip',
          transport: 'plugin',
          auth: 'none',
          ownershipModes: ['customer'],
          whenToUse: 'Use quando a empresa já tem o segredo wandora.elus360.bridge-token na custódia do Paperclip e a configuração do plugin vinculada a ele por secret_ref.',
          guidanceMd: 'O token bruto fica no segredo company-scoped do Paperclip; o plugin guarda apenas secret_ref e resolve o valor no momento da chamada. Ferramentas de leitura são liberadas conforme o papel do agente; toda ferramenta de escrita deve ficar em Ask first (aprovação do dono) e nunca em Allowed. Não há ferramenta financeira nem de envio de mensagem nesta versão.',
          riskTier: 'S3',
          timeoutMs: 30_000,
          tools: { kind: 'static', list: TOOL_DEFINITIONS },
        },
      ],
    },
  ],
};

export default manifest;
