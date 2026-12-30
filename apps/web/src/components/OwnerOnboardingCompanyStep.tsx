import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, Building2, LoaderCircle } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { readCompanyProfile } from '../ownerScreenReads';
import {
  buildOwnerOnboardingCompany,
  loadOwnerOnboardingGrounding,
  validateOwnerOnboardingCompanyDraft,
  type OwnerOnboardingCompanyDraft,
} from '../ownerOnboarding';

const FACTS_PREVIEW_LIMIT = 5;

export function OwnerOnboardingCompanyStep({
  onBack,
  onContinue,
}: {
  onBack: () => void;
  onContinue: () => void;
}) {
  const { activeOrganization, authFetch } = useAuth();
  const [draft, setDraft] = useState<OwnerOnboardingCompanyDraft>({
    name: '',
    segment: '',
    sells: '',
    hours: '',
  });
  const [prefilled, setPrefilled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const profileQuery = useQuery({
    queryKey: ['organization-profile', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => readCompanyProfile(authFetch, activeOrganization!.id),
  });

  const groundingQuery = useQuery({
    queryKey: ['organization-grounding', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => loadOwnerOnboardingGrounding(authFetch, activeOrganization!.id),
  });

  useEffect(() => {
    if (prefilled || profileQuery.isLoading || profileQuery.data === undefined) return;
    const view = buildOwnerOnboardingCompany(profileQuery.data);
    setDraft(view.fields);
    setPrefilled(true);
  }, [prefilled, profileQuery.data, profileQuery.isLoading]);

  const companyView = buildOwnerOnboardingCompany(
    profileQuery.isError ? null : profileQuery.data ?? null,
  );
  const facts = groundingQuery.data ?? [];

  const patch = (values: Partial<OwnerOnboardingCompanyDraft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...values }));
  };

  const handleContinue = () => {
    const validation = validateOwnerOnboardingCompanyDraft(draft);
    if (validation) {
      setError(validation);
      return;
    }
    setError(null);
    onContinue();
  };

  return (
    <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-6 wandora-pop sm:p-8 lg:p-10">
      <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">primeiro acesso · passo 2 de 5</div>
      <h1 className="wandora-display m-0 mt-4 text-[clamp(2.1rem,6vw,4.2rem)] leading-[.95]">
        SUA EMPRESA.
      </h1>
      <p className="m-0 mt-5 max-w-2xl text-base leading-7 text-[#09090b]/70 sm:text-lg sm:leading-8">
        Confira e complete o básico sobre o seu negócio: nome, ramo, o que a empresa vende e o expediente.
      </p>

      <div className="mt-6 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
        <p className="m-0 text-sm font-black">Nesta versão de teste, nada é salvo por esta tela.</p>
        <p className="m-0 mt-1.5 text-sm leading-6 text-[#09090b]/65">
          O que você digitar fica só nesta tela. Para alterar os dados oficiais da empresa, use a página Empresa.
        </p>
        <Link
          to="/company"
          className="mt-3 inline-flex items-center gap-2 text-sm font-black underline decoration-2 underline-offset-4"
        >
          Abrir Empresa <ArrowRight className="size-4" />
        </Link>
      </div>

      {profileQuery.isLoading ? (
        <div className="mt-6 flex items-center gap-3 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-5 text-sm font-bold text-[#09090b]/60">
          <LoaderCircle className="size-5 animate-spin" /> Conferindo os dados da empresa…
        </div>
      ) : null}

      {profileQuery.isError ? (
        <div className="mt-6 rounded-2xl border-2 border-[#09090b] bg-[#fdd030] p-5">
          <p className="m-0 text-sm font-black">Não foi possível confirmar os dados da empresa agora.</p>
          <p className="m-0 mt-1.5 text-sm leading-6 text-[#09090b]/70">
            Nada foi presumido. Você pode preencher só para testar o fluxo; nada será salvo.
          </p>
          <button
            type="button"
            onClick={() => void profileQuery.refetch()}
            className="mt-4 inline-flex h-11 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
          >
            Tentar novamente
          </button>
        </div>
      ) : null}

      {!profileQuery.isLoading && !profileQuery.isError && companyView.message ? (
        <div className="mt-6 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
          <p className="m-0 text-sm leading-6 font-bold text-[#09090b]/75">{companyView.message}</p>
        </div>
      ) : null}

      <div className="mt-8 grid gap-5">
        <label className="grid gap-2">
          <span className="flex items-center gap-2 text-sm font-black">
            <Building2 className="size-4" /> Nome da empresa
          </span>
          <input
            type="text"
            value={draft.name}
            disabled={profileQuery.isLoading}
            onChange={(event) => patch({ name: event.target.value })}
            placeholder="Como a sua empresa é conhecida"
            className="h-14 w-full rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] px-4 text-base font-bold outline-none focus:border-[#d2e823] disabled:opacity-50"
          />
        </label>

        <label className="grid gap-2">
          <span className="text-sm font-black">Ramo ou segmento</span>
          <input
            type="text"
            value={draft.segment}
            disabled={profileQuery.isLoading}
            onChange={(event) => patch({ segment: event.target.value })}
            placeholder="Ex.: clínica, loja de roupas, assistência técnica"
            className="h-14 w-full rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] px-4 text-base font-bold outline-none focus:border-[#d2e823] disabled:opacity-50"
          />
        </label>

        <label className="grid gap-2">
          <span className="text-sm font-black">O que a empresa vende</span>
          <textarea
            value={draft.sells}
            onChange={(event) => patch({ sells: event.target.value })}
            rows={3}
            placeholder="Ex.: roupas femininas, consertos elétricos, consultas e exames"
            className="w-full rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] px-4 py-3 text-base font-bold outline-none focus:border-[#d2e823]"
          />
        </label>

        <label className="grid gap-2">
          <span className="text-sm font-black">Horário de atendimento (expediente)</span>
          <textarea
            value={draft.hours}
            onChange={(event) => patch({ hours: event.target.value })}
            rows={2}
            placeholder="Ex.: segunda a sexta, das 8h às 18h; sábado das 8h às 12h"
            className="w-full rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] px-4 py-3 text-base font-bold outline-none focus:border-[#d2e823]"
          />
        </label>
      </div>

      {error ? (
        <p role="alert" className="m-0 mt-4 rounded-2xl border-2 border-[#09090b] bg-[#fdd030] px-4 py-3 text-sm font-black">
          {error}
        </p>
      ) : null}

      <div className="mt-8 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
        <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">informações já registradas na empresa</div>
        {groundingQuery.isLoading ? (
          <p className="m-0 mt-2 text-sm font-bold text-[#09090b]/55">Conferindo as informações já registradas…</p>
        ) : groundingQuery.isError ? (
          <div>
            <p className="m-0 mt-2 text-sm leading-6 text-[#09090b]/70">
              Não foi possível carregar as informações já registradas agora. Nada foi presumido.
            </p>
            <button
              type="button"
              onClick={() => void groundingQuery.refetch()}
              className="mt-3 inline-flex h-10 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
            >
              Tentar novamente
            </button>
          </div>
        ) : facts.length === 0 ? (
          <p className="m-0 mt-2 text-sm leading-6 text-[#09090b]/65">
            Nenhuma informação da empresa foi registrada ainda. Você pode registrar depois em Empresa.
          </p>
        ) : (
          <>
            <ul className="m-0 mt-2 list-none space-y-2 p-0">
              {facts.slice(0, FACTS_PREVIEW_LIMIT).map((fact) => (
                <li key={fact.id} className="rounded-xl border-2 border-[#09090b]/15 bg-white px-3 py-2 text-sm leading-6 text-[#09090b]/75">
                  {fact.content}
                </li>
              ))}
            </ul>
            {facts.length > FACTS_PREVIEW_LIMIT ? (
              <p className="m-0 mt-2 text-xs leading-5 text-[#09090b]/50">
                Mostrando as {FACTS_PREVIEW_LIMIT} primeiras de {facts.length} informações registradas. Veja todas em Empresa.
              </p>
            ) : null}
          </>
        )}
      </div>

      <div className="mt-8 flex flex-col gap-3 border-t-2 border-[#09090b]/10 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl border-[2.5px] border-[#09090b] bg-white px-6 text-base font-black wandora-pop-sm wandora-press"
        >
          <ArrowLeft className="size-5" /> Voltar
        </button>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Link
            to="/"
            className="inline-flex h-14 items-center justify-center rounded-2xl border-[2.5px] border-[#09090b] bg-white px-6 text-base font-black wandora-pop-sm wandora-press"
          >
            Fazer depois
          </Link>
          <button
            type="button"
            onClick={handleContinue}
            className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl border-[2.5px] border-[#09090b] bg-[#d2e823] px-8 text-base font-black wandora-pop-sm wandora-press"
          >
            Continuar <ArrowRight className="size-5" />
          </button>
        </div>
      </div>
    </section>
  );
}
