import { useEffect, useState } from "react";
import { KeyRound, PlugZap, Stethoscope, Trash2 } from "lucide-react";
import { Badge, Loading, Notice, PageHeader, Panel, useToast } from "../components/ui";
import { callTrace } from "../lib/ia";
import { errorMessage, supabase } from "../lib/supabase";
import { dateTime } from "../lib/format";

const PROVEDORES = [
  { value: "compativel", nome: "Modelos abertos", empresa: "Groq e similares (gratuito)", modelo: "openai/gpt-oss-120b", base: "https://api.groq.com/openai/v1", chave: "https://console.groq.com/keys" },
  { value: "anthropic", nome: "Claude", empresa: "Anthropic", modelo: "claude-sonnet-5-5", base: "", chave: "https://console.anthropic.com/settings/keys" },
  { value: "openai", nome: "ChatGPT", empresa: "OpenAI", modelo: "gpt-5", base: "", chave: "https://platform.openai.com/api-keys" },
  { value: "gemini", nome: "Gemini", empresa: "Google", modelo: "gemini-2.5-flash", base: "", chave: "https://aistudio.google.com/app/apikey" },
] as const;

type Status = { provedor: string; modelo: string; configurada: boolean; chave_final: string | null; pesquisa_web: boolean; ativo: boolean; limite_sem_plano: number; mensagens_mes: number; updated_at: string; base_url: string | null; comando_geral: string; max_input_chars: number; max_output_tokens: number; modelo_reserva: string | null };
type Check = { ok: boolean; texto: string };

