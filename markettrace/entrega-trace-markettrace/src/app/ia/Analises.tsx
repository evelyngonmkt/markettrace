import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Loader2, Save } from "lucide-react";
import { Badge, EmptyState, Loading, Notice, Panel, useToast } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { frameworkOptions, callTrace, type AiQuota } from "../../lib/ia";
import { Markdown } from "../../lib/md";
import { dateTime } from "../../lib/format";
import { errorMessage, supabase } from "../../lib/supabase";
import { frameworkHint, STARTERS } from "./shared";

type Brief = { id: string; question: string; status: "running" | "done" | "error"; result_markdown: string | null; error_message: string | null; model: string | null; created_at: string };
const COLS = "id, question, status, result_markdown, error_message, model, created_at";

export function Analises({ quota, onUsed }: { quota: AiQuota; onUsed: () => void }) {
  const { company, profile, canEdit } = useAuth();
  const toast = useToast();
  const [briefs, setBriefs] = useState<Brief[] | null>(null);
  const [sel, setSel] = useState<Brief | null>(null);
  const [metodo, setMetodo] = useState("");
  const [pergunta, setPergunta] = useState("");
  const [contexto, setContexto] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [titulo, setTitulo] = useState("");
  const esgotou = quota.limite != null && quota.usadas >= quota.limite;

  const load = useCallback(async () => {
    if (!company) return;
    const { data, error } = await supabase.from("ai_briefs").select(COLS).eq("company_id", company.id).order("created_at", { ascending: false }).limit(50);
    if (error) setErro(errorMessage(error)); else setBriefs((data ?? []) as Brief[]);
  }, [company?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setBriefs(null); setSel(null); void load(); }, [load]);

  const rodar = async (e: FormEvent) => {
    e.preventDefault();
    if (!company) return;
    setBusy(true); setErro(null);
    const { data, error } = await callTrace<{ brief_id?: string }>("super-ia", { organization_id: company.id, question: pergunta, context: contexto || undefined, framework: metodo || undefined });
    if (error) setErro(error); else { setPergunta(""); setContexto(""); onUsed(); }
    await load();
    if (data?.brief_id) {
      const { data: fresh } = await supabase.from("ai_briefs").select(COLS).eq("id", data.brief_id).maybeSingle();
      if (fresh) setSel(fresh as Brief);
    }
    setBusy(false);
  };

  const salvar = async () => {
    if (!company || !profile || !sel?.result_markdown) return;
    const { error } = await supabase.from("ai_reports").insert({ company_id: company.id, brief_id: sel.id, title: (titulo.trim() || sel.question).slice(0, 200), content_markdown: sel.result_markdown, created_by: profile.id });
    if (error) toast(errorMessage(error), "error"); else { toast("Relatório salvo. Veja na aba Relatórios."); setTitulo(""); }
  };

  if (!company) return <EmptyState title="Selecione uma empresa" />;

  return (
    <div className="ia-split">
      <Panel title="Nova análise" kicker="Pergunte à Trace">
        {!canEdit ? <p className="muted">Seu papel é somente leitura nesta conta. Você pode abrir as análises feitas pela equipe.</p> : (
          <form className="form-stack" onSubmit={rodar}>
            <div className="field"><span>Comece por um atalho</span>
              <div className="chips">{STARTERS.map((s) => <button type="button" key={s.label} className="chip" onClick={() => { setMetodo(s.framework); setPergunta(s.question); }}>{s.label}</button>)}</div></div>
            <label className="field"><span>Método (opcional)</span>
              <select value={metodo} onChange={(e) => setMetodo(e.target.value)}>{frameworkOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
              {metodo && <small>{frameworkHint(metodo)}</small>}</label>
            <label className="field"><span>Qual decisão ou desafio de marketing você quer analisar? *</span>
              <textarea required minLength={5} maxLength={4000} rows={4} value={pergunta} onChange={(e) => setPergunta(e.target.value)}
                placeholder="Ex.: Como estruturar o lançamento da coleção de verão no Instagram com R$ 3 mil de verba?" /></label>
            <label className="field"><span>Contexto adicional (opcional)</span>
              <textarea rows={3} maxLength={8000} value={contexto} onChange={(e) => setContexto(e.target.value)} placeholder="Dados, restrições, prazos ou resultados anteriores relevantes." /></label>
            {erro && <Notice tone="error">{erro}</Notice>}
            <div className="form-actions" style={{ justifyContent: "flex-start" }}>
              <button className="btn btn-primary" disabled={busy || esgotou || pergunta.trim().length < 5}>{busy ? <><Loader2 size={15} className="spin" /> Analisando…</> : "Gerar análise"}</button>
              {esgotou && <small className="muted">Limite mensal de mensagens atingido.</small>}
            </div>
          </form>
        )}
      </Panel>

      <Panel title="Análises" kicker="Histórico">
        {briefs === null ? <Loading /> : briefs.length === 0 ? <EmptyState title="Nenhuma análise ainda" text="Faça a primeira pergunta ao lado." /> : (
          <div className="list">{briefs.map((b) => (
            <button key={b.id} className={`list-item list-btn ${sel?.id === b.id ? "active" : ""}`} onClick={() => setSel(b)}>
              <div><strong>{b.question.length > 90 ? `${b.question.slice(0, 90)}…` : b.question}</strong><small>{dateTime(b.created_at)}</small></div>
              <Badge tone={b.status === "done" ? "ok" : b.status === "error" ? "bad" : "warn"}>{b.status === "done" ? "Pronta" : b.status === "error" ? "Falhou" : "Em andamento"}</Badge>
            </button>))}</div>
        )}
      </Panel>

      {sel && (
        <Panel title={sel.question.length > 80 ? `${sel.question.slice(0, 80)}…` : sel.question} kicker="Resultado" className="ia-result">
          {sel.status === "done" && sel.result_markdown ? (
            <>
              <Markdown text={sel.result_markdown} />
              <p className="muted small">A Trace pode cometer erros. Confira as informações importantes antes de decidir.</p>
              {canEdit && (
                <div className="form-actions" style={{ justifyContent: "flex-start", marginTop: 12 }}>
                  <input className="inline-input" placeholder="Título do relatório (opcional)" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} />
                  <button className="btn btn-ghost btn-sm" onClick={salvar}><Save size={14} /> Salvar como relatório</button>
                </div>
              )}
            </>
          ) : sel.status === "error" ? <Notice tone="error">{sel.error_message ?? "A análise não foi concluída."}</Notice> : <Loading text="Analisando…" />}
        </Panel>
      )}
    </div>
  );
}
