/**
 * Saldos dos reservatórios: trava, cálculo e validação na LINHA DO TEMPO.
 *
 * Por que linha do tempo e não só "saldo atual"? Um lançamento pode chegar com hora antiga
 * (celular offline, digitação atrasada). Ele precisa caber no saldo NAQUELE instante e não pode
 * deixar negativo, ou acima da capacidade, nenhum ponto posterior do extrato.
 *
 * Tudo em centilitros inteiros (utils/num.js).
 */
const { erro } = require('../errors');
const { cent, fmtL } = require('../utils/num');
const tempo = require('../utils/tempo');

/**
 * Trava as linhas dos reservatórios (SELECT ... FOR UPDATE), sempre em ordem de id para
 * que dois lançamentos simultâneos não se travem mutuamente. Lançamentos concorrentes no mesmo
 * reservatório passam a ser executados um de cada vez.
 */
async function travar(trx, obraId, ids) {
  const unicos = [...new Set(ids.filter(Boolean).map(Number))].sort((a, b) => a - b);
  const rows = await trx('reservatorios').whereIn('id', unicos).orderBy('id').forUpdate();
  const porId = new Map(rows.map((r) => [r.id, r]));
  for (const id of unicos) {
    const r = porId.get(id);
    if (!r || r.obra_id !== obraId) throw erro.regra('RESERVATORIO_INVALIDO', `Reservatório ${id} não existe nesta obra.`);
    if (!r.ativo) throw erro.regra('RESERVATORIO_INATIVO', `O reservatório ${r.codigo} está desativado.`);
  }
  return porId;
}

/** Linhas do extrato (efetivadas) de um reservatório, em ordem cronológica. */
const extrato = (trx, reservatorioId) =>
  trx('v_movimentos_reservatorio').where({ reservatorio_id: reservatorioId })
    .orderBy([{ column: 'data_hora' }, { column: 'movimento_id' }])
    .select('movimento_id', 'tipo', 'data_hora', 'delta_l');

/** Saldo (centilitros) incluindo todos os movimentos com data_hora <= instante. */
async function saldoEm(trx, reservatorioId, instante) {
  const r = await trx('v_movimentos_reservatorio').where({ reservatorio_id: reservatorioId })
    .where('data_hora', '<=', instante).sum({ s: 'delta_l' }).first();
  return cent(r.s);
}

async function saldoInicial(trx, reservatorioId) {
  // O saldo inicial desfeito pelo administrador (estornado) não conta: o reservatório pode receber outro
  return trx('movimentos as m').where({ 'm.tipo': 'SALDO_INICIAL', 'm.reservatorio_destino_id': reservatorioId })
    .whereNotExists(function semEstorno() { this.select(1).from('movimentos as s').whereRaw('s.estorno_de = m.id'); })
    .first('m.id', 'm.data_hora', 'm.litros');
}

/**
 * Valida a inclusão de `deltaCent` no reservatório no instante `dataHora`.
 * O novo movimento entra DEPOIS dos que já existem no mesmo instante.
 * mensagens.negativo(saldoAntesCent) / mensagens.acima(espacoLivreCent): textos para o instante do lançamento.
 */
async function validarInclusao(trx, reservatorio, dataHora, deltaCent, mensagens) {
  const linhas = await extrato(trx, reservatorio.id);
  const cap = cent(reservatorio.capacidade_l);
  let antes = 0;
  let i = 0;
  while (i < linhas.length && linhas[i].data_hora <= dataHora) antes += cent(linhas[i++].delta_l);

  const noInstante = antes + deltaCent;
  if (noInstante < 0) {
    throw erro.regra('SALDO_INSUFICIENTE', mensagens.negativo(antes), { reservatorio: reservatorio.codigo, saldo_l: antes / 100, data_hora: dataHora });
  }
  if (noInstante > cap) {
    throw erro.regra('CAPACIDADE_EXCEDIDA', mensagens.acima(cap - antes), { reservatorio: reservatorio.codigo, espaco_livre_l: (cap - antes) / 100, data_hora: dataHora });
  }
  let s = noInstante;
  for (; i < linhas.length; i++) {
    s += cent(linhas[i].delta_l);
    if (s < 0) {
      throw erro.regra('SALDO_NEGATIVO_POSTERIOR',
        `Este lançamento deixaria o ${reservatorio.codigo} com saldo negativo em ${tempo.br(linhas[i].data_hora)} (lançamento nº ${linhas[i].movimento_id}).`,
        { reservatorio: reservatorio.codigo, data_hora: linhas[i].data_hora, movimento_id: linhas[i].movimento_id });
    }
    if (s > cap) {
      throw erro.regra('CAPACIDADE_EXCEDIDA_POSTERIOR',
        `Este lançamento deixaria o ${reservatorio.codigo} acima da capacidade (${fmtL(cap)}) em ${tempo.br(linhas[i].data_hora)} (lançamento nº ${linhas[i].movimento_id}).`,
        { reservatorio: reservatorio.codigo, data_hora: linhas[i].data_hora, movimento_id: linhas[i].movimento_id });
    }
  }
  return { saldo_antes_l: antes / 100, saldo_apos_l: noInstante / 100 };
}

/**
 * Regras de data comuns a todo lançamento num reservatório:
 * existe saldo inicial, não é anterior a ele, não é futuro e o dia não está fechado.
 */
async function validarData(trx, reservatorio, dataHora) {
  const ini = await saldoInicial(trx, reservatorio.id);
  if (!ini) throw erro.regra('SEM_SALDO_INICIAL', `Lance primeiro o saldo inicial (medição de régua) do ${reservatorio.codigo}.`);
  if (dataHora < ini.data_hora) {
    throw erro.regra('ANTES_DO_SALDO_INICIAL', `A data é anterior ao saldo inicial do ${reservatorio.codigo} (${tempo.br(ini.data_hora)}).`);
  }
  if (dataHora > tempo.limiteFuturo()) throw erro.regra('DATA_FUTURA', 'A data e hora não podem estar no futuro.');
  const fechado = await trx('fechamentos_diarios')
    .where({ reservatorio_id: reservatorio.id, data: tempo.dataDe(dataHora), status: 'FECHADO' }).first('id');
  if (fechado) {
    throw erro.conflito('DIA_FECHADO', `O dia ${tempo.br(tempo.dataDe(dataHora))} já foi fechado para o ${reservatorio.codigo}. Peça ao administrador para reabrir.`);
  }
}

module.exports = { travar, extrato, saldoEm, saldoInicial, validarInclusao, validarData };
