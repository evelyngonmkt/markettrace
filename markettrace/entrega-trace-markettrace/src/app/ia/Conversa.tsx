import { useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Sparkles, Trash2 } from "lucide-react";
import { Badge, EmptyState, Loading, useToast } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { frameworkOptions, callTrace, type AiQuota } from "../../lib/ia";
import { Markdown } from "../../lib/md";
import { errorMessage, supabase } from "../../lib/supabase";
import { frameworkHint } from "./shared";

type Turno = { id?: number; pergunta: string; resposta?: string; erro?: string; pendente?: boolean };

const ATALHOS = [
  "Me dê 5 ideias de posts para esta semana, com formato e gancho",
  "Monte um plano de campanha de 30 dias para gerar leads",
  "Aplique o PDCA ao meu maior problema de vendas hoje",
  "Como melhorar meu ROAS nas campanhas de Meta Ads?",
];

export function Conversa({ quota, onUsed, seed, onSeedUsed }: { quota: AiQuota; onUsed: () => void; seed: string | null; onSeedUsed: () => void }) {
  const { company, profile, canEdit } = useAuth();
  const toast = useToast();
  const [turnos, setTurnos] = useState<Turno[]>([]);
  const [texto, setTexto] = useState("");
  const [metodo, setMetodo] = useState("");
  const [lidos, setLidos] = useState(0);
  const [loading, setLoading] = useState(true);
  const fim = useRef<HTMLDivElement>(null);
  const enviando = turnos.some((t) => t.pendente);
  const esgotou = quota.limite != null && quota.usadas >= quota.limite;

  useEffect(() => {
    if (!company || !profile) return;
    setLoading(true);
    Promise.all([
      supabase.from("ai_messages").select("id, pergunta, resposta").eq("company_id", company.id).eq("user_id", profile.id).order("created_at", { ascending: false }).limit(12),
      supabase.from("ai_documents").select("id", { count: "exact", head: true }).eq("company_id", company.id).eq("use_in_ai", true).eq("extraction_status", "done"),
    ]).then(([h, d]) => {
      setTurnos(((h.data ?? []) as Turno[]).reverse());
      setLidos(d.count ?? 0);
      setLoading(false);
    });
  }, [company?.id, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { fim.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [turnos.length, enviando]);

  const enviar = async (pergunta: string) => {
    const p = pergunta.trim();
    if (!p || enviando || !company) return;
    setTexto("");
    const historico = turnos.filter((t) => t.resposta).slice(-4).flatMap((t) => [{ role: "user", content: t.pergunta }, { role: "assistant", content: t.resposta! }]);
    setTurnos((ts) => [...ts, { pergunta: p, pendente: true }]);
    const { data, error } = await callTrace<{ reply?: string }>("super-ia", {
      mode: "chat", organization_id: company.id, framework: metodo || undefined,
      messages: [...historico, { role: "user", content: p }],
    });
    setTurnos((ts) => ts.map((t, i) => (i === ts.length - 1 ? { pergunta: p, resposta: data?.reply, erro: error ?? undefined } : t)));
    if (!error) onUsed();
  };

  // mensagem automática vinda de um documento recém-lido
  useEffect(() => {
    if (seed && !loading && company && !esgotou) { onSeedUsed(); void enviar(seed); }
  }, [seed, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const limpar = async () => {
    if (!company || !profile || !window.confirm("Apagar suas conversas com a Trace nesta empresa?")) return;
    const { error } = await supabase.from("ai_messages").delete().eq("company_id", company.id).eq("user_id", profile.id);
    if (error) toast(errorMessage(error), "error"); else setTurnos([]);
  };

  if (!company) return <EmptyState title="Selecione uma empresa" />;
  if (loading) return <Loading />;
  if (!canEdit) return <EmptyState title="Conversa disponível para editores" text="Seu papel nesta conta é de leitura. Você pode consultar as análises, a memória e os relatórios nas outras abas." />;

  return (
    <div className="ia">
      <div className="ia-bar">
        <label className="field ia-method"><span>Método em foco (opcional)</span>
          <select value={metodo} onChange={(e) => setMetodo(e.target.value)}>
            {frameworkOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          {metodo && <small>{frameworkHint(metodo)}</small>}
        </label>
        <div className="ia-bar-right">
          <Badge tone={lidos ? "ok" : "neutral"}>{lidos} {lidos === 1 ? "documento lido" : "documentos lidos"}</Badge>
          {turnos.length > 0 && <button className="btn btn-ghost btn-sm" onClick={limpar}><Trash2 size={14} /> Limpar</button>}
        </div>
      </div>
      <div className="ia-chat">
        {turnos.length === 0 && (
          <div className="ia-hello">
            <span className="ia-badge"><Sparkles size={18} /></span>
            <h2>Por onde começamos?</h2>
            <p className="muted small">A Trace conhece o perfil da {company.nome}, a memória aprovada, as fontes e os documentos lidos.</p>
            <div className="ia-shortcuts">{ATALHOS.map((a) => <button key={a} onClick={() => enviar(a)} disabled={esgotou}>{a}</button>)}</div>
          </div>
        )}
        {turnos.map((t, i) => (
          <div key={t.id ?? `n${i}`} className="ia-turn">
            <div className="ia-q">{t.pergunta}</div>
            <div className="ia-a">
              <span className="ia-badge sm"><Sparkles size={14} /></span>
              <div>
                {t.pendente ? <p className="muted"><Loader2 size={15} className="spin" /> Pensando…</p>
                  : t.erro ? <p className="ia-err">{t.erro}</p>
                  : <Markdown text={t.resposta ?? ""} />}
              </div>
            </div>
          </div>
        ))}
        <div ref={fim} />
      </div>
      <form className="ia-input" onSubmit={(e) => { e.preventDefault(); void enviar(texto); }}>
        <textarea rows={2} value={texto} onChange={(e) => setTexto(e.target.value)} disabled={esgotou}
          placeholder={esgotou ? "Limite de mensagens do mês atingido." : "Pergunte qualquer coisa sobre o marketing da empresa…"}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void enviar(texto); } }} />
        <button className="btn btn-primary" disabled={!texto.trim() || enviando || esgotou} aria-label="Enviar"><ArrowUp size={18} /></button>
      </form>
    </div>
  );
}
