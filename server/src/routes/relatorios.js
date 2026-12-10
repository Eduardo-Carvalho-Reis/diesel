/**
 * Painel e relatórios (gestor e almoxarife). Qualquer relatório sai em Excel com ?formato=xlsx;
 * o PDF é a própria tela impressa (botão "Imprimir / PDF").
 */
const express = require('express');
const db = require('../db');
const { validar, z, data } = require('../middleware/validar');
const { exigirPerfil } = require('../middleware/auth');
const { painel, relatorios } = require('../services/relatorios');
const { gerarXlsx } = require('../utils/xlsx');

const router = express.Router();
const G = 'GESTOR'; const A = 'ALMOXARIFE';

const filtros = z.object({
  de: data.optional(), ate: data.optional(),
  agrupar: z.enum(['centro', 'equipamento']).optional(),
  formato: z.enum(['json', 'xlsx']).default('json'),
}).refine((f) => !f.de || !f.ate || f.de <= f.ate, { message: 'A data inicial precisa ser antes da final.', path: ['de'] })
  .refine((f) => !f.de || !f.ate || (new Date(f.ate) - new Date(f.de)) / 86400000 <= 400, { message: 'Período máximo de 400 dias.', path: ['ate'] });

router.get('/obras/:obraId/painel', exigirPerfil(G, A), validar(filtros, 'query'), async (req, res) => {
  res.json(await painel(req.obraId, req.filtros));
});

router.get('/obras/:obraId/relatorios/:tipo', exigirPerfil(G, A), validar(filtros, 'query'), async (req, res, next) => {
  const gerar = relatorios[req.params.tipo];
  if (!Object.hasOwn(relatorios, req.params.tipo)) return next();
  const rel = await gerar(req.obraId, req.filtros);
  if (req.filtros.formato !== 'xlsx') return res.json(rel);

  const obra = await db('obras').where({ id: req.obraId }).first('codigo');
  const folhas = [{ nome: 'Relatório', titulo: rel.titulo, subtitulo: rel.subtitulo, resumo: rel.resumo, colunas: rel.colunas, linhas: rel.linhas, total: rel.total }];
  if (rel.detalhe && rel.detalhe.linhas.length) folhas.push({ nome: 'Detalhe', titulo: rel.detalhe.titulo, subtitulo: rel.subtitulo, colunas: rel.detalhe.colunas, linhas: rel.detalhe.linhas });
  const nome = `${req.params.tipo}_${obra.codigo}_${rel.periodo.de}_a_${rel.periodo.ate}.xlsx`.replace(/[^\w.-]/g, '_');
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${nome}"`,
    'Cache-Control': 'no-store',
  }).send(gerarXlsx(folhas));
});

module.exports = router;
