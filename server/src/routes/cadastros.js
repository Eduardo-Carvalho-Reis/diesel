/**
 * Cadastros: obras, reservatórios, equipamentos, fornecedores, terceiros, operadores,
 * motivos de correção, centros de custo e usuários.
 * Nada é apagado: cadastros são desativados (ativo = false).
 */
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { erro } = require('../errors');
const { validar, z, id, texto } = require('../middleware/validar');
const { exigirPerfil, exigirAdmin, checarPerfil, perfilNaObra } = require('../middleware/auth');
const { transacao } = require('../services/transacao');
const razao = require('../services/razao');
const auditoria = require('../services/auditoria');
const { cent, fmtL } = require('../utils/num');

const arqueamento = require('../utils/arqueamento');
const alertas = require('../services/alertas');
const nomesAuditoria = require('../services/nomesAuditoria');

const router = express.Router();
const ativo = z.boolean().optional();
const parcial = (schema) => schema.partial().refine((o) => Object.keys(o).length > 0, 'Informe ao menos um campo');

async function criar(req, tabela, entidade, dados, obraId = null) {
  return transacao(async (trx) => {
    const [novoId] = await trx(tabela).insert(dados);
    await auditoria.registrar(trx, req, { acao: 'CRIAR', entidade, entidadeId: novoId, obraId, depois: dados });
    return trx(tabela).where({ id: novoId }).first();
  });
}
async function alterar(req, tabela, entidade, registroId, dados, obraId = null, validacaoExtra) {
  return transacao(async (trx) => {
    const antes = await trx(tabela).where({ id: registroId }).forUpdate().first();
    if (!antes) throw erro.naoEncontrado();
    if (validacaoExtra) await validacaoExtra(trx, antes);
    await trx(tabela).where({ id: registroId }).update(dados);
    await auditoria.registrar(trx, req, { acao: 'ALTERAR', entidade, entidadeId: registroId, obraId: obraId ?? antes.obra_id ?? null, antes, depois: dados });
    return trx(tabela).where({ id: registroId }).first();
  });
}

// ------------------------------------------------------------------ cadastros de cada obra
// Equipamentos, operadores, fornecedores e terceiros pertencem a uma obra: uma obra não vê nem altera os da outra.
const porObra = {
  fornecedores: { entidade: 'FORNECEDOR', schema: z.object({ nome: texto(120).min(2), cnpj: texto(18).optional(), ativo }) },
  terceiros: { entidade: 'TERCEIRO', schema: z.object({ nome: texto(120).min(2), cnpj: texto(18).optional(), contato: texto(120).optional(), ativo }) },
  operadores: { entidade: 'OPERADOR', schema: z.object({ nome: texto(120).min(2), matricula: texto(30).optional(), terceiro_id: id.nullable().optional(), ativo }) },
};
const LER = ['GESTOR', 'ALMOXARIFE', 'OPERADOR'];
const GERIR = ['GESTOR', 'ALMOXARIFE'];

/** O terceiro citado (dono da máquina ou empregador do operador) precisa ser da mesma obra. */
async function conferirTerceiro(obraId, terceiroId) {
  if (!terceiroId) return;
  const t = await db('terceiros').where({ id: terceiroId, obra_id: obraId }).first('id');
  if (!t) throw erro.validacao('Terceiro não encontrado nesta obra.');
}
async function registroDaObra(req, tabela, nome) {
  const r = await db(tabela).where({ id: req.params.id }).first();
  if (!r) throw erro.naoEncontrado(`${nome} não encontrado.`);
  checarPerfil(req.usuario, r.obra_id, GERIR);
  return r;
}

