import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, CheckCircle2, Clock3, HelpCircle, ListChecks } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { loadOfficeConnections } from '../officeConnections';
import { loadOwnerConsole } from '../ownerConsole';
import { loadDaySummaryApprovals } from '../ownerDaySummary';
import {
  buildOwnerFirstSteps,
  loadFirstStepsEmployees,
  loadFirstStepsProfile,
  type FirstStepsProfileState,
  type FirstStepsStatus,
} from '../ownerFirstSteps';

const statusLabel: Record<FirstStepsStatus, string> = {
  pronto: 'Pronto',
  pendente: 'Pendente',
  indisponivel: 'Não confirmado',
};

const statusTone: Record<FirstStepsStatus, string> = {
  pronto: 'bg-[#d2e823]',
  pendente: 'bg-[#fdd030]',
  indisponivel: 'bg-[#f8f4e8]',
};

// Rótulos de reserva para quando o passo não traz ação própria (ex.: membro sem permissão de editar).
const actionHints: Record<string, string> = {
  '/company': 'Abrir Empresa',
  '/team': 'Abrir Equipe',
  '/office': 'Abrir Meu Escritório',
  '/approvals': 'Ver Aprovações',
};

export function OwnerFirstStepsCard() {
  const { activeOrganization, authFetch } = useAuth();
  const organizationId = activeOrganization?.id;

  const profileQuery = useQuery({
    queryKey: ['organization-profile', organizationId, 'first-steps'],
    enabled: Boolean(organizationId),
    queryFn: () => loadFirstStepsProfile(authFetch, organizationId!),
  });
  const officeQuery = useQuery({
    queryKey: ['office-connections', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => loadOfficeConnections(authFetch, organizationId!),
  });
  const employeesQuery = useQuery({
    queryKey: ['digital-employees', organizationId, 'first-steps'],
    enabled: Boolean(organizationId),
    queryFn: () => loadFirstStepsEmployees(authFetch, organizationId!),
  });
  const consoleQuery = useQuery({
    queryKey: ['owner-console', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => loadOwnerConsole(authFetch, organizationId!),
  });
  const approvalsQuery = useQuery({
    queryKey: ['approvals-summary', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => loadDaySummaryApprovals(authFetch, organizationId!),
  });

  if (!activeOrganization) return null;

  const loading = profileQuery.isLoading || officeQuery.isLoading || employeesQuery.isLoading || consoleQuery.isLoading || approvalsQuery.isLoading;

  const profile: FirstStepsProfileState = profileQuery.isError
    ? 'unavailable'
    : profileQuery.data ?? 'unavailable';

  const officeReady = !officeQuery.isError && Boolean(officeQuery.data);
  const employeesReady = !employeesQuery.isError && Boolean(employeesQuery.data);
  const consoleReady = !consoleQuery.isError && Boolean(consoleQuery.data);

  const result = buildOwnerFirstSteps({
    role: activeOrganization.role,
    employees: consoleReady
      ? consoleQuery.data!.employees.map((employee) => ({
          id: employee.id,
          name: employee.name,
          status: employee.status,
          mailbox: employee.mailbox,
        }))
      : null,
    pendingApprovalsCount: consoleReady ? consoleQuery.data!.pendingApprovals.length : null,
    pendingApprovals: !approvalsQuery.isError && approvalsQuery.data ? approvalsQuery.data.count : null,
    profile,
    officeConnections: officeReady
      ? { state: 'ready', whatsapp: officeQuery.data!.whatsapp.state }
      : { state: 'unavailable' },
    talkToAna: employeesReady
      ? { state: 'ready', employees: employeesQuery.data! }
      : { state: 'unavailable', employees: [] },
  });

  const anyUnavailable = result.counts.indisponivel > 0;

  return (
    <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-5 wandora-pop sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">primeiros passos</div>
          <h2 className="wandora-display m-0 mt-2 text-[clamp(1.45rem,2.2vw,2rem)] leading-none">
            O QUE JÁ ESTÁ PRONTO E O QUE FALTA.
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border-2 border-[#09090b] bg-[#f8f4e8] px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.08em]">
            <ListChecks className="size-3.5" />
            {loading ? 'Conferindo o que já está pronto' : result.summary}
          </span>
          <Link
            to="/onboarding"
            className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-3 py-1.5 text-xs font-black wandora-pop-sm wandora-press"
          >
            Começar pelo início <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>

      {loading ? (
        <p className="m-0 mt-4 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-4 text-sm text-[#09090b]/55">
          Conferindo o que já está pronto. Nada é marcado como pronto antes da leitura terminar.
        </p>
      ) : (
        <>
          {anyUnavailable ? (
            <p className="m-0 mt-4 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] px-4 py-3 text-xs font-bold leading-5 text-[#09090b]/70">
              Não foi possível confirmar tudo agora. Nada foi marcado como pronto sem confirmação.
            </p>
          ) : null}

          <ul className="m-0 mt-4 list-none space-y-2.5 p-0">
            {result.steps.map((step) => (
              <li
                key={step.key}
                className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#09090b] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.08em] ${statusTone[step.status]}`}>
                      {step.status === 'pronto' ? <CheckCircle2 className="size-3.5" /> : step.status === 'pendente' ? <Clock3 className="size-3.5" /> : <HelpCircle className="size-3.5" />}
                      {statusLabel[step.status]}
                    </span>
                    <span className="text-sm font-black">{step.title}</span>
                  </div>
                  <p className="m-0 mt-1.5 text-xs leading-5 text-[#09090b]/60">{step.detail}</p>
                </div>
                {step.actionTo ? (
                  <Link
                    to={step.actionTo}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border-2 border-[#09090b] bg-white px-3 py-2 text-xs font-black wandora-pop-sm wandora-press"
                  >
                    {step.actionLabel ?? actionHints[step.actionTo] ?? 'Abrir'}
                    <ArrowRight className="size-3.5" />
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>

          <p className="m-0 mt-4 text-xs leading-5 text-[#09090b]/50">
            Esta visão só mostra o que já existe no sistema: não envia, não aprova e não altera nada.
          </p>
        </>
      )}
    </section>
  );
}
