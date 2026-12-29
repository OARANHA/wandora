import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowRight,
  Bot,
  BriefcaseBusiness,
  CheckCircle2,
  LoaderCircle,
  MessageCircleMore,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import { useAuth } from '../AuthProvider';
import {
  loadOwnerConsole,
  type OwnerConsoleApprovalRequirement,
  type OwnerConsolePlan,
  type OwnerConsoleServiceState,
  type OwnerConsoleWorkState,
} from '../ownerConsole';
import { workResultPlainText } from '../workResultFormat';
import { OwnerFirstStepsCard } from '../components/OwnerFirstStepsCard';
import { OwnerDaySummaryCard } from '../components/OwnerDaySummaryCard';
import {
  countRecentWork,
  formatDaySummaryCount,
  formatRecentWorkTotal,
  loadDaySummaryApprovals,
  type DaySummaryApprovalItem,
  type DaySummaryApprovalsView,
} from '../ownerDaySummary';

const roleLabel: Record<'commercial-assistant', string> = {
  'commercial-assistant': 'Assistente comercial',
};

const workStateLabel: Record<OwnerConsoleWorkState, string> = {
  submitting: 'Preparando',
  submitted: 'Enviado para a funcionária',
  uncertain: 'Verificação necessária',
  executing: 'Em andamento',
  'review-ready': 'Pronto para sua revisão',
  'execution-uncertain': 'Execução em verificação',
};

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || 'você';
}

function greetingForHour(hour: number): 'Bom dia' | 'Boa tarde' | 'Boa noite' {
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function dayLabel(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date).replace(',', ' ·').replace(' às ', ' · ');
}

const shortDate = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function statusLabel(status: 'active' | 'paused'): string {
  return status === 'active' ? 'Trabalhando' : 'Pausada';
}

const approvalRequirementLabel: Record<OwnerConsoleApprovalRequirement, string> = {
  discount: 'Dar desconto',
  'special-price': 'Fechar preço especial',
  'delivery-deadline': 'Prometer prazo de entrega',
  'payment-terms': 'Definir condição de pagamento',
  contractual: 'Assumir compromisso contratual',
};

const serviceStateDetail: Record<OwnerConsoleServiceState, string> = {
  'not-configured': 'Ainda não configurado. Nada real está ligado e nada é enviado.',
  simulated: 'Modo simulado de teste: sem caixa ou conexão real e sem envio real.',
  unavailable: 'Não foi possível confirmar agora. Nada foi presumido.',
};

function planSummaryLabel(state: OwnerConsolePlan): string {
  if (state === 'active') return 'Ativo';
  if (state === 'inactive') return 'Desativado';
  if (state === 'not-configured') return 'Não informado';
  return 'Indisponível';
}

function roleLine(role: 'owner' | 'admin' | 'member'): string {
  if (role === 'owner') return 'Você entra como dono(a) da empresa.';
  if (role === 'admin') return 'Você entra como administrador(a) da empresa.';
  return 'Você entra como membro da empresa.';
}

