/**
 * Painel e relatórios da obra.
 *
 * Todo relatório devolve o mesmo formato, que serve para a tela, para imprimir (PDF) e para o Excel:
 *   { titulo, subtitulo, periodo:{de,ate}, resumo:[{rotulo,valor,tipo}], colunas:[{chave,titulo,tipo}],
 *     linhas:[...], total:{...}, detalhe?:{ titulo, colunas, linhas } }
 * tipos de coluna: texto | litros | moeda | preco | pct (desvio, com sinal) | parte (% do total) | numero | inteiro | data | datahora
 */
const db = require('../db');
const custos = require('./custos');
const alertasObra = require('./alertas');
const razao = require('./razao');
const { cent } = require('../utils/num');
const tempo = require('../utils/tempo');

const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);
const r4 = (x) => (x === null || x === undefined ? null : Math.round(x * 10000) / 10000);
const soma = (lista, f) => lista.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const fmtData = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const NOME_MEDIDOR = { HORIMETRO: 'Horímetro', ODOMETRO: 'Odômetro', NENHUM: 'Sem medidor' };
const UNIDADE = { HORIMETRO: 'L/h', ODOMETRO: 'km/L', NENHUM: '' };

/** Período padrão: do dia 1º do mês até hoje. */
function periodo({ de, ate } = {}) {
  const hoje = tempo.hoje();
  const fim = ate || hoje;
  const ini = de || `${fim.slice(0, 7)}-01`;
  return { de: ini, ate: fim, inicio: `${ini} 00:00:00`, fim: `${fim} 23:59:59`, texto: `${fmtData(ini)} a ${fmtData(fim)}` };
}

async function obraDe(obraId) { return db('obras').where({ id: obraId }).first(); }

/** Abastecimentos efetivados e não estornados do período, com consumo calculado (view) e custo. */
async function abastecimentos(obraId, p, custo) {
  const linhas = await db('v_consumo_abastecimentos as c')
    .join('equipamentos as e', 'e.id', 'c.equipamento_id')
    .leftJoin('terceiros as t', 't.id', 'e.terceiro_id')
    .leftJoin('centros_custo as cc', 'cc.id', 'c.centro_custo_id')
    .leftJoin('reservatorios as r', 'r.id', 'c.reservatorio_origem_id')
    .leftJoin('movimentos as m', 'm.id', 'c.movimento_id')
    .leftJoin('operadores as op', 'op.id', 'm.operador_id')
    .where('c.obra_id', obraId).whereBetween('c.data_hora', [p.inicio, p.fim])
    .orderBy([{ column: 'c.data_hora' }, { column: 'c.movimento_id' }])
    .select('c.*', 'e.descricao', 'e.placa', 'e.terceiro_id', 't.nome as terceiro', 't.cnpj as terceiro_cnpj',
      'cc.codigo as cc_codigo', 'cc.descricao as cc_descricao', 'r.codigo as origem', 'op.nome as operador');
  for (const l of linhas) {
    const c = custo.custoDe.get(Number(l.movimento_id));
    l.custo_unitario = c ? c.unitario : null;
    l.valor = c ? c.valor : null;
  }
  return linhas;
}

