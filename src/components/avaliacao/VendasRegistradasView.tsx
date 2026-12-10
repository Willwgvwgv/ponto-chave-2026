import React, { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Plus, Upload, Trash2, Loader2, FileSpreadsheet, X } from "lucide-react";
import { db, collection, doc, addDoc, deleteDoc } from "../../firebase";
import { cn } from "../../lib/utils";
import { ConfirmModal } from "../ui/ConfirmModal";
import { CurrencyInput } from "../ui/CurrencyInput";
import { TIPOS_IMOVEL, brl, num, limparParaFirestore, type TipoImovel } from "./calculos";
import {
  FONTES_VENDA, importarCsv, chaveVenda, mesDe, formatarMes, rotuloAreaPorTipo, numeroBR,
  type VendaRegistrada, type FonteVenda, type Importacao,
} from "./vendasRegistradas";

export const COLECAO_VENDAS = "avaliacao_vendas_registradas";

interface Props {
  companyId: string;
  user: any;
  profile: any;
  isAdmin: boolean;
  vendas: VendaRegistrada[];
  carregando: boolean;
  onVoltar: () => void;
  onMudou: () => void;
}

const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100";
const rotuloFonte = (f: FonteVenda) => FONTES_VENDA.find((x) => x.id === f)?.rotulo || f;
const rotuloTipo = (t: TipoImovel) => TIPOS_IMOVEL.find((x) => x.id === t)?.rotulo || t;
const unidadeTipo = (t: TipoImovel) => (t === "rural" ? "ha" : "m²");

const vendaVazia = (): VendaRegistrada => ({ tipo: "lote", bairro: "", cidade: "", uf: "GO", area: 0, valor: 0, data: "", fonte: "itbi", referencia: "", obs: "" });

