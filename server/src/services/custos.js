/**
 * Custo do diesel: CUSTO MÉDIO PONDERADO MÓVEL POR OBRA (decisão D10).
 *
 * É calculado sempre a partir do histórico, em ordem de data_hora (e id no empate), em vez de gravado:
 * um lançamento retroativo, um estorno ou um item que chega atrasado do celular entram no lugar
 * certo e todos os custos seguintes se ajustam sozinhos.
 *
 *   ENTRADA com NF      litros entram ao preço da NF (valor_total / litros_nf) → muda o custo médio
 *   ENTRADA sem NF      entra ao custo médio do momento (não muda o médio)
 *   TRANSFERENCIA       não muda nada (o diesel continua na obra)
 *   ABASTECIMENTO       sai ao custo médio do momento → é o custo do equipamento
 *   CORRECAO            soma ou tira litros ao custo médio (perda/sobra valorizada)
 *   SALDO_INICIAL       sem preço conhecido: vale o preço da 1ª NF da obra (D29)
 *   ESTORNO             desfaz o original ao MESMO custo unitário dele (anula exatamente)
 *
 * Valores em reais com 2 casas; custo médio com 4 casas; litros em centilitros inteiros.
 */
const db = require('../db');
const { cent } = require('../utils/num');

const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 10000) / 10000;

/**
 * Percorre os movimentos efetivados da obra até `ate` (inclusive) e devolve:
 *  - custoDe: Map movimento_id → { unitario, valor } (unitario null = obra ainda sem nenhum preço)
 *  - estado(dataHora): estoque e valor da obra imediatamente ANTES de dataHora
 *  - final: { litros, valor, medio } no fim
 */
async function calcular(obraId, { ate } = {}, con = db) {
  const movs = await con('movimentos as m')
    .leftJoin('notas_fiscais as nf', 'nf.id', 'm.nota_fiscal_id')
    .where({ 'm.obra_id': obraId, 'm.status': 'EFETIVADO' })
    .modify((q) => { if (ate) q.where('m.data_hora', '<=', ate); })
    .orderBy([{ column: 'm.data_hora' }, { column: 'm.id' }])
    .select('m.id', 'm.tipo', 'm.data_hora', 'm.litros', 'm.reservatorio_origem_id', 'm.reservatorio_destino_id',
      'm.movimento_original_id', 'nf.valor_total', 'nf.litros_nf');

  // Preço do saldo inicial = primeira NF da obra (em ordem de horário)
  // (busca em todo o histórico, não só até `ate`: o mesmo saldo não pode valer diferente conforme o filtro)
  const primeira = await con('movimentos as m').join('notas_fiscais as nf', 'nf.id', 'm.nota_fiscal_id')
    .where({ 'm.obra_id': obraId, 'm.status': 'EFETIVADO', 'm.tipo': 'ENTRADA' })
    .whereNotExists(con('movimentos as s').whereRaw('s.estorno_de = m.id'))
    .orderBy([{ column: 'm.data_hora' }, { column: 'm.id' }]).first('nf.valor_total', 'nf.litros_nf');
  const precoInicial = primeira ? Number(primeira.valor_total) / Number(primeira.litros_nf) : null;

  let litros = 0; // centilitros
  let valor = 0; // reais
  let medio = precoInicial;
  const custoDe = new Map();
  const marcos = []; // [data_hora, litros, valor, medio] depois de cada movimento, para consultar o estado num instante

  const entrar = (cl, unit) => {
    litros += cl;
    if (unit !== null) valor += (cl / 100) * unit;
    medio = litros > 0 && unit !== null ? valor / (litros / 100) : (unit ?? medio);
    return unit === null ? null : r2((cl / 100) * unit);
  };
  const sair = (cl, unit) => {
    const v = unit === null ? null : r2((cl / 100) * unit);
    litros -= cl;
    if (v !== null) valor -= v;
    if (litros <= 0) { valor = 0; } // estoque zerado: o médio continua o último
    else if (valor < 0) valor = 0;
    return v;
  };

  for (const m of movs) {
    const cl = cent(m.litros);
    const entra = m.reservatorio_destino_id !== null && m.reservatorio_origem_id === null;
    const sai = m.reservatorio_origem_id !== null && m.reservatorio_destino_id === null;
    let unit = medio;
    let v = null;

    if (m.tipo === 'TRANSFERENCIA') { unit = medio; v = medio === null ? null : r2((cl / 100) * medio); }
    else if (m.tipo === 'ESTORNO') {
      const orig = custoDe.get(Number(m.movimento_original_id));
      unit = orig ? orig.unitario : medio;
      if (entra) v = entrar(cl, unit); else if (sai) v = sair(cl, unit);
    } else if (m.tipo === 'ENTRADA') {
      unit = m.litros_nf ? Number(m.valor_total) / Number(m.litros_nf) : medio;
      v = entrar(cl, unit);
    } else if (m.tipo === 'SALDO_INICIAL') {
      unit = precoInicial;
      v = entrar(cl, unit);
    } else if (entra) v = entrar(cl, unit);
    else if (sai) v = sair(cl, unit);

    const base = m.tipo === 'ESTORNO' ? (custoDe.get(Number(m.movimento_original_id))?.tipoBase || 'CORRECAO') : m.tipo;
    // sinal: +1 entra na obra, -1 sai da obra, 0 só muda de reservatório
    custoDe.set(Number(m.id), { unitario: unit === null ? null : r4(unit), valor: v, tipoBase: base, litros: cl / 100, sinal: entra ? 1 : sai ? -1 : 0, data_hora: m.data_hora, estorno: m.tipo === 'ESTORNO' });
    marcos.push([m.data_hora, litros, valor, medio]);
  }

  /** Estoque da obra logo antes de `dataHora` (busca binária nos marcos). */
  const estado = (dataHora) => {
    let lo = 0; let hi = marcos.length - 1; let achado = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (marcos[mid][0] < dataHora) { achado = mid; lo = mid + 1; } else hi = mid - 1; }
    if (achado < 0) return { litros: 0, valor: 0, medio: precoInicial === null ? null : r4(precoInicial) };
    const [, l, vv, md] = marcos[achado];
    return { litros: l / 100, valor: r2(vv), medio: md === null ? null : r4(md) };
  };

  return { custoDe, estado, final: { litros: litros / 100, valor: r2(valor), medio: medio === null ? null : r4(medio) }, precoInicial: precoInicial === null ? null : r4(precoInicial) };
}

module.exports = { calcular };
