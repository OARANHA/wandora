import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, CalendarDays, CheckCircle2, CircleHelp, Clock3 } from 'lucide-react';
import { useAuth } from '../AuthProvider';
import { loadOwnerConsole } from '../ownerConsole';
import { loadFirstStepsEmployees } from '../ownerFirstSteps';
import {
  buildOwnerDaySummary,
  loadDaySummaryApprovals,
  type DaySummaryRow,
} from '../ownerDaySummary';

const rowTone: Record<DaySummaryRow['tone'], string> = {
  pronto: 'bg-[#d2e823]',
  atencao: 'bg-[#fdd030]',
  neutro: 'bg-[#f8f4e8]',
};

function RowIcon({ tone }: { tone: DaySummaryRow['tone'] }) {
  if (tone === 'pronto') return <CheckCircle2 className="size-4" />;
  if (tone === 'atencao') return <Clock3 className="size-4" />;
  return <CircleHelp className="size-4" />;
}

export function OwnerDaySummaryCard() {
  const { activeOrganization, authFetch } = useAuth();
  const organizationId = activeOrganization?.id;

  const consoleQuery = useQuery({
    queryKey: ['owner-console', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => loadOwnerConsole(authFetch, organizationId!),
  });
  const employeesQuery = useQuery({
    queryKey: ['digital-employees', organizationId, 'first-steps'],
    enabled: Boolean(organizationId),
    queryFn: () => loadFirstStepsEmployees(authFetch, organizationId!),
  });
  const approvalsQuery = useQuery({
    queryKey: ['approvals-summary', organizationId],
    enabled: Boolean(organizationId),
    queryFn: () => loadDaySummaryApprovals(authFetch, organizationId!),
  });

  if (!activeOrganization) return null;

  const loading = consoleQuery.isLoading || employeesQuery.isLoading || approvalsQuery.isLoading;
  const consoleReady = !consoleQuery.isError && Boolean(consoleQuery.data);
  const employeesReady = !employeesQuery.isError && Boolean(employeesQuery.data);
  const approvalsReady = !approvalsQuery.isError && Boolean(approvalsQuery.data);

  const result = buildOwnerDaySummary({
    employees: employeesReady ? employeesQuery.data! : null,
    recentWork: consoleReady
      ? consoleQuery.data!.recentWork.map((work) => ({ id: work.id, updatedAt: work.updatedAt, state: work.state }))
      : null,
    pendingApprovals: approvalsReady ? approvalsQuery.data!.count : null,
    now: new Date(),
  });

  return (
    <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-5 wandora-pop sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">resumo do dia</div>
          <h2 className="wandora-display m-0 mt-2 text-[clamp(1.45rem,2.2vw,2rem)] leading-none">
            O SEU DIA, EM RESUMO.
          </h2>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border-2 border-[#09090b] bg-[#f8f4e8] px-3 py-1.5 text-[10px] font-black uppercase tracking-[0.08em]">
          <CalendarDays className="size-3.5" />
          {loading ? 'Conferindo o seu dia' : result.headline}
        </span>
      </div>

      {loading ? (
        <p className="m-0 mt-4 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-4 text-sm text-[#09090b]/55">
          Conferindo o que já foi feito e o que espera você. Nada é contado antes da leitura terminar.
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            {result.rows.map((row) => (
              <article key={row.key} className="rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4">
                <span className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#09090b] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.08em] ${rowTone[row.tone]}`}>
                  <RowIcon tone={row.tone} />
                  {row.title}
                </span>
                <div className="mt-2 text-lg font-black leading-6 text-[#09090b]">{row.value}</div>
                <p className="m-0 mt-1 text-xs leading-5 text-[#09090b]/60">{row.detail}</p>
              </article>
            ))}
          </div>

          <p className="m-0 mt-4 text-xs leading-5 text-[#09090b]/50">
            Esta visão só mostra o que as leituras já existentes confirmam. Não envia, não aprova e não altera nada.
          </p>
          <Link to="/approvals" className="mt-3 inline-flex items-center gap-2 text-sm font-black text-[#09090b]">
            Ver aprovações <ArrowRight className="size-4" />
          </Link>
        </>
      )}
    </section>
  );
}
