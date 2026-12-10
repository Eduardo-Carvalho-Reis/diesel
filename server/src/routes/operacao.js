/**
 * Rotas de operação de uma obra: saldos, extrato, lançamentos, medições, notas fiscais e fechamento.
 */
const express = require('express');
const db = require('../db');
const { erro } = require('../errors');
const { validar, z, id, dataHora, data, litros, texto, uuid } = require('../middleware/validar');
const { exigirPerfil, checarPerfil } = require('../middleware/auth');
const { transacao } = require('../services/transacao');
const razao = require('../services/razao');
const servMov = require('../services/movimentos');
const servMed = require('../services/medicoes');
const fechamento = require('../services/fechamento');
const auditoria = require('../services/auditoria');
const servAnexos = require('../services/anexos');

const router = express.Router();
const G = 'GESTOR'; const A = 'ALMOXARIFE'; const O = 'OPERADOR';
const fotos = z.array(id).max(5).optional();
const comum = { observacao: texto(500).optional(), client_uuid: uuid.optional(), origem_registro: z.enum(['WEB', 'APP']).optional(), anexos: fotos };
// Medição: o volume (L) pode ser digitado ou calculado pela altura da régua, se o reservatório tiver formato cadastrado
const volumeOuRegua = (d) => d.volume_medido_l !== undefined || d.regua_cm !== undefined;
const MSG_VOLUME = 'Informe o volume medido (L) ou a altura na régua (cm)';
const reguaCm = z.number().min(0).max(1000).multipleOf(0.1, 'Régua com no máximo 1 casa decimal').optional();
const regua = z.object({ data_hora: dataHora, volume_medido_l: z.number().min(0).multipleOf(0.01).optional(), regua_cm: reguaCm }).refine(volumeOuRegua, MSG_VOLUME);

// ------------------------------------------------------------------ saldos e extrato
router.get('/obras/:obraId/saldos', exigirPerfil(G, A, O), async (req, res) => {
  const saldos = await db('v_saldo_reservatorio as s').join('reservatorios as r', 'r.id', 's.reservatorio_id')
    .where({ 's.obra_id': req.obraId, 'r.ativo': true }).orderBy(['s.tipo', 's.codigo'])
    .select('s.reservatorio_id', 's.tipo', 's.codigo', 'r.descricao', 's.capacidade_l', 's.saldo_l', 's.espaco_livre_l', 's.ocupacao');
  res.json(saldos);
});

router.get('/obras/:obraId/reservatorios/:resId/extrato', exigirPerfil(G, A),
  validar(z.object({ de: data.optional(), ate: data.optional() }), 'query'), async (req, res) => {
    const r = await db('reservatorios').where({ id: req.params.resId, obra_id: req.obraId }).first();
    if (!r) throw erro.naoEncontrado('Reservatório não encontrado.');
    const linhas = await db('v_extrato_reservatorio').where({ reservatorio_id: r.id })
      .modify((q) => {
        if (req.filtros.de) q.where('data_hora', '>=', `${req.filtros.de} 00:00:00`);
        if (req.filtros.ate) q.where('data_hora', '<=', `${req.filtros.ate} 23:59:59`);
      })
      .orderBy([{ column: 'data_hora' }, { column: 'movimento_id' }]);
    res.json({ reservatorio: r.codigo, capacidade_l: r.capacidade_l, linhas });
  });

