import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, Clock, LoaderCircle, ShieldCheck } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import {
  OWNER_ONBOARDING_PRICE_OPTIONS,
  loadOwnerOnboardingRules,
  validateOwnerOnboardingCatalogDraft,
  type OwnerOnboardingCatalogDraft,
  type OwnerOnboardingPricePolicy,
} from '../ownerOnboarding';

const RULES_PREVIEW_LIMIT = 5;

export function OwnerOnboardingCatalogStep({
  onBack,
  onContinue,
}: {
  onBack: () => void;
  onContinue: () => void;
}) {
  const { activeOrganization, authFetch } = useAuth();
  const [draft, setDraft] = useState<OwnerOnboardingCatalogDraft>({
    catalog: '',
    pricePolicy: '',
    hours: '',
    rules: '',
  });
  const [error, setError] = useState<string | null>(null);

  const rulesQuery = useQuery({
    queryKey: ['organization-grounding', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => loadOwnerOnboardingRules(authFetch, activeOrganization!.id),
  });

  const rules = rulesQuery.data ?? [];
  const shownRules = rules.slice(0, RULES_PREVIEW_LIMIT);

  const patch = (values: Partial<OwnerOnboardingCatalogDraft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...values }));
  };

  const handleContinue = () => {
    const validation = validateOwnerOnboardingCatalogDraft(draft);
    if (validation) {
      setError(validation);
      return;
    }
    setError(null);
    onContinue();
  };

  return (
    <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-6 wandora-pop sm:p-8 lg:p-10">
      <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">primeiro acesso · passo 4 de 5</div>
      <h1 className="wandora-display m-0 mt-4 text-[clamp(2.1rem,6vw,4.2rem)] leading-[.95]">
        CATÁLOGO E REGRAS.
      </h1>
      <p className="m-0 mt-5 max-w-2xl text-base leading-7 text-[#09090b]/70 sm:text-lg sm:leading-8">
        Conte para a Ana, com as suas palavras, o que a sua empresa vende e quais são as regras da casa.
        Assim ela responde do seu jeito e pede a sua decisão quando a conversa fugir do combinado.
      </p>

      <div className="mt-6 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
        <p className="m-0 text-sm font-black">Nesta versão de teste, nada é salvo por esta tela.</p>
        <p className="m-0 mt-1.5 text-sm leading-6 text-[#09090b]/65">
          O que você digitar fica só nesta tela. O catálogo ainda não é ligado ao atendimento e as regras oficiais
          continuam sendo as da página Empresa.
        </p>
        <Link
          to="/company"
          className="mt-3 inline-flex items-center gap-2 text-sm font-black underline decoration-2 underline-offset-4"
        >
          Abrir Empresa <ArrowRight className="size-4" />
        </Link>
      </div>

      <div className="mt-6 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-5" strokeWidth={2.2} />
          <h2 className="m-0 text-lg font-black">Regras da casa já registradas</h2>
        </div>
        {rulesQuery.isLoading ? (
          <p className="m-0 mt-3 flex items-center gap-2 text-sm font-bold text-[#09090b]/60">
            <LoaderCircle className="size-4 animate-spin" /> Conferindo as regras já registradas…
          </p>
        ) : rulesQuery.isError ? (
          <>
            <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/70">
              Não foi possível confirmar as regras já registradas agora. Nada foi presumido.
            </p>
            <button
              type="button"
              onClick={() => void rulesQuery.refetch()}
              className="mt-4 inline-flex h-11 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
            >
              Tentar novamente
            </button>
          </>
        ) : rules.length ? (
          <>
            <ul className="m-0 mt-3 list-none space-y-2 p-0">
              {shownRules.map((rule) => (
                <li key={rule.id} className="flex gap-2 text-sm leading-6 text-[#09090b]/75">
                  <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-[#09090b]" />
                  <span>{rule.content}</span>
                </li>
              ))}
            </ul>
            {rules.length > RULES_PREVIEW_LIMIT ? (
              <p className="m-0 mt-3 text-xs font-bold text-[#09090b]/55">
                Mostrando as 5 primeiras de {rules.length} regras registradas.
              </p>
            ) : null}
          </>
        ) : (
          <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/70">
            Nenhuma regra da casa foi registrada ainda. Você pode registrar depois em Empresa.
          </p>
        )}
      </div>

      <div className="mt-6 grid gap-5">
        <div className="grid gap-2">
          <label htmlFor="owner-onboarding-catalog" className="text-sm font-black">
            O que você vende
          </label>
          <p id="owner-onboarding-catalog-help" className="m-0 text-xs leading-5 text-[#09090b]/55">
            Liste os produtos ou serviços, um por linha. Exemplo: vestido de festa, aluguel de terno.
          </p>
          <textarea
            id="owner-onboarding-catalog"
            aria-describedby="owner-onboarding-catalog-help"
            rows={4}
            value={draft.catalog}
            onChange={(event) => patch({ catalog: event.target.value })}
            className="w-full rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-4 text-base leading-6 outline-none focus:border-[#09090b]"
            placeholder="Escreva um item por linha"
          />
        </div>

        <fieldset className="m-0 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-4">
          <legend className="px-1 text-sm font-black">A Ana pode falar preços?</legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {OWNER_ONBOARDING_PRICE_OPTIONS.map((option) => {
              const active = draft.pricePolicy === option.id;
              return (
                <label
                  key={option.id}
                  className={`flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-[#09090b] p-3 wandora-pop transition-colors ${
                    active ? 'bg-[#d2e823]' : 'bg-white'
                  }`}
                >
                  <input
                    type="radio"
                    name="owner-onboarding-price-policy"
                    value={option.id}
                    checked={active}
                    onChange={() => patch({ pricePolicy: option.id as OwnerOnboardingPricePolicy })}
                    className="mt-1 size-5 shrink-0 accent-[#09090b]"
                  />
                  <span>
                    <span className="block text-sm font-black">{option.label}</span>
                    <span className="mt-1 block text-xs leading-5 text-[#09090b]/65">{option.detail}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="grid gap-2">
          <label htmlFor="owner-onboarding-catalog-hours" className="flex items-center gap-2 text-sm font-black">
            <Clock className="size-4" /> Horário de atendimento (expediente)
          </label>
          <input
            id="owner-onboarding-catalog-hours"
            type="text"
            value={draft.hours}
            onChange={(event) => patch({ hours: event.target.value })}
            className="h-14 w-full rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] px-4 text-base outline-none focus:border-[#09090b]"
            placeholder="Exemplo: seg a sex, 8h às 18h"
          />
        </div>

        <div className="grid gap-2">
          <label htmlFor="owner-onboarding-catalog-rules" className="text-sm font-black">
            Regras da casa
          </label>
          <p id="owner-onboarding-catalog-rules-help" className="m-0 text-xs leading-5 text-[#09090b]/55">
            O que a Ana pode combinar sozinha e o que ela precisa perguntar antes. Exemplo: desconto só com a sua aprovação.
          </p>
          <textarea
            id="owner-onboarding-catalog-rules"
            aria-describedby="owner-onboarding-catalog-rules-help"
            rows={4}
            value={draft.rules}
            onChange={(event) => patch({ rules: event.target.value })}
            className="w-full rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-4 text-base leading-6 outline-none focus:border-[#09090b]"
            placeholder="Escreva as regras da sua casa"
          />
        </div>
      </div>

      {error ? (
        <p role="alert" className="m-0 mt-4 rounded-2xl border-2 border-[#09090b] bg-[#fdd030] p-4 text-sm font-black">
          {error}
        </p>
      ) : null}

      <div className="mt-8 flex flex-col gap-3 border-t-2 border-[#09090b]/10 pt-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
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
