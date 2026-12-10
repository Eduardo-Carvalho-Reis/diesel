/**
 * Alertas de parâmetros errados: cadastros que vão falsear o controle (consumo padrão na unidade errada,
 * tanque sem capacidade, medidor quebrado esquecido) e lançamentos que pedem conferência
 * (litros acima do tanque, leitura aceita com justificativa, régua atrasada).
 * Tudo é calculado na hora a partir do banco: corrigiu o cadastro, o alerta some.
 */
const db = require('../db');
const tempo = require('../utils/tempo');

const UNIDADE = { HORIMETRO: 'L/h', ODOMETRO: 'km/L' };
const NOME = { HORIMETRO: 'horímetro', ODOMETRO: 'odômetro', NENHUM: 'sem medidor' };
// Faixas de consumo de máquinas e caminhões de obra; fora delas o número quase sempre foi digitado errado.
const FAIXA = { HORIMETRO: [1, 80], ODOMETRO: [0.5, 15] };
const FAIXA_TANQUE = [20, 3000];
const DIFERENCA_REAL = 0.5; // padrão 50% longe do consumo real medido
const DIAS_SEM_REGUA = 7;

const num = (v) => (v === null || v === undefined ? null : Number(v));
const br = (v, casas = 1) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: casas });

/** Avisos sobre o cadastro de um equipamento (antes = como estava, para saber se trocou o medidor). */
function avisosEquipamento(final, antes = null, dados = {}) {
  const avisos = [];
  if (final.medidor !== 'NENHUM') {
    const p = num(final.consumo_padrao); const [min, max] = FAIXA[final.medidor];
    if (p !== null && (p < min || p > max)) {
      avisos.push(`Consumo padrão de ${br(p, 2)} ${UNIDADE[final.medidor]} está fora do normal para ${NOME[final.medidor]} (${min} a ${max} ${UNIDADE[final.medidor]}). Confira se não foi digitado na unidade errada.`);
    }
    if (antes && antes.medidor !== final.medidor && antes.medidor !== 'NENHUM' && !('consumo_padrao' in dados)) {
      avisos.push(`O medidor mudou de ${NOME[antes.medidor]} (${UNIDADE[antes.medidor]}) para ${NOME[final.medidor]} (${UNIDADE[final.medidor]}), mas o consumo padrão continuou ${br(final.consumo_padrao, 2)}. Ajuste o padrão para ${UNIDADE[final.medidor]}.`);
    }
    if (final.medidor_quebrado) avisos.push(`Marcado com ${NOME[final.medidor]} quebrado: os abastecimentos entram sem leitura e sem cálculo de consumo até o conserto.`);
  }
  const cap = num(final.capacidade_tanque_l);
  if (cap === null) avisos.push('Sem capacidade do tanque: o sistema não consegue barrar abastecimento acima do que cabe na máquina.');
  else if (cap < FAIXA_TANQUE[0] || cap > FAIXA_TANQUE[1]) avisos.push(`Capacidade do tanque de ${br(cap, 0)} L parece errada (o normal é de ${FAIXA_TANQUE[0]} a ${FAIXA_TANQUE[1]} L).`);
  return avisos;
}

/** Equipamentos cujo medidor foi trocado e o consumo padrão não foi ajustado depois (pela auditoria). */
async function medidorTrocadoSemPadrao(obraId) {
  const regs = await db('auditoria').where({ obra_id: obraId, entidade: 'EQUIPAMENTO', acao: 'ALTERAR' }).orderBy('id').select('entidade_id', 'dados_antes', 'dados_depois');
  const situacao = new Map();
  for (const r of regs) {
    const depois = typeof r.dados_depois === 'string' ? JSON.parse(r.dados_depois) : r.dados_depois || {};
    const antes = typeof r.dados_antes === 'string' ? JSON.parse(r.dados_antes) : r.dados_antes || {};
    if ('consumo_padrao' in depois) situacao.delete(r.entidade_id);
    else if ('medidor' in depois && antes.medidor && antes.medidor !== depois.medidor && antes.medidor !== 'NENHUM' && depois.medidor !== 'NENHUM') {
      situacao.set(r.entidade_id, antes.medidor);
    }
  }
  return situacao; // entidade_id (texto) → medidor antigo
}

