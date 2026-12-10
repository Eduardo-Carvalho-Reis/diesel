const { z } = require('zod');
const { erro } = require('../errors');
const tempo = require('../utils/tempo');

/** Valida req[origem] com um schema Zod e guarda o resultado em req.dados (ou req.filtros para query). */
const validar = (schema, origem = 'body') => (req, res, next) => {
  const r = schema.safeParse(req[origem] ?? {});
  if (!r.success) {
    const detalhes = r.error.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message }));
    throw erro.validacao('Dados inválidos. Confira os campos destacados.', detalhes);
  }
  if (origem === 'query') req.filtros = r.data;
  else req.dados = r.data;
  next();
};

// Tipos reutilizáveis
const id = z.coerce.number().int().positive();
const dataHora = z.string().transform((s, ctx) => {
  const v = tempo.normalizar(s);
  if (!v) { ctx.addIssue({ code: 'custom', message: 'Use data e hora no formato AAAA-MM-DD HH:MM' }); return z.NEVER; }
  return v;
});
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a data no formato AAAA-MM-DD');
const litros = z.number().positive('Litros deve ser maior que zero').max(1000000).multipleOf(0.01, 'Use no máximo 2 casas decimais');
const texto = (max) => z.string().trim().max(max);
const uuid = z.string().uuid('client_uuid deve ser um UUID');

module.exports = { validar, z, id, dataHora, data, litros, texto, uuid };