// ------------------------------------------------------------------ consumo por equipamento
async function consumo(obraId, filtros) {
  const p = periodo(filtros);
  const obra = await obraDe(obraId);
  const custo = await custos.calcular(obraId, { ate: p.fim });
  const abast = await abastecimentos(obraId, p, custo);
  const tol = Number(obra.tolerancia_consumo_pct);
  const grupos = new Map();
  for (const a of abast) {
    if (!grupos.has(a.equipamento_id)) grupos.set(a.equipamento_id, []);
    grupos.get(a.equipamento_id).push(a);
  }
  const linhas = [...grupos.values()].map((g) => {
    const e = g[0];
    const validos = g.filter((x) => x.consumo !== null);
    const rodado = soma(validos, (x) => x.rodado);
    const litrosValidos = soma(validos, (x) => x.litros);
    let medio = null;
    if (rodado > 0 && litrosValidos > 0) medio = e.medidor === 'HORIMETRO' ? litrosValidos / rodado : rodado / litrosValidos;
    const desvio = medio === null || !e.consumo_padrao ? null : medio / Number(e.consumo_padrao) - 1;
    return {
      equipamento_id: e.equipamento_id, codigo: e.equipamento_codigo, descricao: e.descricao,
      propriedade: e.propriedade === 'TERCEIRO' ? `Terceiro${e.terceiro ? ` (${e.terceiro})` : ''}` : 'Próprio',
      medidor: NOME_MEDIDOR[e.medidor], abastecimentos: g.length, litros: r2(soma(g, (x) => x.litros)),
      leitura_inicial: g[0].leitura_anterior ?? g[0].leitura_medidor, leitura_final: g[g.length - 1].leitura_medidor,
      rodado: r2(rodado), consumo: r2(medio), unidade: UNIDADE[e.medidor], padrao: e.consumo_padrao === null ? null : Number(e.consumo_padrao), desvio: r4(desvio),
      alertas: g.filter((x) => x.desvio !== null && Math.abs(Number(x.desvio)) > tol).length,
      valor: r2(soma(g, (x) => x.valor)),
      _destaque: desvio !== null && Math.abs(desvio) > tol,
    };
  }).sort((a, b) => b.litros - a.litros);
  return {
    titulo: 'Consumo por equipamento', subtitulo: `${obra.codigo} — ${obra.nome} · ${p.texto}`, periodo: { de: p.de, ate: p.ate },
    resumo: [
      { rotulo: 'Litros abastecidos', valor: r2(soma(linhas, (l) => l.litros)), tipo: 'litros' },
      { rotulo: 'Custo do diesel', valor: r2(soma(linhas, (l) => l.valor)), tipo: 'moeda' },
      { rotulo: 'Equipamentos', valor: linhas.length, tipo: 'inteiro' },
      { rotulo: `Equipamentos com média fora do padrão (±${Math.round(tol * 100)}%)`, valor: linhas.filter((l) => l._destaque).length, tipo: 'inteiro' },
    ],
    colunas: [
      { chave: 'codigo', titulo: 'Equipamento', tipo: 'texto', largura: 12 }, { chave: 'descricao', titulo: 'Descrição', tipo: 'texto', largura: 28 },
      { chave: 'propriedade', titulo: 'Propriedade', tipo: 'texto', largura: 18 }, { chave: 'medidor', titulo: 'Medidor', tipo: 'texto', largura: 11 },
      { chave: 'abastecimentos', titulo: 'Abast.', tipo: 'inteiro' }, { chave: 'litros', titulo: 'Litros', tipo: 'litros' },
      { chave: 'leitura_inicial', titulo: 'Leitura inicial', tipo: 'numero' }, { chave: 'leitura_final', titulo: 'Leitura final', tipo: 'numero' },
      { chave: 'rodado', titulo: 'Horas / km', tipo: 'numero' }, { chave: 'consumo', titulo: 'Consumo médio', tipo: 'numero' },
      { chave: 'unidade', titulo: 'Unid.', tipo: 'texto', largura: 7 }, { chave: 'padrao', titulo: 'Padrão', tipo: 'numero' },
      { chave: 'desvio', titulo: 'Desvio', tipo: 'pct' }, { chave: 'alertas', titulo: 'Abast. fora do padrão', tipo: 'inteiro' },
      { chave: 'valor', titulo: 'Custo (R$)', tipo: 'moeda' },
    ],
    linhas,
    total: { codigo: 'Total', abastecimentos: soma(linhas, (l) => l.abastecimentos), litros: r2(soma(linhas, (l) => l.litros)), alertas: soma(linhas, (l) => l.alertas), valor: r2(soma(linhas, (l) => l.valor)) },
    detalhe: detalheAbastecimentos('Abastecimentos do período', abast),
  };
}