// ------------------------------------------------------------------ lançamentos (lista)
router.get('/obras/:obraId/movimentos', exigirPerfil(G, A, O), validar(z.object({
  de: data.optional(), ate: data.optional(), tipo: z.string().optional(), status: z.enum(['PENDENTE', 'EFETIVADO', 'REJEITADO']).optional(),
  reservatorio_id: id.optional(), equipamento_id: id.optional(),
  pagina: z.coerce.number().int().min(1).default(1), por_pagina: z.coerce.number().int().min(1).max(500).default(100),
}), 'query'), async (req, res) => {
  const f = req.filtros;
  const q = db('movimentos as m')
    .leftJoin('reservatorios as ro', 'ro.id', 'm.reservatorio_origem_id')
    .leftJoin('reservatorios as rd', 'rd.id', 'm.reservatorio_destino_id')
    .leftJoin('equipamentos as e', 'e.id', 'm.equipamento_id')
    .leftJoin('fornecedores as fo', 'fo.id', 'm.fornecedor_id')
    .leftJoin('motivos_correcao as mc', 'mc.id', 'm.motivo_correcao_id')
    .leftJoin('usuarios as u', 'u.id', 'm.criado_por_id')
    .where('m.obra_id', req.obraId)
    .modify((x) => {
      if (f.de) x.where('m.data_hora', '>=', `${f.de} 00:00:00`);
      if (f.ate) x.where('m.data_hora', '<=', `${f.ate} 23:59:59`);
      if (f.tipo) x.whereIn('m.tipo', f.tipo.split(','));
      if (f.status) x.where('m.status', f.status);
      if (f.equipamento_id) x.where('m.equipamento_id', f.equipamento_id);
      if (f.reservatorio_id) x.where((w) => w.where('m.reservatorio_origem_id', f.reservatorio_id).orWhere('m.reservatorio_destino_id', f.reservatorio_id));
      if (req.perfil === O) x.where('m.criado_por_id', req.usuario.id); // operador vê os próprios lançamentos
    });
  const total = Number((await q.clone().count({ n: '*' }).first()).n);
  const itens = await q.orderBy([{ column: 'm.data_hora', order: 'desc' }, { column: 'm.id', order: 'desc' }])
    .limit(f.por_pagina).offset((f.pagina - 1) * f.por_pagina)
    .select('m.*', 'ro.codigo as origem', 'rd.codigo as destino', 'e.codigo as equipamento', 'e.descricao as equipamento_descricao',
      'fo.nome as fornecedor', 'mc.descricao as motivo', 'u.nome as criado_por',
      db.raw('(SELECT s.id FROM movimentos s WHERE s.estorno_de = m.id) as estornado_por_id'));
  if (f.reservatorio_id && itens.length) {
    const saldos = await db('v_extrato_reservatorio').where({ reservatorio_id: f.reservatorio_id })
      .whereIn('movimento_id', itens.map((i) => i.id)).select('movimento_id', 'saldo_apos_l');
    const porMov = new Map(saldos.map((s) => [s.movimento_id, s.saldo_apos_l]));
    itens.forEach((i) => { i.saldo_apos_l = porMov.has(i.id) ? porMov.get(i.id) : null; });
  }
  res.json({ total, pagina: f.pagina, por_pagina: f.por_pagina, itens });
});

// ------------------------------------------------------------------ lançamentos (criação)
router.post('/obras/:obraId/saldo-inicial', exigirPerfil(G), validar(z.object({
  reservatorio_id: id, data_hora: dataHora, volume_medido_l: z.number().min(0).multipleOf(0.01).optional(),
  regua_cm: reguaCm, observacao: texto(500).optional(),
}).refine(volumeOuRegua, MSG_VOLUME)), async (req, res) => res.status(201).json(await servMov.saldoInicial(req, req.obraId, req.dados)));

const nfNova = z.object({
  numero: texto(20).min(1), serie: texto(5).default('1'), data_emissao: data,
  litros_nf: litros, valor_total: z.number().min(0).multipleOf(0.01), chave_acesso: z.string().regex(/^\d{44}$/, 'Chave de acesso tem 44 dígitos').optional(),
});
router.post('/obras/:obraId/movimentos/entrada', exigirPerfil(G, A), validar(z.object({
  reservatorio_id: id, data_hora: dataHora, litros, fornecedor_id: id,
  nota_fiscal_id: id.optional(), nota_fiscal: nfNova.optional(),
  regua_antes: regua.optional(), regua_depois: regua.optional(),
  placa_caminhao: texto(10).optional(), motorista: texto(120).optional(), ...comum,
}).refine((d) => !(d.nota_fiscal_id && d.nota_fiscal), 'Informe nota_fiscal_id OU nota_fiscal, não os dois')
  .refine((d) => !!d.regua_antes === !!d.regua_depois, 'Informe as réguas antes e depois juntas')),
async (req, res) => res.status(201).json(await servMov.entrada(req, req.obraId, req.dados)));

const esqTransferencia = z.object({ origem_id: id, destino_id: id, data_hora: dataHora, litros, ...comum });
router.post('/obras/:obraId/movimentos/transferencia', exigirPerfil(G, A, O), validar(esqTransferencia), async (req, res) => res.status(201).json(await servMov.transferencia(req, req.obraId, req.dados)));

const esqAbastecimento = z.object({
  origem_id: id, equipamento_id: id, data_hora: dataHora, litros,
  // Obrigatória para equipamento com horímetro/odômetro (conferido no serviço); ignorada se for sem medidor
  leitura_medidor: z.number().min(0).max(99999999).multipleOf(0.1, 'Leitura com no máximo 1 casa decimal').nullable().optional(),
  operador_id: id.optional(), centro_custo_id: id.optional(), justificativa: texto(500).min(5).optional(), ...comum,
});
router.post('/obras/:obraId/movimentos/abastecimento', exigirPerfil(G, A, O), validar(esqAbastecimento), async (req, res) => res.status(201).json(await servMov.abastecimento(req, req.obraId, req.dados)));

