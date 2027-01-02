import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  LoaderCircle,
  Mail,
  MessageCircleMore,
  Plug,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '../AuthProvider';
import {
  loadOfficeConnections,
  type OfficeConnectionState,
} from '../officeConnections';

const stateLabel: Record<OfficeConnectionState, string> = {
  connected: 'Conectado',
  'not-configured': 'Não configurado',
  simulated: 'Simulado',
  unavailable: 'Não confirmado agora',
};

const stateTone: Record<OfficeConnectionState, string> = {
  connected: 'bg-[#d2e823]',
  'not-configured': 'bg-white',
  simulated: 'bg-[#fdd030]',
  unavailable: 'bg-[#f8f4e8]',
};

function StateBadge({ state }: { state: OfficeConnectionState }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#09090b] px-3 py-1 text-[10px] font-black uppercase tracking-[0.08em] ${stateTone[state]}`}
    >
      {state === 'connected' ? <CheckCircle2 className="size-3.5" /> : null}
      {state === 'simulated' ? <Sparkles className="size-3.5" /> : null}
      {state === 'not-configured' || state === 'unavailable' ? <AlertTriangle className="size-3.5" /> : null}
      {stateLabel[state]}
    </span>
  );
}

function ConnectionCard({
  name,
  icon: Icon,
  title,
  description,
  state,
  children,
}: {
  name: string;
  icon: typeof Plug;
  title: string;
  description: string;
  state: OfficeConnectionState;
  children: ReactNode;
}) {
  return (
    <section
      data-connection={name}
      className="flex flex-col rounded-3xl border-[2.5px] border-[#09090b] bg-white p-5 wandora-pop sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl border-[2.5px] border-[#09090b] bg-[#f8f4e8]">
          <Icon className="size-5" strokeWidth={2} />
        </span>
        <StateBadge state={state} />
      </div>
      <div className="mt-4">
        <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">{name}</div>
        <h2 className="wandora-display m-0 mt-1.5 text-[clamp(1.35rem,2vw,1.75rem)] leading-none">
          {title}
        </h2>
      </div>
      <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/60">{description}</p>
      {children ? <div className="mt-4">{children}</div> : null}
    </section>
  );
}

function whatsappStateCopy(state: OfficeConnectionState): string {
  if (state === 'connected') {
    return 'Conectado. Um número está vinculado ao canal do dono. Nenhuma mensagem é enviada por esta tela.';
  }
  if (state === 'simulated') {
    return 'Modo simulado: o fluxo de vínculo existe só para teste. Nenhum número real está vinculado e nenhuma mensagem é enviada de verdade.';
  }
  if (state === 'unavailable') {
    return 'Não confirmado agora: não foi possível falar com a conexão do WhatsApp. Nada foi presumido e nenhuma mensagem é enviada por esta tela.';
  }
  return 'Ainda não configurado: nenhum número real está vinculado e nenhuma mensagem é enviada de verdade. O canal dedicado do dono ainda não foi ligado neste ambiente.';
}

