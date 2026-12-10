// Vendas registradas: valores de negócios fechados de verdade (ITBI, escritura,
// vendas da própria Fidelité). Entram na avaliação ao lado dos anúncios.
// Tudo aqui é conta simples e transparente, feita no navegador, sem IA.
import type { ImovelAvaliado, TipoImovel } from "./calculos";

export type FonteVenda = "itbi" | "escritura" | "venda_fidelite" | "outra";

export const FONTES_VENDA: { id: FonteVenda; rotulo: string }[] = [
  { id: "itbi", rotulo: "ITBI (prefeitura)" },
  { id: "escritura", rotulo: "Escritura / matrícula" },
  { id: "venda_fidelite", rotulo: "Venda feita pela Fidelité" },
  { id: "outra", rotulo: "Outra" },
];

export interface VendaRegistrada {
  id?: string;
  companyId?: string;
  tipo: TipoImovel;
  bairro: string;
  cidade: string;
  uf: string;
  area: number; // m² (construída/útil ou terreno, conforme o tipo) ou ha no rural
  valor: number; // valor fechado em R$
  data: string; // "AAAA-MM"
  fonte: FonteVenda;
  referencia?: string; // nº do processo ITBI, matrícula etc. (sem nome de comprador/vendedor)
  obs?: string;
  criadoPor?: string;
  criadoPorNome?: string;
  criadoEmMs?: number;
}

// ---------- texto ----------
const ABREV: Record<string, string> = { jd: "jardim", res: "residencial", resid: "residencial", st: "setor", set: "setor", vl: "vila", pq: "parque", cj: "conjunto", cond: "condominio", lot: "loteamento" };

export function normalizarNome(s: string | null | undefined): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => ABREV[p] || p)
    .join(" ");
}

