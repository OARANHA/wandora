import { Check } from 'lucide-react';
import {
  OWNER_ONBOARDING_STEPS,
  ownerOnboardingProgress,
  type OwnerOnboardingStepKey,
} from '../ownerOnboarding';

/**
 * Indicador de progresso do primeiro acesso do dono.
 *
 * Uma única lista para leitor de tela e teclado: abaixo do tamanho grande vira
 * "Etapa N de M · rótulo" com barra; a partir de lg vira coluna vertical com
 * círculo, rótulo e linha de ligação. A etapa atual sai da chave recebida —
 * não de "estar numa etapa posterior" — e etapa pulada não aparece concluída.
 */
export function OwnerOnboardingStepper({
  currentKey,
  completedKeys = [],
}: {
  currentKey: OwnerOnboardingStepKey;
  completedKeys?: readonly OwnerOnboardingStepKey[];
}) {
  const progress = ownerOnboardingProgress(currentKey);
  const currentIndex = OWNER_ONBOARDING_STEPS.findIndex((step) => step.key === currentKey);

  return (
    <nav aria-label="Etapas do primeiro acesso" className="w-full">
      <div className="mb-3 space-y-2 lg:hidden" data-testid="owner-onboarding-progress">
        <p className="m-0 text-sm font-bold text-[#09090b]/65">
          Etapa {progress.position} de {progress.total}
          {' · '}
          <span className="font-black text-[#09090b]">{progress.label}</span>
        </p>
        <div aria-hidden="true" className="h-2 w-full overflow-hidden rounded-full border-2 border-[#09090b] bg-white">
          <div className="h-full rounded-full bg-[#d2e823]" style={{ width: `${progress.percent}%` }} />
        </div>
      </div>
      <ol aria-label="Etapas do primeiro acesso" className="m-0 flex list-none items-center justify-between gap-2 p-0 lg:flex-col lg:items-stretch lg:justify-start lg:gap-0">
        {OWNER_ONBOARDING_STEPS.map((step, index) => {
          const isActive = index === currentIndex;
          const isCompleted = !isActive && completedKeys.includes(step.key);
          const isLast = index === OWNER_ONBOARDING_STEPS.length - 1;
          return (
            <li
              key={step.key}
              aria-current={isActive ? 'step' : undefined}
              className={`relative flex items-start lg:gap-3 lg:pb-7 ${isLast ? 'lg:pb-0' : ''}`}
            >
              {!isLast ? (
                <span
                  aria-hidden="true"
                  className="absolute left-[17px] top-9 hidden h-[calc(100%-1rem)] w-[2.5px] bg-[#09090b]/15 lg:block"
                />
              ) : null}
              <span
                aria-hidden="true"
                className={`relative z-10 grid size-9 shrink-0 place-items-center rounded-full border-[2.5px] border-[#09090b] text-sm font-black ${
                  isActive
                    ? 'bg-[#d2e823] text-[#09090b]'
                    : isCompleted
                      ? 'bg-[#09090b] text-white'
                      : 'bg-white text-[#09090b]/55'
                }`}
              >
                {isCompleted ? <Check className="size-4" strokeWidth={3} /> : index + 1}
              </span>
              <span
                className={`sr-only lg:not-sr-only lg:pt-1.5 lg:text-sm lg:leading-5 ${
                  isActive ? 'lg:font-black lg:text-[#09090b]' : 'lg:font-bold lg:text-[#09090b]/55'
                }`}
              >
                {step.label}
                {isCompleted ? <span className="sr-only"> (Concluída)</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
