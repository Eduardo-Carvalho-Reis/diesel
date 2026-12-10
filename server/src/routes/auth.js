const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const config = require('../config');
const { erro } = require('../errors');
const { validar, z } = require('../middleware/validar');
const { autenticar } = require('../middleware/auth');
const auditoria = require('../services/auditoria');
const tempo = require('../utils/tempo');

const router = express.Router();
const HASH_FICTICIO = bcrypt.hashSync('senha-ficticia-para-tempo-constante', 10);
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');

const limiteLogin = rateLimit({
  windowMs: 60 * 1000,
  limit: config.ambiente === 'test' ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { erro: { codigo: 'MUITAS_TENTATIVAS', mensagem: 'Muitas tentativas de login. Aguarde 1 minuto.' } },
});

async function emitirSessao(trx, usuario, dispositivo) {
  const acesso = jwt.sign({ sub: usuario.id }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.acessoValidadeSeg });
  const refresh = crypto.randomBytes(48).toString('base64url');
  const expira = new Date(Date.now() + config.refreshValidadeDias * 86400000);
  await trx('refresh_tokens').insert({
    usuario_id: usuario.id, token_hash: hash(refresh), dispositivo: dispositivo || null,
    expira_em: expira.toISOString().slice(0, 19).replace('T', ' '),
  });
  return { token_acesso: acesso, expira_em_seg: config.acessoValidadeSeg, refresh_token: refresh };
}

router.post('/login', limiteLogin,
  validar(z.object({ login: z.string().min(1), senha: z.string().min(1), dispositivo: z.string().max(160).optional() })),
  async (req, res) => {
    const { login, senha, dispositivo } = req.dados;
    const u = await db('usuarios').where({ login }).first();
    // Compara mesmo quando o usuário não existe, para não revelar quais logins existem pelo tempo de resposta.
    const ok = await bcrypt.compare(senha, u ? u.senha_hash : HASH_FICTICIO);
    if (!u || !ok || !u.ativo) throw erro.naoAutenticado('Login ou senha incorretos.');
    const sessao = await db.transaction(async (trx) => {
      await trx('usuarios').where({ id: u.id }).update({ ultimo_login_em: tempo.agora() });
      await auditoria.registrar(trx, { ip: req.ip, headers: req.headers, usuario: u }, { acao: 'LOGIN', entidade: 'USUARIO', entidadeId: u.id });
      return emitirSessao(trx, u, dispositivo);
    });
    res.json(sessao);
  });

router.post('/refresh', validar(z.object({ refresh_token: z.string().min(20) })), async (req, res) => {
  const sessao = await db.transaction(async (trx) => {
    const t = await trx('refresh_tokens').where({ token_hash: hash(req.dados.refresh_token) }).forUpdate().first();
    if (!t || t.revogado_em || t.expira_em < new Date().toISOString().slice(0, 19).replace('T', ' ')) {
      throw erro.naoAutenticado('Sessão expirada. Faça login novamente.');
    }
    const u = await trx('usuarios').where({ id: t.usuario_id, ativo: true }).first();
    if (!u) throw erro.naoAutenticado('Usuário inativo.');
    // Rotação: o refresh usado é revogado e um novo é emitido.
    await trx('refresh_tokens').where({ id: t.id }).update({ revogado_em: new Date().toISOString().slice(0, 19).replace('T', ' ') });
    return emitirSessao(trx, u, t.dispositivo);
  });
  res.json(sessao);
});

router.post('/logout', validar(z.object({ refresh_token: z.string().min(20) })), async (req, res) => {
  await db('refresh_tokens').where({ token_hash: hash(req.dados.refresh_token) }).whereNull('revogado_em')
    .update({ revogado_em: new Date().toISOString().slice(0, 19).replace('T', ' ') });
  res.status(204).end();
});

router.get('/me', autenticar, async (req, res) => {
  const obras = await db('obras').where('ativo', true)
    .modify((q) => { if (!req.usuario.admin) q.whereIn('id', [...req.usuario.obras.keys()]); })
    .select('id', 'codigo', 'nome');
  res.json({
    id: req.usuario.id, nome: req.usuario.nome, login: req.usuario.login, admin: req.usuario.admin,
    obras: obras.map((o) => ({ ...o, perfil: req.usuario.admin ? 'ADMIN' : req.usuario.obras.get(o.id) })),
  });
});

module.exports = router;