function detalheAbastecimentos(titulo, abast, extra = []) {
  return {
    titulo,
    colunas: [
      { chave: 'data_hora', titulo: 'Data e hora', tipo: 'datahora' }, { chave: 'movimento_id', titulo: 'Nº', tipo: 'inteiro', largura: 8 },
      ...extra,
      { chave: 'equipamento_codigo', titulo: 'Equipamento', tipo: 'texto', largura: 12 }, { chave: 'origem', titulo: 'Saiu de', tipo: 'texto', largura: 9 },
      { chave: 'operador', titulo: 'Operador', tipo: 'texto', largura: 20 }, { chave: 'leitura_medidor', titulo: 'Leitura', tipo: 'numero' },
      { chave: 'rodado', titulo: 'Horas / km', tipo: 'numero' }, { chave: 'litros', titulo: 'Litros', tipo: 'litros' },
      { chave: 'consumo', titulo: 'Consumo', tipo: 'numero' }, { chave: 'desvio', titulo: 'Desvio', tipo: 'pct' },
      { chave: 'centro', titulo: 'Centro de custo', tipo: 'texto', largura: 18 },
      { chave: 'custo_unitario', titulo: 'R$/L', tipo: 'preco' }, { chave: 'valor', titulo: 'Custo (R$)', tipo: 'moeda' },
    ],
    linhas: abast.map((a) => ({
      ...a, rodado: a.consumo === null ? null : r2(a.rodado), consumo: r2(a.consumo === null ? null : Number(a.consumo)),
      desvio: r4(a.desvio === null ? null : Number(a.desvio)), centro: a.cc_codigo ? `${a.cc_codigo} — ${a.cc_descricao}` : '',
    })),
  };
}