for (const [rota, cfg] of Object.entries(porObra)) {
  router.get(`/obras/:obraId/${rota}`, exigirPerfil(...LER), async (req, res) => {
    res.json(await db(rota).where({ obra_id: req.obraId }).modify((q) => { if (req.query.todos !== '1') q.where('ativo', true); }).orderBy('nome'));
  });
  router.post(`/obras/:obraId/${rota}`, exigirPerfil(...GERIR), validar(cfg.schema), async (req, res) => {
    await conferirTerceiro(req.obraId, req.dados.terceiro_id);
    res.status(201).json(await criar(req, rota, cfg.entidade, { ...req.dados, obra_id: req.obraId }, req.obraId));
  });
  router.patch(`/${rota}/:id`, validar(parcial(cfg.schema)), async (req, res) => {
    const r = await registroDaObra(req, rota, cfg.entidade === 'OPERADOR' ? 'Operador' : cfg.entidade === 'TERCEIRO' ? 'Terceiro' : 'Fornecedor');
    await conferirTerceiro(r.obra_id, req.dados.terceiro_id);
    res.json(await alterar(req, rota, cfg.entidade, r.id, req.dados, r.obra_id));
  });
}

// Motivos de correção: lista única da empresa; só o administrador altera.
const motivoSchema = z.object({ descricao: texto(120).min(3), exige_medicao: z.boolean().optional(), ativo });
router.get('/motivos-correcao', async (req, res) => {
  res.json(await db('motivos_correcao').modify((q) => { if (req.query.todos !== '1') q.where('ativo', true); }).orderBy('id'));
});
router.post('/motivos-correcao', exigirAdmin, validar(motivoSchema),
  async (req, res) => res.status(201).json(await criar(req, 'motivos_correcao', 'MOTIVO_CORRECAO', req.dados)));
router.patch('/motivos-correcao/:id', exigirAdmin, validar(parcial(motivoSchema)),
  async (req, res) => res.json(await alterar(req, 'motivos_correcao', 'MOTIVO_CORRECAO', Number(req.params.id), req.dados)));

// ------------------------------------------------------------------ equipamentos (da obra)
const equip = z.object({
  codigo: texto(20).min(1), descricao: texto(120).min(2), categoria: texto(60).optional(), placa: texto(10).optional(),
  medidor: z.enum(['HORIMETRO', 'ODOMETRO', 'NENHUM']), consumo_padrao: z.number().positive().max(999999).nullable().optional(),
  propriedade: z.enum(['PROPRIO', 'TERCEIRO']).default('PROPRIO'), terceiro_id: id.nullable().optional(), ativo,
  medidor_quebrado: z.boolean().optional(),
  capacidade_tanque_l: z.number().positive('A capacidade do tanque precisa ser maior que zero').max(100000).nullable().optional(),
});
router.get('/obras/:obraId/equipamentos', exigirPerfil(...LER), async (req, res) => {
  res.json(await db('equipamentos').where({ obra_id: req.obraId })
    .modify((q) => { if (req.query.todos !== '1') q.where('ativo', true); }).orderBy('codigo'));
});
router.get('/equipamentos/qr/:token', async (req, res) => {
  const e = await db('equipamentos').where({ qr_token: req.params.token, ativo: true }).first();
  // Etiqueta de outra obra: responde como se não existisse
  if (!e || !perfilNaObra(req.usuario, e.obra_id)) throw erro.naoEncontrado('QR code não corresponde a nenhum equipamento ativo desta obra.');
  res.json(e);
});
/** Sem medidor não tem consumo padrão; com medidor, o padrão é obrigatório. */
function conferirMedidor(final, dados) {
  if (final.medidor === 'NENHUM') { dados.consumo_padrao = null; if (final.medidor_quebrado) dados.medidor_quebrado = false; return dados; }
  if (!(Number(final.consumo_padrao) > 0)) throw erro.validacao('Informe o consumo padrão (L/h para horímetro, km/L para odômetro).');
  return dados;
}
router.post('/obras/:obraId/equipamentos', exigirPerfil(...GERIR), validar(equip), async (req, res) => {
  conferirMedidor(req.dados, req.dados);
  const dados = { ...req.dados, obra_id: req.obraId, codigo: req.dados.codigo.toUpperCase(), qr_token: crypto.randomBytes(16).toString('hex') };
  if (dados.propriedade === 'TERCEIRO' && !dados.terceiro_id) throw erro.validacao('Equipamento de terceiro precisa do terceiro (agregado, locadora ou subempreiteiro).');
  await conferirTerceiro(req.obraId, dados.terceiro_id);
  const novo = await criar(req, 'equipamentos', 'EQUIPAMENTO', dados, req.obraId);
  res.status(201).json({ ...novo, avisos: alertas.avisosEquipamento(novo) });
});
router.patch('/equipamentos/:id', validar(parcial(equip.omit({ propriedade: true }).extend({ propriedade: z.enum(['PROPRIO', 'TERCEIRO']) }))), async (req, res) => {
  const e = await registroDaObra(req, 'equipamentos', 'Equipamento');
  await conferirTerceiro(e.obra_id, req.dados.terceiro_id);
  const dados = req.dados.codigo ? { ...req.dados, codigo: req.dados.codigo.toUpperCase() } : { ...req.dados };
  if ('medidor' in dados || 'consumo_padrao' in dados) conferirMedidor({ ...e, ...dados }, dados);
  const final = await alterar(req, 'equipamentos', 'EQUIPAMENTO', e.id, dados, e.obra_id);
  // Só avisa quando mexeu em algo do controle (não ao apenas ativar/desativar)
  const mexeu = ['medidor', 'consumo_padrao', 'capacidade_tanque_l', 'medidor_quebrado'].some((k) => k in dados);
  res.json({ ...final, avisos: mexeu ? alertas.avisosEquipamento(final, e, dados) : [] });
});