export function DashboardPage() {
  const { activeOrganization, context, authFetch } = useAuth();

  const query = useQuery({
    queryKey: ['owner-console', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => loadOwnerConsole(authFetch, activeOrganization!.id),
  });
  const approvalsQuery = useQuery({
    queryKey: ['approvals-summary', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => loadDaySummaryApprovals(authFetch, activeOrganization!.id),
  });

  if (!activeOrganization) {
    const hasMultiple = (context?.organizations.length ?? 0) > 1;
    return (
      <section className="mx-auto max-w-3xl pt-8">
        <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-7 wandora-pop">
          <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">contexto necessário</div>
          <h1 className="wandora-display m-0 mt-3 text-4xl leading-none text-[#09090b]">
            {hasMultiple ? 'ESCOLHA SUA EMPRESA.' : 'SUA EMPRESA AINDA NÃO ESTÁ ATIVA.'}
          </h1>
          <p className="m-0 mt-4 max-w-xl text-sm leading-6 text-[#09090b]/60">
            {hasMultiple
              ? 'Escolha no painel qual empresa você quer acompanhar. Cada empresa mostra apenas os próprios dados.'
              : 'Sua conta está conectada, mas ainda não há uma empresa ativa para mostrar.'}
          </p>
        </div>
      </section>
    );
  }

  if (query.isLoading) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center text-sm font-bold text-[#09090b]/55">
        <LoaderCircle className="mr-2 size-5 animate-spin" /> Abrindo o painel da empresa…
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-7 wandora-pop">
        <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">não foi possível abrir</div>
        <h1 className="wandora-display m-0 mt-3 text-4xl leading-none">O PAINEL NÃO CARREGOU.</h1>
        <p className="m-0 mt-4 text-sm leading-6 text-[#09090b]/60">
          {query.error instanceof Error ? query.error.message : 'Tente novamente.'}
        </p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="mt-5 rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-4 py-2.5 text-sm font-black wandora-pop-sm wandora-press"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  const data = query.data;
  if (!data) {
    return (
      <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-7 wandora-pop">
        <h1 className="wandora-display m-0 text-3xl leading-none">SEM DADOS PARA MOSTRAR.</h1>
        <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/60">
          O painel não recebeu dados da empresa selecionada.
        </p>
      </div>
    );
  }

  const employees = data.employees;
  const recentWork = data.recentWork;
  const recentWorkTotal = countRecentWork(
    recentWork.map((work) => ({ id: work.id, updatedAt: work.updatedAt, state: work.state })),
  );
  const activeEmployees = employees.filter((employee) => employee.status === 'active').length;
  const approvals: DaySummaryApprovalsView | null = !approvalsQuery.isError && approvalsQuery.data
    ? approvalsQuery.data
    : null;
  const approvalsCount = approvals ? approvals.count : { kind: 'nao-confirmado' as const };
  const approvalItems: DaySummaryApprovalItem[] = approvals ? approvals.items : [];
  const approvalsLoading = approvalsQuery.isLoading;
  const approvalsLabel = approvalsLoading
    ? 'Conferindo agora'
    : formatDaySummaryCount(approvalsCount, 'aprovação pendente', 'aprovações pendentes', 'Nenhuma pendente');
  const latestWork = recentWork[0] ?? null;
  const now = new Date();
  const greeting = greetingForHour(now.getHours());
  const loggedUserName = firstName(context?.user.name ?? '');

  return (
    <div className="space-y-7">
      <section className="grid gap-5 xl:grid-cols-[1fr_190px] xl:items-start">
        <div>
          <div className="inline-flex rounded-full border-2 border-[#09090b] bg-[#d2e823] px-3 py-1 wandora-pop-sm">
            <span className="wandora-mono text-[8px] font-black">painel do dono · somente leitura · {dayLabel(now)}</span>
          </div>

          <div className="mt-4 text-[clamp(1.45rem,2vw,2rem)] font-black leading-tight text-[#09090b]">
            {greeting}, {loggedUserName}.
          </div>

          <h1 className="wandora-display m-0 mt-1.5 max-w-3xl text-[clamp(1.9rem,3vw,3rem)] leading-[0.98] text-[#09090b]">
            O QUE IMPORTA EM <span className="inline-block rounded-lg bg-[#d2e823] px-1.5">{data.company.name.toUpperCase()}.</span>
          </h1>

          <p className="m-0 mt-4 max-w-2xl text-[15px] leading-7 text-[#09090b]/55">
            Veja sua funcionária, o que ela fez e o que ainda espera a sua decisão. {roleLine(data.company.role)}{' '}
            Esta tela só mostra informações: não envia mensagens, não altera dados e não faz cobranças.
          </p>

          <div className="mt-5 flex flex-wrap gap-2">
            <Link to="/approvals" className="inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-4 py-2.5 text-sm font-bold wandora-pop-sm wandora-press">
              <CheckCircle2 className="size-4" /> Ver aprovações
            </Link>
            <Link to="/conversations" className="inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-white px-4 py-2.5 text-sm font-bold wandora-pop-sm wandora-press">
              <MessageCircleMore className="size-4" /> Conversas
            </Link>
            <Link to="/company" className="inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-white px-4 py-2.5 text-sm font-bold wandora-pop-sm wandora-press">
              <Sparkles className="size-4" /> Ensinar algo
            </Link>
          </div>
        </div>

        <div className="hidden justify-self-end rounded-[1.6rem] border-[2.5px] border-[#09090b] bg-[#46c46a] p-5 wandora-pop xl:block">
          <Bot className="size-20 stroke-[2.2]" />
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <MetricCard icon={UsersRound} value={String(employees.length)} label="funcionárias digitais" note={activeEmployees ? `${activeEmployees} trabalhando agora` : 'ninguém trabalhando agora'} tone="lime" />
        <MetricCard icon={BriefcaseBusiness} value={formatRecentWorkTotal(recentWorkTotal)} label="histórico de trabalhos" note="conforme a leitura mais recente do painel" tone="white" />
      </section>

      <OwnerDaySummaryCard />

      <OwnerFirstStepsCard />

      <section className="grid gap-5 xl:grid-cols-[1.1fr_.9fr]">
        <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-5 wandora-pop sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">minha funcionária</div>
              <h2 className="wandora-display m-0 mt-2 text-[clamp(1.45rem,2.2vw,2rem)] leading-none">QUEM TRABALHA COM VOCÊ.</h2>
            </div>
            <Link to="/team" className="rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-3 py-2 text-xs font-black wandora-pop-sm wandora-press">
              Ver equipe →
            </Link>
          </div>

          <div className="mt-5 space-y-3">
            {employees.length ? employees.map((employee) => (
              <div key={employee.id} className="space-y-4 rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-11 place-items-center rounded-xl border-2 border-[#09090b] bg-[#ff7a1a] text-white">
                      <Bot className="size-6" />
                    </span>
                    <div>
                      <div className="font-black">{employee.name}</div>
                      <div className="text-xs text-[#09090b]/50">
                        {roleLabel[employee.role]} · trabalha em modo supervisionado
                      </div>
                    </div>
                  </div>
                  <span className={`rounded-full border-2 border-[#09090b] px-3 py-1 text-[10px] font-black uppercase tracking-[0.08em] ${employee.status === 'active' ? 'bg-[#d2e823]' : 'bg-white'}`}>
                    {statusLabel(employee.status)}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border-2 border-[#09090b]/15 bg-white p-3">
                    <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">o que ela pode fazer</div>
                    <ul className="m-0 mt-2 list-disc space-y-1 pl-4 text-xs leading-5 text-[#09090b]/65">
                      <li>Ler o que o cliente escreve e organizar o atendimento comercial.</li>
                      <li>Preparar respostas e propostas para você revisar.</li>
                      <li>Trabalhar em modo supervisionado, com você decidindo o que precisa de aprovação.</li>
                    </ul>
                  </div>
                  <div className="rounded-xl border-2 border-[#09090b]/15 bg-white p-3">
                    <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">o que ela não faz sem sua aprovação</div>
                    {employee.approvalRequiredFor === null ? (
                      <p className="m-0 mt-2 text-xs leading-5 text-[#09090b]/60">
                        Não foi possível confirmar agora quais assuntos precisam da sua aprovação.
                      </p>
                    ) : employee.approvalRequiredFor.length === 0 ? (
                      <p className="m-0 mt-2 text-xs leading-5 text-[#09090b]/60">
                        Nenhum assunto de aprovação foi informado agora.
                      </p>
                    ) : (
                      <ul className="m-0 mt-2 list-disc space-y-1 pl-4 text-xs leading-5 text-[#09090b]/65">
                        {employee.approvalRequiredFor.map((requirement) => (
                          <li key={requirement}>{approvalRequirementLabel[requirement]}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <dl className="m-0 grid gap-2 rounded-xl border-2 border-[#09090b]/15 bg-white p-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="wandora-mono text-[9px] font-black text-[#09090b]/40">ELUS360</dt>
                    <dd className="m-0 mt-1 font-black text-[#09090b]">{planSummaryLabel(data.plan.state)}</dd>
                  </div>
                  <div>
                    <dt className="wandora-mono text-[9px] font-black text-[#09090b]/40">e-mail da funcionária</dt>
                    <dd className="m-0 mt-1 font-black text-[#09090b]">Em preparação</dd>
                    <dd className="m-0 mt-1 leading-5 text-[#09090b]/55">
                      {serviceStateDetail[employee.mailbox.state]}
                      {employee.mailbox.state === 'simulated' && employee.mailbox.address
                        ? ` Endereço de teste: ${employee.mailbox.address}`
                        : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="wandora-mono text-[9px] font-black text-[#09090b]/40">canal do dono no WhatsApp</dt>
                    <dd className="m-0 mt-1 font-black text-[#09090b]">Em preparação</dd>
                    <dd className="m-0 mt-1 leading-5 text-[#09090b]/55">
                      {serviceStateDetail[data.ownerWhatsappChannel.state]}
                    </dd>
                  </div>
                </dl>
              </div>
            )) : (
              <p className="m-0 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-5 text-sm text-[#09090b]/50">
                Nenhuma funcionária digital está registrada nesta empresa.
              </p>
            )}
          </div>
        </div>

        <div className="rounded-3xl bg-[#09090b] p-5 text-white wandora-pop sm:p-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="wandora-mono text-[9px] font-black text-white/45">o que ela fez</div>
              <h2 className="wandora-display m-0 mt-2 text-[clamp(1.45rem,2.2vw,2rem)] leading-none text-white">
                {latestWork ? 'TRABALHO REGISTRADO.' : 'AINDA SEM TRABALHO.'}
              </h2>
            </div>
            <Sparkles className="size-7 text-[#d2e823]" />
          </div>

          {latestWork ? (
            <div className="mt-5 rounded-2xl border-2 border-white/25 bg-white/5 p-4">
              <div className="text-xs font-black text-[#d2e823]">{latestWork.employeeName}</div>
              <h3 className="m-0 mt-2 text-lg font-black leading-6 text-white">{latestWork.title}</h3>
              <div className="mt-3 inline-flex rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-white/75">
                {workStateLabel[latestWork.state]}
              </div>
              {latestWork.result?.summary ? (
                <p className="m-0 mt-4 line-clamp-4 text-sm leading-6 text-white/65">
                  {workResultPlainText(latestWork.result.summary, 320)}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="m-0 mt-5 text-sm leading-6 text-white/55">
              Ainda não há trabalho registrado para esta empresa.
            </p>
          )}

          {recentWork.length > 1 ? (
            <ul className="m-0 mt-4 list-none space-y-2 p-0">
              {recentWork.slice(1, 4).map((work) => (
                <li key={work.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 px-3 py-2 text-xs text-white/70">
                  <span className="font-bold text-white/85">{work.title}</span>
                  <span>{workStateLabel[work.state]}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <Link to="/work" className="mt-5 inline-flex items-center gap-2 text-sm font-black text-[#d2e823]">
            Abrir trabalho <ArrowRight className="size-4" />
          </Link>
        </div>
      </section>

      <section className="grid gap-5 xl:grid-cols-[1fr_.85fr]">
        <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-5 wandora-pop sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">aprovações pendentes</div>
              <h2 className="wandora-display m-0 mt-2 text-[clamp(1.35rem,2vw,1.85rem)] leading-none">O QUE ESPERA VOCÊ.</h2>
            </div>
            <span className="rounded-full border-2 border-[#09090b] bg-[#fdd030] px-3 py-1 text-xs font-black">
              {approvalsLabel}
            </span>
          </div>

          {approvalsLoading ? (
            <p className="m-0 mt-4 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-5 text-sm leading-6 text-[#09090b]/55">
              Conferindo as aprovações pendentes na fila real. Nenhum número é mostrado antes da leitura terminar.
            </p>
          ) : !approvals ? (
            <p className="m-0 mt-4 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-5 text-sm leading-6 text-[#09090b]/55">
              Não foi possível confirmar as aprovações pendentes agora. Abra Aprovações para conferir a fila real. Nada foi contado sem confirmação.
            </p>
          ) : approvals.paperclipUnavailable ? (
            <p className="m-0 mt-4 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-5 text-sm leading-6 text-[#09090b]/55">
              Não foi possível confirmar tudo agora: as aprovações de escrita no CRM podem não estar nesta leitura. Abra Aprovações para conferir a fila real. Nada foi contado sem confirmação.
            </p>
          ) : approvalItems.length ? (
            <ul className="m-0 mt-4 list-none space-y-3 p-0">
              {approvalItems.slice(0, 5).map((item) => (
                <li key={item.key} className="rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-black">{item.title}</div>
                    {item.createdAt ? (
                      <span className="wandora-mono text-[9px] text-[#09090b]/45">{shortDate.format(new Date(item.createdAt))}</span>
                    ) : null}
                  </div>
                  <p className="m-0 mt-2 text-sm leading-6 text-[#09090b]/65">{item.detail}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 mt-4 rounded-2xl border-2 border-dashed border-[#09090b]/25 p-5 text-sm leading-6 text-[#09090b]/55">
              Nenhuma aprovação pendente agora.
            </p>
          )}

          <p className="m-0 mt-4 text-xs leading-5 text-[#09090b]/50">
            Para aprovar ou recusar, abra a página Aprovações. Esta tela apenas mostra o que está pendente; nenhum envio real é feito aqui.
          </p>
          <Link to="/approvals" className="mt-3 inline-flex items-center gap-2 text-sm font-black text-[#09090b]">
            Ver aprovações <ArrowRight className="size-4" />
          </Link>
        </div>

        <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-[#f8f4e8] p-5 wandora-pop sm:p-6">
          <div className="flex items-start gap-4">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl border-2 border-[#09090b] bg-white">
              <ShieldCheck className="size-5" />
            </span>
            <div className="min-w-0">
              <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">plano e ELUS360</div>
              <h2 className="wandora-display m-0 mt-2 text-[clamp(1.35rem,2vw,1.85rem)] leading-none">
                {data.plan.state === 'active' ? 'ELUS360 ATIVO.' : data.plan.state === 'inactive' ? 'ELUS360 DESATIVADO.' : data.plan.state === 'not-configured' ? 'AINDA NÃO INFORMADO.' : 'NÃO DISPONÍVEL.'}
              </h2>
              <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/60">
                {data.plan.state === 'active'
                  ? 'O ELUS360 está ativo nesta empresa, conforme o estado de ativação registrado no sistema. O plano contratado ainda não aparece porque não há fonte confiável ligada a este painel.'
                  : data.plan.state === 'inactive'
                    ? 'O ELUS360 está desativado nesta empresa, conforme o registro de ligar e desligar do sistema. O plano contratado ainda não aparece porque não há fonte confiável ligada a este painel.'
                    : data.plan.state === 'not-configured'
                      ? 'O sistema ainda não guarda nem envia para este painel qual plano foi contratado nem se o ELUS360 está incluído na sua empresa.'
                      : 'Não foi possível confirmar com segurança o plano ou o ELUS360 desta empresa agora.'}
                {' '}Por isso nada é inventado aqui: não há valor de plano, botão de cobrança ou de pagamento nesta tela.
              </p>
              <p className="m-0 mt-3 text-xs leading-5 text-[#09090b]/50">
                Para confirmar plano ou ELUS360, fale com a equipe da Wandora.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-3xl border-[2.5px] border-[#09090b] bg-[#f8f4e8] p-5 wandora-pop sm:p-6">
        <div className="flex items-start gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl border-2 border-[#09090b] bg-white">
            <ShieldCheck className="size-5" />
          </span>
          <div>
            <div className="font-black">Visão somente leitura.</div>
            <p className="m-0 mt-1 text-sm leading-6 text-[#09090b]/55">
              Esta página não aprova, não envia respostas, não altera informações e não mexe em dinheiro.
              Quando algo não tem fonte confiável no sistema, a tela mostra que não está informado em vez de preencher com exemplo.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

function MetricCard({
  icon: Icon,
  value,
  label,
  note,
  tone,
}: {
  icon: typeof UsersRound;
  value: string;
  label: string;
  note: string;
  tone: 'lime' | 'sun' | 'white';
}) {
  const background = tone === 'lime' ? 'bg-[#d2e823]' : tone === 'sun' ? 'bg-[#fdd030]' : 'bg-white';
  return (
    <article className={`rounded-3xl border-[2.5px] border-[#09090b] p-5 wandora-pop ${background}`}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="wandora-display text-4xl leading-none">{value}</div>
          <div className="mt-2 text-sm font-black">{label}</div>
          <div className="mt-1 text-xs text-[#09090b]/50">{note}</div>
        </div>
        <span className="grid size-10 place-items-center rounded-xl border-2 border-[#09090b] bg-white">
          <Icon className="size-5" />
        </span>
      </div>
    </article>
  );
}
