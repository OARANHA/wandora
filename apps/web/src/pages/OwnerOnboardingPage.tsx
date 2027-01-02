import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowRight,
  CheckCircle2,
  HeartHandshake,
  LoaderCircle,
  MessageCircleMore,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { OwnerOnboardingStepper } from '../components/OwnerOnboardingStepper';
import { OwnerOnboardingCompanyStep } from '../components/OwnerOnboardingCompanyStep';
import { OwnerOnboardingWhatsappStep } from '../components/OwnerOnboardingWhatsappStep';
import { OwnerOnboardingCatalogStep } from '../components/OwnerOnboardingCatalogStep';
import { OwnerOnboardingApprovalStep } from '../components/OwnerOnboardingApprovalStep';
import { AssistantCharacter } from '../components/AssistantCharacter';
import { loadOwnerConsole } from '../ownerConsole';
import {
  OWNER_ONBOARDING_TRUST_ITEMS,
  OWNER_ONBOARDING_WHAT_SHE_DOES,
  buildOwnerOnboardingWelcome,
  type OwnerOnboardingStepKey,
} from '../ownerOnboarding';

const TALK_TO_HUMAN_URL = 'https://wandora.com.br';

function Brand() {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="wandora-display grid size-10 shrink-0 place-items-center rounded-xl border-[2.5px] border-[#09090b] bg-[#d2e823] text-[15px] text-[#09090b] wandora-pop-sm">
        W
      </div>
      <div className="wandora-display truncate text-[17px] leading-none text-[#09090b]">WANDORA</div>
    </div>
  );
}