router.post('/obras/:obraId/movimentos/correcao', exigirPerfil(G, A), validar(z.object({
  reservatorio_id: id, data_hora: dataHora,
  litros_ajuste: z.number().multipleOf(0.01, 'Use no máximo 2 casas decimais').refine((v) => v !== 0, 'O ajuste não pode ser zero').refine((v) => Math.abs(v) <= 1000000, 'Ajuste muito grande'),
  motivo_correcao_id: id, justificativa: texto(500).min(5, 'Explique a correção (mínimo 5 caracteres)'),
  medicao_id: id.optional(), ...comum,
})), async (req, res) => res.status(201).json(await servMov.correcao(req, req.obraId, req.dados)));

// ------------------------------------------------------------------ lançamento por id
async function carregar(req) {
  const m = await db('movimentos').where({ id: req.params.id }).first();
  if (!m) throw erro.naoEncontrado('Lançamento não encontrado.');
  return m;
}

router.get('/movimentos/:id', async (req, res) => {
  const m = await carregar(req);
  checarPerfil(req.usuario, m.obra_id, [G, A, O]);
  const historico = await db('auditoria as a').leftJoin('usuarios as u', 'u.id', 'a.usuario_id')
    .where({ 'a.entidade': 'MOVIMENTO', 'a.entidade_id': String(m.id) }).orderBy('a.id')
    .select('a.acao', 'a.criado_em', 'u.nome as usuario', 'a.dados_depois');
  const estorno = await db('movimentos').where({ estorno_de: m.id }).first('id', 'data_hora', 'justificativa');
  // Nomes para exibição (a tela de detalhe não precisa buscar cada cadastro)
  const nome = async (tabela, id, col) => (id ? (await db(tabela).where({ id }).first(col))?.[col] ?? null : null);
  const nomes = {
    origem: await nome('reservatorios', m.reservatorio_origem_id, 'codigo'),
    destino: await nome('reservatorios', m.reservatorio_destino_id, 'codigo'),
    equipamento: m.equipamento_id ? await db('equipamentos').where({ id: m.equipamento_id }).first('codigo', 'descricao', 'medidor') : null,
    fornecedor: await nome('fornecedores', m.fornecedor_id, 'nome'),
    motivo: await nome('motivos_correcao', m.motivo_correcao_id, 'descricao'),
    operador: await nome('operadores', m.operador_id, 'nome'),
    centro_custo: await nome('centros_custo', m.centro_custo_id, 'descricao'),
    criado_por: await nome('usuarios', m.criado_por_id, 'nome'),
    decidido_por: await nome('usuarios', m.decidido_por_id, 'nome'),
    nota_fiscal: m.nota_fiscal_id ? await db('notas_fiscais').where({ id: m.nota_fiscal_id }).first('numero', 'serie', 'litros_nf', 'valor_total', 'preco_unitario') : null,
  };
  res.json({ movimento: m, nomes, estorno: estorno || null, historico, anexos: await servAnexos.listar(db, 'MOVIMENTO', m.id) });
});

const acesso = (req, perfis) => (obraId) => checarPerfil(req.usuario, obraId, perfis);
router.post('/movimentos/:id/estorno', validar(z.object({ justificativa: texto(500).min(5, 'Explique o motivo do estorno') })),
  async (req, res) => res.status(201).json(await servMov.estorno(req, Number(req.params.id), req.dados, acesso(req, [G, A]))));
router.post('/movimentos/:id/aprovar', validar(z.object({ observacao: texto(500).optional() })),
  async (req, res) => res.json(await servMov.aprovar(req, Number(req.params.id), req.dados, acesso(req, [G]))));
router.post('/movimentos/:id/rejeitar', validar(z.object({ observacao: texto(500).min(5, 'Explique o motivo da rejeição') })),
  async (req, res) => res.json(await servMov.rejeitar(req, Number(req.params.id), req.dados, acesso(req, [G]))));

