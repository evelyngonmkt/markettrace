import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { Badge, EmptyState, Loading, Notice, Panel, useToast } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { callTrace, DOCUMENT_ACCEPT, docMime, formatBytes, safeName, validateDoc } from "../../lib/ia";
import { date } from "../../lib/format";
import { errorMessage, supabase } from "../../lib/supabase";
import { documentSeed, KIND_LABELS, type DocKind } from "./shared";

type Doc = { id: string; kind: DocKind; name: string; mime_type: string; size_bytes: number; storage_path: string; extraction_status: "pending" | "done" | "error" | "unsupported"; extraction_error: string | null; use_in_ai: boolean; created_by: string; created_at: string };
const COLS = "id, kind, name, mime_type, size_bytes, storage_path, extraction_status, extraction_error, use_in_ai, created_by, created_at";
const STATUS: Record<Doc["extraction_status"], { tone: "ok" | "warn" | "bad" | "neutral"; label: string }> = {
  done: { tone: "ok", label: "Lido pela IA" }, pending: { tone: "warn", label: "Aguardando leitura" },
  error: { tone: "bad", label: "Falha na leitura" }, unsupported: { tone: "neutral", label: "Anexado (imagem não lida)" },
};

export function Documentos({ onAsk }: { onAsk: (seed: string) => void }) {
  const { company, profile, canEdit, isOwner } = useAuth();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [kind, setKind] = useState<DocKind>("reference");
  const [busy, setBusy] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!company) return;
    const { data, error } = await supabase.from("ai_documents").select(COLS).eq("company_id", company.id).order("created_at", { ascending: false });
    if (error) setErro(errorMessage(error)); else setDocs((data ?? []) as Doc[]);
  }, [company?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDocs(null); void load(); }, [load]);

  const ler = async (id: string) => {
    const { error } = await callTrace("extract-document", { document_id: id });
    await load();
    const { data } = await supabase.from("ai_documents").select(COLS).eq("id", id).maybeSingle();
    return { error, doc: data as Doc | null };
  };

  const enviar = async (file: File) => {
    if (!company || !profile) return;
    const invalido = validateDoc(file);
    if (invalido) return setErro(invalido);
    setBusy("novo"); setErro(null);
    const mime = docMime(file.name)!;
    const path = `${company.id}/${crypto.randomUUID()}-${safeName(file.name)}`;
    const up = await supabase.storage.from("ai-documents").upload(path, file, { contentType: mime, upsert: false });
    if (up.error) { setBusy(null); return setErro(errorMessage(up.error)); }
    const ins = await supabase.from("ai_documents").insert({ company_id: company.id, kind, name: file.name.slice(0, 200), mime_type: mime, size_bytes: file.size, storage_path: path, use_in_ai: true, created_by: profile.id }).select(COLS).single();
    if (ins.error || !ins.data) { await supabase.storage.from("ai-documents").remove([path]); setBusy(null); return setErro(errorMessage(ins.error)); }
    const created = ins.data as Doc;
    const { error, doc } = await ler(created.id);
    setBusy(null);
    if (error && doc?.extraction_status === "pending") setErro(error);
    // leitura concluída: a Trace conta na Conversa o que entendeu
    if (doc?.extraction_status === "done") { toast("Documento lido. A Trace vai contar o que entendeu."); onAsk(documentSeed(doc.name, doc.kind)); }
  };

  const baixar = async (d: Doc) => {
    const { data, error } = await supabase.storage.from("ai-documents").createSignedUrl(d.storage_path, 60, { download: d.name });
    if (error || !data) toast(errorMessage(error), "error"); else window.open(data.signedUrl, "_blank", "noopener");
  };
  const usar = async (d: Doc) => {
    const { error } = await supabase.from("ai_documents").update({ use_in_ai: !d.use_in_ai }).eq("id", d.id);
    if (error) toast(errorMessage(error), "error"); else await load();
  };
  const apagar = async (d: Doc) => {
    if (!window.confirm(`Excluir “${d.name}”?`)) return;
    const { data, error } = await supabase.from("ai_documents").delete().eq("id", d.id).select("id");
    if (error || !data?.length) return toast(error ? errorMessage(error) : "Você não tem permissão para excluir este documento.", "error");
    await supabase.storage.from("ai-documents").remove([d.storage_path]);
    await load();
  };
  const podeMexer = (d: Doc) => isOwner || (canEdit && d.created_by === profile?.id && d.kind !== "brand_manual");

  if (!company) return <EmptyState title="Selecione uma empresa" />;
  return (
    <Panel title="Documentos da empresa" kicker="A Trace lê e considera">
      <p className="muted small">Anexe o manual da marca, planos e projetos em andamento (como um 5W2H), briefings e apresentações. PDFs e textos são lidos e a Trace passa a considerá-los. Imagens ficam anexadas, mas a IA ainda não lê o conteúdo delas.</p>
      {canEdit && (
        <div className="doc-upload">
          <label className="field"><span>Tipo do documento</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as DocKind)}>
              <option value="reference">{KIND_LABELS.reference}</option>
              <option value="report_source">{KIND_LABELS.report_source}</option>
              {isOwner && <option value="brand_manual">{KIND_LABELS.brand_manual}</option>}
            </select></label>
          <input ref={input} type="file" accept={DOCUMENT_ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void enviar(f); }} />
          <button className="btn btn-primary" disabled={busy !== null} onClick={() => input.current?.click()}>{busy === "novo" ? <><Loader2 size={15} className="spin" /> Enviando e lendo…</> : <><Upload size={15} /> Anexar arquivo</>}</button>
          <small className="muted">PDF, .txt, .md, PNG, JPG ou WebP · até 10 MB</small>
        </div>
      )}
      {erro && <Notice tone="error">{erro}</Notice>}
      {docs === null ? <Loading /> : docs.length === 0 ? <EmptyState title="Nenhum documento ainda" text="Anexe o manual da marca ou um plano em andamento." /> : (
        <div className="list">{docs.map((d) => (
          <div key={d.id} className="source">
            <div className="source-head"><div><strong>{d.name}</strong><small>{KIND_LABELS[d.kind]} · {formatBytes(d.size_bytes)} · {date(d.created_at)}</small></div>
              <Badge tone={STATUS[d.extraction_status].tone}>{STATUS[d.extraction_status].label}</Badge></div>
            {d.extraction_error && d.extraction_status !== "done" && <Notice tone="error">{d.extraction_error}</Notice>}
            <div className="row-actions" style={{ textAlign: "left" }}>
              <button className="btn btn-ghost btn-sm" onClick={() => baixar(d)}>Baixar</button>
              {d.extraction_status === "done" && <button className="btn btn-ghost btn-sm" onClick={() => onAsk(documentSeed(d.name, d.kind))}>Perguntar à Trace sobre este arquivo</button>}
              {canEdit && (d.extraction_status === "pending" || d.extraction_status === "error") && <button className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={async () => { setBusy(d.id); const r = await ler(d.id); setBusy(null); if (r.error && r.doc?.extraction_status === "pending") setErro(r.error); }}>{busy === d.id ? "Lendo…" : "Ler de novo"}</button>}
              {podeMexer(d) && <button className="btn btn-ghost btn-sm" onClick={() => usar(d)}>{d.use_in_ai ? "Não usar na IA" : "Usar na IA"}</button>}
              {podeMexer(d) && <button className="btn btn-ghost btn-sm" onClick={() => apagar(d)}>Excluir</button>}
            </div>
          </div>))}</div>
      )}
    </Panel>
  );
}
