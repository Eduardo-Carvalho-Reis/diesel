/**
 * Celular do comboio: dados para trabalhar offline e sincronização em lote.
 *
 * POST /obras/:obraId/sync  { itens: [{ tipo: 'ABASTECIMENTO'|'TRANSFERENCIA'|'MEDICAO', dados: {..., client_uuid} }] }
 * Cada item roda na sua própria transação, em ordem de data e hora, com as mesmas regras da web.
 * Reenviar o mesmo item não duplica (client_uuid). Um item recusado não impede os outros.
 */
const express = require('express');
const db = require('../db');
const config = require('../config');
const { traduzir, erro } = require('../errors');
const { validar, z, uuid } = require('../middleware/validar');
const { exigirPerfil } = require('../middleware/auth');
const tempo = require('../utils/tempo');
const servMov = require('../services/movimentos');
const operacao = require('./operacao');

const router = express.Router();
const { esqTransferencia, esqAbastecimento, esqMedicao } = operacao.esquemas;

const TIPOS = {
  ABASTECIMENTO: { esquema: esqAbastecimento, executar: (req, obraId, d) => servMov.abastecimento(req, obraId, d) },
  TRANSFERENCIA: { esquema: esqTransferencia, executar: (req, obraId, d) => servMov.transferencia(req, obraId, d) },
  MEDICAO: { esquema: esqMedicao, executar: (req, obraId, d) => operacao.registrarMedicao(req, obraId, d) },
};

router.post('/obras/:obraId/sync', exigirPerfil('GESTOR', 'ALMOXARIFE', 'OPERADOR'), validar(z.object({
  itens: z.array(z.object({ tipo: z.enum(Object.keys(TIPOS)), dados: z.looseObject({ client_uuid: uuid }) }))
    .min(1).max(config.itensMaxSync, `No máximo ${config.itensMaxSync} itens por envio`),
})), async (req, res) => {
  // Ordem cronológica: um abastecimento das 10h só cabe depois da transferência das 8h.
  const fila = req.dados.itens.map((item, ordem) => ({ ...item, ordem }))
    .sort((a, b) => String(a.dados.data_hora || '').localeCompare(String(b.dados.data_hora || '')) || a.ordem - b.ordem);

  const resultados = [];
  for (const item of fila) {
    const cfg = TIPOS[item.tipo];
    const base = { client_uuid: item.dados.client_uuid, tipo: item.tipo };
    const v = cfg.esquema.safeParse({ ...item.dados, origem_registro: 'APP' });
    if (!v.success) {
      resultados.push({ ...base, situacao: 'RECUSADO', erro: { codigo: 'VALIDACAO', mensagem: 'Dados inválidos.', detalhes: v.error.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message })) } });
      continue;
    }
    try {
      const r = await cfg.executar(req, req.obraId, v.data);
      const repetido = !!(r.repetido || r.repetida);
      resultados.push({
        ...base, situacao: repetido ? 'JA_RECEBIDO' : 'ACEITO',
        id: r.movimento ? r.movimento.id : r.medicao.id, status: r.movimento ? r.movimento.status : undefined,
        alertas: r.alertas || [], consumo: r.consumo, medicao: r.medicao ? { situacao: r.medicao.situacao, diferenca_l: r.medicao.diferenca_l } : undefined,
      });
    } catch (e) {
      const t = traduzir(e);
      if (t.status >= 500) resultados.push({ ...base, situacao: 'FALHOU', erro: t.erro }); // tentar de novo mais tarde
      else resultados.push({ ...base, situacao: 'RECUSADO', erro: t.erro });
    }
  }
  // Devolve na ordem enviada
  const porUuid = new Map(resultados.map((r) => [r.client_uuid, r]));
  res.json({ servidor_agora: tempo.agora(), resultados: req.dados.itens.map((i) => porUuid.get(i.dados.client_uuid)) });
});

/** Tudo que o celular precisa para lançar sem internet. */
router.get('/obras/:obraId/app-dados', exigirPerfil('GESTOR', 'ALMOXARIFE', 'OPERADOR'), async (req, res) => {
  const obra = await db('obras').where({ id: req.obraId }).first();
  if (!obra.ativo) throw erro.regra('OBRA_INATIVA', 'Esta obra está desativada.');
  const reservatorios = await db('v_saldo_reservatorio as s').join('reservatorios as r', 'r.id', 's.reservatorio_id')
    .where({ 's.obra_id': req.obraId, 'r.ativo': true }).orderBy(['s.tipo', 's.codigo'])
    .select('s.reservatorio_id as id', 's.tipo', 's.codigo', 'r.descricao', 's.capacidade_l', 's.saldo_l', 's.espaco_livre_l',
      'r.formato', 'r.comprimento_cm', 'r.largura_cm', 'r.altura_cm', 'r.curva_cm', 'r.diametro_cm', 'r.tabela_arqueamento',
      db.raw('(SELECT MIN(m.data_hora) FROM movimentos m WHERE m.tipo = \'SALDO_INICIAL\' AND m.reservatorio_destino_id = r.id AND NOT EXISTS (SELECT 1 FROM movimentos s WHERE s.estorno_de = m.id)) as saldo_inicial_em'));
  // Última leitura de cada equipamento (abastecimento efetivado e não estornado)
  const ultimas = await db.raw(`
    SELECT m.equipamento_id, m.leitura_medidor, m.data_hora FROM movimentos m
    WHERE m.tipo = 'ABASTECIMENTO' AND m.status = 'EFETIVADO'
      AND NOT EXISTS (SELECT 1 FROM movimentos e WHERE e.estorno_de = m.id)
      AND m.data_hora = (SELECT MAX(m2.data_hora) FROM movimentos m2 WHERE m2.equipamento_id = m.equipamento_id
        AND m2.tipo = 'ABASTECIMENTO' AND m2.status = 'EFETIVADO' AND NOT EXISTS (SELECT 1 FROM movimentos e2 WHERE e2.estorno_de = m2.id))`);
  const porEq = new Map(ultimas[0].map((u) => [u.equipamento_id, u]));
  const equipamentos = (await db('equipamentos').where({ ativo: true, obra_id: req.obraId }).orderBy('codigo')
    .select('id', 'codigo', 'descricao', 'placa', 'medidor', 'medidor_quebrado', 'consumo_padrao', 'capacidade_tanque_l', 'qr_token'))
    .map((e) => ({ ...e, ultima_leitura: porEq.get(e.id)?.leitura_medidor ?? null, ultima_leitura_em: porEq.get(e.id)?.data_hora ?? null }));
  res.json({
    servidor_agora: tempo.agora(),
    obra: {
      id: obra.id, codigo: obra.codigo, nome: obra.nome, exige_foto_abastecimento: !!obra.exige_foto_abastecimento,
      exige_foto_entrada: !!obra.exige_foto_entrada, tolerancia_consumo_pct: obra.tolerancia_consumo_pct,
    },
    perfil: req.perfil,
    reservatorios,
    equipamentos,
    operadores: await db('operadores').where({ ativo: true, obra_id: req.obraId }).orderBy('nome').select('id', 'nome', 'matricula'),
    centros_custo: await db('centros_custo').where({ obra_id: req.obraId, ativo: true }).orderBy('codigo').select('id', 'codigo', 'descricao'),
  });
});

module.exports = router;
