import { errorMessage, supabase } from "./supabase";

/** Métodos que a Trace domina. Os ids precisam ser os mesmos da Edge Function super-ia. */
export const frameworkOptions: { id: string; label: string; hint: string }[] = [
  {
    id: '',
    label: 'Livre (a IA escolhe)',
    hint: 'A IA aplica o método que combinar com a pergunta.',
  },
  {
    id: 'plano_empresa',
    label: 'Plano de empresa',
    hint: 'Viabilidade, modelo de receita, mercado, operação e projeções.',
  },
  {
    id: 'plano_gestao',
    label: 'Plano de gestão',
    hint: 'Metas, recursos, KPIs e rotinas da equipe.',
  },
  { id: 'estrategia', label: 'Estratégia', hint: 'Onde jogar, como vencer e o que não fazer.' },
  { id: 'pdca', label: 'PDCA', hint: 'Planejar, executar, checar e agir (melhoria contínua).' },
  {
    id: '5w2h',
    label: '5W2H',
    hint: 'Plano de ação: o quê, por quê, onde, quando, quem, como e quanto custa.',
  },
  {
    id: 'pesquisa_mercado',
    label: 'Pesquisa de mercado',
    hint: 'Consumidores, concorrentes e tendências para reduzir risco.',
  },
  {
    id: 'foco_cliente',
    label: 'Foco no cliente',
    hint: 'Personas, dores, ganhos e decisões centradas no cliente.',
  },
  {
    id: 'cx',
    label: 'Experiência do cliente (CX)',
    hint: 'Jornada, pontos de contato, atritos e métricas.',
  },
  { id: 'branding', label: 'Branding', hint: 'Gestão visual, verbal e emocional da marca.' },
  {
    id: 'planejamento_marca',
    label: 'Planejamento de marca',
    hint: 'Propósito, valores, personalidade e tom de voz.',
  },
  {
    id: 'posicionamento',
    label: 'Posicionamento de marca',
    hint: 'O espaço único da marca frente aos concorrentes.',
  },
  {
    id: 'brand_equity',
    label: 'Força de marca (Brand Equity)',
    hint: 'Reconhecimento, fidelidade e valor percebido.',
  },
];

export type AiQuota = { disponivel: boolean; usadas: number; limite: number | null };

const DOC_TYPES: Record<string, string> = {
  pdf: "application/pdf", txt: "text/plain", md: "text/markdown", markdown: "text/markdown",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
};
export const DOCUMENT_ACCEPT = ".pdf,.txt,.md,.markdown,.png,.jpg,.jpeg,.webp";
export const MAX_DOC_BYTES = 10 * 1024 * 1024;

export const extOf = (name: string) => /\.([A-Za-z0-9]+)$/.exec(name.trim())?.[1]?.toLowerCase() ?? "";
/** O tipo do navegador nem sempre vem (ex.: .md); por isso o tipo é decidido pela extensão. */
export const docMime = (name: string) => DOC_TYPES[extOf(name)] ?? null;

export function validateDoc(file: { name: string; size: number }): string | null {
  if (!docMime(file.name)) return "Tipo de arquivo não permitido. Use PDF, .txt, .md, PNG, JPG ou WebP.";
  if (file.size <= 0) return "O arquivo está vazio.";
  if (file.size > MAX_DOC_BYTES) return "O arquivo é grande demais (máximo de 10 MB).";
  return null;
}
/** Nome seguro para o caminho no Storage (sem acentos, espaços ou símbolos). */
export function safeName(name: string): string {
  const ext = extOf(name);
  const base = name.replace(/\.[A-Za-z0-9]+$/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${base || "arquivo"}${ext ? `.${ext}` : ""}`;
}
export const formatBytes = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);

/** Mensagem legível quando uma Edge Function falha (inclui função não publicada ou fora do ar). */
export async function fnError(error: unknown, fallback = "Não foi possível concluir agora. Tente de novo."): Promise<string> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try { const b = (await ctx.json()) as { error?: string; erro?: string }; if (b.error || b.erro) return (b.error ?? b.erro)!; } catch { /* decide pelo status */ }
    if (ctx.status === 404) return "A função da IA não foi encontrada no Supabase (não foi publicada ou o nome é outro).";
    if (ctx.status >= 500) return "A função da IA falhou ao iniciar no Supabase. Peça à administração para abrir Backoffice → Inteligência artificial → Verificar sistema.";
  }
  const name = (error as { name?: string } | null)?.name ?? "";
  if (name === "FunctionsFetchError" || name === "FunctionsRelayError")
    return "Não consegui falar com a função da IA no Supabase (ela pode não ter sido publicada ou falhou ao iniciar).";
  return error ? errorMessage(error) : fallback;
}

export async function callTrace<T = Record<string, unknown>>(fn: "super-ia" | "analyze-source" | "extract-document", body: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) return { data: null, error: await fnError(error) };
  const d = data as (T & { error?: string }) | null;
  if (d?.error) return { data: null, error: d.error };
  return { data: d, error: null };
}