// ------------------------------------------------------------------ obras
const obraSchema = z.object({
  codigo: texto(20).min(1), nome: texto(120).min(2), cidade: texto(80).optional(), uf: z.string().length(2).optional(), ativo,
  tolerancia_medicao_l: z.number().min(0).optional(), tolerancia_medicao_pct: z.number().min(0).max(1).optional(),
  tolerancia_consumo_pct: z.number().min(0).max(5).optional(), limite_correcao_sem_aprovacao_l: z.number().min(0).optional(),
  exige_foto_abastecimento: z.boolean().optional(), exige_foto_entrada: z.boolean().optional(),
});
router.get('/obras', async (req, res) => {
  res.json(await db('obras').modify((q) => { if (!req.usuario.admin) q.whereIn('id', [...req.usuario.obras.keys()]); }).orderBy('codigo'));
});
router.get('/obras/:obraId', exigirPerfil('GESTOR', 'ALMOXARIFE', 'OPERADOR'), async (req, res) => {
  res.json(await db('obras').where({ id: req.obraId }).first());
});
router.post('/obras', exigirAdmin, validar(obraSchema), async (req, res) => res.status(201).json(await criar(req, 'obras', 'OBRA', req.dados)));
router.patch('/obras/:obraId', exigirPerfil('GESTOR'), validar(parcial(obraSchema)), async (req, res) => {
  // Gestor ajusta parâmetros; código, nome e ativação são do administrador.
  if (!req.usuario.admin && ['codigo', 'nome', 'ativo'].some((k) => k in req.dados)) throw erro.proibido('Só o administrador altera código, nome ou situação da obra.');
  res.json(await alterar(req, 'obras', 'OBRA', req.obraId, req.dados, req.obraId));
});

