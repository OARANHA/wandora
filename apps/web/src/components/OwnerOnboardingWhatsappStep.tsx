import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, ArrowLeft, ArrowRight, LoaderCircle, ShieldCheck } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import {
  loadWhatsappQrImage,
  loadWhatsappStatus,
  revokeWhatsappConnection,
  startWhatsappQrConnection,
  type OfficeWhatsappStatus,
} from '../officeWhatsapp';
import { readCompanyProfile } from '../ownerScreenReads';
import {
  buildOwnerOnboardingWhatsappConnectionView,
  buildOwnerOnboardingWhatsappView,
  type OwnerOnboardingWhatsappOptionId,
} from '../ownerOnboarding';

export function OwnerOnboardingWhatsappStep({
  onBack,
  onContinue,
}: {
  onBack: () => void;
  onContinue: () => void;
}) {
  const { activeOrganization, authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<OwnerOnboardingWhatsappOptionId | null>(null);
  const [riskAcknowledged, setRiskAcknowledged] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const organizationId = activeOrganization?.id ?? '';

  const statusQuery = useQuery({
    queryKey: ['whatsapp-connection-status', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => loadWhatsappStatus(authFetch, organizationId),
    refetchInterval: (query) => (query.state.data?.state === 'pending' ? 3000 : false),
  });

  const profileQuery = useQuery({
    queryKey: ['organization-profile', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => readCompanyProfile(authFetch, organizationId),
  });

  const connection = buildOwnerOnboardingWhatsappConnectionView(
    statusQuery.isError ? null : statusQuery.data ?? null,
  );
  const view = buildOwnerOnboardingWhatsappView(
    null,
    profileQuery.isError ? null : profileQuery.data ?? null,
  );

  const qrQuery = useQuery({
    queryKey: ['whatsapp-connection-qr', organizationId],
    enabled: Boolean(organizationId)
      && selected === 'qr'
      && connection.qrAvailable
      && !connection.continueEnabled,
    queryFn: () => loadWhatsappQrImage(authFetch, organizationId),
    retry: false,
    refetchInterval: 8000,
  });

  const startMutation = useMutation({
    mutationFn: () => startWhatsappQrConnection(authFetch, organizationId),
    onSuccess: (next: OfficeWhatsappStatus) => {
      setActionError(null);
      setNotice(null);
      queryClient.setQueryData(['whatsapp-connection-status', organizationId], next);
    },
    onError: (error: unknown) => {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Não foi possível iniciar a conexão do WhatsApp agora. Nada foi conectado.',
      );
    },
  });

  const revokeMutation = useMutation({
    mutationFn: () => revokeWhatsappConnection(authFetch, organizationId),
    onSuccess: (result) => {
      setConfirmRevoke(false);
      setActionError(null);
      setNotice(
        result.providerConfirmed
          ? 'WhatsApp desconectado e vínculo encerrado.'
          : 'Vínculo encerrado neste painel, mas não foi possível confirmar a desconexão no WhatsApp. Nada está conectado aqui; tente novamente.',
      );
      void statusQuery.refetch();
    },
    onError: (error: unknown) => {
      setConfirmRevoke(false);
      setActionError(
        error instanceof Error
          ? error.message
          : 'Não foi possível desconectar o WhatsApp agora. Tente novamente.',
      );
      void statusQuery.refetch();
    },
  });

  const selectOption = (option: OwnerOnboardingWhatsappOptionId) => {
    setSelected(option);
    setRiskAcknowledged(false);
    setConfirmRevoke(false);
    setActionError(null);
    setNotice(null);
  };

  const handleStartQr = () => {
    if (!riskAcknowledged || !connection.canStartQr || startMutation.isPending) return;
    startMutation.mutate();
  };

  const handleContinue = () => {
    if (!connection.continueEnabled) return;
    onContinue();
  };

  return (
    <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-6 wandora-pop sm:p-8 lg:p-10">
      <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">primeiro acesso · passo 3 de 5</div>
      <h1 className="wandora-display m-0 mt-4 text-[clamp(2.1rem,6vw,4.2rem)] leading-[.95]">
        CONECTAR O WHATSAPP.
      </h1>
      <p className="m-0 mt-5 max-w-2xl text-base leading-7 text-[#09090b]/70 sm:text-lg sm:leading-8">
        O WhatsApp é obrigatório para a Ana atender seus clientes. Escolha um dos dois caminhos abaixo.
        A conexão por QR Code é real e só libera o próximo passo depois que o WhatsApp confirmar que o
        número está conectado. Nenhuma mensagem é enviada por esta tela.
      </p>

      <div
        data-testid="owner-onboarding-whatsapp-state"
        className="mt-6 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5"
      >
        {statusQuery.isLoading ? (
          <p className="m-0 flex items-center gap-2 text-sm font-black text-[#09090b]/60">
            <LoaderCircle className="size-4 animate-spin" /> Conferindo o estado do WhatsApp…
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="wandora-mono text-[10px] font-black text-[#09090b]/45">estado agora</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#09090b] bg-white px-3 py-1 text-[10px] font-black uppercase tracking-[0.08em]">
                {connection.stateLabel}
              </span>
            </div>
            <p className="m-0 mt-2 text-sm leading-6 text-[#09090b]/70">{connection.statusCopy}</p>
            {connection.bindingLabel ? (
              <p className="m-0 mt-2 text-sm font-black text-[#09090b]">{connection.bindingLabel}</p>
            ) : null}
            {statusQuery.isError && statusQuery.error instanceof Error ? (
              <p className="m-0 mt-2 text-sm font-bold leading-6 text-[#09090b]/70">
                {statusQuery.error.message}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Link
                to="/office"
                className="inline-flex items-center gap-2 text-sm font-black underline decoration-2 underline-offset-4"
              >
                Abrir Meu Escritório <ArrowRight className="size-4" />
              </Link>
              {statusQuery.isError || connection.state === 'unavailable' ? (
                <button
                  type="button"
                  onClick={() => void statusQuery.refetch()}
                  className="inline-flex h-10 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
                >
                  Tentar novamente
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>

      {actionError ? (
        <div
          role="alert"
          data-testid="owner-onboarding-whatsapp-error"
          className="mt-4 rounded-2xl border-2 border-[#09090b] bg-[#fdd030] p-4 text-sm font-black leading-6"
        >
          {actionError}
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          data-testid="owner-onboarding-whatsapp-notice"
          className="mt-4 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-4 text-sm font-bold leading-6"
        >
          {notice}
        </div>
      ) : null}

      <div
        role="radiogroup"
        aria-label="Escolha como conectar o WhatsApp"
        className="mt-6 grid gap-5 md:grid-cols-2"
      >
        {view.options.map((option) => {
          const active = selected === option.id;
          return (
            <label
              key={option.id}
              data-whatsapp-option={option.id}
              className={`flex cursor-pointer flex-col rounded-3xl border-[2.5px] border-[#09090b] p-5 wandora-pop transition-colors ${
                active ? 'bg-[#d2e823]' : 'bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <input
                  type="radio"
                  name="owner-onboarding-whatsapp-option"
                  value={option.id}
                  checked={active}
                  onChange={() => selectOption(option.id)}
                  className="mt-1 size-5 shrink-0 accent-[#09090b]"
                />
                <span className="rounded-full border-2 border-[#09090b] bg-white px-3 py-1 text-[10px] font-black uppercase tracking-[0.06em]">
                  {option.badge}
                </span>
              </div>
              <div className="mt-4">
                <div className="wandora-mono text-[10px] font-black text-[#09090b]/50">{option.eyebrow}</div>
                <h2 className="wandora-display m-0 mt-1.5 text-[clamp(1.6rem,3vw,2.1rem)] leading-none">
                  {option.title}
                </h2>
              </div>
              <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/70">{option.summary}</p>
              {option.risk ? (
                <div role="note" className="mt-4 flex items-start gap-2 rounded-2xl border-2 border-[#09090b] bg-white p-3">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={2.4} />
                  <p className="m-0 text-sm font-black leading-6">{option.risk}</p>
                </div>
              ) : null}
              <ul className="m-0 mt-4 list-none space-y-2 p-0">
                {option.details.map((detail) => (
                  <li key={detail} className="flex gap-2 text-sm leading-6 text-[#09090b]/75">
                    <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-[#09090b]" />
                    <span>{detail}</span>
                  </li>
                ))}
              </ul>
            </label>
          );
        })}
      </div>

      {selected === null ? (
        <div className="mt-6 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-5 text-sm font-bold leading-6 text-[#09090b]/60">
          Escolha uma opção acima para ver o estado real da conexão. Nada é conectado sem a sua confirmação.
        </div>
      ) : null}

      {selected === 'qr' ? (
        <section
          data-testid="owner-onboarding-whatsapp-qr"
          className="mt-6 rounded-3xl border-[2.5px] border-[#09090b] bg-[#f8f4e8] p-5 sm:p-6"
        >
          <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">conexão real · QR Code</div>
          <h2 className="wandora-display m-0 mt-2 text-2xl leading-none">
            CONECTE O NÚMERO PELO QR CODE.
          </h2>
          <label className="mt-4 flex items-start gap-3 text-sm font-bold leading-6">
            <input
              type="checkbox"
              checked={riskAcknowledged}
              onChange={(event) => setRiskAcknowledged(event.target.checked)}
              className="mt-1 size-5 shrink-0 accent-[#09090b]"
            />
            <span>Entendi que o QR Code não é o caminho oficial e que o número pode ser bloqueado.</span>
          </label>

          {connection.continueEnabled ? (
            <div className="mt-4 rounded-2xl border-2 border-[#09090b] bg-white p-4">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 size-5 shrink-0" />
                <div>
                  <p className="m-0 text-sm font-black">WhatsApp conectado e vínculo confirmado.</p>
                  <p className="m-0 mt-1 text-sm leading-6 text-[#09090b]/70">
                    O vínculo só foi gravado depois que o WhatsApp confirmou a conexão. Você pode
                    continuar para catálogo e regras ou desconectar quando quiser.
                  </p>
                  {connection.bindingLabel ? (
                    <p className="m-0 mt-2 text-xs font-bold text-[#09090b]/60">{connection.bindingLabel}</p>
                  ) : null}
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                {!confirmRevoke ? (
                  <button
                    type="button"
                    onClick={() => setConfirmRevoke(true)}
                    className="inline-flex h-11 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
                  >
                    Desconectar
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={revokeMutation.isPending}
                      onClick={() => revokeMutation.mutate()}
                      className="inline-flex h-11 items-center justify-center rounded-xl border-2 border-[#09090b] bg-[#fdd030] px-4 text-sm font-black wandora-pop-sm wandora-press disabled:opacity-50"
                    >
                      {revokeMutation.isPending ? 'Desconectando…' : 'Confirmar desconexão'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(false)}
                      className="inline-flex h-11 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
                    >
                      Cancelar
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : !connection.canStartQr ? (
            <p className="m-0 mt-4 rounded-2xl border-2 border-[#09090b]/20 bg-white p-4 text-sm font-bold leading-6 text-[#09090b]/70">
              {connection.statusCopy}
            </p>
          ) : (
            <div className="mt-4">
              <button
                type="button"
                disabled={!riskAcknowledged || startMutation.isPending}
                onClick={handleStartQr}
                className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-5 text-sm font-black wandora-pop-sm wandora-press disabled:cursor-not-allowed disabled:opacity-45"
              >
                {startMutation.isPending ? 'Gerando QR Code…' : 'Gerar QR Code'}
              </button>
              {!riskAcknowledged ? (
                <p className="m-0 mt-2 text-xs leading-5 text-[#09090b]/55">
                  Marque a confirmação acima para gerar o QR Code real.
                </p>
              ) : null}

              {connection.qrAvailable ? (
                <div className="mt-4 grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center">
                  <div className="grid aspect-square w-full max-w-[10rem] place-items-center overflow-hidden rounded-2xl border-[2.5px] border-[#09090b] bg-white p-2">
                    {qrQuery.isLoading ? (
                      <LoaderCircle className="size-6 animate-spin" />
                    ) : qrQuery.isError ? (
                      <span className="p-2 text-center text-xs font-bold leading-5 text-[#09090b]/60">
                        QR Code indisponível agora.
                      </span>
                    ) : qrQuery.data ? (
                      <img
                        data-testid="owner-onboarding-whatsapp-qr-image"
                        src={qrQuery.data}
                        alt="QR Code real para conectar o WhatsApp"
                        className="size-full rounded-xl object-contain"
                      />
                    ) : (
                      <span className="p-2 text-center text-xs font-bold leading-5 text-[#09090b]/60">
                        Carregando o QR Code…
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="m-0 text-sm leading-6 text-[#09090b]/70">
                      Abra o WhatsApp no celular da empresa, entre em Aparelhos conectados e leia este
                      código. O passo só avança quando o WhatsApp confirmar que o número está conectado.
                    </p>
                    {qrQuery.isError && qrQuery.error instanceof Error ? (
                      <p className="m-0 mt-2 text-sm font-bold leading-6 text-[#09090b]/70">
                        {qrQuery.error.message}
                      </p>
                    ) : null}
                    {qrQuery.isError ? (
                      <button
                        type="button"
                        onClick={() => void qrQuery.refetch()}
                        className="mt-3 inline-flex h-10 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
                      >
                        Tentar novamente
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : connection.state === 'pending' ? (
                <p className="m-0 mt-4 flex items-center gap-2 text-sm font-bold leading-6 text-[#09090b]/65">
                  <LoaderCircle className="size-4 animate-spin" /> Preparando o QR Code…
                </p>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {selected === 'meta' ? (
        <section
          data-testid="owner-onboarding-whatsapp-official-soon"
          className="mt-6 rounded-3xl border-[2.5px] border-[#09090b] bg-[#f8f4e8] p-5 sm:p-6"
        >
          <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">caminho oficial · em breve</div>
          <h2 className="wandora-display m-0 mt-2 text-2xl leading-none">WHATSAPP OFICIAL (EM BREVE).</h2>
          <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/70">
            O caminho oficial da Meta ainda não está disponível por aqui. Nada foi aberto, enviado ou
            cadastrado, e não existe botão para simular um cadastro.
          </p>
          <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/70">
            PRÉVIA DO CADASTRO OFICIAL (NÃO ENVIADO). Quando este caminho abrir, os formulários da Meta
            irão preenchidos com os dados abaixo.
          </p>
          {profileQuery.isLoading ? (
            <p className="m-0 mt-4 text-sm font-bold text-[#09090b]/55">Conferindo os dados da empresa…</p>
          ) : view.prefill.available ? (
            <dl className="m-0 mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border-2 border-[#09090b] bg-white p-3">
                <dt className="wandora-mono text-[9px] font-black text-[#09090b]/45">nome da empresa</dt>
                <dd className="m-0 mt-1 text-sm font-black">{view.prefill.companyName}</dd>
              </div>
              <div className="rounded-2xl border-2 border-[#09090b] bg-white p-3">
                <dt className="wandora-mono text-[9px] font-black text-[#09090b]/45">ramo</dt>
                <dd className="m-0 mt-1 text-sm font-black">{view.prefill.segment ?? 'Não informado'}</dd>
              </div>
              <div className="rounded-2xl border-2 border-[#09090b] bg-white p-3">
                <dt className="wandora-mono text-[9px] font-black text-[#09090b]/45">telefone</dt>
                <dd className="m-0 mt-1 text-sm font-black">{view.prefill.phone}</dd>
              </div>
              <div className="rounded-2xl border-2 border-[#09090b] bg-white p-3">
                <dt className="wandora-mono text-[9px] font-black text-[#09090b]/45">e-mail</dt>
                <dd className="m-0 mt-1 text-sm font-black break-words">{view.prefill.email}</dd>
              </div>
            </dl>
          ) : (
            <p className="m-0 mt-4 flex items-start gap-2 rounded-2xl border-2 border-[#09090b] bg-white p-4 text-sm font-bold leading-6">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" /> {view.prefill.message}
            </p>
          )}
        </section>
      ) : null}

      <div className="mt-8 flex flex-col gap-3 border-t-2 border-[#09090b]/10 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl border-[2.5px] border-[#09090b] bg-white px-6 text-base font-black wandora-pop-sm wandora-press"
        >
          <ArrowLeft className="size-5" /> Voltar
        </button>
        <div className="flex flex-col gap-1 sm:items-end">
          <button
            type="button"
            disabled={!connection.continueEnabled}
            onClick={handleContinue}
            className={`inline-flex h-14 items-center justify-center gap-2 rounded-2xl border-[2.5px] border-[#09090b] bg-[#d2e823] px-8 text-base font-black wandora-pop-sm wandora-press ${
              connection.continueEnabled ? '' : 'cursor-not-allowed opacity-45'
            }`}
          >
            Continuar <ArrowRight className="size-5" />
          </button>
          <span className="max-w-sm text-xs leading-5 text-[#09090b]/55">
            {connection.continueEnabled
              ? 'O WhatsApp está conectado. Você pode continuar para catálogo e regras.'
              : connection.state === 'pending'
                ? 'A leitura do QR Code ainda não foi confirmada. Esta etapa é obrigatória e fica pendente até o WhatsApp confirmar a conexão.'
                : 'O WhatsApp ainda não está conectado. Esta etapa é obrigatória e fica pendente até a conexão real ser confirmada.'}
          </span>
        </div>
      </div>
    </section>
  );
}