// ------------------------------------------------------------------ diesel de terceiros
async function terceiros(obraId, filtros) {
  const p = periodo(filtros);
  const obra = await obraDe(obraId);
  const custo = await custos.calcular(obraId, { ate: p.fim });
  const abast = (await abastecimentos(obraId, p, custo)).filter((a) => a.propriedade === 'TERCEIRO');
  const grupos = new Map();
  for (const a of abast) {
    const k = `${a.terceiro_id}|${a.equipamento_id}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(a);
  }
  const linhas = [...grupos.values()].map((g) => {
    const litros = soma(g, (x) => x.litros); const valor = soma(g, (x) => x.valor);
    return {
      terceiro: g[0].terceiro || '(sem terceiro)', cnpj: g[0].terceiro_cnpj || '', codigo: g[0].equipamento_codigo, descricao: g[0].descricao,
      placa: g[0].placa || '', abastecimentos: g.length, litros: r2(litros), preco_medio: litros ? r4(valor / litros) : null, valor: r2(valor),
    };
  }).sort((a, b) => a.terceiro.localeCompare(b.terceiro, 'pt-BR') || a.codigo.localeCompare(b.codigo));
  const porTerceiro = new Map();
  for (const l of linhas) porTerceiro.set(l.terceiro, r2((porTerceiro.get(l.terceiro) || 0) + l.valor));
  return {
    titulo: 'Diesel fornecido a agregados e terceiros — ressarcimento pelo custo', subtitulo: `${obra.codigo} — ${obra.nome} · ${p.texto} · pelo preço de compra (custo médio das notas fiscais da obra), sem margem: ressarcimento de custo, não é venda`,
    periodo: { de: p.de, ate: p.ate },
    resumo: [
      { rotulo: 'Litros fornecidos a agregados/terceiros', valor: r2(soma(linhas, (l) => l.litros)), tipo: 'litros' },
      { rotulo: 'Valor a ressarcir pelo custo (cobrar ou descontar)', valor: r2(soma(linhas, (l) => l.valor)), tipo: 'moeda' },
      ...[...porTerceiro].map(([nome, v]) => ({ rotulo: nome, valor: v, tipo: 'moeda' })),
    ],
    colunas: [
      { chave: 'terceiro', titulo: 'Agregado / terceiro', tipo: 'texto', largura: 26 }, { chave: 'cnpj', titulo: 'CNPJ', tipo: 'texto', largura: 19 },
      { chave: 'codigo', titulo: 'Equipamento', tipo: 'texto', largura: 12 }, { chave: 'descricao', titulo: 'Descrição', tipo: 'texto', largura: 26 },
      { chave: 'placa', titulo: 'Placa', tipo: 'texto', largura: 10 }, { chave: 'abastecimentos', titulo: 'Abast.', tipo: 'inteiro' },
      { chave: 'litros', titulo: 'Litros', tipo: 'litros' }, { chave: 'preco_medio', titulo: 'Custo R$/L', tipo: 'preco' },
      { chave: 'valor', titulo: 'Ressarcimento (R$)', tipo: 'moeda' },
    ],
    linhas,
    total: { terceiro: 'Total', abastecimentos: soma(linhas, (l) => l.abastecimentos), litros: r2(soma(linhas, (l) => l.litros)), valor: r2(soma(linhas, (l) => l.valor)) },
    detalhe: detalheAbastecimentos('Abastecimentos de agregados e terceiros', abast, [{ chave: 'terceiro', titulo: 'Agregado / terceiro', tipo: 'texto', largura: 22 }]),
  };
}

// ------------------------------------------------------------------ custos
const CATEGORIA = { SALDO_INICIAL: 'entradas', ENTRADA: 'entradas', ABASTECIMENTO: 'consumo', CORRECAO: 'correcoes' };

async function custosRel(obraId, filtros) {
  const p = periodo(filtros);
  const agrupar = filtros.agrupar === 'equipamento' ? 'equipamento' : 'centro';
  const obra = await obraDe(obraId);
  const custo = await custos.calcular(obraId, { ate: p.fim });
  const abast = await abastecimentos(obraId, p, custo);
  const inicial = custo.estado(p.inicio);
  const fim = custo.final;

  // Movimentação valorizada do período (estoque inicial + entradas − consumo ± correções = estoque final)
  const mov = { entradas: { l: 0, v: 0 }, consumo: { l: 0, v: 0 }, correcoes: { l: 0, v: 0 } };
  for (const c of custo.custoDe.values()) {
    if (c.data_hora < p.inicio || c.sinal === 0) continue;
    const cat = CATEGORIA[c.tipoBase]; if (!cat) continue;
    mov[cat].l += c.sinal * c.litros; mov[cat].v += c.sinal * (c.valor || 0);
  }

  const grupos = new Map();
  for (const a of abast) {
    const k = agrupar === 'centro' ? (a.centro_custo_id || 0) : a.equipamento_id;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(a);
  }
  const totalValor = soma(abast, (a) => a.valor);
  const linhas = [...grupos.entries()].map(([k, g]) => {
    const litros = soma(g, (x) => x.litros); const valor = soma(g, (x) => x.valor);
    return {
      codigo: agrupar === 'centro' ? (k ? g[0].cc_codigo : '—') : g[0].equipamento_codigo,
      descricao: agrupar === 'centro' ? (k ? g[0].cc_descricao : '(sem centro de custo)') : g[0].descricao,
      abastecimentos: g.length, litros: r2(litros), preco_medio: litros ? r4(valor / litros) : null, valor: r2(valor),
      participacao: totalValor ? r4(valor / totalValor) : null,
    };
  }).sort((a, b) => b.valor - a.valor);

  return {
    titulo: agrupar === 'centro' ? 'Custo do diesel por centro de custo' : 'Custo do diesel por equipamento',
    subtitulo: `${obra.codigo} — ${obra.nome} · ${p.texto} · custo médio ponderado`, periodo: { de: p.de, ate: p.ate },
    resumo: [
      { rotulo: 'Estoque no início', valor: inicial.valor, tipo: 'moeda', litros: inicial.litros },
      { rotulo: 'Entradas', valor: r2(mov.entradas.v), tipo: 'moeda', litros: r2(mov.entradas.l) },
      { rotulo: 'Consumo (abastecimentos)', valor: r2(-mov.consumo.v), tipo: 'moeda', litros: r2(-mov.consumo.l) },
      { rotulo: 'Correções (perdas/sobras)', valor: r2(mov.correcoes.v), tipo: 'moeda', litros: r2(mov.correcoes.l) },
      { rotulo: 'Estoque no fim', valor: fim.valor, tipo: 'moeda', litros: fim.litros },
      { rotulo: 'Custo médio do litro no fim', valor: fim.medio, tipo: 'preco' },
    ],
    colunas: [
      { chave: 'codigo', titulo: agrupar === 'centro' ? 'Centro de custo' : 'Equipamento', tipo: 'texto', largura: 14 },
      { chave: 'descricao', titulo: 'Descrição', tipo: 'texto', largura: 32 }, { chave: 'abastecimentos', titulo: 'Abast.', tipo: 'inteiro' },
      { chave: 'litros', titulo: 'Litros', tipo: 'litros' }, { chave: 'preco_medio', titulo: 'R$/L médio', tipo: 'preco' },
      { chave: 'valor', titulo: 'Custo (R$)', tipo: 'moeda' }, { chave: 'participacao', titulo: '% do total', tipo: 'parte' },
    ],
    linhas,
    total: { codigo: 'Total', abastecimentos: abast.length, litros: r2(soma(linhas, (l) => l.litros)), valor: r2(totalValor), participacao: linhas.length ? 1 : null },
    detalhe: detalheAbastecimentos('Abastecimentos do período', abast),
  };
}

// ------------------------------------------------------------------ medições
async function medicoesRel(obraId, filtros) {
  const p = periodo(filtros);
  const obra = await obraDe(obraId);
  const meds = await db('medicoes as md').join('reservatorios as r', 'r.id', 'md.reservatorio_id')
    .leftJoin('usuarios as u', 'u.id', 'md.criado_por_id')
    .where('md.obra_id', obraId).where('md.desfeita', false).whereBetween('md.data_hora', [p.inicio, p.fim])
    .orderBy([{ column: 'md.data_hora' }, { column: 'md.id' }])
    .select('md.*', 'r.codigo as reservatorio', 'u.nome as usuario');
  const NOME = { INICIAL: 'Inicial', ROTINA: 'Rotina', RECEBIMENTO_ANTES: 'Antes da descarga', RECEBIMENTO_DEPOIS: 'Depois da descarga' };
  const linhas = [];
  for (const m of meds) {
    const l = {
      data_hora: m.data_hora, reservatorio: m.reservatorio, tipo: NOME[m.tipo], regua_cm: m.regua_cm, medido: Number(m.volume_medido_l),
      usuario: m.usuario, situacao_registro: m.situacao === 'ALERTA' ? 'Alerta' : m.situacao === 'OK' ? 'OK' : 'Inicial',
    };
    if (m.tipo !== 'INICIAL') {
      // Recalcula com os lançamentos de hoje (um lançamento atrasado pode ter mudado o saldo daquele instante)
      const calc = await razao.saldoEm(db, m.reservatorio_id, m.data_hora);
      const tol = Math.max(cent(obra.tolerancia_medicao_l), Math.round(Number(obra.tolerancia_medicao_pct) * Math.abs(calc)));
      const dif = cent(m.volume_medido_l) - calc;
      Object.assign(l, { calculado: calc / 100, diferenca: dif / 100, tolerancia: tol / 100, situacao: Math.abs(dif) > tol ? 'Alerta' : 'OK' });
      l._destaque = l.situacao === 'Alerta';
      if (l.situacao !== l.situacao_registro) l.situacao += ' (mudou)';
    } else l.situacao = 'Inicial';
    linhas.push(l);
  }
  const comDif = linhas.filter((l) => l.diferenca !== undefined);
  return {
    titulo: 'Diferenças de medição (régua × sistema)', subtitulo: `${obra.codigo} — ${obra.nome} · ${p.texto}`, periodo: { de: p.de, ate: p.ate },
    resumo: [
      { rotulo: 'Medições', valor: linhas.length, tipo: 'inteiro' },
      { rotulo: 'Em alerta', valor: linhas.filter((l) => l._destaque).length, tipo: 'inteiro' },
      { rotulo: 'Soma das diferenças', valor: r2(soma(comDif, (l) => l.diferenca)), tipo: 'litros' },
    ],
    colunas: [
      { chave: 'data_hora', titulo: 'Data e hora', tipo: 'datahora' }, { chave: 'reservatorio', titulo: 'Reservatório', tipo: 'texto', largura: 12 },
      { chave: 'tipo', titulo: 'Tipo', tipo: 'texto', largura: 18 }, { chave: 'regua_cm', titulo: 'Régua (cm)', tipo: 'numero' },
      { chave: 'medido', titulo: 'Medido (L)', tipo: 'litros' }, { chave: 'calculado', titulo: 'Sistema (L)', tipo: 'litros' },
      { chave: 'diferenca', titulo: 'Diferença (L)', tipo: 'litros' }, { chave: 'tolerancia', titulo: 'Tolerância (L)', tipo: 'litros' },
      { chave: 'situacao', titulo: 'Situação hoje', tipo: 'texto', largura: 14 }, { chave: 'situacao_registro', titulo: 'No registro', tipo: 'texto', largura: 11 },
      { chave: 'usuario', titulo: 'Medido por', tipo: 'texto', largura: 20 },
    ],
    linhas,
    total: { data_hora: 'Total', diferenca: r2(soma(comDif, (l) => l.diferenca)) },
  };
}

// ------------------------------------------------------------------ recebimentos (NF × régua)
async function recebimentos(obraId, filtros) {
  const p = periodo(filtros);
  const obra = await obraDe(obraId);
  const ents = await db('movimentos as m')
    .leftJoin('notas_fiscais as nf', 'nf.id', 'm.nota_fiscal_id')
    .leftJoin('fornecedores as f', 'f.id', 'm.fornecedor_id')
    .leftJoin('reservatorios as r', 'r.id', 'm.reservatorio_destino_id')
    .leftJoin('recebimentos as rc', 'rc.movimento_id', 'm.id')
    .leftJoin('medicoes as ma', 'ma.id', 'rc.medicao_antes_id')
    .leftJoin('medicoes as md', 'md.id', 'rc.medicao_depois_id')
    .where({ 'm.obra_id': obraId, 'm.tipo': 'ENTRADA', 'm.status': 'EFETIVADO' })
    .whereNotExists(db('movimentos as s').whereRaw('s.estorno_de = m.id'))
    .whereBetween('m.data_hora', [p.inicio, p.fim])
    .orderBy([{ column: 'm.data_hora' }, { column: 'm.id' }])
    .select('m.id', 'm.data_hora', 'm.litros', 'r.codigo as tanque', 'f.nome as fornecedor', 'nf.numero', 'nf.serie',
      'nf.litros_nf', 'nf.valor_total', 'nf.preco_unitario', 'ma.volume_medido_l as antes', 'md.volume_medido_l as depois', 'rc.placa_caminhao');
  const linhas = ents.map((e) => {
    const medido = e.antes !== null && e.depois !== null ? Number(e.depois) - Number(e.antes) : null;
    const base = e.litros_nf !== null ? Number(e.litros_nf) : null;
    const dif = medido !== null && base !== null ? medido - base : null;
    const tol = base !== null ? Math.max(Number(obra.tolerancia_medicao_l), Number(obra.tolerancia_medicao_pct) * base) : null;
    let situacao = 'OK';
    if (base === null) situacao = 'Sem NF';
    else if (medido === null) situacao = 'Sem régua';
    else if (Math.abs(dif) > tol) situacao = dif < 0 ? 'Faltou diesel' : 'Sobrou diesel';
    return {
      movimento_id: e.id, data_hora: e.data_hora, fornecedor: e.fornecedor, nf: e.numero ? `${e.numero}-${e.serie}` : '', tanque: e.tanque,
      placa: e.placa_caminhao || '', litros_nf: base, litros: Number(e.litros), regua_antes: e.antes, regua_depois: e.depois,
      medido: r2(medido), diferenca: r2(dif), situacao, preco: e.preco_unitario === null ? null : Number(e.preco_unitario),
      valor: e.valor_total === null ? null : Number(e.valor_total), _destaque: situacao === 'Faltou diesel' || situacao === 'Sobrou diesel',
    };
  });
  const comNf = linhas.filter((l) => l.litros_nf !== null);
  return {
    titulo: 'Recebimentos: nota fiscal × régua', subtitulo: `${obra.codigo} — ${obra.nome} · ${p.texto}`, periodo: { de: p.de, ate: p.ate },
    resumo: [
      { rotulo: 'Litros nas notas', valor: r2(soma(comNf, (l) => l.litros_nf)), tipo: 'litros' },
      { rotulo: 'Valor das notas', valor: r2(soma(comNf, (l) => l.valor)), tipo: 'moeda' },
      { rotulo: 'Preço médio pago', valor: soma(comNf, (l) => l.litros_nf) ? r4(soma(comNf, (l) => l.valor) / soma(comNf, (l) => l.litros_nf)) : null, tipo: 'preco' },
      { rotulo: 'Diferença medida (régua − NF)', valor: r2(soma(linhas, (l) => l.diferenca)), tipo: 'litros' },
      { rotulo: 'Fora da tolerância', valor: linhas.filter((l) => l._destaque).length, tipo: 'inteiro' },
    ],
    colunas: [
      { chave: 'data_hora', titulo: 'Data e hora', tipo: 'datahora' }, { chave: 'movimento_id', titulo: 'Nº', tipo: 'inteiro', largura: 8 },
      { chave: 'fornecedor', titulo: 'Fornecedor', tipo: 'texto', largura: 24 }, { chave: 'nf', titulo: 'NF', tipo: 'texto', largura: 11 },
      { chave: 'tanque', titulo: 'Tanque', tipo: 'texto', largura: 9 }, { chave: 'placa', titulo: 'Placa', tipo: 'texto', largura: 10 },
      { chave: 'litros_nf', titulo: 'Litros NF', tipo: 'litros' }, { chave: 'litros', titulo: 'Lançado', tipo: 'litros' },
      { chave: 'regua_antes', titulo: 'Régua antes', tipo: 'litros' }, { chave: 'regua_depois', titulo: 'Régua depois', tipo: 'litros' },
      { chave: 'medido', titulo: 'Medido', tipo: 'litros' }, { chave: 'diferenca', titulo: 'Diferença', tipo: 'litros' },
      { chave: 'situacao', titulo: 'Situação', tipo: 'texto', largura: 14 }, { chave: 'preco', titulo: 'R$/L', tipo: 'preco' },
      { chave: 'valor', titulo: 'Valor NF (R$)', tipo: 'moeda' },
    ],
    linhas,
    total: { data_hora: 'Total', litros_nf: r2(soma(comNf, (l) => l.litros_nf)), litros: r2(soma(linhas, (l) => l.litros)), diferenca: r2(soma(linhas, (l) => l.diferenca)), valor: r2(soma(comNf, (l) => l.valor)) },
  };
}

// ------------------------------------------------------------------ painel
async function painel(obraId, filtros) {
  const p = periodo({ de: filtros.de || tempo.somarDias(tempo.hoje(), -29), ate: filtros.ate });
  const obra = await obraDe(obraId);
  const custo = await custos.calcular(obraId, { ate: p.fim });
  const abast = await abastecimentos(obraId, p, custo);
  const tol = Number(obra.tolerancia_consumo_pct);

  const saldos = await db('v_saldo_reservatorio as s').join('reservatorios as r', 'r.id', 's.reservatorio_id')
    .where({ 's.obra_id': obraId, 'r.ativo': true }).orderBy(['s.tipo', 's.codigo'])
    .select('s.reservatorio_id', 's.tipo', 's.codigo', 's.capacidade_l', 's.saldo_l', 's.ocupacao');
  for (const s of saldos) {
    const ult = await db('medicoes').where({ reservatorio_id: s.reservatorio_id }).whereNot('tipo', 'INICIAL')
      .orderBy([{ column: 'data_hora', order: 'desc' }, { column: 'id', order: 'desc' }]).first('data_hora', 'volume_medido_l', 'diferenca_l', 'situacao');
    s.ultima_medicao = ult || null;
  }

  // Série diária: entradas × consumo
  const entradas = await db('movimentos as m').where({ 'm.obra_id': obraId, 'm.tipo': 'ENTRADA', 'm.status': 'EFETIVADO' })
    .whereNotExists(db('movimentos as s').whereRaw('s.estorno_de = m.id'))
    .whereBetween('m.data_hora', [p.inicio, p.fim]).select('m.data_hora', 'm.litros');
  const dias = [];
  for (let d = p.de; d <= p.ate; d = tempo.somarDias(d, 1)) dias.push({ data: d, entradas: 0, consumo: 0, custo: 0 });
  const porDia = new Map(dias.map((d) => [d.data, d]));
  for (const e of entradas) { const d = porDia.get(e.data_hora.slice(0, 10)); if (d) d.entradas += Number(e.litros); }
  for (const a of abast) { const d = porDia.get(a.data_hora.slice(0, 10)); if (d) { d.consumo += Number(a.litros); d.custo += a.valor || 0; } }
  for (const d of dias) { d.entradas = r2(d.entradas); d.consumo = r2(d.consumo); d.custo = r2(d.custo); }

  const rel = await consumo(obraId, { de: p.de, ate: p.ate });
  const pendentes = await db('movimentos').where({ obra_id: obraId, status: 'PENDENTE' }).count({ n: '*' }).first();
  const alertasMed = await db('medicoes').where({ obra_id: obraId, situacao: 'ALERTA' }).whereBetween('data_hora', [p.inicio, p.fim]).count({ n: '*' }).first();
  const ultimaNf = await db('movimentos as m').join('notas_fiscais as nf', 'nf.id', 'm.nota_fiscal_id')
    .where({ 'm.obra_id': obraId, 'm.status': 'EFETIVADO' }).whereNotExists(db('movimentos as s').whereRaw('s.estorno_de = m.id'))
    .orderBy([{ column: 'm.data_hora', order: 'desc' }]).first('nf.preco_unitario', 'm.data_hora');
  const terceirosL = soma(abast.filter((a) => a.propriedade === 'TERCEIRO'), (a) => a.litros);

  return {
    periodo: { de: p.de, ate: p.ate },
    indicadores: {
      estoque_l: custo.final.litros, estoque_valor: custo.final.valor, custo_medio: custo.final.medio,
      ultimo_preco_nf: ultimaNf ? Number(ultimaNf.preco_unitario) : null, ultimo_preco_em: ultimaNf ? ultimaNf.data_hora : null,
      entradas_l: r2(soma(dias, (d) => d.entradas)), consumo_l: r2(soma(dias, (d) => d.consumo)), consumo_valor: r2(soma(dias, (d) => d.custo)),
      consumo_medio_dia_l: r2(soma(dias, (d) => d.consumo) / dias.length), abastecimentos: abast.length,
      terceiros_l: r2(terceirosL), correcoes_pendentes: Number(pendentes.n), medicoes_alerta: Number(alertasMed.n),
      abastecimentos_fora_padrao: abast.filter((a) => a.desvio !== null && Math.abs(Number(a.desvio)) > tol).length,
      dias_de_estoque: soma(dias, (d) => d.consumo) > 0 ? r2(custo.final.litros / (soma(dias, (d) => d.consumo) / dias.length)) : null,
    },
    saldos, dias,
    equipamentos: rel.linhas.slice(0, 10).map(({ codigo, descricao, litros, consumo: c, unidade, padrao, desvio, valor }) => ({ codigo, descricao, litros, consumo: c, unidade, padrao, desvio, valor })),
    tolerancia_consumo: tol,
    alertas: await alertasObra.daObra(obraId, p),
  };
}

module.exports = { painel, periodo, relatorios: { consumo, terceiros, custos: custosRel, medicoes: medicoesRel, recebimentos } };
