const jwt = require('jsonwebtoken');
const db = require('../db');
const { jwtSecret } = require('../config');
const { erro } = require('../errors');

/** Lê o token, confere se o usuário está ativo e carrega os perfis por obra. */
async function autenticar(req, res, next) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) throw erro.naoAutenticado();
  let payload;
  try {
    payload = jwt.verify(m[1], jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw erro.naoAutenticado('Sessão expirada ou inválida. Faça login novamente.');
  }
  const usuario = await db('usuarios').where({ id: payload.sub, ativo: true }).first('id', 'nome', 'login', 'admin');
  if (!usuario) throw erro.naoAutenticado('Usuário inativo ou inexistente.');
  const vinculos = await db('usuario_obras').where({ usuario_id: usuario.id });
  req.usuario = { ...usuario, admin: !!usuario.admin, obras: new Map(vinculos.map((v) => [v.obra_id, v.perfil])) };
  next();
}

/** Perfil do usuário na obra: 'ADMIN', 'GESTOR', 'ALMOXARIFE', 'OPERADOR' ou undefined. */
const perfilNaObra = (usuario, obraId) => (usuario.admin ? 'ADMIN' : usuario.obras.get(Number(obraId)));

/** Garante acesso à obra com um dos perfis (ADMIN sempre passa). */
function checarPerfil(usuario, obraId, perfis) {
  const p = perfilNaObra(usuario, obraId);
  if (!p) throw erro.proibido('Você não tem acesso a esta obra.');
  if (p !== 'ADMIN' && !perfis.includes(p)) throw erro.proibido();
  return p;
}

/** Middleware para rotas com :obraId */
const exigirPerfil = (...perfis) => (req, res, next) => {
  req.obraId = Number(req.params.obraId);
  if (!Number.isInteger(req.obraId) || req.obraId <= 0) throw erro.validacao('Obra inválida.');
  req.perfil = checarPerfil(req.usuario, req.obraId, perfis);
  next();
};

const exigirAdmin = (req, res, next) => {
  if (!req.usuario.admin) throw erro.proibido('Apenas o administrador pode fazer isto.');
  next();
};

module.exports = { autenticar, perfilNaObra, checarPerfil, exigirPerfil, exigirAdmin };
