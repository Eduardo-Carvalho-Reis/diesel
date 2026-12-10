/**
 * Sincronização: envia primeiro as fotos (cada uma com seu client_uuid), depois os lançamentos
 * em lote para /sync. Item aceito ou já recebido sai da lista de pendentes; recusado fica com o
 * motivo para o operador corrigir ou descartar; falha de rede/servidor fica para a próxima vez.
 */
import { api, enviarFoto, ErroApi, sessao } from '../api';
import { cache, fila } from './armazem';

let emAndamento = null;
const ouvintes = new Set();

export const situacaoSync = { online: navigator.onLine, enviando: false, ultima: localStorage.getItem('cd_cel_ultima_sync'), erro: null };
export function aoMudar(fn) { ouvintes.add(fn); return () => ouvintes.delete(fn); }
const avisar = () => ouvintes.forEach((fn) => fn({ ...situacaoSync }));

window.addEventListener('online', () => { situacaoSync.online = true; avisar(); sincronizar(); });
window.addEventListener('offline', () => { situacaoSync.online = false; avisar(); });

export const novoUuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

/** Coloca um lançamento na fila (gravado no aparelho antes de qualquer envio). */
export async function enfileirar({ tipo, dados, fotos = [], usuarioId, obraId, resumo }) {
  const item = {
    client_uuid: novoUuid(), tipo, obra_id: obraId, usuario_id: usuarioId, criado_em: new Date().toISOString(),
    dados, resumo, situacao: 'PENDENTE', erro: null, resultado: null,
    fotos: fotos.map((f) => ({ client_uuid: novoUuid(), categoria: f.categoria, blob: f.blob, anexo_id: null })),
  };
  item.dados = { ...dados, client_uuid: item.client_uuid };
  await fila.salvar(item);
  sincronizar();
  return item;
}

const enviarUmaFoto = async (obraId, foto) => (await enviarFoto(obraId, foto.blob, foto.categoria, foto.client_uuid)).id;

export async function sincronizar({ usuarioId, obraId } = {}) {
  if (emAndamento) return emAndamento;
  emAndamento = (async () => {
    const uid = usuarioId ?? Number(localStorage.getItem('cd_cel_usuario'));
    const oid = obraId ?? Number(localStorage.getItem('cd_obra'));
    if (!navigator.onLine || !sessao.temLogin() || !uid || !oid) return;
    situacaoSync.enviando = true; situacaoSync.erro = null; avisar();
    try {
      const pendentes = (await fila.todos())
        .filter((i) => i.situacao === 'PENDENTE' && i.usuario_id === uid && i.obra_id === oid)
        .sort((a, b) => a.dados.data_hora.localeCompare(b.dados.data_hora));
      const prontos = [];
      for (const item of pendentes) {
        try {
          for (const foto of item.fotos) {
            if (!foto.anexo_id) { foto.anexo_id = await enviarUmaFoto(oid, foto); await fila.salvar(item); }
          }
          prontos.push(item);
        } catch (e) {
          if (e instanceof ErroApi && e.status >= 400 && e.status < 500 && e.status !== 401) {
            item.situacao = 'RECUSADO'; item.erro = { codigo: e.codigo, mensagem: `Foto: ${e.message}` }; await fila.salvar(item);
          } else throw e;
        }
      }
      for (let i = 0; i < prontos.length; i += 100) {
        const lote = prontos.slice(i, i + 100);
        const r = await api('POST', `/obras/${oid}/sync`, {
          itens: lote.map((it) => ({ tipo: it.tipo, dados: { ...it.dados, anexos: it.fotos.map((f) => f.anexo_id) } })),
        });
        for (const res of r.resultados) {
          const it = lote.find((x) => x.client_uuid === res.client_uuid);
          if (!it) continue;
          if (res.situacao === 'ACEITO' || res.situacao === 'JA_RECEBIDO') {
            it.situacao = 'ENVIADO'; it.erro = null; it.enviado_em = new Date().toISOString();
            it.resultado = { id: res.id, status: res.status, alertas: res.alertas || [], consumo: res.consumo, medicao: res.medicao };
            it.fotos = it.fotos.map((f) => ({ ...f, blob: null })); // a foto já está no servidor: libera espaço
          } else if (res.situacao === 'RECUSADO') {
            it.situacao = 'RECUSADO'; it.erro = res.erro;
          }
          await fila.salvar(it);
        }
      }
      await atualizarDados(oid);
      await limparAntigos();
      situacaoSync.ultima = new Date().toISOString();
      localStorage.setItem('cd_cel_ultima_sync', situacaoSync.ultima);
    } catch (e) {
      situacaoSync.erro = e.status === 0 || !e.status ? 'Sem conexão com o servidor.' : e.message;
    } finally {
      situacaoSync.enviando = false; avisar();
    }
  })().finally(() => { emAndamento = null; });
  return emAndamento;
}

/** Baixa saldos, equipamentos e cadastros para usar offline. */
export async function atualizarDados(obraId) {
  const d = await api('GET', `/obras/${obraId}/app-dados`);
  d.baixado_em = new Date().toISOString();
  await cache.gravar(`app-dados-${obraId}`, d);
  avisar();
  return d;
}

/** Enviados há mais de 7 dias saem do aparelho (já estão no servidor). */
async function limparAntigos() {
  const limite = Date.now() - 7 * 24 * 3600 * 1000;
  for (const it of await fila.todos()) {
    if (it.situacao === 'ENVIADO' && Date.parse(it.enviado_em || it.criado_em) < limite) await fila.remover(it.client_uuid);
  }
}

setInterval(() => sincronizar(), 60 * 1000);