// ------------------------------------------------------------------ medições
router.get('/obras/:obraId/medicoes', exigirPerfil(G, A, O),
  validar(z.object({ de: data.optional(), ate: data.optional(), reservatorio_id: id.optional(), situacao: z.enum(['OK', 'ALERTA', 'INICIAL']).optional() }), 'query'),
  async (req, res) => {
    const f = req.filtros;
    const itens = await db('medicoes as md').join('reservatorios as r', 'r.id', 'md.reservatorio_id')
      .where('md.obra_id', req.obraId).where('md.desfeita', false) // saldo inicial desfeito: fica só no histórico de lançamentos
      .modify((q) => {
        if (f.de) q.where('md.data_hora', '>=', `${f.de} 00:00:00`);
        if (f.ate) q.where('md.data_hora', '<=', `${f.ate} 23:59:59`);
        if (f.reservatorio_id) q.where('md.reservatorio_id', f.reservatorio_id);
        if (f.situacao) q.where('md.situacao', f.situacao);
      })
      .orderBy('md.data_hora', 'desc').limit(1000).select('md.*', 'r.codigo as reservatorio');
    res.json(itens);
  });

const esqMedicao = z.object({
  reservatorio_id: id, data_hora: dataHora, volume_medido_l: z.number().min(0).multipleOf(0.01).optional(),
  regua_cm: reguaCm, observacao: texto(500).optional(), client_uuid: uuid.optional(), anexos: fotos,
  origem_registro: z.enum(['WEB', 'APP']).optional(),
}).refine(volumeOuRegua, MSG_VOLUME);
const registrarMedicao = servMed.registrarRotina;
router.post('/obras/:obraId/medicoes', exigirPerfil(G, A, O), validar(esqMedicao), async (req, res) => {
  const r = await registrarMedicao(req, req.obraId, req.dados);
  res.status(r.repetida ? 200 : 201).json(r);
});

// ------------------------------------------------------------------ notas fiscais
router.get('/obras/:obraId/notas-fiscais', exigirPerfil(G, A), async (req, res) => {
  res.json(await db('notas_fiscais as n').join('fornecedores as f', 'f.id', 'n.fornecedor_id')
    .where('n.obra_id', req.obraId).orderBy('n.data_emissao', 'desc').limit(1000).select('n.*', 'f.nome as fornecedor'));
});
router.post('/obras/:obraId/notas-fiscais', exigirPerfil(G, A), validar(nfNova.extend({ fornecedor_id: id })), async (req, res) => {
  const nf = await transacao(async (trx) => {
    const [nfId] = await trx('notas_fiscais').insert({ ...req.dados, obra_id: req.obraId, criado_por_id: req.usuario.id });
    await auditoria.registrar(trx, req, { acao: 'CRIAR', entidade: 'NOTA_FISCAL', entidadeId: nfId, obraId: req.obraId, depois: req.dados });
    return trx('notas_fiscais').where({ id: nfId }).first();
  });
  res.status(201).json(nf);
});

// ------------------------------------------------------------------ fechamento diário
router.get('/obras/:obraId/fechamentos', exigirPerfil(G, A), validar(z.object({ de: data, ate: data }), 'query'),
  async (req, res) => res.json(await fechamento.listar(db, req.obraId, req.filtros.de, req.filtros.ate)));
router.post('/obras/:obraId/fechamentos/:data/fechar', exigirPerfil(G), async (req, res) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.data)) throw erro.validacao('Data inválida.');
  res.json(await fechamento.fechar(req, req.obraId, req.params.data));
});
router.post('/obras/:obraId/fechamentos/:data/reabrir', exigirPerfil(),
  validar(z.object({ motivo: texto(500).min(5, 'Explique o motivo da reabertura') })), async (req, res) => {
    if (!req.usuario.admin) throw erro.proibido('Apenas o administrador pode reabrir um dia fechado.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.data)) throw erro.validacao('Data inválida.');
    res.json(await fechamento.reabrir(req, req.obraId, req.params.data, req.dados.motivo));
  });

// ------------------------------------------------------------------ aprovações pendentes
router.get('/obras/:obraId/aprovacoes', exigirPerfil(G), async (req, res) => {
  res.json(await db('movimentos as m').join('reservatorios as r', 'r.id', db.raw('COALESCE(m.reservatorio_origem_id, m.reservatorio_destino_id)'))
    .join('motivos_correcao as mc', 'mc.id', 'm.motivo_correcao_id').join('usuarios as u', 'u.id', 'm.criado_por_id')
    .where({ 'm.obra_id': req.obraId, 'm.status': 'PENDENTE' }).orderBy('m.data_hora')
    .select('m.id', 'm.data_hora', 'r.codigo as reservatorio', db.raw("IF(m.reservatorio_destino_id IS NULL, -m.litros, m.litros) as litros_ajuste"),
      'mc.descricao as motivo', 'm.justificativa', 'm.criado_por_id', 'u.nome as lancado_por'));
});

module.exports = router;
module.exports.esquemas = { esqTransferencia, esqAbastecimento, esqMedicao };
module.exports.registrarMedicao = registrarMedicao;
