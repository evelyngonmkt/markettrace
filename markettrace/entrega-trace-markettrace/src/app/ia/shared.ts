import { frameworkOptions } from "../../lib/ia";

export const KIND_LABELS = { brand_manual: "Manual da marca", reference: "Projeto, plano ou apoio", report_source: "Relatório ou dados" } as const;
export type DocKind = keyof typeof KIND_LABELS;

export const STARTERS: { label: string; framework: string; question: string }[] = [
  { label: "Ideias de conteúdo da semana", framework: "", question: "Me dê 10 ideias de conteúdo para esta semana (formatos, ganchos e chamadas), alinhadas ao tom de voz e aos objetivos da empresa." },
  { label: "Plano 5W2H do mês", framework: "5w2h", question: "Monte um plano de ação 5W2H para o próximo mês, considerando os projetos que já estão em andamento nos documentos." },
  { label: "Diagnóstico de posicionamento", framework: "posicionamento", question: "Avalie o posicionamento atual da marca e proponha como ocupar um espaço mais claro frente aos concorrentes." },
  { label: "Melhorar a experiência do cliente", framework: "cx", question: "Mapeie a jornada do cliente, aponte os maiores atritos e proponha melhorias priorizadas." },
];

export const frameworkHint = (id: string) => frameworkOptions.find((f) => f.id === id)?.hint ?? "";

/** Mensagem automática enviada quando a Trace termina de ler um documento: ela responde o que entendeu. */
export function documentSeed(name: string, kind: DocKind): string {
  const safe = name.replace(/[\r\n"]/g, " ").slice(0, 120);
  const what = kind === "brand_manual" ? "o manual da marca" : kind === "report_source" ? "um relatório" : "um documento";
  return `Acabei de anexar ${what}: "${safe}". Me diga o que você entendeu dele: o que é, os pontos principais e o que isso muda no marketing da empresa. Aponte dúvidas ou lacunas e sugira o próximo passo.`;
}
