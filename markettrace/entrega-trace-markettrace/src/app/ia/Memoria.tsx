import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Archive, Check, Trash2 } from "lucide-react";
import { Badge, EmptyState, Loading, Notice, Panel, useToast } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { errorMessage, supabase } from "../../lib/supabase";

type Item = { id: string; title: string; content: string; category: string | null; status: "pending" | "approved" | "archived"; created_by: string };
const COLS = "id, title, content, category, status, created_by";

export function Memoria() {
  const { company, profile, canEdit, isOwner } = useAuth();
  const toast = useToast();
  const [itens, setItens] = useState<Item[] | null>(null);
  const [titulo, setTitulo] = useState(""); const [categoria, setCategoria] = useState(""); const [conteudo, setConteudo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!company) return;
    const { data, error } = await supabase.from("ai_memory").select(COLS).eq("company_id", company.id).order("updated_at", { ascending: false });
    if (error) setErro(errorMessage(error)); else setItens((data ?? []) as Item[]);
  }, [company?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setItens(null); void load(); }, [load]);

  const adicionar = async (e: FormEvent) => {
    e.preventDefault();
    if (!company || !profile) return;
    setBusy(true); setErro(null);
    // dono(a) já aprova; editor(a) propõe e a decisão fica com o(a) dono(a)
    const { error } = await supabase.from("ai_memory").insert({ company_id: company.id, title: titulo.trim(), content: conteudo.trim(), category: categoria.trim() || null, status: isOwner ? "approved" : "pending", created_by: profile.id });
    setBusy(false);
    if (error) return setErro(errorMessage(error));
    setTitulo(""); setCategoria(""); setConteudo("");
    toast(isOwner ? "Memória adicionada e aprovada." : "Enviada para aprovação do(a) dono(a) da conta.");
    await load();
  };
  const mudar = async (id: string, status: Item["status"]) => {
    const { error } = await supabase.from("ai_memory").update({ status }).eq("id", id);
    if (error) toast(errorMessage(error), "error"); else await load();
  };
  const apagar = async (id: string) => {
    if (!window.confirm("Apagar este item da memória?")) return;
    const { error } = await supabase.from("ai_memory").delete().eq("id", id);
    if (error) toast(errorMessage(error), "error"); else await load();
  };

  if (!company) return <EmptyState title="Selecione uma empresa" />;
  const aprovados = itens?.filter((i) => i.status === "approved").length ?? 0;
  return (
    <div className="ia-split">
      <Panel title="Novo item" kicker="Memória da empresa">
        <p className="muted small">Fatos, decisões e diretrizes da empresa. Só o que estiver aprovado entra no que a Trace sabe.</p>
        {!canEdit ? <p className="muted">Seu papel é somente leitura nesta conta.</p> : (
          <form className="form-stack" onSubmit={adicionar}>
            <label className="field"><span>Título *</span><input required minLength={2} maxLength={200} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Tom de voz da marca" /></label>
            <label className="field"><span>Categoria (opcional)</span><input maxLength={60} value={categoria} onChange={(e) => setCategoria(e.target.value)} placeholder="marca, público, produto, política…" /></label>
            <label className="field"><span>Conteúdo *</span><textarea required rows={5} value={conteudo} onChange={(e) => setConteudo(e.target.value)} placeholder="Escreva com o nível de detalhe que a Trace deve considerar." /></label>
            {erro && <Notice tone="error">{erro}</Notice>}
            <div className="form-actions" style={{ justifyContent: "flex-start" }}><button className="btn btn-primary" disabled={busy}>{isOwner ? "Adicionar e aprovar" : "Enviar para aprovação"}</button></div>
          </form>
        )}
      </Panel>
      <Panel title="Itens" kicker={`${aprovados} aprovados`}>
        {itens === null ? <Loading /> : itens.length === 0 ? <EmptyState title="Nenhum item ainda" text="Cadastre o primeiro fato ou diretriz da empresa." /> : (
          <div className="list">{itens.map((i) => (
            <div key={i.id} className="source">
              <div className="source-head"><div><strong>{i.title}</strong>{i.category && <small>{i.category}</small>}</div>
                <Badge tone={i.status === "approved" ? "ok" : i.status === "pending" ? "warn" : "neutral"}>{i.status === "approved" ? "Aprovada" : i.status === "pending" ? "Aguardando aprovação" : "Arquivada"}</Badge></div>
              <p className="muted small" style={{ whiteSpace: "pre-wrap" }}>{i.content}</p>
              {isOwner && <div className="row-actions" style={{ textAlign: "left" }}>
                {i.status !== "approved" && <button className="btn btn-ghost btn-sm" onClick={() => mudar(i.id, "approved")}><Check size={13} /> Aprovar</button>}
                {i.status === "approved" && <button className="btn btn-ghost btn-sm" onClick={() => mudar(i.id, "archived")}><Archive size={13} /> Arquivar</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => apagar(i.id)}><Trash2 size={13} /> Apagar</button></div>}
            </div>))}</div>
        )}
      </Panel>
    </div>
  );
}
