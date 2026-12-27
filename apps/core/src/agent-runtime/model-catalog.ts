export type ModelSelectionInput = {
  providerId: string;
  modelId: string;
};

export type ApprovedModelSelection = {
  providerId: string;
  modelId: string;
  baseUrl: string;
};

export const APPROVED_MODEL_SELECTIONS: readonly ApprovedModelSelection[] = [
  {
    providerId: 'deepinfra',
    modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
  },
  {
    providerId: 'deepinfra',
    modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
  },
  {
    providerId: 'mistral',
    modelId: 'mistral-small-2603',
    baseUrl: 'https://api.mistral.ai/v1',
  },
];

const PROVIDER_RE = /^[a-z][a-z0-9_-]{1,40}$/;
const MODEL_RE = /^[A-Za-z0-9._/-]{1,160}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function approvedModelSelection(
  value: ModelSelectionInput,
  catalog: readonly ApprovedModelSelection[] = APPROVED_MODEL_SELECTIONS,
): ApprovedModelSelection | null {
  return catalog.find(
    (entry) => entry.providerId === value.providerId && entry.modelId === value.modelId,
  ) ?? null;
}

/**
 * Strict parser for the per-agent model selection arriving from Paperclip.
 * Only providerId/modelId are accepted; base URL is always resolved from Core's allow-list.
 */
export function parseModelSelectionInput(value: unknown): ModelSelectionInput | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.includes('providerId') || !keys.includes('modelId')) return null;
  const providerId = value.providerId;
  const modelId = value.modelId;
  if (typeof providerId !== 'string' || typeof modelId !== 'string') return null;
  if (!PROVIDER_RE.test(providerId) || !MODEL_RE.test(modelId)) return null;
  const selection = { providerId, modelId };
  return approvedModelSelection(selection) ? selection : null;
}

export function resolveApprovedModel(
  selection: ModelSelectionInput | undefined,
  fallback: { providerId: string; modelId: string; baseUrl: string },
  catalog: readonly ApprovedModelSelection[] = APPROVED_MODEL_SELECTIONS,
): ApprovedModelSelection {
  if (!selection) {
    return {
      providerId: fallback.providerId,
      modelId: fallback.modelId,
      baseUrl: fallback.baseUrl,
    };
  }
  const approved = approvedModelSelection(selection, catalog);
  if (!approved) throw new Error('Unsupported model selection.');
  return approved;
}
