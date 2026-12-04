import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { EmptyState, Loading, PageHeader, Tabs } from "../components/ui";
import { useAuth } from "../lib/auth";
import type { AiQuota } from "../lib/ia";
import { supabase } from "../lib/supabase";
import { Analises } from "./ia/Analises";
import { Conversa } from "./ia/Conversa";
import { Documentos } from "./ia/Documentos";
import { Memoria } from "./ia/Memoria";
import { Pesquisa } from "./ia/Pesquisa";
import { Relatorios } from "./ia/Relatorios";

const ABAS = [
  { value: "conversa", label: "Conversa" }, { value: "analises", label: "Análises" }, { value: "pesquisa", label: "Pesquisa" },
  { value: "memoria", label: "Memória" }, { value: "documentos", label: "Documentos" }, { value: "relatorios", label: "Relatórios" },
] as const;
type Aba = (typeof ABAS)[number]["value"];

export default function Trace() {
  const { company, account } = useAuth();
  const [params, setParams] = useSearchParams();
  const aba = (ABAS.find((a) => a.value === params.get("aba"))?.value ?? "conversa") as Aba;
  const [quota, setQuota] = useState<AiQuota | null>(null);
  const [seed, setSeed] = useState<string | null>(null);

  const loadQuota = useCallback(async () => {
    if (!account) return;
    const { data } = await supabase.rpc("ai_quota", { p_account: account.id }).single();
    setQuota((data as AiQuota) ?? { disponivel: false, usadas: 0, limite: 0 });
  }, [account?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void loadQuota(); }, [loadQuota]);

  const ir = (a: Aba) => setParams({ aba: a }, { replace: true });
  const perguntar = (texto: string) => { setSeed(texto); ir("conversa"); };
  const usou = () => setQuota((q) => (q ? { ...q, usadas: q.usadas + 1 } : q));

  if (!company) return <EmptyState title="Selecione uma empresa" />;
  if (!quota) return <Loading />;
  return (
    <>
      <PageHeader kicker="Inteligência" title="Trace"
        text={`A IA do MarketTrace, já conhecendo a ${company.nome}. Conversa, analisa com métodos como PDCA e 5W2H, estuda fontes e lê os documentos da empresa.`} />
      {!quota.disponivel ? (
        <EmptyState title="A Trace está chegando" text="Ela ainda está sendo ativada pela equipe MarketTrace. Assim que estiver no ar, aparece aqui." />
      ) : (
        <>
          <Tabs value={aba} onChange={ir} items={[...ABAS]} />
          <div className="ia-tab">
            {aba === "conversa" && <Conversa quota={quota} onUsed={usou} seed={seed} onSeedUsed={() => setSeed(null)} />}
            {aba === "analises" && <Analises quota={quota} onUsed={usou} />}
            {aba === "pesquisa" && <Pesquisa quota={quota} onUsed={usou} />}
            {aba === "memoria" && <Memoria />}
            {aba === "documentos" && <Documentos onAsk={perguntar} />}
            {aba === "relatorios" && <Relatorios />}
          </div>
          <p className="muted small ia-foot">
            {quota.limite == null ? "Uso sem limite nesta conta." : `${quota.usadas} de ${quota.limite} mensagens usadas neste mês.`} A Trace pode cometer erros: confira as informações importantes antes de decidir.
          </p>
        </>
      )}
    </>
  );
}
