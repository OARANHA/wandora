import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, LoaderCircle, MessageCircleMore, ShieldCheck, XCircle } from 'lucide-react';
import { useAuth } from '../AuthProvider';

type HumanSendConfirmation = {
  recipientMasked: string;
  text: string;
  version: string;
};

type ProposalSendAction =
  | { state: 'ready'; confirmation: HumanSendConfirmation }
  | {
      state: 'unavailable';
      reason: 'role-required' | 'channel-unavailable' | 'proposal-not-current' | 'already-sent';
    }
  | { state: 'delivery-uncertain' };

type SupervisedProposalItem = {
  source?: 'send-proposal';
  proposalId: string;
  workItemId: string;
  conversationId: string;
  employeeName: string;
  contactLabel: string;
  channel: string;
  recipientMasked: string;
  text: string;
  rationale: string;
  createdAt: string;
  sendAction: ProposalSendAction;
};

type PaperclipApprovalItem = {
  source: 'paperclip';
  approvalId: string;
  actionRequestId: string;
  toolName: string;
  toolLabel: string;
  title: string;
  summary: string;
  employeeName: string;
  fields: Array<{ label: string; value: string }>;
  createdAt: string;
  detailsAvailable: boolean;
};

type ApprovalItem = SupervisedProposalItem | PaperclipApprovalItem;

type ApprovalsResponse = {
  items: ApprovalItem[];
  paperclipUnavailable?: boolean;
};

type DecisionInput = { item: ApprovalItem; decision: 'approve' | 'reject' };

const dateFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function unavailableMessage(action: ProposalSendAction): string | null {
  if (action.state === 'ready') return null;
  if (action.state === 'delivery-uncertain') {
    return 'Entrega incerta. A Wandora bloqueou o reenvio automático até existir reconciliação segura.';
  }
  if (action.reason === 'role-required') return 'Somente owner ou admin pode decidir aprovações nesta empresa.';
  if (action.reason === 'channel-unavailable') return 'O canal de envio supervisionado não está habilitado neste ambiente; ainda é possível recusar a proposta.';
  if (action.reason === 'already-sent') return 'Esta resposta já foi enviada.';
  return 'A proposta ficou desatualizada e precisa ser recalculada antes de qualquer envio.';
}

function isPaperclipItem(item: ApprovalItem): item is PaperclipApprovalItem {
  return item.source === 'paperclip';
}

