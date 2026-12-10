/**
 * Erros da aplicação e tradução dos erros do banco para respostas HTTP.
 * Corpo de erro: { erro: { codigo, mensagem, detalhes? } }
 */
class ErroApp extends Error {
  constructor(status, codigo, mensagem, detalhes) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
    this.detalhes = detalhes;
  }
}

const erro = {
  validacao: (mensagem, detalhes) => new ErroApp(400, 'VALIDACAO', mensagem, detalhes),
  naoAutenticado: (mensagem = 'Faça login para continuar.') => new ErroApp(401, 'NAO_AUTENTICADO', mensagem),
  proibido: (mensagem = 'Seu perfil não permite esta ação.') => new ErroApp(403, 'PROIBIDO', mensagem),
  naoEncontrado: (mensagem = 'Registro não encontrado.') => new ErroApp(404, 'NAO_ENCONTRADO', mensagem),
  conflito: (codigo, mensagem, detalhes) => new ErroApp(409, codigo, mensagem, detalhes),
  regra: (codigo, mensagem, detalhes) => new ErroApp(422, codigo, mensagem, detalhes),
};

/** Traduz qualquer erro em { status, erro: { codigo, mensagem, detalhes? } } (usado na resposta e no /sync). */
function traduzir(err) {
  const r = (status, codigo, mensagem, detalhes) => ({ status, erro: { codigo, mensagem, ...(detalhes !== undefined ? { detalhes } : {}) } });
  if (err instanceof ErroApp) return r(err.status, err.codigo, err.message, err.detalhes);
  if (err.type === 'entity.parse.failed') return r(400, 'JSON_INVALIDO', 'Corpo da requisição não é um JSON válido.');
  if (err.type === 'entity.too.large') return r(413, 'ARQUIVO_GRANDE', 'Arquivo ou requisição grande demais.');
  switch (err.errno) {
    case 1644: return r(409, 'REGRA_DO_BANCO', err.sqlMessage); // SIGNAL dos gatilhos
    case 1062: return r(409, 'DUPLICADO', 'Já existe um registro com estes dados.', err.sqlMessage);
    case 3819: return r(422, 'FORMATO_INVALIDO', 'Dados incompatíveis com o tipo de lançamento.', err.sqlMessage);
    case 1451:
    case 1452: return r(422, 'REFERENCIA_INVALIDA', 'Um dos registros informados não existe.', err.sqlMessage);
    default:
      console.error(err);
      return r(500, 'ERRO_INTERNO', 'Erro inesperado. Tente novamente.');
  }
}

// eslint-disable-next-line no-unused-vars
function tratadorDeErros(err, req, res, next) {
  const t = traduzir(err);
  res.status(t.status).json({ erro: t.erro });
}

module.exports = { ErroApp, erro, traduzir, tratadorDeErros };
