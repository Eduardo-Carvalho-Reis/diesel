/**
 * Fotos: envio (corpo = bytes da imagem), download e vínculo posterior a um lançamento ou medição.
 */
const fs = require('fs');
const express = require('express');
const db = require('../db');
const config = require('../config');
const { erro } = require('../errors');
const { validar, z, id, uuid } = require('../middleware/validar');
const { exigirPerfil, checarPerfil } = require('../middleware/auth');
const { transacao } = require('../services/transacao');
const anexos = require('../services/anexos');

const router = express.Router();
const G = 'GESTOR'; const A = 'ALMOXARIFE'; const O = 'OPERADOR';
const corpoImagem = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: config.fotoMaxBytes });

// POST /obras/:obraId/anexos?categoria=HORIMETRO&client_uuid=...   (Content-Type: image/jpeg)
router.post('/obras/:obraId/anexos', exigirPerfil(G, A, O), corpoImagem,
  validar(z.object({ categoria: z.enum(anexos.CATEGORIAS), client_uuid: uuid.optional(), nome: z.string().max(200).optional() }), 'query'),
  async (req, res) => {
    const r = await anexos.salvar(req, req.obraId, req.body, req.filtros);
    res.status(r.repetido ? 200 : 201).json(r);
  });

router.get('/anexos/:id', async (req, res) => {
  const a = await db('anexos').where({ id: req.params.id }).first();
  if (!a) throw erro.naoEncontrado('Foto não encontrada.');
  checarPerfil(req.usuario, a.obra_id, [G, A, O]);
  if (!a.entidade && a.criado_por_id !== req.usuario.id) throw erro.naoEncontrado('Foto não encontrada.');
  const arquivo = anexos.caminhoAbsoluto(a);
  if (!fs.existsSync(arquivo)) throw erro.naoEncontrado('Arquivo da foto não encontrado no servidor.');
  res.set({ 'Content-Type': a.mime, 'Cache-Control': 'private, max-age=86400, immutable', 'Content-Disposition': 'inline' });
  res.sendFile(arquivo);
});

// Vincular depois (ex.: foto da NF anexada pelo almoxarifado após lançar)
const corpoVinculo = validar(z.object({ anexos: z.array(id).min(1).max(5) }));
router.post('/movimentos/:id/anexos', corpoVinculo, async (req, res) => {
  const m = await db('movimentos').where({ id: req.params.id }).first();
  if (!m) throw erro.naoEncontrado('Lançamento não encontrado.');
  const perfil = checarPerfil(req.usuario, m.obra_id, [G, A, O]);
  if (perfil === O && m.criado_por_id !== req.usuario.id) throw erro.proibido('Você só pode anexar fotos aos seus lançamentos.');
  const lista = await transacao((trx) => anexos.vincular(trx, req, m.obra_id, req.dados.anexos, 'MOVIMENTO', m.id));
  res.json(lista.map(anexos.publico));
});
router.post('/medicoes/:id/anexos', corpoVinculo, async (req, res) => {
  const md = await db('medicoes').where({ id: req.params.id }).first();
  if (!md) throw erro.naoEncontrado('Medição não encontrada.');
  const perfil = checarPerfil(req.usuario, md.obra_id, [G, A, O]);
  if (perfil === O && md.criado_por_id !== req.usuario.id) throw erro.proibido('Você só pode anexar fotos às suas medições.');
  const lista = await transacao((trx) => anexos.vincular(trx, req, md.obra_id, req.dados.anexos, 'MEDICAO', md.id));
  res.json(lista.map(anexos.publico));
});

module.exports = router;