export function ApprovalsPage() {
  const { activeOrganization, authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const approvalsQuery = useQuery({
    queryKey: ['approvals', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const response = await authFetch(`/api/v1/organizations/${activeOrganization!.id}/approvals`);
      if (response.status === 403) throw new Error('Somente o dono ou administrador da empresa pode ver aprovações.');
      if (response.status === 404) {
        return { items: [], unavailable: true, paperclipUnavailable: false };
      }
      if (!response.ok) throw new Error('Não foi possível carregar a fila de aprovações.');
      const payload = await response.json() as ApprovalsResponse;
      return {
        items: Array.isArray(payload.items) ? payload.items : [],
        unavailable: false,
        paperclipUnavailable: payload.paperclipUnavailable === true,
      };
    },
  });

  const decideMutation = useMutation({
    mutationFn: async ({ item, decision }: DecisionInput) => {
      setActionError(null);
      setSuccessMessage(null);
      if (isPaperclipItem(item)) {
        const response = await authFetch(
          `/api/v1/organizations/${activeOrganization!.id}/approvals/${item.approvalId}/${decision}`,
          { method: 'POST' },
        );
        if (response.status === 403) throw new Error('Somente o dono ou administrador da empresa pode decidir esta aprovação.');
        if (response.status === 404) throw new Error('Aprovação não encontrada nesta empresa.');
        if (response.status === 400) throw new Error('A decisão enviada não é válida.');
        if (response.status === 409) {
          const payload = await response.json().catch(() => ({})) as { error?: string };
          if (payload.error === 'already-decided') throw new Error('Esta aprovação já foi decidida; nada foi alterado.');
          if (payload.error === 'details-unavailable') throw new Error('Não foi possível carregar o que será gravado. Atualize a fila e revise novamente.');
          throw new Error('Esta aprovação não está mais pendente; nada foi gravado.');
        }
        if (response.status === 502 || response.status === 503) {
          throw new Error('O Paperclip não respondeu de forma segura. Nada foi confirmado; atualize a fila antes de tentar novamente.');
        }
        if (!response.ok) throw new Error('Não foi possível concluir a decisão no Paperclip.');
        const result = await response.json() as {
          alreadyDecided?: boolean;
          executionStatus?: 'executed' | 'failed' | 'pending';
        };
        return {
          source: 'paperclip' as const,
          decision,
          alreadyDecided: result.alreadyDecided === true,
          executionStatus: result.executionStatus,
        };
      }

      if (decision === 'reject') {
        const response = await authFetch(
          `/api/v1/organizations/${activeOrganization!.id}/work/${item.workItemId}/proposals/${item.proposalId}/reject`,
          { method: 'POST' },
        );
        if (response.status === 403) throw new Error('Somente o dono ou administrador da empresa pode recusar esta proposta.');
        if (response.status === 404) throw new Error('Proposta não encontrada nesta empresa.');
        if (response.status === 409) {
          const payload = await response.json().catch(() => ({})) as { error?: string };
          if (payload.error === 'already-decided') throw new Error('Esta proposta já foi decidida; nada foi alterado.');
          throw new Error('Esta proposta não está mais pendente; nada foi enviado.');
        }
        if (!response.ok) throw new Error('Não foi possível recusar a proposta.');
        const result = await response.json() as { alreadyDecided?: boolean };
        return { source: 'send-proposal' as const, decision, alreadyDecided: result.alreadyDecided === true };
      }
      if (item.sendAction.state !== 'ready') {
        throw new Error(unavailableMessage(item.sendAction) ?? 'Envio supervisionado indisponível.');
      }
      const response = await authFetch(
        `/api/v1/organizations/${activeOrganization!.id}/work/${item.workItemId}/proposals/${item.proposalId}/send`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ confirmationVersion: item.sendAction.confirmation.version }),
        },
      );
      if (response.status === 403) throw new Error('Somente o dono ou administrador da empresa pode aprovar este envio.');
      if (response.status === 404) throw new Error('Proposta não encontrada nesta empresa.');
      if (response.status === 400) throw new Error('A confirmação canônica não é mais válida. Atualize a fila e revise novamente.');
      if (response.status === 409) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        if (payload.error === 'delivery-uncertain') throw new Error('Entrega incerta. A Wandora bloqueou o reenvio automático.');
        if (payload.error === 'confirmation-stale') throw new Error('O destinatário ou o texto mudaram desde a revisão. Atualize a fila e revise novamente.');
        if (payload.error === 'send-unavailable') throw new Error('O canal não está disponível para este envio supervisionado.');
        throw new Error('A proposta não pode mais ser enviada neste estado.');
      }
      if (!response.ok) throw new Error('Não foi possível concluir o envio supervisionado.');
      return { source: 'send-proposal' as const, decision, alreadyDecided: false };
    },
    onSuccess: async (result) => {
      if (result.source === 'paperclip') {
        if (result.decision === 'reject') {
          setSuccessMessage('Escrita no CRM recusada. Nada foi gravado e nenhuma ação foi executada.');
        } else if (result.executionStatus === 'failed') {
          setSuccessMessage('Aprovação registrada, mas a gravação no CRM falhou no Paperclip. Verifique o Escritório.');
        } else if (result.alreadyDecided) {
          setSuccessMessage('Esta aprovação já tinha sido decidida; nada foi executado de novo.');
        } else if (result.executionStatus === 'pending') {
          setSuccessMessage('Aprovação registrada; a execução ainda está pendente no Paperclip.');
        } else {
          setSuccessMessage('Escrita aprovada e executada uma única vez no CRM.');
        }
      } else {
        setSuccessMessage(result.decision === 'reject'
          ? 'Proposta recusada. Nenhuma mensagem foi enviada.'
          : result.alreadyDecided
            ? 'Envio já confirmado anteriormente; nada foi disparado de novo.'
            : 'Proposta aprovada e enviada uma única vez.');
      }
      await queryClient.invalidateQueries({ queryKey: ['approvals', activeOrganization?.id] });
      await queryClient.invalidateQueries({ queryKey: ['attention-required', activeOrganization?.id] });
    },
    onError: (error) => {
      setActionError(error instanceof Error ? error.message : 'Não foi possível concluir a decisão.');
    },
  });

  const items = approvalsQuery.data?.items ?? [];
  const unavailable = approvalsQuery.data?.unavailable === true;
  const paperclipUnavailable = approvalsQuery.data?.paperclipUnavailable === true;

  return (
    <div className="space-y-7">
      <section>
        <div className="inline-flex rounded-full border-2 border-[#09090b] bg-[#d2e823] px-3 py-1.5 wandora-pop-sm">
          <span className="wandora-mono text-[9px] font-black">aprovações · estado real</span>
        </div>
        <h1 className="wandora-display m-0 mt-4 max-w-4xl text-[clamp(2.35rem,4.2vw,4rem)] leading-[0.96] text-[#09090b]">
          NADA SAI <span className="inline-block rounded-xl bg-[#fdd030] px-2">SEM VOCÊ.</span>
        </h1>
        <p className="m-0 mt-4 max-w-2xl text-[15px] leading-7 text-[#09090b]/60">
          Respostas propostas pela sua funcionária digital e escritas no CRM que precisam da sua decisão aparecem aqui
          com o texto e os dados exatos. Aprovar executa uma única vez; recusar não envia nada e não grava nada.
        </p>
      </section>

      {actionError ? (
        <div className="rounded-2xl border-2 border-[#09090b] bg-[#fdd030] px-4 py-3 text-sm font-bold">{actionError}</div>
      ) : null}
      {successMessage ? (
        <div className="rounded-2xl border-2 border-[#09090b] bg-[#d2e823] px-4 py-3 text-sm font-bold">{successMessage}</div>
      ) : null}
      {paperclipUnavailable ? (
        <div className="rounded-2xl border-2 border-[#09090b] bg-white px-4 py-3 text-sm font-bold">
          Não foi possível carregar as aprovações de escrita no CRM agora. As demais aprovações continuam abaixo;
          atualize a página antes de decidir qualquer escrita no CRM.
        </div>
      ) : null}

      {approvalsQuery.isLoading ? (
        <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-8 text-center wandora-pop">
          <LoaderCircle className="mx-auto size-6 animate-spin" />
          <p className="m-0 mt-3 text-sm font-bold">Carregando aprovações pendentes...</p>
        </section>
      ) : approvalsQuery.isError ? (
        <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-8 text-center wandora-pop">
          <h2 className="wandora-display m-0 text-2xl">NÃO FOI POSSÍVEL CARREGAR APROVAÇÕES.</h2>
          <p className="m-0 mx-auto mt-3 max-w-xl text-sm leading-6 text-[#09090b]/55">
            {approvalsQuery.error instanceof Error ? approvalsQuery.error.message : 'Tente novamente.'}
          </p>
          <button
            type="button"
            onClick={() => void approvalsQuery.refetch()}
            className="mt-5 inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-4 py-2.5 text-sm font-black wandora-pop-sm wandora-press"
          >
            Tentar novamente <ArrowRight className="size-4" />
          </button>
        </section>
      ) : items.length === 0 ? (
        <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-8 text-center wandora-pop">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl border-2 border-[#09090b] bg-[#d2e823]">
            <CheckCircle2 className="size-6" />
          </span>
          <div className="wandora-mono mt-5 text-[10px] font-black text-[#09090b]/45">SEM APROVAÇÃO INVENTADA.</div>
          <h2 className="wandora-display m-0 mt-2 text-3xl">NENHUMA APROVAÇÃO PENDENTE.</h2>
          <p className="m-0 mx-auto mt-3 max-w-xl text-sm leading-6 text-[#09090b]/55">
            Quando a sua funcionária propuser uma resposta ou uma escrita no CRM que exige sua decisão, ela aparece nesta fila.
            Esta página não usa exemplos fictícios.
            {unavailable ? ' O envio supervisionado está desabilitado neste ambiente, mas propostas existentes apareceriam aqui.' : ''}
          </p>
        </section>
      ) : (
        <section className="space-y-5">
          {items.map((item) => {
            if (isPaperclipItem(item)) {
              const mutationItem = decideMutation.isPending ? decideMutation.variables?.item : undefined;
              const pendingForItem = mutationItem !== undefined
                && mutationItem.source === 'paperclip'
                && mutationItem.approvalId === item.approvalId;
              const canApprove = item.detailsAvailable === true;
              return (
                <article key={`paperclip:${item.approvalId}`} className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-6 wandora-pop">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">escrita no CRM aguardando decisão</div>
                      <h2 className="m-0 mt-2 text-xl font-black">{item.employeeName} pediu autorização para uma escrita no CRM</h2>
                      <p className="m-0 mt-1 text-xs font-bold text-[#09090b]/45">
                        ELUS360 · {item.toolLabel} · {dateFormatter.format(new Date(item.createdAt))}
                      </p>
                    </div>
                    <span className="rounded-full border-2 border-[#09090b] bg-[#fdd030] px-3 py-1.5 text-xs font-black">Aguardando você</span>
                  </div>

                  <p className="m-0 mt-4 max-w-2xl text-sm leading-6 text-[#09090b]/65">{item.summary}</p>

                  <div className="mt-5 rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4">
                    <div className="mb-3 flex items-center gap-2 text-xs font-black text-[#09090b]/55">
                      <MessageCircleMore className="size-4" /> O que será gravado no CRM
                    </div>
                    {item.fields.length > 0 ? (
                      <dl className="m-0 grid gap-2">
                        {item.fields.map((field, index) => (
                          <div key={`${field.label}:${index}`} className="grid gap-1 sm:grid-cols-[minmax(150px,0.8fr)_2fr] sm:gap-3">
                            <dt className="m-0 text-xs font-black text-[#09090b]/55">{field.label}</dt>
                            <dd className="m-0 whitespace-pre-wrap break-words text-sm leading-6 text-[#09090b]">{field.value}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="m-0 text-sm leading-6 text-[#09090b]/65">Detalhes da gravação indisponíveis no momento.</p>
                    )}
                  </div>

                  {!canApprove ? (
                    <div className="mt-4 flex items-start gap-2 rounded-xl border-2 border-[#09090b]/15 bg-white px-3 py-2.5 text-xs leading-5 text-[#09090b]/60">
                      <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                      <span>Não foi possível carregar o que será gravado. Atualize a fila antes de aprovar; recusar continua permitido.</span>
                    </div>
                  ) : null}

                  <div className="mt-5 flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={!canApprove || pendingForItem}
                      onClick={() => decideMutation.mutate({ item, decision: 'approve' })}
                      className="inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-4 py-2.5 text-sm font-black wandora-pop-sm wandora-press disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {pendingForItem ? <LoaderCircle className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                      Aprovar e gravar
                    </button>
                    <button
                      type="button"
                      disabled={pendingForItem}
                      onClick={() => decideMutation.mutate({ item, decision: 'reject' })}
                      className="inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-white px-4 py-2.5 text-sm font-black disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <XCircle className="size-4" />
                      Recusar sem gravar
                    </button>
                  </div>
                </article>
              );
            }

            const blockedMessage = unavailableMessage(item.sendAction);
            const sendReady = item.sendAction.state === 'ready';
            const mutationItem = decideMutation.isPending ? decideMutation.variables?.item : undefined;
            const pendingForItem = mutationItem !== undefined
              && mutationItem.source !== 'paperclip'
              && mutationItem.proposalId === item.proposalId;
            return (
              <article key={item.proposalId} className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-6 wandora-pop">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">resposta supervisionada aguardando decisão</div>
                    <h2 className="m-0 mt-2 text-xl font-black">{item.employeeName} propôs uma resposta</h2>
                    <p className="m-0 mt-1 text-xs font-bold text-[#09090b]/45">
                      Para {item.contactLabel} · {item.channel} · {item.recipientMasked} · {dateFormatter.format(new Date(item.createdAt))}
                    </p>
                  </div>
                  <span className="rounded-full border-2 border-[#09090b] bg-[#fdd030] px-3 py-1.5 text-xs font-black">Aguardando você</span>
                </div>

                <div className="mt-5 rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-black text-[#09090b]/55">
                    <MessageCircleMore className="size-4" /> Texto exato que será enviado
                  </div>
                  <p className="m-0 whitespace-pre-wrap text-sm leading-6 text-[#09090b]">{item.text}</p>
                </div>
                <p className="m-0 mt-3 text-xs leading-5 text-[#09090b]/55">Motivo da proposta: {item.rationale}</p>

                {!sendReady && blockedMessage ? (
                  <div className="mt-4 flex items-start gap-2 rounded-xl border-2 border-[#09090b]/15 bg-white px-3 py-2.5 text-xs leading-5 text-[#09090b]/60">
                    <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                    <span>{blockedMessage}</span>
                  </div>
                ) : null}

                <div className="mt-5 flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={!sendReady || pendingForItem}
                    onClick={() => decideMutation.mutate({ item, decision: 'approve' })}
                    className="inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-4 py-2.5 text-sm font-black wandora-pop-sm wandora-press disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {pendingForItem ? <LoaderCircle className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                    Aprovar e enviar
                  </button>
                  <button
                    type="button"
                    disabled={pendingForItem}
                    onClick={() => decideMutation.mutate({ item, decision: 'reject' })}
                    className="inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-white px-4 py-2.5 text-sm font-black disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <XCircle className="size-4" />
                    Recusar sem enviar
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      <aside className="rounded-3xl border-[2.5px] border-[#09090b] bg-[#09090b] p-6 text-white wandora-pop">
        <div className="flex items-center gap-2 text-[#d2e823]">
          <ShieldCheck className="size-5" />
          <span className="font-black">Controle humano preservado</span>
        </div>
        <p className="m-0 mt-3 text-sm leading-6 text-white/60">
          Aprovar executa a ação canônica uma única vez no mecanismo nativo do Paperclip. Recusar apenas registra a decisão
          e não grava nem envia nada. Somente owner ou admin da empresa acessa esta fila.
        </p>
      </aside>
    </div>
  );
}
