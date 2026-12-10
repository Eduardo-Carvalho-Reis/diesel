/**
 * Importação da planilha antiga (uma por obra). Só o gestor da obra (ou o administrador).
 *   POST /obras/:obraId/importacao/analisar   corpo = o arquivo .xlsx  → conferência (nada é gravado)
 *   POST /obras/:obraId/importacao/confirmar  { token, valores_nf }     → grava tudo ou nada
 */
const express = require('express');
const { validar, z } = require('../middleware/validar');
const { exigirPerfil } = require('../middleware/auth');
const { erro } = require('../errors');
const servImp = require('../services/importacao');

const router = express.Router();
const corpoPlanilha = express.raw({
  type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'],
  limit: '25mb',
});

router.post('/obras/:obraId/importacao/analisar', exigirPerfil('GESTOR'), corpoPlanilha, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw erro.validacao('Envie o arquivo da planilha (.xlsx).');
  res.json(await servImp.analisar(req, req.obraId, req.body));
});

router.post('/obras/:obraId/importacao/confirmar', exigirPerfil('GESTOR'), validar(z.object({
  token: z.string().regex(/^[0-9a-f]{32}$/),
  valores_nf: z.record(z.string().max(200), z.number().min(0).max(100000000)).default({}),
})), async (req, res) => {
  res.json(await servImp.confirmar(req, req.obraId, req.dados.token, req.dados.valores_nf));
});

module.exports = router;
