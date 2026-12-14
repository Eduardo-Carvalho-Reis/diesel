import { useCallback, useEffect, useState } from 'react';
import { api, get } from '../api';
import { comprimir } from '../celular/foto';

/** Carrega dados de uma rota da API; `recarregar()` busca de novo. */
export function useCarregar(rota, deps = []) {
  const [estado, setEstado] = useState({ dados: null, erro: null, carregando: true });
  const recarregar = useCallback(async () => {
    if (!rota) { setEstado({ dados: null, erro: null, carregando: false }); return; }
    setEstado((e) => ({ ...e, carregando: true }));
    try { setEstado({ dados: await get(rota), erro: null, carregando: false }); }
    catch (erro) { setEstado({ dados: null, erro, carregando: false }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rota, ...deps]);
  useEffect(() => { recarregar(); }, [recarregar]);
  return { ...estado, recarregar };
}

/** Envia um formulário: controla "enviando", erro e resultado. */
export function useEnvio() {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState(null);
  const [resultado, setResultado] = useState(null);
  const enviar = async (fn) => {
    setEnviando(true); setErro(null); setResultado(null);
    try { const r = await fn(); setResultado(r); return r; }
    catch (e) { setErro(e); return null; }
    finally { setEnviando(false); }
  };
  return { enviando, erro, resultado, enviar, limpar: () => { setErro(null); setResultado(null); } };
}

export function Campo({ rotulo, dica, erro, children, obrigatorio }) {
  return (
    <div className="campo">
      {rotulo && <label>{rotulo}{obrigatorio && <span style={{ color: 'var(--alerta)' }}> *</span>}</label>}
      {children}
      {erro ? <span className="erro-campo">{erro}</span> : dica && <span className="dica">{dica}</span>}
    </div>
  );
}

export function ErroMsg({ erro }) {
  if (!erro) return null;
  const detalhes = Array.isArray(erro.detalhes) ? erro.detalhes : null;
  return (
    <div className="msg erro" role="alert">
      <strong>{erro.message}</strong>
      {detalhes && <ul>{detalhes.map((d, i) => <li key={i}>{d.campo ? `${d.campo}: ` : ''}{d.mensagem}</li>)}</ul>}
    </div>
  );
}

export function Alertas({ alertas }) {
  if (!alertas || !alertas.length) return null;
  return (
    <div className="msg aviso">
      <strong>Atenção</strong>
      <ul>{alertas.map((a, i) => <li key={i}>{a.mensagem}</li>)}</ul>
    </div>
  );
}

const CLASSE_SITUACAO = {
  OK: 'ok', EFETIVADO: 'ok', FECHADO: 'neutro', ABERTO: 'aviso', INICIAL: 'neutro',
  ALERTA: 'alerta', ALERTA_MEDICAO: 'alerta', SALDO_NEGATIVO: 'alerta', ACIMA_CAPACIDADE: 'alerta', REJEITADO: 'alerta',
  PENDENTE: 'aviso', SEM_MEDICAO: 'neutro',
};
const NOME_SITUACAO = {
  ALERTA_MEDICAO: 'Alerta de medição', SALDO_NEGATIVO: 'Saldo negativo', ACIMA_CAPACIDADE: 'Acima da capacidade',
  SEM_MEDICAO: 'Sem medição', PENDENTE: 'Aguardando aprovação', EFETIVADO: 'Efetivado', REJEITADO: 'Rejeitado',
  FECHADO: 'Fechado', ABERTO: 'Aberto', ALERTA: 'Alerta', INICIAL: 'Inicial',
};
export const Selo = ({ valor, children }) => (
  <span className={`selo ${CLASSE_SITUACAO[valor] || ''}`}>{children || NOME_SITUACAO[valor] || valor}</span>
);

export const Carregando = ({ texto = 'Carregando…' }) => <div className="carregando">{texto}</div>;

export function Cabecalho({ titulo, sub, children }) {
  return (
    <div className="entre" style={{ marginBottom: 20 }}>
      <div>
        <h1>{titulo}</h1>
        {sub && <p className="sub" style={{ margin: 0 }}>{sub}</p>}
      </div>
      <div className="linha">{children}</div>
    </div>
  );
}

/** Pergunta um texto obrigatório (motivo, justificativa) antes de uma ação. */
export function AcaoComMotivo({ rotulo, botao, classe = '', placeholder, minimo = 5, aoConfirmar, enviando }) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState('');
  if (!aberto) return <button className={classe} onClick={() => setAberto(true)}>{botao}</button>;
  return (
    <div className="cartao" style={{ marginTop: 12 }}>
      <Campo rotulo={rotulo} obrigatorio dica={`Mínimo de ${minimo} caracteres.`}>
        <textarea rows={2} value={texto} placeholder={placeholder} onChange={(e) => setTexto(e.target.value)} autoFocus />
      </Campo>
      <div className="linha">
        <button className={classe} disabled={enviando || texto.trim().length < minimo} onClick={() => aoConfirmar(texto.trim())}>Confirmar</button>
        <button className="secundario" onClick={() => { setAberto(false); setTexto(''); }}>Cancelar</button>
      </div>
    </div>
  );
}

/** Escolher/tirar foto: comprime no navegador e devolve o Blob (o envio é feito ao gravar). */
export function EscolherFoto({ rotulo, foto, aoMudar, obrigatoria, erro }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!foto) { setUrl(null); return undefined; }
    const u = URL.createObjectURL(foto); setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [foto]);
  return (
    <Campo rotulo={rotulo} obrigatorio={obrigatoria} erro={erro} dica={obrigatoria ? 'Obrigatória nesta obra.' : 'Opcional.'}>
      {url ? (
        <div className="linha" style={{ alignItems: 'center' }}>
          <img src={url} alt="Prévia da foto" style={{ width: 90, height: 90, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--borda)' }} />
          <button type="button" className="secundario" onClick={() => aoMudar(null)}>Remover</button>
        </div>
      ) : (
        <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" style={{ background: 'var(--superficie)' }}
          onChange={async (e) => { const f = e.target.files[0]; if (f) aoMudar(await comprimir(f)); }} />
      )}
    </Campo>
  );
}

/** Mostra uma foto do servidor (o download exige login, por isso vai via fetch com token). */
export function FotoAnexo({ anexo }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u; let vivo = true;
    api('GET', `/anexos/${anexo.id}`, undefined, { resposta: 'blob' })
      .then((b) => { if (vivo) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => {});
    return () => { vivo = false; if (u) URL.revokeObjectURL(u); };
  }, [anexo.id]);
  const NOME = { HORIMETRO: 'Horímetro', BOMBA: 'Bomba', NOTA_FISCAL: 'Nota fiscal', REGUA: 'Régua', OUTRO: 'Foto' };
  return (
    <figure style={{ margin: 0 }}>
      {url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={NOME[anexo.categoria]} style={{ width: 150, height: 150, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--borda)' }} /></a>
        : <div style={{ width: 150, height: 150, background: 'var(--superficie-3)', borderRadius: 6 }} />}
      <figcaption style={{ fontSize: 12, color: 'var(--texto-2)' }}>{NOME[anexo.categoria]}</figcaption>
    </figure>
  );
}
