/**
 * Trilha de auditoria. Grava dentro da mesma transação da operação:
 * se a operação falhar, o registro de auditoria também é desfeito.
 */
async function registrar(trx, req, { acao, entidade, entidadeId, obraId = null, antes = null, depois = null }) {
  await trx('auditoria').insert({
    usuario_id: req.usuario ? req.usuario.id : null,
    obra_id: obraId,
    acao,
    entidade,
    entidade_id: entidadeId === undefined || entidadeId === null ? null : String(entidadeId),
    dados_antes: antes ? JSON.stringify(antes) : null,
    dados_depois: depois ? JSON.stringify(depois) : null,
    ip: (req.ip || '').slice(0, 45),
    user_agent: String(req.headers['user-agent'] || '').slice(0, 255),
  });
}

module.exports = { registrar };