export function AdminAI() {
  const toast = useToast();
  const [st, setSt] = useState<Status | null>(null);
  const [f, setF] = useState({ provedor: "compativel", modelo: "", chave: "", ativo: false, limite_sem_plano: 20, base_url: "", comando_geral: "", max_input_chars: 20000, max_output_tokens: 2500, modelo_reserva: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);

  const load = async () => {
    const { data, error } = await supabase.rpc("admin_ai_status").single();
    if (error) return setMsg({ tone: "error", text: /admin_ai_status|function/i.test(error.message) ? "Rode o SQL 0009 (Trace) no Supabase para liberar esta tela." : errorMessage(error) });
    const s = data as Status;
    setSt(s);
    setF({ provedor: s.provedor, modelo: s.modelo, chave: "", ativo: s.ativo, limite_sem_plano: s.limite_sem_plano, base_url: s.base_url ?? "", comando_geral: s.comando_geral ?? "", max_input_chars: s.max_input_chars, max_output_tokens: s.max_output_tokens, modelo_reserva: s.modelo_reserva ?? "" });
  };
  useEffect(() => { void load(); }, []);
  if (!st) return msg ? <Notice tone="error">{msg.text}</Notice> : <Loading />;

  const prov = PROVEDORES.find((p) => p.value === f.provedor)!;
  const save = async (remover = false) => {
    if (!remover && !st.configurada && !f.chave.trim() && f.ativo) return setMsg({ tone: "error", text: "Cole a chave do provedor para ativar a IA." });
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc("admin_ai_save", {
      p_provedor: f.provedor, p_modelo: f.modelo || prov.modelo, p_chave: f.chave, p_pesquisa_web: false,
      p_ativo: remover ? false : f.ativo, p_limite_sem_plano: f.limite_sem_plano, p_remover_chave: remover,
      p_base_url: f.provedor === "compativel" ? (f.base_url || prov.base) : null, p_comando_geral: f.comando_geral,
      p_max_input_chars: f.max_input_chars, p_max_output_tokens: f.max_output_tokens, p_modelo_reserva: f.modelo_reserva,
    });
    setBusy(false);
    if (error) return setMsg({ tone: "error", text: errorMessage(error) });
    toast(remover ? "Chave removida" : "Configuração salva");
    await load();
  };

  // verifica função no ar, modelo respondendo e gravação nas tabelas da IA
  const verificar = async () => {
    setBusy(true); setMsg(null); setChecks(null);
    const out: Check[] = [];
    const { data, error } = await callTrace<{ ai_configured?: boolean; model_ok?: boolean; model_error?: string; db?: Record<string, string | null> }>("super-ia", { ping: true, probe_model: true, probe_db: true, organization_id: "00000000-0000-0000-0000-000000000000" });
    if (error || !data) out.push({ ok: false, texto: `Função super-ia: ${error ?? "sem resposta"}` });
    else {
      out.push({ ok: true, texto: "Função super-ia no ar" });
      out.push({ ok: Boolean(data.ai_configured), texto: data.ai_configured ? "IA ativada e configurada" : "IA desligada ou sem chave (ative e salve acima)" });
      if (data.model_ok !== undefined) out.push({ ok: data.model_ok, texto: data.model_ok ? `Modelo respondeu (${st.modelo})` : `Modelo não respondeu: ${data.model_error}` });
      for (const [tabela, motivo] of Object.entries(data.db ?? {})) out.push({ ok: !motivo, texto: motivo ? `Gravação em ${tabela} falhou: ${motivo}` : `Gravação em ${tabela} liberada` });
    }
    for (const fn of ["analyze-source", "extract-document"] as const) {
      const r = await callTrace<{ ok?: boolean }>(fn, { ping: true });
      out.push({ ok: Boolean(r.data?.ok), texto: r.data?.ok ? `Função ${fn} no ar` : `Função ${fn}: ${r.error ?? "sem resposta"}` });
    }
    setChecks(out); setBusy(false);
  };

  const situacao = !st.configurada ? <Badge>Sem chave</Badge> : st.ativo ? <Badge tone="ok">Ativa</Badge> : <Badge tone="warn">Desligada</Badge>;

  return (
    <>
      <PageHeader kicker="Configuração" title="Inteligência artificial (Trace)"
        text="Escolha o provedor, cole a chave e ative. A chave fica guardada só no servidor: depois de salva, ninguém consegue vê-la pelo site." />
      <div className="ai-status">
        <div><span className="data-label">Situação</span>{situacao}</div>
        <div><span className="data-label">Provedor</span><strong>{PROVEDORES.find((p) => p.value === st.provedor)?.nome}</strong><small className="muted">{st.modelo}</small></div>
        <div><span className="data-label">Chave</span><strong>{st.configurada ? `•••• ${st.chave_final}` : "—"}</strong></div>
        <div><span className="data-label">Usos neste mês</span><strong>{st.mensagens_mes}</strong></div>
      </div>

      <Panel title="Provedor e modelo" className="mt">
        <div className="form-stack">
          <div className="field"><span>Provedor</span>
            <div className="ai-prov">
              {PROVEDORES.map((p) => (
                <label key={p.value} className={f.provedor === p.value ? "active" : ""}>
                  <input type="radio" name="prov" checked={f.provedor === p.value} onChange={() => setF({ ...f, provedor: p.value, modelo: p.modelo, base_url: p.base, chave: "" })} />
                  <strong>{p.nome}</strong><small>{p.empresa}</small>
                </label>))}
            </div>
          </div>
          <div className="form-grid">
            {f.provedor === "compativel" && <label className="field full"><span>Endereço do provedor (https://…, sem /chat/completions)</span><input value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} placeholder={prov.base} /></label>}
            <label className="field half"><span>Modelo</span><input value={f.modelo} onChange={(e) => setF({ ...f, modelo: e.target.value })} placeholder={prov.modelo} /><small>Sugestão: {prov.modelo}. Confira o nome exato no site do provedor.</small></label>
            <label className="field half"><span>Modelo reserva (opcional)</span><input value={f.modelo_reserva} onChange={(e) => setF({ ...f, modelo_reserva: e.target.value })} placeholder="Usado se o principal falhar" /></label>
            <label className="field half"><span>Chave da API</span>
              <input type="password" autoComplete="off" value={f.chave} onChange={(e) => setF({ ...f, chave: e.target.value })} placeholder={st.configurada && st.provedor === f.provedor ? `Em branco = manter •••• ${st.chave_final}` : "Cole a chave aqui"} />
              <small><a href={prov.chave} target="_blank" rel="noreferrer">Onde pegar a chave</a></small></label>
            <label className="field half"><span>Mensagens por mês para contas sem plano</span><input type="number" min={0} value={f.limite_sem_plano} onChange={(e) => setF({ ...f, limite_sem_plano: Number(e.target.value) })} /><small>Contas com plano seguem o limite do plano. Contas ilimitadas não têm limite.</small></label>
            <label className="field half"><span>Texto máximo enviado ao modelo (caracteres)</span><input type="number" min={4000} max={400000} value={f.max_input_chars} onChange={(e) => setF({ ...f, max_input_chars: Number(e.target.value) })} /><small>Planos gratuitos limitam tokens por minuto: reduza se aparecer erro 413 ou 429.</small></label>
            <label className="field half"><span>Tamanho máximo da resposta (tokens)</span><input type="number" min={200} max={16000} value={f.max_output_tokens} onChange={(e) => setF({ ...f, max_output_tokens: Number(e.target.value) })} /></label>
            <div className="field full"><label className="check"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> IA ativa para os clientes</label></div>
          </div>
        </div>
      </Panel>

      <Panel title="Comando geral" kicker="Como a Trace se comporta" className="mt">
        <div className="form-stack">
          <label className="field"><span>Instruções da administração (valem para todas as respostas, de todas as empresas)</span>
            <textarea rows={9} maxLength={12000} value={f.comando_geral} onChange={(e) => setF({ ...f, comando_geral: e.target.value })}
              placeholder="Ex.: Fale como uma estrategista de marketing jovem e direta. Priorize ideias de conteúdo práticas. Nunca invente números." />
            <small>{f.comando_geral.length} / 12.000 caracteres. A memória, os documentos e as fontes de cada empresa continuam privados e separados.</small></label>
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          <div className="form-actions" style={{ justifyContent: "flex-start" }}>
            <button className="btn btn-primary" onClick={() => save()} disabled={busy}><KeyRound size={15} /> Salvar</button>
            <button className="btn btn-ghost" onClick={verificar} disabled={busy || !st.configurada}><Stethoscope size={15} /> Verificar sistema</button>
            {st.configurada && <button className="btn btn-danger" onClick={() => window.confirm("Remover a chave? A IA fica desligada.") && save(true)} disabled={busy}><Trash2 size={15} /> Remover chave</button>}
          </div>
          {checks && <ul className="checks">{checks.map((c, i) => <li key={i} className={c.ok ? "ok" : "bad"}><PlugZap size={14} /> {c.texto}</li>)}</ul>}
          <small className="muted">Última alteração: {dateTime(st.updated_at)}. O custo de cada mensagem é cobrado pelo provedor na conta dele.</small>
        </div>
      </Panel>
    </>
  );
}
