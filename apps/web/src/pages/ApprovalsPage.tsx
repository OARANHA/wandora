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

type ApprovalItem = {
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

type ApprovalsResponse = { items: ApprovalItem[] };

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
        return { items: [], unavailable: true };
      }
      if (!response.ok) throw new Error('Não foi possível carregar a fila de aprovações.');
      return { ...(await response.json() as ApprovalsResponse), unavailable: false };
    },
  });

  const decideMutation = useMutation({
    mutationFn: async ({ item, decision }: { item: ApprovalItem; decision: 'approve' | 'reject' }) => {
      setActionError(null);
      setSuccessMessage(null);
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
        return { decision, alreadyDecided: result.alreadyDecided === true };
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
      return { decision, alreadyDecided: false };
    },
    onSuccess: async ({ decision, alreadyDecided }) => {
      setSuccessMessage(decision === 'reject'
        ? 'Proposta recusada. Nenhuma mensagem foi enviada.'
        : alreadyDecided
          ? 'Envio já confirmado anteriormente; nada foi disparado de novo.'
          : 'Proposta aprovada e enviada uma única vez.');
      await queryClient.invalidateQueries({ queryKey: ['approvals', activeOrganization?.id] });
      await queryClient.invalidateQueries({ queryKey: ['attention-required', activeOrganization?.id] });
    },
    onError: (error) => {
      setActionError(error instanceof Error ? error.message : 'Não foi possível concluir a decisão.');
    },
  });

  const items = approvalsQuery.data?.items ?? [];
  const unavailable = approvalsQuery.data?.unavailable === true;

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
          Respostas propostas pela sua funcionária digital que precisam da sua decisão aparecem aqui com o texto exato,
          o destinatário e o canal. Aprovar envia; recusar não envia nada.
        </p>
      </section>

      {actionError ? (
        <div className="rounded-2xl border-2 border-[#09090b] bg-[#fdd030] px-4 py-3 text-sm font-bold">{actionError}</div>
      ) : null}
      {successMessage ? (
        <div className="rounded-2xl border-2 border-[#09090b] bg-[#d2e823] px-4 py-3 text-sm font-bold">{successMessage}</div>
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
            Quando a sua funcionária propuser uma resposta que exige sua decisão, ela aparece nesta fila.
            Esta página não usa exemplos fictícios.
            {unavailable ? ' O envio supervisionado está desabilitado neste ambiente, mas propostas existentes apareceriam aqui.' : ''}
          </p>
        </section>
      ) : (
        <section className="space-y-5">
          {items.map((item) => {
            const blockedMessage = unavailableMessage(item.sendAction);
            const sendReady = item.sendAction.state === 'ready';
            const pendingForItem = decideMutation.isPending && decideMutation.variables?.item.proposalId === item.proposalId;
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
          Aprovar executa o envio canônico uma única vez. Recusar apenas registra a decisão e não chama o canal externo.
          Somente owner ou admin da empresa acessa esta fila.
        </p>
      </aside>
    </div>
  );
}