export function OwnerOnboardingPage() {
  const { activeOrganization, context, selectOrganization, authFetch } = useAuth();
  const [step, setStep] = useState<OwnerOnboardingStepKey>('boas-vindas');
  const [completedKeys, setCompletedKeys] = useState<OwnerOnboardingStepKey[]>([]);
  const advanceTo = (next: OwnerOnboardingStepKey) => {
    setCompletedKeys((current) => (current.includes(step) ? current : [...current, step]));
    setStep(next);
  };
  const query = useQuery({
    queryKey: ['owner-console', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => loadOwnerConsole(authFetch, activeOrganization!.id),
  });

  const welcome = query.isLoading
    ? null
    : buildOwnerOnboardingWelcome(query.isError ? null : query.data ?? null);

  if (!activeOrganization) {
    const organizations = context?.organizations ?? [];
    return (
      <div className="min-h-screen bg-[#f8f4e8] px-4 py-10 text-[#09090b] sm:px-6">
        <div className="mx-auto max-w-2xl rounded-3xl border-[2.5px] border-[#09090b] bg-white p-7 wandora-pop">
          <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">primeiro acesso</div>
          <h1 className="wandora-display m-0 mt-3 text-[clamp(2rem,5vw,3rem)] leading-none">
            {organizations.length > 1 ? 'ESCOLHA SUA EMPRESA.' : 'SUA EMPRESA AINDA NÃO ESTÁ ATIVA.'}
          </h1>
          {organizations.length > 1 ? (
            <div className="mt-6 grid gap-3">
              <p className="m-0 text-base leading-7 text-[#09090b]/65">
                Cada empresa tem o próprio primeiro acesso. Escolha abaixo qual você quer preparar agora.
              </p>
              <select
                aria-label="Escolha sua empresa"
                value=""
                onChange={(event) => selectOrganization(event.target.value)}
                className="h-14 w-full rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] px-4 text-base font-bold outline-none focus:border-[#09090b]"
              >
                <option value="" disabled>Escolha uma empresa</option>
                {organizations.map((organization) => (
                  <option key={organization.id} value={organization.id}>{organization.name}</option>
                ))}
              </select>
            </div>
          ) : (
            <p className="m-0 mt-4 text-base leading-7 text-[#09090b]/65">
              Sua conta está conectada, mas ainda não há uma empresa ativa para preparar o primeiro acesso.
            </p>
          )}
          <Link
            to="/"
            className="mt-6 inline-flex h-14 items-center justify-center gap-2 rounded-2xl border-[2.5px] border-[#09090b] bg-[#d2e823] px-6 text-base font-black wandora-pop-sm wandora-press"
          >
            Ir para o painel <ArrowRight className="size-5" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8f4e8] text-[#09090b]">
      <header className="border-b-[2.5px] border-[#09090b] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <Brand />
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="hidden max-w-[240px] truncate rounded-full border-2 border-[#09090b]/20 bg-[#f8f4e8] px-3 py-1.5 text-xs font-bold text-[#09090b]/70 sm:inline-block">
              {activeOrganization.name}
            </span>
            <a
              href={TALK_TO_HUMAN_URL}
              target="_blank"
              rel="noreferrer"
              data-testid="owner-onboarding-talk-to-human"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
            >
              Falar com gente
            </a>
            <Link
              to="/"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border-2 border-[#09090b] bg-[#09090b] px-4 text-sm font-black text-white wandora-pop-sm wandora-press"
            >
              Ir para o painel
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 sm:px-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-10 lg:py-12">
        <aside className="lg:sticky lg:top-8 lg:self-start">
          <OwnerOnboardingStepper currentKey={step} completedKeys={completedKeys} />
          <p className="m-0 mt-4 text-xs leading-5 text-[#09090b]/50">
            Nesta versão de teste o progresso não é salvo: se recarregar a página, o primeiro acesso volta ao passo 1.
          </p>
        </aside>

        <main className="min-w-0 max-w-3xl">
          {step === 'empresa' ? (
            <OwnerOnboardingCompanyStep
              onBack={() => setStep('boas-vindas')}
              onContinue={() => advanceTo('whatsapp')}
            />
          ) : step === 'whatsapp' ? (
            <OwnerOnboardingWhatsappStep
              onBack={() => setStep('empresa')}
              onContinue={() => advanceTo('catalogo-regras')}
            />
          ) : step === 'catalogo-regras' ? (
            <OwnerOnboardingCatalogStep
              onBack={() => setStep('whatsapp')}
              onContinue={() => advanceTo('primeira-aprovacao')}
            />
          ) : step === 'primeira-aprovacao' ? (
            <OwnerOnboardingApprovalStep onBack={() => setStep('catalogo-regras')} />
          ) : (
          <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-6 wandora-pop sm:p-8 lg:p-10">
            <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_12.5rem] sm:items-center">
              <div>
                <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">primeiro acesso · passo 1 de 5</div>
                <h1 className="wandora-display m-0 mt-4 text-[clamp(2.1rem,6vw,4.2rem)] leading-[.95]">
                  CONHEÇA A ANA.
                </h1>
                <p className="m-0 mt-5 max-w-2xl text-base leading-7 text-[#09090b]/70 sm:text-lg sm:leading-8">
                  A Ana é a funcionária que vai atender seus clientes com você por perto. Ela organiza o que chega,
                  prepara o que precisa de resposta e pede a sua decisão antes de fazer algo mais delicado.
                </p>
              </div>
              <div
                data-testid="owner-onboarding-assistant-identity"
                className="mx-auto w-44 rounded-[2rem] border-[2.5px] border-[#09090b] bg-[#f8f4e8] p-3 wandora-pop sm:w-full"
              >
                <AssistantCharacter variant="ana" className="h-auto w-full" />
              </div>
            </div>

            {query.isLoading ? (
              <div className="mt-8 flex items-center gap-3 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-5 text-base font-bold text-[#09090b]/60">
                <LoaderCircle className="size-5 animate-spin" /> Conferindo os dados da sua funcionária…
              </div>
            ) : (
              <>
                {query.isError ? (
                  <div className="mt-8 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
                    <p className="m-0 text-base font-black">Não foi possível confirmar os dados da sua funcionária agora.</p>
                    <p className="m-0 mt-1.5 text-sm leading-6 text-[#09090b]/65">
                      Nada foi presumido. Tente de novo para carregar o que já existe.
                    </p>
                    <button
                      type="button"
                      onClick={() => void query.refetch()}
                      className="mt-4 inline-flex h-12 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-5 text-sm font-black wandora-pop-sm wandora-press"
                    >
                      Tentar novamente
                    </button>
                  </div>
                ) : null}

                <div className="mt-8 grid gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border-2 border-[#09090b] bg-[#d2e823] p-5">
                    <div className="flex items-center gap-2">
                      <UsersRound className="size-5" strokeWidth={2.2} />
                      <div className="wandora-mono text-[10px] font-black text-[#09090b]/60">sua funcionária</div>
                    </div>
                    {welcome?.employee ? (
                      <>
                        <h2 className="wandora-display m-0 mt-3 text-3xl leading-none">{welcome.employee.name}</h2>
                        <p className="m-0 mt-2 inline-flex items-center gap-2 rounded-full border-2 border-[#09090b] bg-white px-3 py-1 text-sm font-black">
                          <CheckCircle2 className="size-4" /> {welcome.employee.statusLabel}
                        </p>
                        <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/70">
                          {welcome.employee.status === 'active'
                            ? 'Ela já está pronta para trabalhar com você.'
                            : 'Ela está pausada agora. Você pode continuar o primeiro acesso e falar com a equipe.'}
                        </p>
                      </>
                    ) : (
                      <>
                        <h2 className="wandora-display m-0 mt-3 text-2xl leading-none">AINDA NÃO CONFIRMADA.</h2>
                        <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/75">
                          {welcome?.employeeMessage ?? 'Não foi possível confirmar os dados da sua funcionária agora.'}
                        </p>
                      </>
                    )}
                  </div>

                  <div className="rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="size-5" strokeWidth={2.2} />
                      <div className="wandora-mono text-[10px] font-black text-[#09090b]/55">plano escolhido</div>
                    </div>
                    <h2 className="wandora-display m-0 mt-3 text-2xl leading-none">{welcome?.planLabel ?? 'Não confirmado agora'}</h2>
                    <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/65">{welcome?.planValueNote}</p>
                    <p className="m-0 mt-2 text-sm font-bold leading-6 text-[#09090b]/75">{welcome?.trialNote}</p>
                  </div>
                </div>

                <div className="mt-8 grid gap-5 sm:grid-cols-2">
                  <div className="rounded-2xl border-2 border-[#09090b] bg-white p-5">
                    <div className="flex items-center gap-2">
                      <MessageCircleMore className="size-5" strokeWidth={2.2} />
                      <h2 className="m-0 text-lg font-black">O que ela faz</h2>
                    </div>
                    <ul className="m-0 mt-3 list-none space-y-2 p-0">
                      {OWNER_ONBOARDING_WHAT_SHE_DOES.map((item) => (
                        <li key={item} className="flex gap-2 text-sm leading-6 text-[#09090b]/75">
                          <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-[#09090b]" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
                    <div className="flex items-center gap-2">
                      <HeartHandshake className="size-5" strokeWidth={2.2} />
                      <h2 className="m-0 text-lg font-black">O que ela não faz sem você</h2>
                    </div>
                    {welcome?.approvalLabels ? (
                      welcome.approvalLabels.length ? (
                        <ul className="m-0 mt-3 list-none space-y-2 p-0">
                          {welcome.approvalLabels.map((item) => (
                            <li key={item} className="flex gap-2 text-sm leading-6 text-[#09090b]/75">
                              <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-[#09090b]" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/65">Nenhuma decisão especial está listada para ela agora.</p>
                      )
                    ) : (
                      <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/65">
                        Não foi possível confirmar agora quais decisões dependem de você. Nada foi presumido.
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-8 rounded-2xl border-2 border-[#09090b] bg-[#09090b] p-5 text-white sm:p-6">
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-5 text-[#d2e823]" strokeWidth={2.2} />
                    <div className="wandora-mono text-[10px] font-black text-white/60">combinado com você</div>
                  </div>
                  <ul className="m-0 mt-4 grid list-none gap-3 p-0 sm:grid-cols-2">
                    {OWNER_ONBOARDING_TRUST_ITEMS.map((item) => (
                      <li key={item.title} className="rounded-xl border border-white/15 p-3">
                        <div className="text-sm font-black text-white">{item.title}</div>
                        <p className="m-0 mt-1 text-xs leading-5 text-white/65">{item.detail}</p>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-8 flex flex-col gap-3 border-t-2 border-[#09090b]/10 pt-6 sm:flex-row sm:items-center sm:justify-between">
                  <Link
                    to="/"
                    className="inline-flex h-14 items-center justify-center rounded-2xl border-[2.5px] border-[#09090b] bg-white px-6 text-base font-black wandora-pop-sm wandora-press"
                  >
                    Fazer depois
                  </Link>
                  <button
                    type="button"
                    onClick={() => advanceTo('empresa')}
                    className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl border-[2.5px] border-[#09090b] bg-[#d2e823] px-8 text-base font-black wandora-pop-sm wandora-press"
                  >
                    Continuar <ArrowRight className="size-5" />
                  </button>
                </div>
              </>
            )}
          </section>
          )}
        </main>
      </div>
    </div>
  );
}
