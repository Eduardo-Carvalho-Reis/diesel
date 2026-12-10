/**
 * Cliente da API. O token de acesso fica só na memória; o refresh token fica no
 * localStorage para manter o login no PC do almoxarifado (30 dias, revogável).
 */
const BASE = '/api/v1';
const CHAVE_REFRESH = 'cd_refresh';
let acesso = null;
let renovacao = null;
let aoExpirar = () => {};

export class ErroApi extends Error {
  constructor(status, erro = {}) {
    super(erro.mensagem || 'Erro inesperado.');
    this.status = status;
    this.codigo = erro.codigo;
    this.detalhes = erro.detalhes;
  }
}

export const sessao = {
  temLogin: () => !!localStorage.getItem(CHAVE_REFRESH),
  aoExpirar: (fn) => { aoExpirar = fn; },
  salvar(b) { acesso = b.token_acesso; localStorage.setItem(CHAVE_REFRESH, b.refresh_token); },
  limpar() { acesso = null; localStorage.removeItem(CHAVE_REFRESH); },
  refresh: () => localStorage.getItem(CHAVE_REFRESH),
  token: () => acesso,
};

async function renovar() {
  if (!renovacao) {
    renovacao = (async () => {
      const rt = sessao.refresh();
      if (!rt) throw new ErroApi(401, { mensagem: 'Faça login para continuar.' });
      const r = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: rt }),
      });
      if (!r.ok) { sessao.limpar(); throw new ErroApi(401, { mensagem: 'Sessão expirada. Faça login novamente.' }); }
      sessao.salvar(await r.json());
    })().finally(() => { renovacao = null; });
  }
  return renovacao;
}

const PUBLICAS = ['/auth/login', '/auth/refresh', '/auth/logout'];

/** corpo: objeto (vai como JSON) ou Blob (foto, vai como bytes). resposta 'blob' devolve o arquivo. */
export async function api(metodo, rota, corpo, { resposta = 'json' } = {}) {
  const publica = PUBLICAS.includes(rota);
  const binario = typeof Blob !== 'undefined' && corpo instanceof Blob;
  const tipo = corpo === undefined ? {} : { 'Content-Type': binario ? (corpo.type || 'image/jpeg') : 'application/json' };
  const chamar = () => fetch(`${BASE}${rota}`, {
    method: metodo,
    headers: { ...tipo, ...(acesso ? { Authorization: `Bearer ${acesso}` } : {}) },
    body: corpo === undefined ? undefined : binario ? corpo : JSON.stringify(corpo),
  });
  try {
    if (!acesso && sessao.temLogin() && !publica) await renovar();
    let r = await chamar();
    if (r.status === 401 && sessao.temLogin() && !publica) { await renovar(); r = await chamar(); }
    if (r.status === 204) return null;
    if (resposta === 'blob' && r.ok) return r.blob();
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new ErroApi(r.status, b.erro);
    return b;
  } catch (e) {
    if (e instanceof ErroApi && e.status === 401 && !publica) aoExpirar();
    if (e instanceof ErroApi) throw e;
    throw new ErroApi(0, { mensagem: 'Sem conexão com o servidor. Verifique a rede e tente de novo.' });
  }
}

export const get = (r) => api('GET', r);
export const post = (r, c = {}) => api('POST', r, c);
export const patch = (r, c) => api('PATCH', r, c);
export const put = (r, c) => api('PUT', r, c);
/** Envia uma foto (Blob) e devolve o anexo criado. */
export const enviarFoto = (obraId, blob, categoria, clientUuid) =>
  api('POST', `/obras/${obraId}/anexos?categoria=${categoria}${clientUuid ? `&client_uuid=${clientUuid}` : ''}`, blob).then((r) => r.anexo);