// ---------- números e datas ----------
export function numeroBR(v: any): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[^\d,.-]/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ""); // "300.000" = trezentos mil
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Aceita 15/03/2025, 03/2025, 2025-03-15, 2025-03. Devolve "AAAA-MM" ou null.
export function mesDe(v: any): string | null {
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{4})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}`;
  return null;
}

export function mesesEntre(aaaamm: string, hoje: Date): number {
  const [a, m] = aaaamm.split("-").map(Number);
  return (hoje.getFullYear() - a) * 12 + (hoje.getMonth() + 1 - m);
}

export const formatarMes = (aaaamm: string) => {
  const [a, m] = aaaamm.split("-");
  return a && m ? `${m}/${a}` : aaaamm;
};

// ---------- estatística ----------
export function quantil(valores: number[], q: number): number | null {
  const v = valores.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const pos = (v.length - 1) * q;
  const base = Math.floor(pos);
  const resto = pos - base;
  return v[base + 1] !== undefined ? v[base] + resto * (v[base + 1] - v[base]) : v[base];
}

export function areaDoImovel(im: ImovelAvaliado): { area: number | null; unidade: "m²" | "ha"; rotulo: string } {
  if (im.tipo === "rural") return { area: im.areaHa ?? null, unidade: "ha", rotulo: "hectares" };
  if (im.tipo === "lote" || im.tipo === "lote_condominio") return { area: im.areaTerreno ?? null, unidade: "m²", rotulo: "m² de terreno" };
  if (im.areaConstruida) return { area: im.areaConstruida, unidade: "m²", rotulo: "m² construídos" };
  return { area: im.areaTerreno ?? null, unidade: "m²", rotulo: "m² de terreno" };
}

export function rotuloAreaPorTipo(tipo: TipoImovel) {
  if (tipo === "rural") return "Área (hectares)";
  if (tipo === "lote" || tipo === "lote_condominio") return "Área do terreno (m²)";
  if (tipo === "apartamento") return "Área útil (m²)";
  return "Área construída (m²)";
}

export const JANELA_MESES = 24;

export interface ResultadoVendasRegistradas {
  unidade: "m²" | "ha";
  areaAvaliada: number | null;
  abrangencia: "bairro" | "cidade";
  itens: (VendaRegistrada & { precoUnidade: number })[];
  descartados: { descricao: string; motivo: string }[];
  estatisticas: { quantidade: number; mediana: number | null; p25: number | null; p75: number | null };
  valor: { minimo: number; provavel: number; maximo: number; calculo: string } | null;
  confianca: "alta" | "média" | "baixa" | "insuficiente";
  descontoRealPct: number | null; // quanto os negócios fecham abaixo da mediana dos anúncios
  limitacoes: string;
  totalNaBase: number;
}

// Escolhe as vendas parecidas com o imóvel avaliado e calcula a faixa de valor.
export function analisarVendasRegistradas(
  base: VendaRegistrada[],
  im: ImovelAvaliado,
  hoje: Date,
  medianaAnuncios: number | null
): ResultadoVendasRegistradas {
  const { area, unidade } = areaDoImovel(im);
  const cidade = normalizarNome(im.cidade);
  const bairro = normalizarNome(im.bairro);
  const descartados: { descricao: string; motivo: string }[] = [];
  const descrever = (v: VendaRegistrada) => `${v.bairro || "sem bairro"} · ${v.area} ${unidade} · ${formatarMes(v.data)}`;

  const daCidade = base.filter((v) => normalizarNome(v.cidade) === cidade && v.tipo === im.tipo);
  const candidatos = daCidade.filter((v) => {
    if (!(v.area > 0) || !(v.valor > 0)) {
      descartados.push({ descricao: descrever(v), motivo: "sem área ou sem valor" });
      return false;
    }
    const idade = v.data ? mesesEntre(v.data, hoje) : Infinity;
    if (idade > JANELA_MESES) {
      descartados.push({ descricao: descrever(v), motivo: `mais de ${JANELA_MESES} meses` });
      return false;
    }
    if (area && (v.area < area * 0.6 || v.area > area * 1.5)) {
      descartados.push({ descricao: descrever(v), motivo: "área muito diferente (fora de 60% a 150%)" });
      return false;
    }
    return true;
  });

  const doBairro = bairro ? candidatos.filter((v) => normalizarNome(v.bairro) === bairro) : [];
  const abrangencia: "bairro" | "cidade" = doBairro.length >= 3 ? "bairro" : "cidade";
  let itens = (abrangencia === "bairro" ? doBairro : candidatos).map((v) => ({ ...v, precoUnidade: v.valor / v.area }));

  if (itens.length >= 5) {
    const un = itens.map((c) => c.precoUnidade);
    const q1 = quantil(un, 0.25)!;
    const q3 = quantil(un, 0.75)!;
    const margem = Math.max(1.5 * (q3 - q1), 0.25 * quantil(un, 0.5)!);
    itens = itens.filter((c) => {
      const ok = c.precoUnidade >= q1 - margem && c.precoUnidade <= q3 + margem;
      if (!ok) descartados.push({ descricao: descrever(c), motivo: `valor por ${unidade} fora da curva dos demais` });
      return ok;
    });
  }

  itens.sort((a, b) => (b.data || "").localeCompare(a.data || ""));
  const un = itens.map((c) => c.precoUnidade);
  const n = itens.length;
  const est = { quantidade: n, mediana: quantil(un, 0.5), p25: quantil(un, 0.25), p75: quantil(un, 0.75) };

  let valor: ResultadoVendasRegistradas["valor"] = null;
  if (n >= 3 && area && est.mediana) {
    valor = {
      minimo: est.p25! * area,
      provavel: est.mediana * area,
      maximo: est.p75! * area,
      calculo: `mediana de ${n} vendas fechadas (${est.mediana.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} por ${unidade}) × ${area} ${unidade}. Sem desconto de oferta: já é valor de negócio fechado. Faixa usa o 1º e o 3º quartil.`,
    };
  }

  const descontoRealPct = est.mediana && medianaAnuncios && n >= 3 ? (1 - est.mediana / medianaAnuncios) * 100 : null;

  const limitacoes = [
    daCidade.length === 0 ? `Nenhuma venda registrada de ${im.tipo.replace("_", " ")} em ${im.cidade || "(cidade não informada)"} na base.` : null,
    abrangencia === "cidade" && bairro && n > 0 ? "Menos de 3 vendas no mesmo bairro: foram usadas vendas da cidade toda." : null,
    !area ? "Área do imóvel não informada: só dá para mostrar o valor por unidade." : null,
    n > 0 && n < 3 ? "Menos de 3 vendas válidas: sem base para faixa de valor." : null,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    unidade,
    areaAvaliada: area,
    abrangencia,
    itens,
    descartados,
    estatisticas: est,
    valor,
    confianca: n >= 8 ? "alta" : n >= 5 ? "média" : n >= 3 ? "baixa" : "insuficiente",
    descontoRealPct,
    limitacoes,
    totalNaBase: base.length,
  };
}

// ---------- importação de planilha (CSV) ----------
const COLUNAS: Record<keyof Pick<VendaRegistrada, "tipo" | "bairro" | "cidade" | "uf" | "area" | "valor" | "data" | "fonte" | "referencia">, string[]> = {
  tipo: ["tipo", "tipo imovel", "tipo do imovel", "natureza do imovel", "uso"],
  bairro: ["bairro", "setor", "loteamento", "bairro setor"],
  cidade: ["cidade", "municipio"],
  uf: ["uf", "estado"],
  area: ["area", "area m2", "area construida", "area edificada", "area util", "area terreno", "area do terreno", "area total", "area ha", "hectares"],
  valor: ["valor", "valor venda", "valor da venda", "valor transacao", "valor da transacao", "valor declarado", "valor da transacao declarado", "base de calculo", "valor base de calculo", "preco"],
  data: ["data", "data transacao", "data da transacao", "data venda", "data da venda", "data escritura", "mes", "competencia"],
  fonte: ["fonte", "origem"],
  referencia: ["referencia", "processo", "numero processo", "matricula", "inscricao"],
};

function tipoDeTexto(s: string): TipoImovel | null {
  const t = normalizarNome(s);
  if (!t) return null;
  if (t.includes("apart")) return "apartamento";
  if (t.includes("condominio") && (t.includes("lote") || t.includes("terreno"))) return "lote_condominio";
  if (t.includes("lote") || t.includes("terreno")) return "lote";
  if (t.includes("rural") || t.includes("chacara") || t.includes("sitio") || t.includes("fazenda")) return "rural";
  if (t.includes("comerc") || t.includes("sala") || t.includes("loja") || t.includes("galpao")) return "comercial";
  if (t.includes("casa") || t.includes("residencia") || t.includes("sobrado")) return "casa";
  return null;
}

function fonteDeTexto(s: string): FonteVenda | null {
  const t = normalizarNome(s);
  if (!t) return null;
  if (t.includes("itbi") || t.includes("prefeitura")) return "itbi";
  if (t.includes("escritura") || t.includes("matricula") || t.includes("cartorio")) return "escritura";
  if (t.includes("fidelite")) return "venda_fidelite";
  return "outra";
}

function separarLinha(linha: string, sep: string): string[] {
  const out: string[] = [];
  let atual = "";
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (c === '"') {
      if (aspas && linha[i + 1] === '"') { atual += '"'; i++; } else aspas = !aspas;
    } else if (c === sep && !aspas) {
      out.push(atual);
      atual = "";
    } else atual += c;
  }
  out.push(atual);
  return out.map((x) => x.trim());
}

export interface Importacao {
  validas: VendaRegistrada[];
  erros: { linha: number; motivo: string }[];
  colunasReconhecidas: string[];
}

export function importarCsv(
  texto: string,
  padrao: { tipo: TipoImovel; cidade: string; uf: string; fonte: FonteVenda }
): Importacao {
  const linhas = texto.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (linhas.length < 2) return { validas: [], erros: [{ linha: 1, motivo: "A planilha precisa ter a linha de títulos e pelo menos uma linha de dados." }], colunasReconhecidas: [] };
  const cab = linhas[0];
  const sep = [";", "\t", ","].map((s) => ({ s, n: cab.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const titulos = separarLinha(cab, sep).map(normalizarNome);

  const idx: Partial<Record<keyof typeof COLUNAS, number>> = {};
  (Object.keys(COLUNAS) as (keyof typeof COLUNAS)[]).forEach((campo) => {
    const nomes = COLUNAS[campo];
    let i = titulos.findIndex((t) => nomes.includes(t));
    if (i < 0) i = titulos.findIndex((t) => nomes.some((n) => t.startsWith(n)));
    if (i >= 0) idx[campo] = i;
  });

  const erros: { linha: number; motivo: string }[] = [];
  if (idx.valor === undefined) erros.push({ linha: 1, motivo: "Coluna de valor não encontrada (use um título como 'valor' ou 'valor da transação')." });
  if (idx.area === undefined) erros.push({ linha: 1, motivo: "Coluna de área não encontrada (use um título como 'área' ou 'área do terreno')." });
  if (idx.data === undefined) erros.push({ linha: 1, motivo: "Coluna de data não encontrada (use um título como 'data' ou 'data da transação')." });
  if (erros.length) return { validas: [], erros, colunasReconhecidas: Object.keys(idx) };

  const validas: VendaRegistrada[] = [];
  for (let l = 1; l < linhas.length; l++) {
    const c = separarLinha(linhas[l], sep);
    const pega = (k: keyof typeof COLUNAS) => (idx[k] !== undefined ? c[idx[k]!] ?? "" : "");
    const valor = numeroBR(pega("valor"));
    const area = numeroBR(pega("area"));
    const data = mesDe(pega("data"));
    const tipo = (idx.tipo !== undefined ? tipoDeTexto(pega("tipo")) : null) || padrao.tipo;
    const motivo = !valor || valor <= 0 ? "valor vazio ou inválido" : !area || area <= 0 ? "área vazia ou inválida" : !data ? "data inválida" : null;
    if (motivo) {
      erros.push({ linha: l + 1, motivo });
      continue;
    }
    const venda: VendaRegistrada = {
      tipo,
      bairro: pega("bairro"),
      cidade: pega("cidade") || padrao.cidade,
      uf: (pega("uf") || padrao.uf).toUpperCase().slice(0, 2),
      area: area!,
      valor: valor!,
      data: data!,
      fonte: (idx.fonte !== undefined ? fonteDeTexto(pega("fonte")) : null) || padrao.fonte,
    };
    const ref = pega("referencia");
    if (ref) venda.referencia = ref.slice(0, 60);
    validas.push(venda);
  }
  return { validas, erros, colunasReconhecidas: Object.keys(idx) };
}

// Mesma cidade, bairro, tipo, área, valor e mês = mesma venda.
export function chaveVenda(v: VendaRegistrada) {
  return [normalizarNome(v.cidade), normalizarNome(v.bairro), v.tipo, Math.round(v.area * 100), Math.round(v.valor), v.data].join("|");
}
