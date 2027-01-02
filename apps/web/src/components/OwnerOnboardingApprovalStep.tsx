import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import {
  buildOwnerOnboardingTestApproval,
  type OwnerOnboardingTestApprovalDecision,
} from '../ownerOnboarding';
import { AssistantCharacter } from './AssistantCharacter';

export function OwnerOnboardingApprovalStep({ onBack }: { onBack: () => void }) {
  const [decision, setDecision] = useState<OwnerOnboardingTestApprovalDecision | null>(null);
  const view = buildOwnerOnboardingTestApproval(decision);

  return (
    <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-6 wandora-pop sm:p-8 lg:p-10">
      <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">primeiro acesso · passo 5 de 5</div>
      <h1 className="wandora-display m-0 mt-4 text-[clamp(2.1rem,6vw,4.2rem)] leading-[.95]">
        PRIMEIRA APROVAÇÃO.
      </h1>
      <p className="m-0 mt-5 max-w-2xl text-base leading-7 text-[#09090b]/70 sm:text-lg sm:leading-8">
        A Ana trabalha em ciclos de propor e decidir: ela prepara uma proposta e espera a sua escolha antes de
        responder ao cliente. Veja abaixo como isso funciona em uma aprovação de teste.
      </p>

      <div className="mt-6 flex items-start gap-4 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-5" strokeWidth={2.2} />
            <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">simulação de aprovação</div>
          </div>
          <p className="m-0 mt-2 text-sm font-black leading-6">{view.simulationNote}</p>
          <p className="m-0 mt-1.5 text-sm leading-6 text-[#09090b]/65">
            Esta não é uma aprovação real: nenhum cliente será respondido, nenhuma proposta será salva e nenhuma
            mensagem sairá por causa desta tela.
          </p>
        </div>
        <AssistantCharacter variant="ana" decorative className="hidden h-28 w-20 shrink-0 sm:block" />
      </div>

      <ol className="m-0 mt-6 grid list-none gap-2 p-0">
        {view.cycleSteps.map((step, index) => (
          <li key={step} className="flex items-start gap-3 text-sm leading-6 text-[#09090b]/75">
            <span className="grid size-6 shrink-0 place-items-center rounded-full border-2 border-[#09090b] bg-[#f8f4e8] text-xs font-black">
              {index + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>

      <section
        data-testid="owner-onboarding-test-approval"
        className="mt-6 rounded-3xl border-[2.5px] border-[#09090b] bg-[#f8f4e8] p-5 sm:p-6"
      >
        <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">exemplo simulado</div>
        <dl className="m-0 mt-3 grid gap-3">
          <div className="rounded-2xl border-2 border-[#09090b] bg-white p-3">
            <dt className="wandora-mono text-[9px] font-black text-[#09090b]/45">quem falou</dt>
            <dd className="m-0 mt-1 text-sm font-black">{view.proposal.from}</dd>
          </div>
          <div className="rounded-2xl border-2 border-[#09090b] bg-white p-3">
            <dt className="wandora-mono text-[9px] font-black text-[#09090b]/45">o que o cliente pediu</dt>
            <dd className="m-0 mt-1 text-sm leading-6">{view.proposal.request}</dd>
          </div>
          <div className="rounded-2xl border-2 border-[#09090b] bg-white p-3">
            <dt className="wandora-mono text-[9px] font-black text-[#09090b]/45">o que a Ana preparou</dt>
            <dd className="m-0 mt-1 text-sm leading-6">{view.proposal.prepared}</dd>
          </div>
        </dl>
        <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/70">{view.proposal.detail}</p>

        {view.decisionMessage ? (
          <p
            role="status"
            className="m-0 mt-4 rounded-2xl border-2 border-[#09090b] bg-[#d2e823] p-4 text-sm font-black leading-6"
          >
            {view.decisionMessage}
          </p>
        ) : null}

        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={() => setDecision('approved')}
            className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl border-[2.5px] border-[#09090b] bg-[#d2e823] px-6 text-base font-black wandora-pop-sm wandora-press"
          >
            <CheckCircle2 className="size-5" /> Aprovar (simulado)
          </button>
          <button
            type="button"
            onClick={() => setDecision('rejected')}
            className="inline-flex h-14 items-center justify-center rounded-2xl border-[2.5px] border-[#09090b] bg-white px-6 text-base font-black wandora-pop-sm wandora-press"
          >
            Recusar (simulado)
          </button>
          {decision ? (
            <button
              type="button"
              onClick={() => setDecision(null)}
              className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-[#09090b] bg-white px-4 text-sm font-black wandora-pop-sm wandora-press"
            >
              Refazer simulação
            </button>
          ) : null}
        </div>
      </section>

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
          <Link
            to="/"
            className="inline-flex h-14 items-center justify-center rounded-2xl border-[2.5px] border-[#09090b] bg-[#d2e823] px-8 text-base font-black wandora-pop-sm wandora-press"
          >
            Ir para o painel
          </Link>
        </div>
      </div>
    </section>
  );
}