export const VendasRegistradasView: React.FC<Props> = ({ companyId, user, profile, isAdmin, vendas, carregando, onVoltar, onMudou }) => {
  const [filtroCidade, setFiltroCidade] = useState("");
  const [filtroTipo, setFiltroTipo] = useState<"" | TipoImovel>("");
  const [form, setForm] = useState<VendaRegistrada | null>(null);
  const [areaTxt, setAreaTxt] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [importando, setImportando] = useState<{ texto: string; padrao: { tipo: TipoImovel; cidade: string; uf: string; fonte: FonteVenda }; previa: Importacao | null } | null>(null);
  const [excluir, setExcluir] = useState<VendaRegistrada | null>(null);
  const arquivoRef = useRef<HTMLInputElement>(null);

  const cidades = useMemo(() => [...new Set(vendas.map((v) => v.cidade).filter(Boolean))].sort(), [vendas]);
  const visiveis = useMemo(
    () =>
      vendas
        .filter((v) => (!filtroCidade || v.cidade === filtroCidade) && (!filtroTipo || v.tipo === filtroTipo))
        .sort((a, b) => (b.data || "").localeCompare(a.data || "")),
    [vendas, filtroCidade, filtroTipo]
  );
  const chavesExistentes = useMemo(() => new Set(vendas.map(chaveVenda)), [vendas]);

  const autor = () => ({
    companyId,
    criadoPor: user?.uid,
    criadoPorNome: profile?.displayName || user?.displayName || user?.email || "",
    criadoEmMs: Date.now(),
  });

  const salvarUma = async () => {
    if (!form) return;
    const area = numeroBR(areaTxt);
    const data = mesDe(form.data);
    if (!form.cidade.trim()) return toast.error("Informe a cidade.");
    if (!area || area <= 0) return toast.error("Informe a área.");
    if (!form.valor || form.valor <= 0) return toast.error("Informe o valor da venda.");
    if (!data) return toast.error("Informe o mês da venda.");
    const venda: VendaRegistrada = { ...form, area, data, bairro: form.bairro.trim(), cidade: form.cidade.trim(), uf: form.uf.toUpperCase().slice(0, 2) };
    if (chavesExistentes.has(chaveVenda(venda))) return toast.error("Essa venda já está na base (mesma cidade, bairro, área, valor e mês).");
    setSalvando(true);
    try {
      await addDoc(collection(db, COLECAO_VENDAS), limparParaFirestore({ ...venda, ...autor() }) as any);
      toast.success("Venda registrada.");
      setForm(null);
      onMudou();
    } catch (e) {
      console.error("[vendas registradas] salvar", e);
      toast.error("Não foi possível salvar. Verifique se você tem a permissão de Avaliação.");
    } finally {
      setSalvando(false);
    }
  };

  const lerArquivo = (f: File) => {
    const r = new FileReader();
    r.onload = () => setImportando((s) => (s ? { ...s, texto: String(r.result || ""), previa: null } : s));
    r.readAsText(f, "utf-8");
  };

  const gerarPrevia = () => {
    if (!importando) return;
    if (!importando.padrao.cidade.trim()) return toast.error("Informe a cidade padrão (usada quando a planilha não tem a coluna cidade).");
    const p = importarCsv(importando.texto, importando.padrao);
    const novas: VendaRegistrada[] = [];
    const vistas = new Set(chavesExistentes);
    let repetidas = 0;
    for (const v of p.validas) {
      const k = chaveVenda(v);
      if (vistas.has(k)) { repetidas++; continue; }
      vistas.add(k);
      novas.push(v);
    }
    if (repetidas) p.erros.push({ linha: 0, motivo: `${repetidas} linha(s) já estavam na base ou repetidas na planilha e foram ignoradas.` });
    setImportando({ ...importando, previa: { ...p, validas: novas } });
  };

  const confirmarImportacao = async () => {
    const lista = importando?.previa?.validas || [];
    if (!lista.length) return;
    setSalvando(true);
    let gravadas = 0;
    try {
      for (let i = 0; i < lista.length; i += 20) {
        await Promise.all(lista.slice(i, i + 20).map((v) => addDoc(collection(db, COLECAO_VENDAS), limparParaFirestore({ ...v, ...autor() }) as any)));
        gravadas = Math.min(lista.length, i + 20);
      }
      toast.success(`${gravadas} venda(s) importada(s).`);
      setImportando(null);
    } catch (e) {
      console.error("[vendas registradas] importar", e);
      toast.error(`Importação parou depois de ${gravadas} venda(s). Rode de novo: as que já entraram são ignoradas.`);
    } finally {
      setSalvando(false);
      onMudou();
    }
  };

  const confirmarExclusao = async () => {
    if (!excluir?.id) return;
    try {
      await deleteDoc(doc(db, COLECAO_VENDAS, excluir.id));
      toast.success("Venda removida da base.");
      onMudou();
    } catch {
      toast.error("Sem permissão para excluir esta venda.");
    }
    setExcluir(null);
  };

  const podeExcluir = (v: VendaRegistrada) => isAdmin || v.criadoPor === user?.uid;

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <button onClick={onVoltar} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Avaliações
      </button>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Vendas registradas</h1>
          <p className="max-w-xl text-sm text-slate-500">
            Valores de negócios fechados (ITBI da prefeitura, escritura, vendas da Fidelité). Entram na avaliação ao lado dos anúncios e mostram quanto o mercado fecha de verdade.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setImportando({ texto: "", padrao: { tipo: "lote", cidade: "", uf: "GO", fonte: "itbi" }, previa: null })}
            className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50"
          >
            <Upload className="h-4 w-4" /> Importar planilha
          </button>
          <button
            onClick={() => { setForm(vendaVazia()); setAreaTxt(""); }}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" /> Registrar venda
          </button>
        </div>
      </div>

      {/* formulário de uma venda */}
      {form && (
        <div className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">Registrar venda</h2>
            <button onClick={() => setForm(null)} aria-label="Fechar" className="text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Tipo</span>
              <select className={cn(inputCls, "mt-1")} value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoImovel })}>
                {TIPOS_IMOVEL.map((t) => <option key={t.id} value={t.id}>{t.rotulo}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Bairro / loteamento</span>
              <input className={cn(inputCls, "mt-1")} value={form.bairro} onChange={(e) => setForm({ ...form, bairro: e.target.value })} />
            </label>
            <div className="grid grid-cols-[1fr_64px] gap-2">
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Cidade</span>
                <input className={cn(inputCls, "mt-1")} value={form.cidade} onChange={(e) => setForm({ ...form, cidade: e.target.value })} list="cidades-vendas" />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">UF</span>
                <input className={cn(inputCls, "mt-1")} maxLength={2} value={form.uf} onChange={(e) => setForm({ ...form, uf: e.target.value.toUpperCase() })} />
              </label>
            </div>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">{rotuloAreaPorTipo(form.tipo)}</span>
              <input className={cn(inputCls, "mt-1")} inputMode="decimal" value={areaTxt} onChange={(e) => setAreaTxt(e.target.value)} placeholder={form.tipo === "rural" ? "ex.: 4,84" : "ex.: 360"} />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Valor da venda</span>
              <CurrencyInput className={cn(inputCls, "mt-1")} value={form.valor || ""} onChange={(v) => setForm({ ...form, valor: v })} />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Mês da venda</span>
              <input type="month" className={cn(inputCls, "mt-1")} value={form.data} onChange={(e) => setForm({ ...form, data: e.target.value })} />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">De onde veio o valor</span>
              <select className={cn(inputCls, "mt-1")} value={form.fonte} onChange={(e) => setForm({ ...form, fonte: e.target.value as FonteVenda })}>
                {FONTES_VENDA.map((f) => <option key={f.id} value={f.id}>{f.rotulo}</option>)}
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs font-semibold text-slate-600">Referência (nº do processo ITBI, matrícula)</span>
              <input className={cn(inputCls, "mt-1")} maxLength={60} value={form.referencia || ""} onChange={(e) => setForm({ ...form, referencia: e.target.value })} placeholder="Opcional. Não coloque nome de comprador ou vendedor." />
            </label>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => setForm(null)} className="rounded-xl px-4 py-2 text-sm text-slate-600 hover:bg-slate-100">Cancelar</button>
            <button disabled={salvando} onClick={salvarUma} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              {salvando && <Loader2 className="h-4 w-4 animate-spin" />} Salvar venda
            </button>
          </div>
        </div>
      )}

      {/* importação */}
      {importando && (
        <div className="rounded-2xl border border-blue-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800"><FileSpreadsheet className="h-4 w-4 text-blue-600" /> Importar planilha</h2>
            <button onClick={() => setImportando(null)} aria-label="Fechar" className="text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>
          </div>
          <p className="text-xs text-slate-500">
            Salve a planilha como CSV (no Excel: Salvar como → CSV) ou cole as linhas abaixo, com a linha de títulos. Colunas obrigatórias: <b>valor</b>, <b>área</b> e <b>data</b>. Opcionais: bairro, cidade, uf, tipo, fonte, processo. Quando faltar cidade, tipo ou fonte, vale o padrão escolhido aqui.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Tipo padrão</span>
              <select className={cn(inputCls, "mt-1")} value={importando.padrao.tipo} onChange={(e) => setImportando({ ...importando, previa: null, padrao: { ...importando.padrao, tipo: e.target.value as TipoImovel } })}>
                {TIPOS_IMOVEL.map((t) => <option key={t.id} value={t.id}>{t.rotulo}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Cidade padrão</span>
              <input className={cn(inputCls, "mt-1")} value={importando.padrao.cidade} list="cidades-vendas" onChange={(e) => setImportando({ ...importando, previa: null, padrao: { ...importando.padrao, cidade: e.target.value } })} />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">UF</span>
              <input className={cn(inputCls, "mt-1")} maxLength={2} value={importando.padrao.uf} onChange={(e) => setImportando({ ...importando, previa: null, padrao: { ...importando.padrao, uf: e.target.value.toUpperCase() } })} />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Fonte padrão</span>
              <select className={cn(inputCls, "mt-1")} value={importando.padrao.fonte} onChange={(e) => setImportando({ ...importando, previa: null, padrao: { ...importando.padrao, fonte: e.target.value as FonteVenda } })}>
                {FONTES_VENDA.map((f) => <option key={f.id} value={f.id}>{f.rotulo}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input ref={arquivoRef} type="file" accept=".csv,.txt,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && lerArquivo(e.target.files[0])} />
            <button onClick={() => arquivoRef.current?.click()} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">Escolher arquivo CSV</button>
            <span className="text-xs text-slate-400">ou cole abaixo</span>
          </div>
          <textarea
            className={cn(inputCls, "mt-2 min-h-[120px] font-mono text-xs")}
            value={importando.texto}
            onChange={(e) => setImportando({ ...importando, texto: e.target.value, previa: null })}
            placeholder={"bairro;área;valor;data\nJardim Primavera;360;95.000,00;10/01/2026"}
          />
          {importando.previa && (
            <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
              <p><b>{importando.previa.validas.length}</b> venda(s) prontas para entrar.</p>
              {importando.previa.erros.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-amber-700">
                  {importando.previa.erros.slice(0, 15).map((e, i) => <li key={i}>{e.linha > 0 ? `Linha ${e.linha}: ` : ""}{e.motivo}</li>)}
                  {importando.previa.erros.length > 15 && <li>e mais {importando.previa.erros.length - 15} aviso(s)</li>}
                </ul>
              )}
              {importando.previa.validas.length > 0 && (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="text-slate-500"><tr><th className="pr-2">Tipo</th><th className="pr-2">Bairro</th><th className="pr-2">Cidade</th><th className="pr-2 text-right">Área</th><th className="pr-2 text-right">Valor</th><th>Mês</th></tr></thead>
                    <tbody>
                      {importando.previa.validas.slice(0, 5).map((v, i) => (
                        <tr key={i} className="border-t border-slate-200">
                          <td className="pr-2">{rotuloTipo(v.tipo)}</td><td className="pr-2">{v.bairro}</td><td className="pr-2">{v.cidade}</td>
                          <td className="pr-2 text-right">{num(v.area, v.tipo === "rural" ? 2 : 0)} {unidadeTipo(v.tipo)}</td><td className="pr-2 text-right">{brl(v.valor, 2)}</td><td>{formatarMes(v.data)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {importando.previa.validas.length > 5 && <p className="mt-1 text-slate-400">mostrando 5 de {importando.previa.validas.length}</p>}
                </div>
              )}
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            {!importando.previa ? (
              <button disabled={!importando.texto.trim()} onClick={gerarPrevia} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40">Conferir planilha</button>
            ) : (
              <button disabled={salvando || importando.previa.validas.length === 0} onClick={confirmarImportacao} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40">
                {salvando && <Loader2 className="h-4 w-4 animate-spin" />} Importar {importando.previa.validas.length} venda(s)
              </button>
            )}
          </div>
        </div>
      )}

      <datalist id="cidades-vendas">{cidades.map((c) => <option key={c} value={c} />)}</datalist>

      {/* filtros */}
      <div className="flex flex-wrap gap-2">
        <select aria-label="Filtrar por cidade" className={cn(inputCls, "w-auto")} value={filtroCidade} onChange={(e) => setFiltroCidade(e.target.value)}>
          <option value="">Todas as cidades</option>
          {cidades.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select aria-label="Filtrar por tipo" className={cn(inputCls, "w-auto")} value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value as any)}>
          <option value="">Todos os tipos</option>
          {TIPOS_IMOVEL.map((t) => <option key={t.id} value={t.id}>{t.rotulo}</option>)}
        </select>
        <span className="self-center text-xs text-slate-500">{visiveis.length} de {vendas.length} venda(s)</span>
      </div>

      {carregando ? (
        <div className="flex h-32 items-center justify-center text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /></div>
      ) : visiveis.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-600">{vendas.length === 0 ? "Nenhuma venda registrada ainda." : "Nenhuma venda com esses filtros."}</p>
          {vendas.length === 0 && <p className="mt-1 text-xs text-slate-400">Registre as vendas que a Fidelité fechou ou importe a planilha de ITBI da prefeitura.</p>}
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white shadow-sm">
          {visiveis.map((v) => (
            <div key={v.id} className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-800">{rotuloTipo(v.tipo)} · {v.bairro || "sem bairro"} · {v.cidade}/{v.uf}</p>
                <p className="text-xs text-slate-500">
                  {num(v.area, v.tipo === "rural" ? 2 : 0)} {unidadeTipo(v.tipo)} · {formatarMes(v.data)} · {rotuloFonte(v.fonte)}{v.referencia ? ` · ${v.referencia}` : ""}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-sm font-bold text-slate-900">{brl(v.valor, 2)}</p>
                <p className="text-xs text-slate-500">{brl(v.valor / v.area, 2)}/{unidadeTipo(v.tipo)}</p>
                {podeExcluir(v) && (
                  <button onClick={() => setExcluir(v)} className="mt-1 inline-flex items-center gap-1 text-xs text-rose-500 hover:text-rose-700">
                    <Trash2 className="h-3.5 w-3.5" /> excluir
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmModal
        isOpen={!!excluir}
        title="Excluir venda registrada"
        message={excluir ? `Remover da base a venda de ${brl(excluir.valor, 2)} em ${excluir.bairro || excluir.cidade} (${formatarMes(excluir.data)})?` : ""}
        confirmText="Excluir venda"
        onConfirm={confirmarExclusao}
        onCancel={() => setExcluir(null)}
      />
    </div>
  );
};