export function OfficePage() {
  const { activeOrganization, context, authFetch } = useAuth();

  const query = useQuery({
    queryKey: ['office-connections', activeOrganization?.id],
    enabled: Boolean(activeOrganization),
    queryFn: () => loadOfficeConnections(authFetch, activeOrganization!.id),
  });

  if (!activeOrganization) {
    const hasMultiple = (context?.organizations.length ?? 0) > 1;
    return (
      <div className="space-y-7">
        <PageHeader />
        <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-[#fdd030] p-6 wandora-pop">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0" />
            <div>
              <h3 className="m-0 text-sm font-black">
                {hasMultiple ? 'Escolha a empresa que você quer abrir' : 'Nenhuma empresa ativa'}
              </h3>
              <p className="m-0 mt-2 text-sm leading-6 text-[#09090b]/65">
                {hasMultiple
                  ? 'As conexões são sempre carregadas no contexto explícito da empresa selecionada.'
                  : 'Sua conta está autenticada, mas ainda não possui uma empresa ativa.'}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (query.isLoading) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center text-sm font-bold text-[#09090b]/55">
        <LoaderCircle className="mr-2 size-5 animate-spin" /> Verificando suas conexões…
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="space-y-7">
        <PageHeader />
        <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-7 wandora-pop">
          <div className="wandora-mono text-[10px] font-black text-[#09090b]/45">não foi possível abrir</div>
          <h2 className="wandora-display m-0 mt-3 text-4xl leading-none">SUAS CONEXÕES NÃO CARREGARAM.</h2>
          <p className="m-0 mt-4 text-sm leading-6 text-[#09090b]/60">
            {query.error instanceof Error ? query.error.message : 'Tente novamente.'}
          </p>
          <p className="m-0 mt-2 text-xs leading-5 text-[#09090b]/45">
            Nenhuma conexão é presumida quando a resposta não pode ser lida com segurança.
          </p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-5 rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-4 py-2.5 text-sm font-black wandora-pop-sm wandora-press"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  const data = query.data;
  if (!data) {
    return (
      <div className="rounded-3xl border-[2.5px] border-[#09090b] bg-white p-7 wandora-pop">
        <h2 className="wandora-display m-0 text-3xl leading-none">SEM DADOS PARA MOSTRAR.</h2>
        <p className="m-0 mt-3 text-sm leading-6 text-[#09090b]/60">
          Não foi possível confirmar o estado das conexões desta empresa.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <PageHeader />

      {data.company.role !== 'owner' ? (
        <div className="rounded-2xl border-2 border-[#09090b] bg-[#f8f4e8] px-4 py-3 text-sm font-semibold text-[#09090b]/70">
          Só o dono da empresa pode conectar ou revogar serviços. Você pode acompanhar os estados reais nesta tela.
        </div>
      ) : null}

      <section className="grid gap-5 lg:grid-cols-2">
        <ConnectionCard
          name="whatsapp do dono"
          icon={MessageCircleMore}
          title="WHATSAPP DO DONO"
          description="É por aqui que o seu próprio número vai conversar com a Wandora. As conversas com clientes ficam na página Conversas."
          state={data.whatsapp.state}
        >
          <div className="rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4">
            <p className="m-0 text-xs font-bold leading-5 text-[#09090b]/70">
              {whatsappStateCopy(data.whatsapp.state)}
            </p>
          </div>
          <div className="mt-4 rounded-2xl border-2 border-[#09090b] bg-white p-4">
            <div className="wandora-mono text-[9px] font-black text-[#09090b]/40">
              como funciona o vínculo · fase 1 simulada
            </div>
            <ol className="m-0 mt-3 list-decimal space-y-2 pl-4 text-xs leading-5 text-[#09090b]/70">
              <li>Você gera um código de uso único que vale por 10 minutos.</li>
              <li>Envia no WhatsApp, em conversa individual: <code className="rounded bg-[#f8f4e8] px-1">CONECTAR XXXX-XXXX</code></li>
              <li>A Wandora confere que você é o dono, que o número ainda não está vinculado e que a empresa está ativa.</li>
              <li>Para aprovar ou recusar uma proposta congelada: <code className="rounded bg-[#f8f4e8] px-1">APROVAR &lt;código&gt;</code> ou <code className="rounded bg-[#f8f4e8] px-1">RECUSAR &lt;código&gt;</code>, com uso único por 30 minutos.</li>
              <li>Você pode revogar o vínculo quando quiser.</li>
            </ol>
            <p className="m-0 mt-3 text-[11px] leading-5 text-[#09090b]/45">
              A conexão real pelo QR Code é feita no primeiro acesso, passo 3, e precisa da confirmação do WhatsApp para gravar o vínculo. Nesta tela nada é enviado.
            </p>
          </div>
          <Link
            to="/conversations"
            className="mt-4 inline-flex items-center gap-2 rounded-xl border-2 border-[#09090b] bg-[#d2e823] px-3 py-2 text-xs font-black wandora-pop-sm wandora-press"
          >
            Abrir Conversas <ArrowRight className="size-3.5" />
          </Link>
        </ConnectionCard>

        <ConnectionCard
          name="e-mail do dono"
          icon={Mail}
          title="E-MAIL / GMAIL"
          description="Conecte o seu próprio e-mail para receber avisos e respostas da Wandora."
          state={data.email.state}
        >
          <div className="rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4 text-xs leading-5 text-[#09090b]/60">
            Nenhuma conta do Google foi conectada, nenhuma leitura foi liberada e nenhum e-mail é enviado. O e-mail das funcionárias é outra coisa e também ainda não tem caixa real.
          </div>
        </ConnectionCard>

        <ConnectionCard
          name="assistente pessoal"
          icon={Sparkles}
          title="ASSISTENTE PESSOAL (EX.: MUSE)"
          description="Ligue o assistente que você já usa para perguntar sobre a sua empresa sem abrir outro painel."
          state={data.personalAssistant.state}
        >
          <div className="rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4 text-xs leading-5 text-[#09090b]/60">
            Quando estiver ligado, você poderá perguntar, por exemplo, “o que vendi hoje na Wandora?” e receber a resposta por e-mail, ou pedir para a Ana enviar por e-mail. Ainda não configurado: nenhum assistente conectado e nenhuma leitura liberada.
          </div>
        </ConnectionCard>

        <ConnectionCard
          name="outros aplicativos do pacote"
          icon={Plug}
          title="OUTROS APLICATIVOS DO PACOTE"
          description="Os outros aplicativos que fizerem parte do seu pacote aparecem aqui, um por um."
          state={data.otherApps.state}
        >
          <div className="rounded-2xl border-2 border-[#09090b]/15 bg-[#f8f4e8] p-4 text-xs leading-5 text-[#09090b]/60">
            Nenhum outro aplicativo conectado. Quando houver aplicativos disponíveis no seu pacote, cada um mostrará o que será lido antes de qualquer permissão.
          </div>
        </ConnectionCard>
      </section>

      <section className="flex flex-col gap-3 rounded-3xl border-[2.5px] border-[#09090b] bg-[#09090b] p-5 text-white wandora-pop sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-[#d2e823]" />
          <div>
            <div className="text-sm font-black">Permissão simples em cada conexão.</div>
            <p className="m-0 mt-1 text-xs leading-5 text-white/60">
              Leitura primeiro, você pode revogar quando quiser e cada acesso fica registrado. Nada é conectado sem a sua permissão.
            </p>
          </div>
        </div>
        <span className="wandora-mono shrink-0 text-[9px] font-black text-white/45">estado real · sem invenção</span>
      </section>
    </div>
  );
}

function PageHeader() {
  return (
    <section>
      <div className="inline-flex rounded-full border-2 border-[#09090b] bg-[#d2e823] px-3 py-1.5 wandora-pop-sm">
        <span className="wandora-mono text-[9px] font-black">meu escritório · suas conexões</span>
      </div>
      <h1 className="wandora-display m-0 mt-4 max-w-4xl text-[clamp(1.9rem,3vw,3rem)] leading-[0.98] text-[#09090b]">
        SUAS CONEXÕES, NUM <span className="inline-block rounded-xl bg-[#fdd030] px-2">LUGAR SÓ.</span>
      </h1>
      <p className="m-0 mt-4 max-w-2xl text-[15px] leading-7 text-[#09090b]/60">
        Aqui você conecta as coisas que já usa na sua empresa. Cada cartão mostra o estado real: conectado, não configurado ou simulado. Esta tela só informa: não conecta, não envia mensagens e não altera dados.
      </p>
    </section>
  );
}