// ------------------------------------------------------------------ reservatórios
const medida = z.number().positive().max(100000).multipleOf(0.1, 'Medida com no máximo 1 casa decimal').nullable().optional();
const resSchema = z.object({
  tipo: z.enum(['TANQUE', 'COMBOIO']), codigo: texto(20).min(1), descricao: texto(120).optional(), capacidade_l: z.number().positive().max(10000000), ativo,
  formato: z.enum(['NENHUM', 'RETANGULAR', 'RETANGULAR_FUNDO_CURVO', 'CILINDRO_DEITADO', 'CILINDRO_EM_PE', 'TABELA']).optional(),
  comprimento_cm: medida, largura_cm: medida, altura_cm: medida, curva_cm: medida, diametro_cm: medida,
  tabela_arqueamento: z.string().max(20000).nullable().optional(),
});
/** Confere as medidas do formato (juntando com o que já está gravado, numa alteração). */
function conferirArqueamento(dados, atual = {}) {
  const r = { ...atual, ...dados };
  const problema = arqueamento.conferirFormato(r);
  if (problema) throw erro.validacao(`Formato do reservatório: ${problema}`);
}
router.get('/obras/:obraId/reservatorios', exigirPerfil('GESTOR', 'ALMOXARIFE', 'OPERADOR'), async (req, res) => {
  res.json(await db('reservatorios').where({ obra_id: req.obraId }).orderBy(['tipo', 'codigo']));
});
router.post('/obras/:obraId/reservatorios', exigirPerfil('GESTOR'), validar(resSchema),
  async (req, res) => conferirArqueamento(req.dados) || res.status(201).json(await criar(req, 'reservatorios', 'RESERVATORIO', { ...req.dados, codigo: req.dados.codigo.toUpperCase(), obra_id: req.obraId }, req.obraId)));
router.patch('/reservatorios/:id', validar(parcial(resSchema.omit({ tipo: true }))), async (req, res) => {
  const r = await db('reservatorios').where({ id: req.params.id }).first();
  if (!r) throw erro.naoEncontrado('Reservatório não encontrado.');
  checarPerfil(req.usuario, r.obra_id, ['GESTOR']);
  conferirArqueamento(req.dados, r);
  res.json(await alterar(req, 'reservatorios', 'RESERVATORIO', r.id, req.dados, r.obra_id, async (trx) => {
    if (req.dados.capacidade_l !== undefined) {
      // A nova capacidade precisa comportar o maior saldo que o reservatório já teve.
      await razao.travar(trx, r.obra_id, [r.id]);
      let s = 0; let maior = 0;
      for (const l of await razao.extrato(trx, r.id)) { s += cent(l.delta_l); maior = Math.max(maior, s); }
      if (cent(req.dados.capacidade_l) < maior) throw erro.regra('CAPACIDADE_MENOR_QUE_SALDO', `A capacidade não pode ser menor que o maior saldo já registrado (${fmtL(maior)}).`);
    }
    if (req.dados.ativo === false) {
      const sv = await trx('v_saldo_reservatorio').where({ reservatorio_id: r.id }).first();
      if (cent(sv.saldo_l) !== 0) throw erro.regra('RESERVATORIO_COM_SALDO', `Só é possível desativar o ${r.codigo} com saldo zero (saldo atual ${fmtL(cent(sv.saldo_l))}).`);
    }
  }));
});

// ------------------------------------------------------------------ centros de custo
const ccSchema = z.object({ codigo: texto(20).min(1), descricao: texto(120).min(2), ativo });
router.get('/obras/:obraId/centros-custo', exigirPerfil('GESTOR', 'ALMOXARIFE', 'OPERADOR'), async (req, res) => {
  res.json(await db('centros_custo').where({ obra_id: req.obraId }).modify((q) => { if (req.query.todos !== '1') q.where('ativo', true); }).orderBy('codigo'));
});
router.post('/obras/:obraId/centros-custo', exigirPerfil('GESTOR', 'ALMOXARIFE'), validar(ccSchema),
  async (req, res) => res.status(201).json(await criar(req, 'centros_custo', 'CENTRO_CUSTO', { ...req.dados, obra_id: req.obraId }, req.obraId)));
router.patch('/centros-custo/:id', validar(parcial(ccSchema)), async (req, res) => {
  const c = await db('centros_custo').where({ id: req.params.id }).first();
  if (!c) throw erro.naoEncontrado();
  checarPerfil(req.usuario, c.obra_id, ['GESTOR', 'ALMOXARIFE']);
  res.json(await alterar(req, 'centros_custo', 'CENTRO_CUSTO', c.id, req.dados));
});

