/**
 * Armazenamento local do celular (IndexedDB): fila de lançamentos com as fotos e cópia dos
 * dados da obra para trabalhar sem internet. Nada sai da fila sem confirmação do servidor.
 */
const NOME = 'controle-diesel-celular';
const VERSAO = 1;
let conexao = null;

function abrir() {
  if (conexao) return conexao;
  conexao = new Promise((ok, falha) => {
    const r = indexedDB.open(NOME, VERSAO);
    r.onupgradeneeded = () => {
      const bd = r.result;
      if (!bd.objectStoreNames.contains('fila')) bd.createObjectStore('fila', { keyPath: 'client_uuid' });
      if (!bd.objectStoreNames.contains('cache')) bd.createObjectStore('cache');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => falha(r.error);
  });
  return conexao;
}

async function operar(loja, modo, fn) {
  const bd = await abrir();
  return new Promise((ok, falha) => {
    const t = bd.transaction(loja, modo);
    const req = fn(t.objectStore(loja));
    t.oncomplete = () => ok(req ? req.result : undefined);
    t.onerror = () => falha(t.error);
    t.onabort = () => falha(t.error || new Error('Transação abortada'));
  });
}

export const fila = {
  todos: () => operar('fila', 'readonly', (s) => s.getAll()),
  obter: (uuid) => operar('fila', 'readonly', (s) => s.get(uuid)),
  salvar: (item) => operar('fila', 'readwrite', (s) => s.put(item)),
  remover: (uuid) => operar('fila', 'readwrite', (s) => s.delete(uuid)),
};

export const cache = {
  ler: (chave) => operar('cache', 'readonly', (s) => s.get(chave)),
  gravar: (chave, valor) => operar('cache', 'readwrite', (s) => s.put(valor, chave)),
};

/** Pede ao navegador para não apagar os dados locais quando faltar espaço. */
export async function pedirArmazenamentoPersistente() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { /* ignora */ }
  return false;
}
