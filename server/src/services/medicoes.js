/**
 * Medições de régua: medido x calculado no instante da medição.
 * Tolerância = maior entre (tolerância em litros) e (% do saldo calculado) da obra.
 */
const { erro } = require('../errors');
const { cent, fmtL } = require('../utils/num');
const tempo = require('../utils/tempo');
const razao = require('./razao');
const { transacao } = require('./transacao');
const auditoria = require('./auditoria');
const anexos = require('./anexos');
const arqueamento = require('../utils/arqueamento');

/**
 * Volume da medição em litros: o digitado ou, sem ele, o calculado pela altura da régua
 * conforme o formato do reservatório. Devolve o volume e se foi calculado.
 */
function volumeDaMedicao(reservatorio, d) {
  if (d.volume_medido_l !== undefined && d.volume_medido_l !== null) return { litros: Number(d.volume_medido_l), calculado: false };
  if (d.regua_cm === undefined || d.regua_cm === null) throw erro.validacao('Informe o volume medido (L) ou a altura na régua (cm).');
  const r = arqueamento.litrosPelaRegua(reservatorio, d.regua_cm);
  if (r.erro) throw erro.regra(reservatorio.formato && reservatorio.formato !== 'NENHUM' ? 'REGUA_INVALIDA' : 'SEM_FORMATO', r.erro);
  return { litros: r.litros, calculado: true };
}

async function registrar(trx, req, obra, reservatorio, d) {
  if (d.client_uuid) {
    const existente = await trx('medicoes').where({ client_uuid: d.client_uuid }).first();
    if (existente) return { medicao: existente, repetida: true, alertas: [] };
  }
  await razao.validarData(trx, reservatorio, d.data_hora);
  const ini = await razao.saldoInicial(trx, reservatorio.id);
  if (d.data_hora <= ini.data_hora) {
    throw erro.regra('ANTES_DO_SALDO_INICIAL', 'A medição precisa ser posterior ao saldo inicial.');
  }
  const vol = volumeDaMedicao(reservatorio, d);
  const volCent = cent(vol.litros);
  if (volCent > cent(reservatorio.capacidade_l)) {
    throw erro.regra('ACIMA_DA_CAPACIDADE', `Volume medido maior que a capacidade do ${reservatorio.codigo} (${fmtL(cent(reservatorio.capacidade_l))}).`);
  }
  const calculado = await razao.saldoEm(trx, reservatorio.id, d.data_hora);
  const tolerancia = Math.max(cent(obra.tolerancia_medicao_l), Math.round(Number(obra.tolerancia_medicao_pct) * Math.abs(calculado)));
  const diferenca = volCent - calculado;
  const situacao = Math.abs(diferenca) > tolerancia ? 'ALERTA' : 'OK';

  const linha = {
    obra_id: obra.id, reservatorio_id: reservatorio.id, tipo: d.tipo || 'ROTINA', data_hora: d.data_hora,
    regua_cm: d.regua_cm ?? null, volume_medido_l: volCent / 100, saldo_calculado_l: calculado / 100,
    tolerancia_l: tolerancia / 100, situacao, observacao: d.observacao || null,
    criado_por_id: req.usuario.id, client_uuid: d.client_uuid || null,
  };
  const [id] = await trx('medicoes').insert(linha);
  const medicao = await trx('medicoes').where({ id }).first();
  await auditoria.registrar(trx, req, { acao: 'CRIAR', entidade: 'MEDICAO', entidadeId: id, obraId: obra.id, depois: linha });

  const alertas = situacao === 'ALERTA'
    ? [{ codigo: 'DIFERENCA_DE_MEDICAO', mensagem: `${reservatorio.codigo}: medido ${fmtL(volCent)}, calculado ${fmtL(calculado)}. Diferença de ${fmtL(diferenca)} passa da tolerância de ${fmtL(tolerancia)}.` }]
    : [];
  const fotos = await anexos.vincular(trx, req, obra.id, d.anexos, 'MEDICAO', id);
  return { medicao, repetida: false, alertas, anexos: fotos.map(anexos.publico) };
}

/** Medição de rotina avulsa (tela, celular e importação). */
const registrarRotina = (req, obraId, dados) => transacao(async (trx) => {
  const obra = await trx('obras').where({ id: obraId }).first();
  const resv = (await razao.travar(trx, obraId, [dados.reservatorio_id])).get(dados.reservatorio_id);
  return registrar(trx, req, obra, resv, { ...dados, tipo: 'ROTINA' });
});

module.exports = { registrar, registrarRotina, volumeDaMedicao };