// ------------------------------------------------------------------ usuários (admin)
const semSenha = (u) => { const { senha_hash, ...resto } = u; return resto; };
const userSchema = z.object({
  nome: texto(120).min(2), login: z.string().trim().min(3).max(40).regex(/^[a-z0-9._-]+$/, 'Use letras minúsculas, números, ponto, hífen ou sublinhado'),
  email: z.string().email().optional(), senha: z.string().min(8, 'Senha com no mínimo 8 caracteres').max(100), admin: z.boolean().optional(), ativo,
});
router.get('/usuarios', exigirAdmin, async (req, res) => {
  const us = await db('usuarios').orderBy('nome');
  const vs = await db('usuario_obras');
  res.json(us.map((u) => ({ ...semSenha(u), obras: vs.filter((v) => v.usuario_id === u.id).map((v) => ({ obra_id: v.obra_id, perfil: v.perfil })) })));
});
router.post('/usuarios', exigirAdmin, validar(userSchema), async (req, res) => {
  const { senha, ...resto } = req.dados;
  const u = await criar(req, 'usuarios', 'USUARIO', { ...resto, senha_hash: await bcrypt.hash(senha, 10) });
  res.status(201).json(semSenha(u));
});
router.patch('/usuarios/:id', exigirAdmin, validar(parcial(userSchema)), async (req, res) => {
  const { senha, ...resto } = req.dados;
  if (senha) resto.senha_hash = await bcrypt.hash(senha, 10);
  if (Number(req.params.id) === req.usuario.id && (resto.ativo === false || resto.admin === false)) {
    throw erro.regra('AUTO_BLOQUEIO', 'Você não pode desativar nem tirar o próprio acesso de administrador.');
  }
  const u = await alterar(req, 'usuarios', 'USUARIO', Number(req.params.id), resto);
  if (resto.ativo === false || senha) {
    await db('refresh_tokens').where({ usuario_id: u.id }).whereNull('revogado_em').update({ revogado_em: new Date().toISOString().slice(0, 19).replace('T', ' ') });
  }
  res.json(semSenha(u));
});
router.put('/usuarios/:id/obras', exigirAdmin,
  validar(z.array(z.object({ obra_id: id, perfil: z.enum(['GESTOR', 'ALMOXARIFE', 'OPERADOR']) }))), async (req, res) => {
    const uid = Number(req.params.id);
    await transacao(async (trx) => {
      const antes = await trx('usuario_obras').where({ usuario_id: uid });
      await trx('usuario_obras').where({ usuario_id: uid }).del();
      if (req.dados.length) await trx('usuario_obras').insert(req.dados.map((v) => ({ ...v, usuario_id: uid })));
      await auditoria.registrar(trx, req, { acao: 'ALTERAR_PERFIS', entidade: 'USUARIO', entidadeId: uid, antes, depois: req.dados });
    });
    res.json(await db('usuario_obras').where({ usuario_id: uid }));
  });

// ------------------------------------------------------------------ auditoria
router.get('/auditoria', validar(z.object({
  obra_id: id.optional(), entidade: z.string().optional(), entidade_id: z.string().optional(),
  pagina: z.coerce.number().int().min(1).default(1),
}), 'query'), async (req, res) => {
  const f = req.filtros;
  if (!req.usuario.admin) {
    if (!f.obra_id) throw erro.validacao('Informe obra_id.');
    checarPerfil(req.usuario, f.obra_id, ['GESTOR']);
  }
  const itens = await db('auditoria as a').leftJoin('usuarios as u', 'u.id', 'a.usuario_id')
    .modify((q) => {
      if (f.obra_id) q.where('a.obra_id', f.obra_id);
      if (f.entidade) q.where('a.entidade', f.entidade);
      if (f.entidade_id) q.where('a.entidade_id', f.entidade_id);
    })
    .orderBy('a.id', 'desc').limit(200).offset((f.pagina - 1) * 200)
    .select('a.*', 'u.nome as usuario');
  res.json(await nomesAuditoria.nomear(itens));
});

module.exports = router;
