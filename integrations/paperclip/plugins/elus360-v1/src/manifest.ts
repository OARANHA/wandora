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
  minimumHostVersion: '2026.1221.0',
  capabilities: ['connectors.provide', 'http.outbound', 'activity.log.write'],
  entrypoints: { worker: './dist/worker.js' },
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
          label: 'Token da ponte ELUS360',
          transport: 'plugin',
          auth: 'api_key',
          ownershipModes: ['customer'],
          whenToUse: 'Use quando a empresa tiver um token de ponte ELUS360 com escopo mcp:read e mcp:write, papel agent.',
          guidanceMd: 'O token fica na custódia do Paperclip e é resolvido apenas na chamada. Ferramentas de leitura são liberadas conforme o papel do agente; toda ferramenta de escrita deve ficar em Ask first (aprovação do dono) e nunca em Allowed. Não há ferramenta financeira nem de envio de mensagem nesta versão.',
          riskTier: 'S3',
          timeoutMs: 30_000,
          credentialFields: [
            {
              key: 'token',
              label: 'Token da ponte ELUS360',
              type: 'password',
              required: true,
              secret: true,
              placeholder: 'dsk_...',
              helperMd: 'Token próprio do tenant, com escopo mcp:read e mcp:write. Nunca use token admin nem compartilhe em prompt ou arquivo.',
            },
          ],
          tools: { kind: 'static', list: TOOL_DEFINITIONS },
        },
      ],
    },
  ],
};

export default manifest;
