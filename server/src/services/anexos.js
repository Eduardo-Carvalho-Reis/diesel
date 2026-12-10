/**
 * Anexos (fotos): o arquivo vai para a pasta de uploads (fora do banco), com nome = SHA-256.
 * Fluxo: 1) o celular/web envia a foto e recebe o id; 2) o lançamento cita o id em `anexos`
 * e o anexo é vinculado na mesma transação. Anexo vinculado não muda nem é apagado.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const { erro } = require('../errors');
const { transacao } = require('./transacao');
const auditoria = require('./auditoria');

const CATEGORIAS = ['HORIMETRO', 'BOMBA', 'NOTA_FISCAL', 'REGUA', 'OUTRO'];

/** Confere o tipo pelo conteúdo (assinatura do arquivo), não pelo que o cliente declara. */
function tipoDaImagem(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

async function salvar(req, obraId, buf, { categoria, client_uuid: clientUuid, nome }) {
  if (clientUuid) {
    const existente = await db('anexos').where({ client_uuid: clientUuid }).first();
    if (existente) {
      if (existente.criado_por_id !== req.usuario.id) throw erro.conflito('DUPLICADO', 'Identificador de anexo já usado.');
      return { anexo: publico(existente), repetido: true };
    }
  }
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw erro.validacao('Envie a imagem no corpo da requisição (image/jpeg, image/png ou image/webp).');
  if (buf.length > config.fotoMaxBytes) throw erro.regra('ARQUIVO_GRANDE', 'Foto maior que 8 MB.');
  const tipo = tipoDaImagem(buf);
  if (!tipo) throw erro.regra('TIPO_DE_ARQUIVO', 'O arquivo não é uma foto JPEG, PNG ou WEBP.');

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const relativo = path.posix.join(String(obraId), sha256.slice(0, 2), `${sha256}.${tipo.ext}`);
  const absoluto = path.join(config.uploadDir, relativo);
  if (!fs.existsSync(absoluto)) {
    await fs.promises.mkdir(path.dirname(absoluto), { recursive: true });
    const temp = `${absoluto}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.promises.writeFile(temp, buf, { flag: 'wx' });
    await fs.promises.rename(temp, absoluto);
  }
  const anexo = await transacao(async (trx) => {
    const linha = {
      obra_id: obraId, categoria, nome_arquivo: (nome || `foto.${tipo.ext}`).slice(0, 200), caminho: relativo, mime: tipo.mime,
      tamanho_bytes: buf.length, sha256, criado_por_id: req.usuario.id, client_uuid: clientUuid || null,
    };
    const [id] = await trx('anexos').insert(linha);
    await auditoria.registrar(trx, req, { acao: 'CRIAR', entidade: 'ANEXO', entidadeId: id, obraId, depois: { categoria, sha256, tamanho_bytes: buf.length } });
    return trx('anexos').where({ id }).first();
  });
  return { anexo: publico(anexo), repetido: false };
}

/**
 * Vincula anexos já enviados a um lançamento/medição, dentro da transação do lançamento.
 * Só o próprio autor vincula as fotos que enviou; reenvio (mesmo vínculo) é aceito.
 */
async function vincular(trx, req, obraId, ids, entidade, entidadeId) {
  const lista = [...new Set(ids || [])];
  if (!lista.length) return [];
  const linhas = await trx('anexos').whereIn('id', lista).forUpdate();
  for (const id of lista) {
    const a = linhas.find((l) => Number(l.id) === Number(id));
    if (!a || a.obra_id !== obraId) throw erro.regra('ANEXO_INVALIDO', `Foto nº ${id} não encontrada nesta obra.`);
    if (a.criado_por_id !== req.usuario.id) throw erro.regra('ANEXO_INVALIDO', `A foto nº ${id} foi enviada por outra pessoa.`);
    if (a.entidade && !(a.entidade === entidade && Number(a.entidade_id) === Number(entidadeId))) {
      throw erro.regra('ANEXO_JA_VINCULADO', `A foto nº ${id} já pertence a outro registro.`);
    }
  }
  const soltos = linhas.filter((l) => !l.entidade).map((l) => l.id);
  if (soltos.length) {
    await trx('anexos').whereIn('id', soltos).update({ entidade, entidade_id: entidadeId });
    await auditoria.registrar(trx, req, { acao: 'VINCULAR_ANEXO', entidade, entidadeId, obraId, depois: { anexos: soltos } });
  }
  return trx('anexos').whereIn('id', lista).orderBy('id');
}

const publico = (a) => ({
  id: a.id, categoria: a.categoria, mime: a.mime, tamanho_bytes: a.tamanho_bytes, sha256: a.sha256,
  entidade: a.entidade, entidade_id: a.entidade_id, criado_em: a.criado_em, url: `/api/v1/anexos/${a.id}`,
});

async function listar(con, entidade, entidadeId) {
  return (await con('anexos').where({ entidade, entidade_id: entidadeId }).orderBy('id')).map(publico);
}

const caminhoAbsoluto = (a) => path.join(config.uploadDir, a.caminho);

module.exports = { CATEGORIAS, salvar, vincular, listar, publico, caminhoAbsoluto, tipoDaImagem };
