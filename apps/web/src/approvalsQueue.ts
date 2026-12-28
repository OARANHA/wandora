export type ApprovalsQueueResult<T> = {
  items: T[];
  paperclipUnavailable: boolean;
};

export async function loadApprovalsQueue<T>(args: {
  organizationId: string;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}): Promise<ApprovalsQueueResult<T>> {
  const response = await args.authFetch(`/api/v1/organizations/${args.organizationId}/approvals`);
  if (response.status === 403) {
    throw new Error('Somente o dono ou administrador da empresa pode ver aprovações.');
  }
  if (response.status === 404) {
    throw new Error('A fila de aprovações ainda não está disponível neste ambiente. Nada foi carregado e nada foi alterado.');
  }
  if (!response.ok) {
    throw new Error('Não foi possível carregar a fila de aprovações agora. Tente de novo em instantes.');
  }
  let payload: { items?: unknown; paperclipUnavailable?: unknown };
  try {
    payload = await response.json() as { items?: unknown; paperclipUnavailable?: unknown };
  } catch {
    throw new Error('Não conseguimos ler a fila de aprovações agora. Atualize a página.');
  }
  if (!payload || !Array.isArray(payload.items)) {
    throw new Error('A resposta da fila de aprovações veio incompleta. Atualize a página.');
  }
  return {
    items: payload.items as T[],
    paperclipUnavailable: payload.paperclipUnavailable === true,
  };
}