/** Lista de alertas da obra, do mais grave para o menos grave. */
async function daObra(obraId, p) {
  const alertas = [];
  const add = (gravidade, codigo, titulo, mensagem, link) => alertas.push({ gravidade, codigo, titulo, mensagem, link });

  // ---- cadastro dos equipamentos
  const equips = await db('equipamentos').where({ obra_id: obraId, ativo: true }).orderBy('codigo');
  const trocados = await medidorTrocadoSemPadrao(obraId);
  const desde = `${tempo.somarDias(tempo.hoje(), -89)} 00:00:00`;
  const reais = await db('v_consumo_abastecimentos').where({ obra_id: obraId }).whereNotNull('consumo').where('rodado', '>', 0)
    .where('data_hora', '>=', desde).groupBy('equipamento_id')
    .select('equipamento_id').count({ n: '*' }).sum({ litros: 'litros', rodado: 'rodado' });
  const realPorEq = new Map(reais.map((r) => [r.equipamento_id, r]));
  const semCapacidade = [];
  for (const e of equips) {
    const link = '/cadastros';
    if (e.medidor !== 'NENHUM') {
      const antigo = trocados.get(String(e.id));
      if (antigo) {
        add('alta', 'MEDIDOR_TROCADO_SEM_PADRAO', `${e.codigo}: consumo padrão na unidade antiga`,
          `O medidor mudou de ${NOME[antigo]} para ${NOME[e.medidor]}, mas o padrão continua ${br(e.consumo_padrao, 2)} (era ${UNIDADE[antigo]}, agora vale como ${UNIDADE[e.medidor]}). Os alertas de consumo desta máquina vão sair errados até corrigir.`, link);
      }
      const p0 = num(e.consumo_padrao); const [min, max] = FAIXA[e.medidor];
      if (p0 !== null && (p0 < min || p0 > max)) {
        add('media', 'PADRAO_FORA_DA_FAIXA', `${e.codigo}: consumo padrão fora do normal`,
          `${br(p0, 2)} ${UNIDADE[e.medidor]} está fora da faixa comum para ${NOME[e.medidor]} (${min} a ${max} ${UNIDADE[e.medidor]}).`, link);
      }
      const r = realPorEq.get(e.id);
      if (r && Number(r.n) >= 3 && p0) {
        const real = e.medidor === 'HORIMETRO' ? Number(r.litros) / Number(r.rodado) : Number(r.rodado) / Number(r.litros);
        const dif = real / p0 - 1;
        if (Math.abs(dif) > DIFERENCA_REAL) {
          add('alta', 'PADRAO_DIFERENTE_DO_REAL', `${e.codigo}: padrão muito longe do consumo real`,
            `Nos últimos 90 dias (${r.n} trechos) a máquina gastou ${br(real, 2)} ${UNIDADE[e.medidor]}, contra padrão de ${br(p0, 2)} ${UNIDADE[e.medidor]} (${dif > 0 ? '+' : ''}${br(dif * 100, 0)}%). Ou o padrão está errado, ou há desvio de diesel nesta máquina.`, link);
        }
      }
      if (e.medidor_quebrado) {
        add('media', 'MEDIDOR_QUEBRADO', `${e.codigo}: ${NOME[e.medidor]} quebrado`,
          'Os abastecimentos entram sem leitura e sem controle de consumo. Providencie o conserto e desmarque no cadastro.', link);
      }
    }
    const cap = num(e.capacidade_tanque_l);
    if (cap === null) semCapacidade.push(e.codigo);
    else if (cap < FAIXA_TANQUE[0] || cap > FAIXA_TANQUE[1]) add('media', 'TANQUE_FORA_DA_FAIXA', `${e.codigo}: capacidade do tanque estranha`, `${br(cap, 0)} L (o normal é de ${FAIXA_TANQUE[0]} a ${FAIXA_TANQUE[1]} L).`, link);
  }
  if (semCapacidade.length) {
    add('info', 'TANQUE_SEM_CAPACIDADE', `${semCapacidade.length} equipamento(s) sem capacidade do tanque`,
      `${semCapacidade.join(', ')}. Sem esse dado o sistema não barra abastecimento acima do que cabe na máquina.`, '/cadastros');
  }

  // ---- abastecimentos do período que pedem conferência
  const abast = await db('movimentos as m').join('equipamentos as e', 'e.id', 'm.equipamento_id')
    .where({ 'm.obra_id': obraId, 'm.tipo': 'ABASTECIMENTO', 'm.status': 'EFETIVADO' }).whereBetween('m.data_hora', [p.inicio, p.fim])
    .whereNotExists(db('movimentos as s').whereRaw('s.estorno_de = m.id'))
    .where((q) => q.whereNotNull('m.justificativa').orWhereRaw('e.capacidade_tanque_l IS NOT NULL AND m.litros > e.capacidade_tanque_l'))
    .orderBy('m.data_hora', 'desc')
    .select('m.id', 'm.data_hora', 'm.litros', 'm.justificativa', 'e.codigo', 'e.capacidade_tanque_l');
  for (const a of abast) {
    const link = `/lancamentos/${a.id}`;
    if (a.capacidade_tanque_l !== null && Number(a.litros) > Number(a.capacidade_tanque_l)) {
      add('alta', 'LITROS_ACIMA_DO_TANQUE', `${a.codigo}: ${br(a.litros, 0)} L em ${tempo.br(a.data_hora)}`,
        `Mais do que cabe no tanque (${br(a.capacidade_tanque_l, 0)} L). Justificativa: ${a.justificativa || '—'}.`, link);
    } else {
      add('media', 'ACEITO_COM_JUSTIFICATIVA', `${a.codigo}: abastecimento aceito com justificativa em ${tempo.br(a.data_hora)}`,
        `${br(a.litros, 0)} L. Justificativa: ${a.justificativa}.`, link);
    }
  }

  // ---- régua dos reservatórios
  const res = await db('reservatorios').where({ obra_id: obraId, ativo: true }).orderBy('codigo');
  const limite = `${tempo.somarDias(tempo.hoje(), -DIAS_SEM_REGUA)} 00:00:00`;
  for (const r of res) {
    const ult = await db('medicoes').where({ reservatorio_id: r.id, desfeita: false }).whereNot('tipo', 'INICIAL')
      .orderBy([{ column: 'data_hora', order: 'desc' }, { column: 'id', order: 'desc' }]).first('data_hora', 'situacao', 'diferenca_l');
    if (ult && ult.situacao === 'ALERTA') {
      add('alta', 'REGUA_DIVERGENTE', `${r.codigo}: régua diferente do saldo`,
        `Última medição (${tempo.br(ult.data_hora)}) mostrou diferença de ${br(ult.diferenca_l, 0)} L. Investigue antes de lançar correção.`, '/medicoes');
    }
    if (!ult || ult.data_hora < limite) {
      add('media', 'REGUA_ATRASADA', `${r.codigo}: régua sem medir há mais de ${DIAS_SEM_REGUA} dias`,
        ult ? `Última medição em ${tempo.br(ult.data_hora)}. Sem régua, uma falta de diesel não aparece.` : 'Nenhuma medição de rotina ainda. Sem régua, uma falta de diesel não aparece.', '/medicoes');
    }
  }

  const ordem = { alta: 0, media: 1, info: 2 };
  return alertas.sort((a, b) => ordem[a.gravidade] - ordem[b.gravidade]).map((a) => ({ ...a, mensagem: a.mensagem.replace(/\s+/g, ' ') }));
}

module.exports = { avisosEquipamento, daObra };
