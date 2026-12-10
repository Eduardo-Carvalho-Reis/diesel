/**
 * Fechamento diário por reservatório (aba "Fechamento diário" da planilha):
 *   saldo inicial do dia + entradas − saídas ± correções/estornos = saldo calculado,
 *   comparado com a última medição de régua do dia.
 * Dias abertos são calculados ao vivo; dias fechados devolvem a fotografia gravada.
 */
const { erro } = require('../errors');
const { cent } = require('../utils/num');
const tempo = require('../utils/tempo');
const { transacao } = require('./transacao');
const razao = require('./razao');
const auditoria = require('./auditoria');

/** Calcula o dia `data` do reservatório (valores em litros). */
async function calcularDia(trx, obra, res, data) {
  const proximo = tempo.somarDias(data, 1);
  const linhas = await trx('v_movimentos_reservatorio').where({ reservatorio_id: res.id })
    .where('data_hora', '<', `${proximo} 00:00:00`).select('tipo', 'data_hora', 'entrada_l', 'saida_l', 'delta_l');
  let inicial = 0; let entradas = 0; let saidas = 0; let correcoes = 0;
  for (const l of linhas) {
    const doDia = tempo.dataDe(l.data_hora) === data;
    if (!doDia || l.tipo === 'SALDO_INICIAL') { inicial += cent(l.delta_l); continue; }
    if (l.tipo === 'CORRECAO' || l.tipo === 'ESTORNO') correcoes += cent(l.delta_l);
    else { entradas += cent(l.entrada_l); saidas += cent(l.saida_l); }
  }
  const final = inicial + entradas - saidas + correcoes;

  // A medição INICIAL é o ponto de partida (diferença zero por definição), não conta como conferência do dia.
  const ultima = await trx('medicoes').where({ reservatorio_id: res.id }).whereNot('tipo', 'INICIAL')
    .whereBetween('data_hora', [`${data} 00:00:00`, `${data} 23:59:59`])
    .orderBy('data_hora', 'desc').first('id', 'data_hora', 'volume_medido_l');
  let medido = null; let diferenca = null; let tolerancia = null;
  if (ultima) {
    const calcNaHora = await razao.saldoEm(trx, res.id, ultima.data_hora); // recalcula ao vivo
    medido = cent(ultima.volume_medido_l);
    diferenca = medido - calcNaHora;
    tolerancia = Math.max(cent(obra.tolerancia_medicao_l), Math.round(Number(obra.tolerancia_medicao_pct) * Math.abs(calcNaHora)));
  }
  let situacao = 'OK';
  if (final < 0) situacao = 'SALDO_NEGATIVO';
  else if (final > cent(res.capacidade_l)) situacao = 'ACIMA_CAPACIDADE';
  else if (ultima === undefined || ultima === null) situacao = 'SEM_MEDICAO';
  else if (Math.abs(diferenca) > tolerancia) situacao = 'ALERTA_MEDICAO';

  return {
    reservatorio_id: res.id, reservatorio: res.codigo, data, status: 'ABERTO',
    saldo_inicial_l: inicial / 100, entradas_l: entradas / 100, saidas_l: saidas / 100, correcoes_l: correcoes / 100,
    saldo_final_l: final / 100, medido_l: medido === null ? null : medido / 100,
    diferenca_medicao_l: diferenca === null ? null : diferenca / 100, situacao,
  };
}

async function listar(db, obraId, de, ate) {
  if (ate < de) throw erro.validacao('A data final deve ser igual ou posterior à inicial.');
  if (tempo.somarDias(de, 92) < ate) throw erro.validacao('Consulte no máximo 92 dias por vez.');
  const obra = await db('obras').where({ id: obraId }).first();
  const reservatorios = await db('reservatorios').where({ obra_id: obraId, ativo: true }).orderBy(['tipo', 'codigo']);
  const fechados = await db('fechamentos_diarios').where({ obra_id: obraId, status: 'FECHADO' }).whereBetween('data', [de, ate]);
  const gravado = new Map(fechados.map((f) => [`${f.reservatorio_id}|${f.data}`, f]));
  const dias = [];
  for (let d = de; d <= ate; d = tempo.somarDias(d, 1)) {
    for (const res of reservatorios) {
      const ini = await razao.saldoInicial(db, res.id);
      if (!ini || tempo.dataDe(ini.data_hora) > d) continue;
      const f = gravado.get(`${res.id}|${d}`);
      dias.push(f
        ? { reservatorio_id: res.id, reservatorio: res.codigo, data: d, status: 'FECHADO', saldo_inicial_l: f.saldo_inicial_l, entradas_l: f.entradas_l,
            saidas_l: f.saidas_l, correcoes_l: f.correcoes_l, saldo_final_l: f.saldo_final_l, medido_l: f.medido_l,
            diferenca_medicao_l: f.diferenca_medicao_l, situacao: f.situacao, fechado_em: f.fechado_em }
        : await calcularDia(db, obra, res, d));
    }
  }
  return dias;
}

