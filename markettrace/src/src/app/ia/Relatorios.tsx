import { useCallback, useEffect, useState } from "react";
import { Copy, Trash2 } from "lucide-react";
import { EmptyState, Loading, Panel, useToast } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { Markdown } from "../../lib/md";
import { dateTime } from "../../lib/format";
import { errorMessage, supabase } from "../../lib/supabase";

type Rel = { id: string; title: string; content_markdown: string; created_at: string; created_by: string };

export function Relatorios() {
  const { company, profile, canEdit, isOwner } = useAuth();
  const toast = useToast();
  const [lista, setLista] = useState<Rel[] | null>(null);
  const [sel, setSel] = useState<Rel | null>(null);
  const load = useCallback(async () => {
    if (!company) return;
    const { data, error } = await supabase.from("ai_reports").select("id, title, content_markdown, created_at, created_by").eq("company_id", company.id).order("created_at", { ascending: false });
    if (error) toast(errorMessage(error), "error"); else setLista((data ?? []) as Rel[]);
  }, [company?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setLista(null); setSel(null); void load(); }, [load]);
  const apagar = async (r: Rel) => {
    if (!window.confirm("Apagar este relatório?")) return;
    const { error } = await supabase.from("ai_reports").delete().eq("id", r.id);
    if (error) toast(errorMessage(error), "error"); else { setSel(null); await load(); }
  };
  if (!company) return <EmptyState title="Selecione uma empresa" />;
  return (
    <div className="ia-split">
      <Panel title="Relatórios salvos" kicker="Biblioteca">
        {lista === null ? <Loading /> : lista.length === 0 ? <EmptyState title="Nenhum relatório ainda" text="Gere uma análise e use “Salvar como relatório”." /> : (
          <div className="list">{lista.map((r) => (
            <button key={r.id} className={`list-item list-btn ${sel?.id === r.id ? "active" : ""}`} onClick={() => setSel(r)}>
              <div><strong>{r.title}</strong><small>{dateTime(r.created_at)}</small></div></button>))}</div>
        )}
      </Panel>
      {sel && (
        <Panel title={sel.title} kicker="Relatório" className="ia-result"
          actions={<div className="row-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(sel.content_markdown).then(() => toast("Texto copiado."))}><Copy size={13} /> Copiar</button>
            {(isOwner || (canEdit && sel.created_by === profile?.id)) && <button className="btn btn-ghost btn-sm" onClick={() => apagar(sel)}><Trash2 size={13} /> Apagar</button>}
          </div>}>
          <Markdown text={sel.content_markdown} />
        </Panel>
      )}
    </div>
  );
}
