import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, ArrowLeft, ArrowRight, LoaderCircle, ShieldCheck } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { loadOfficeConnections } from '../officeConnections';
import { readCompanyProfile } from '../ownerScreenReads';
import {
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
  const [selected, setSelected] = useState<OwnerOnboardingWhatsappOptionId | null>(null);
  const [riskAcknowledged, setRiskAcknowledged] = useState(false);

  const connectionsQuery = useQuery({
    queryKey: ['office-connections', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => loadOfficeConnections(authFetch, activeOrganization!.id),
  });

  const profileQuery = useQuery({
    queryKey: ['organization-profile', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => readCompanyProfile(authFetch, activeOrganization!.id),
  });

  const view = buildOwnerOnboardingWhatsappView(
    connectionsQuery.isError ? null : connectionsQuery.data ?? null,
    profileQuery.isError ? null : profileQuery.data ?? null,
  );

  const selectOption = (option: OwnerOnboardingWhatsappOptionId) => {
    setSelected(option);
    setRiskAcknowledged(false);
  };

  return (
    <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-6 wandora-pop sm:p-8 lg:p-10">
      <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">primeiro acesso · passo 3 de 5</div>
      <h1 className="wandora-display m-0 mt-4 text-[clamp(2.1rem,6vw,4.2rem)] leading-[.95]">
        CONECTAR O WHATSAPP.
      </h1>
      <p className="m-0 mt-5 max-w-2xl text-base leading-7 text-[#09090b]/70 sm:text-lg sm:leading-8">
        O WhatsApp é obrigatório para a Ana atender seus clientes. Escolha um dos dois caminhos abaixo.
        Nesta versão de teste nenhuma conexão é feita de verdade e nenhuma mensagem é enviada.
      </p>

      <div
        data-testid="owner-onboarding-whatsapp-state"
        className="mt-6 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5"
      >
        {connectionsQuery.isLoading ? (
          <p className="m-0 flex items-center gap-2 text-sm font-black text-[#09090b]/60">
            <LoaderCircle className="size-4 animate-spin" /> Conferindo o estado do WhatsApp…
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="wandora-mono text-[10px] font-black text-[#09090b]/45">estado agora</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#09090b] bg-white px-3 py-1 text-[10px] font-black uppercase tracking-[0.08em]">
                {view.stateLabel}
              </span>
            </div>
            <p className="m-0 mt-2 text-sm leading-6 text-[#09090b]/70">{view.statusCopy}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Link
                to="/office"
                className="inline-flex items-center gap-2 text-sm font-black underline decoration-2 underline-offset-4"
              >
                Abrir Meu Escritório <ArrowRight className="size-4" />
              </Link>
              {connectionsQuery.isError ? (
                <button
                  type="button"
                  onClick={() => void connectionsQuery.refetch()}
                  className="inline-flex h-10 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
                >
                  Tentar novamente
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>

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
          Escolha uma opção acima para ver a simulação. Nada será conectado de verdade.
        </div>
      ) : null}

      {selected === 'qr' ? (
        <section
          data-testid="owner-onboarding-whatsapp-qr-simulation"
          className="mt-6 rounded-3xl border-[2.5px] border-[#09090b] bg-[#f8f4e8] p-5 sm:p-6"
        >
          <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">simulação · qr code</div>
          <h2 className="wandora-display m-0 mt-2 text-2xl leading-none">NENHUM QR REAL FOI GERADO.</h2>
          <label className="mt-4 flex items-start gap-3 text-sm font-bold leading-6">
            <input
              type="checkbox"
              checked={riskAcknowledged}
              onChange={(event) => setRiskAcknowledged(event.target.checked)}
              className="mt-1 size-5 shrink-0 accent-[#09090b]"
            />
            <span>Entendi que o QR Code não é o caminho oficial e que o número pode ser bloqueado.</span>
          </label>
          {riskAcknowledged ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center">
              <div
                role="img"
                aria-label="Espaço reservado para o QR simulado"
                className="grid aspect-square w-full max-w-[10rem] place-items-center rounded-2xl border-[2.5px] border-dashed border-[#09090b] bg-white text-center"
              >
                <span className="wandora-display px-3 text-lg leading-tight">QR<br />SIMULADO</span>
              </div>
              <p className="m-0 text-sm leading-6 text-[#09090b]/70">
                Na conexão real, aqui apareceria o QR Code para ler com o WhatsApp do número da empresa.
                Nesta versão de teste nada foi gerado, nenhum número foi conectado e nenhuma mensagem será enviada.
              </p>
            </div>
          ) : (
            <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/65">
              Marque a confirmação acima para ver a simulação do QR.
            </p>
          )}
        </section>
      ) : null}

      {selected === 'meta' ? (
        <section
          data-testid="owner-onboarding-whatsapp-official-simulation"
          className="mt-6 rounded-3xl border-[2.5px] border-[#09090b] bg-[#f8f4e8] p-5 sm:p-6"
        >
          <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">simulação · caminho oficial</div>
          <h2 className="wandora-display m-0 mt-2 text-2xl leading-none">PRÉVIA DO CADASTRO OFICIAL (NÃO ENVIADO).</h2>
          <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/70">
            Estes são os dados da sua empresa que iriam preenchidos nos formulários da Meta.
            Nada foi aberto, enviado ou cadastrado.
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
            disabled={view.state !== 'connected'}
            onClick={onContinue}
            className={`inline-flex h-14 items-center justify-center gap-2 rounded-2xl border-[2.5px] border-[#09090b] bg-[#d2e823] px-8 text-base font-black wandora-pop-sm wandora-press ${
              view.state === 'connected' ? '' : 'cursor-not-allowed opacity-45'
            }`}
          >
            Continuar <ArrowRight className="size-5" />
          </button>
          <span className="max-w-sm text-xs leading-5 text-[#09090b]/55">
            {view.state === 'connected'
              ? 'O WhatsApp está conectado. Você pode continuar para catálogo e regras.'
              : 'O WhatsApp ainda não está conectado. Esta etapa é obrigatória e fica pendente até a conexão real ser ligada.'}
          </span>
        </div>
      </div>
    </section>
  );
}