async function fechar(req, obraId, data) {
  return transacao(async (trx) => {
    if (data > tempo.hoje()) throw erro.regra('DATA_FUTURA', 'Não é possível fechar um dia futuro.');
    const obra = await trx('obras').where({ id: obraId }).first();
    const reservatorios = await trx('reservatorios').where({ obra_id: obraId, ativo: true }).orderBy('id').forUpdate();
    const pendentes = await trx('movimentos').where({ obra_id: obraId, status: 'PENDENTE' })
      .whereBetween('data_hora', [`${data} 00:00:00`, `${data} 23:59:59`]).count({ n: '*' }).first();
    if (Number(pendentes.n) > 0) {
      throw erro.conflito('CORRECOES_PENDENTES', `Há ${pendentes.n} correção(ões) aguardando aprovação neste dia. Aprove ou rejeite antes de fechar.`);
    }
    const resultado = [];
    for (const res of reservatorios) {
      const ini = await razao.saldoInicial(trx, res.id);
      if (!ini || tempo.dataDe(ini.data_hora) > data) continue;
      const existente = await trx('fechamentos_diarios').where({ reservatorio_id: res.id, data }).first();
      if (existente && existente.status === 'FECHADO') throw erro.conflito('DIA_JA_FECHADO', `O dia ${tempo.br(data)} já está fechado para o ${res.codigo}.`);
      const c = await calcularDia(trx, obra, res, data);
      const linha = {
        obra_id: obraId, reservatorio_id: res.id, data, status: 'FECHADO', saldo_inicial_l: c.saldo_inicial_l, entradas_l: c.entradas_l,
        saidas_l: c.saidas_l, correcoes_l: c.correcoes_l, saldo_final_l: c.saldo_final_l, medido_l: c.medido_l,
        diferenca_medicao_l: c.diferenca_medicao_l, situacao: c.situacao, fechado_por_id: req.usuario.id, fechado_em: tempo.agora(),
      };
      if (existente) await trx('fechamentos_diarios').where({ id: existente.id }).update(linha);
      else await trx('fechamentos_diarios').insert(linha);
      await auditoria.registrar(trx, req, { acao: 'FECHAR_DIA', entidade: 'FECHAMENTO', entidadeId: `${res.codigo} ${data}`, obraId, depois: linha });
      resultado.push({ ...c, status: 'FECHADO' });
    }
    if (!resultado.length) throw erro.regra('NADA_A_FECHAR', 'Nenhum reservatório com saldo inicial lançado até esta data.');
    return resultado;
  });
}

async function reabrir(req, obraId, data, motivo) {
  return transacao(async (trx) => {
    const linhas = await trx('fechamentos_diarios').where({ obra_id: obraId, data, status: 'FECHADO' }).forUpdate();
    if (!linhas.length) throw erro.conflito('DIA_NAO_FECHADO', `O dia ${tempo.br(data)} não está fechado.`);
    const mudanca = { status: 'REABERTO', reaberto_por_id: req.usuario.id, reaberto_em: tempo.agora(), motivo_reabertura: motivo };
    await trx('fechamentos_diarios').whereIn('id', linhas.map((l) => l.id)).update(mudanca);
    await auditoria.registrar(trx, req, { acao: 'REABRIR_DIA', entidade: 'FECHAMENTO', entidadeId: data, obraId, depois: mudanca });
    return { data, reabertos: linhas.length };
  });
}

module.exports = { calcularDia, listar, fechar, reabrir };
