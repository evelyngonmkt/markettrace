import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ExternalLink, Loader2, Trash2 } from "lucide-react";
import { Badge, EmptyState, Loading, Notice, Panel, useToast } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { callTrace, type AiQuota } from "../../lib/ia";
import { Markdown } from "../../lib/md";
import { dateTime } from "../../lib/format";
import { errorMessage, supabase } from "../../lib/supabase";

type Fonte = { id: string; title: string; url: string | null; finding: string | null; analysis_status: "none" | "running" | "done" | "error"; analysis_markdown: string | null; analysis_error: string | null; analyzed_at: string | null; created_by: string };
const COLS = "id, title, url, finding, analysis_status, analysis_markdown, analysis_error, analyzed_at, created_by";

export function Pesquisa({ quota, onUsed }: { quota: AiQuota; onUsed: () => void }) {
  const { company, profile, canEdit, isOwner } = useAuth();
  const toast = useToast();
  const [fontes, setFontes] = useState<Fonte[] | null>(null);
  const [titulo, setTitulo] = useState(""); const [url, setUrl] = useState(""); const [nota, setNota] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const esgotou = quota.limite != null && quota.usadas >= quota.limite;

  const load = useCallback(async () => {
    if (!company) return;
    const { data, error } = await supabase.from("ai_sources").select(COLS).eq("company_id", company.id).order("created_at", { ascending: false });
    if (error) setErro(errorMessage(error)); else setFontes((data ?? []) as Fonte[]);
  }, [company?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setFontes(null); void load(); }, [load]);

  const analisar = async (id: string) => {
    setBusy(id); setErro(null);
    const { error } = await callTrace("analyze-source", { source_id: id });
    if (error) setErro(error); else { onUsed(); setAberta(id); toast("Análise concluída."); }
    await load();
    setBusy(null);
  };
  const adicionar = async (e: FormEvent) => {
    e.preventDefault();
    if (!company || !profile) return;
    if (!url.trim() && !nota.trim()) return setErro("Informe o link da fonte ou o que ela mostra.");
    setBusy("novo"); setErro(null);
    const { data, error } = await supabase.from("ai_sources").insert({ company_id: company.id, title: titulo.trim(), url: url.trim() || null, finding: nota.trim() || null, created_by: profile.id }).select("id").single();
    if (error) { setErro(errorMessage(error)); setBusy(null); return; }
    setTitulo(""); setUrl(""); setNota("");
    await load();
    if (url.trim() && data && !esgotou) await analisar(data.id as string); else setBusy(null);
  };
  const apagar = async (f: Fonte) => {
    if (!window.confirm("Apagar esta fonte?")) return;
    const { error } = await supabase.from("ai_sources").delete().eq("id", f.id);
    if (error) toast(errorMessage(error), "error"); else await load();
  };
  const podeMexer = (f: Fonte) => isOwner || (canEdit && f.created_by === profile?.id);

  if (!company) return <EmptyState title="Selecione uma empresa" />;
  return (
    <div className="ia-split">
      <Panel title="Nova fonte" kicker="Pesquisa de mercado">
        <p className="muted small">Cole o link de uma página e a Trace lê o texto e analisa o que ela diz. Ela não pesquisa sozinha na internet: trabalha só com o que você traz.</p>
        {!canEdit ? <p className="muted">Seu papel é somente leitura nesta conta.</p> : (
          <form className="form-stack" onSubmit={adicionar}>
            <label className="field"><span>Título *</span><input required minLength={2} maxLength={200} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Site do concorrente X" /></label>
            <label className="field"><span>Link (https://…)</span><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></label>
            <label className="field"><span>O que você quer saber / o que a fonte mostra</span><textarea rows={3} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ex.: Desejo saber o que essa marca desperta no público." /></label>
            {erro && <Notice tone="error">{erro}</Notice>}
            <div className="form-actions" style={{ justifyContent: "flex-start" }}>
              <button className="btn btn-primary" disabled={busy !== null}>{busy === "novo" ? <><Loader2 size={15} className="spin" /> Salvando…</> : url.trim() ? "Adicionar e analisar" : "Adicionar fonte"}</button>
            </div>
          </form>
        )}
      </Panel>
      <Panel title="Fontes" kicker="Biblioteca da empresa">
        {fontes === null ? <Loading /> : fontes.length === 0 ? <EmptyState title="Nenhuma fonte ainda" text="Registre a primeira ao lado." /> : (
          <div className="list">{fontes.map((f) => (
            <div key={f.id} className="source">
              <div className="source-head">
                <div><strong>{f.title}</strong>
                  {f.url && <small><a href={f.url} target="_blank" rel="noreferrer"><ExternalLink size={12} /> {f.url.replace(/^https?:\/\//, "").slice(0, 60)}</a></small>}
                  {f.finding && <small>{f.finding}</small>}</div>
                <Badge tone={f.analysis_status === "done" ? "ok" : f.analysis_status === "error" ? "bad" : f.analysis_status === "running" ? "warn" : "neutral"}>
                  {f.analysis_status === "done" ? "Analisada" : f.analysis_status === "error" ? "Falhou" : f.analysis_status === "running" ? "Analisando" : "Sem análise"}</Badge>
              </div>
              {f.analysis_status === "error" && f.analysis_error && <Notice tone="error">{f.analysis_error}</Notice>}
              {f.analysis_markdown && f.analysis_status === "done" && (
                <details open={aberta === f.id}><summary>Ver análise{f.analyzed_at ? ` · ${dateTime(f.analyzed_at)}` : ""}</summary>
                  <Markdown text={f.analysis_markdown} />
                  <p className="muted small">A Trace pode cometer erros. Confira a fonte antes de decidir.</p></details>
              )}
              <div className="row-actions" style={{ textAlign: "left" }}>
                {f.url && canEdit && <button className="btn btn-ghost btn-sm" disabled={busy !== null || esgotou} onClick={() => analisar(f.id)}>{busy === f.id ? <><Loader2 size={13} className="spin" /> Analisando…</> : f.analysis_status === "done" ? "Analisar de novo" : "Analisar com a IA"}</button>}
                {podeMexer(f) && <button className="btn btn-ghost btn-sm" onClick={() => apagar(f)}><Trash2 size={13} /> Apagar</button>}
              </div>
            </div>))}</div>
        )}
      </Panel>
    </div>
  );
}
