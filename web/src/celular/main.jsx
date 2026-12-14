import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './celular.css';
import { api, ErroApi, post, sessao } from '../api';
import { agoraLocal, dataHora, lerNumero, litros, numero } from '../formato';
import { cache, fila, pedirArmazenamentoPersistente } from './armazem';
import { aoMudar, atualizarDados, enfileirar, situacaoSync, sincronizar } from './sincronia';
import { comprimir } from './foto';
import { LeitorQR, leitorDisponivel, tokenDoQR } from './LeitorQR';
import { lerMedicao, temFormato, textoDaRegua } from '../regua';

const CH_ME = 'cd_cel_me'; const CH_UID = 'cd_cel_usuario'; const CH_OBRA = 'cd_obra'; const CH_RES = 'cd_cel_reservatorio'; const CH_OPER = 'cd_cel_operador';
const NOME_TIPO = { ABASTECIMENTO: 'Abastecimento', TRANSFERENCIA: 'Recebido do tanque', MEDICAO: 'Medição de régua' };

// ------------------------------------------------------------------ sessão (funciona offline)
function useSessaoCelular() {
  const [me, setMe] = useState(() => { try { return JSON.parse(localStorage.getItem(CH_ME)); } catch { return null; } });
  const [iniciando, setIniciando] = useState(true);
  const guardar = (u) => {
    if (u) { localStorage.setItem(CH_ME, JSON.stringify(u)); localStorage.setItem(CH_UID, String(u.id)); } else { localStorage.removeItem(CH_ME); }
    setMe(u);
  };
  useEffect(() => {
    sessao.aoExpirar(() => { if (!sessao.temLogin()) guardar(null); });
    (async () => {
      if (sessao.temLogin()) {
        try { guardar(await api('GET', '/auth/me')); } catch (e) { if (e instanceof ErroApi && e.status === 401) guardar(null); }
      } else guardar(null);
      setIniciando(false);
    })();
  }, []);
  const entrar = async (login, senha) => {
    const b = await post('/auth/login', { login, senha, dispositivo: `Celular ${navigator.userAgent.slice(0, 110)}` });
    sessao.salvar(b);
    guardar(await api('GET', '/auth/me'));
  };
  const sair = async () => {
    const rt = sessao.refresh();
    sessao.limpar(); guardar(null);
    if (rt) post('/auth/logout', { refresh_token: rt }).catch(() => {});
  };
  return { me, iniciando, entrar, sair };
}

// ------------------------------------------------------------------ app
function App() {
  const { me, iniciando, entrar, sair } = useSessaoCelular();
  const [obraId, setObraId] = useState(() => Number(localStorage.getItem(CH_OBRA)) || null);
  if (iniciando && !me) return <div className="tela centro"><p>Carregando…</p></div>;
  if (!me) return <Login entrar={entrar} />;
  const obra = me.obras.find((o) => o.id === obraId) || (me.obras.length === 1 ? me.obras[0] : null);
  if (!obra) {
    return (
      <div className="tela">
        <h1>Escolha a obra</h1>
        {me.obras.length === 0 && <div className="aviso">Você não tem acesso a nenhuma obra.</div>}
        {me.obras.map((o) => (
          <button key={o.id} className="grande secundario" onClick={() => { localStorage.setItem(CH_OBRA, String(o.id)); setObraId(o.id); }}>{o.codigo} — {o.nome}</button>
        ))}
        <button className="link" onClick={sair}>Sair</button>
      </div>
    );
  }
  return <Principal me={me} obra={obra} sair={sair} trocarObra={me.obras.length > 1 ? () => { localStorage.removeItem(CH_OBRA); setObraId(null); } : null} />;
}

function Login({ entrar }) {
  const [login, setLogin] = useState(''); const [senha, setSenha] = useState('');
  const [erro, setErro] = useState(null); const [enviando, setEnviando] = useState(false);
  const enviar = async (e) => {
    e.preventDefault(); setEnviando(true); setErro(null);
    try { await entrar(login.trim(), senha); } catch (err) { setErro(err.status === 0 ? 'Sem internet. O primeiro acesso precisa de conexão.' : err.message); } finally { setEnviando(false); }
  };
  return (
    <form className="tela login" onSubmit={enviar}>
      <img className="logo-empresa-cel" src="/logo-empresa.png" alt="Construtora Gil Ferreira" />
      <div className="marca"><img src="/icone.svg" alt="" /> Comboio</div>
      {erro && <div className="aviso erro">{erro}</div>}
      <label>Login<input value={login} onChange={(e) => setLogin(e.target.value)} autoCapitalize="none" autoComplete="username" required /></label>
      <label>Senha<input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" required /></label>
      <button className="grande" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
      <p className="dica">Depois de entrar, o aparelho fica conectado por 30 dias e funciona sem internet.</p>
    </form>
  );
}

// ------------------------------------------------------------------ estado da obra no aparelho
function useObraLocal(obra, me) {
  const [dados, setDados] = useState(null);
  const [itens, setItens] = useState([]);
  const [sync, setSync] = useState({ ...situacaoSync });
  const recarregar = useCallback(async () => {
    setDados((await cache.ler(`app-dados-${obra.id}`)) || null);
    setItens((await fila.todos()).filter((i) => i.obra_id === obra.id));
  }, [obra.id]);
  useEffect(() => {
    recarregar();
    const tirar = aoMudar((s) => { setSync((x) => ({ ...x, ...s })); recarregar(); });
    if (navigator.onLine) atualizarDados(obra.id).then(recarregar).catch(() => {});
    sincronizar({ usuarioId: me.id, obraId: obra.id });
    pedirArmazenamentoPersistente();
    return tirar;
  }, [obra.id, me.id, recarregar]);
  return { dados, itens, sync, recarregar };
}

/** Saldo estimado = último saldo do servidor − lançamentos do aparelho ainda não contados nele. */
function saldosEstimados(dados, itens) {
  const s = new Map((dados?.reservatorios || []).map((r) => [r.id, Number(r.saldo_l)]));
  const contar = (i) => i.situacao === 'PENDENTE' || (i.situacao === 'ENVIADO' && dados && i.enviado_em > dados.baixado_em);
  for (const i of itens.filter(contar)) {
    const l = Number(i.dados.litros || 0);
    if (i.tipo === 'ABASTECIMENTO') s.set(i.dados.origem_id, (s.get(i.dados.origem_id) || 0) - l);
    if (i.tipo === 'TRANSFERENCIA') { s.set(i.dados.origem_id, (s.get(i.dados.origem_id) || 0) - l); s.set(i.dados.destino_id, (s.get(i.dados.destino_id) || 0) + l); }
  }
  return s;
}
function ultimaLeitura(dados, itens, eq) {
  if (!eq) return null;
  let melhor = eq.ultima_leitura !== null ? { leitura: Number(eq.ultima_leitura), em: eq.ultima_leitura_em } : null;
  for (const i of itens) {
    if (i.tipo !== 'ABASTECIMENTO' || i.dados.equipamento_id !== eq.id || i.situacao === 'RECUSADO') continue;
    const l = Number(i.dados.leitura_medidor);
    if (!melhor || l > melhor.leitura) melhor = { leitura: l, em: i.dados.data_hora.replace('T', ' '), local: i.situacao === 'PENDENTE' };
  }
  return melhor;
}

// ------------------------------------------------------------------ telas
function Principal({ me, obra, sair, trocarObra }) {
  const { dados, itens, sync, recarregar } = useObraLocal(obra, me);
  const [tela, setTela] = useState(() => (tokenDoQR(location.hash) ? 'abastecer' : 'inicio'));
  const [eqInicial, setEqInicial] = useState(() => tokenDoQR(location.hash));
  const [aviso, setAviso] = useState(null);
  const [resId, setResId] = useState(() => Number(localStorage.getItem(CH_RES)) || null);
  const saldos = useMemo(() => saldosEstimados(dados, itens), [dados, itens]);
  const meus = itens.filter((i) => i.usuario_id === me.id);
  const pendentes = meus.filter((i) => i.situacao === 'PENDENTE').length;
  const recusados = meus.filter((i) => i.situacao === 'RECUSADO').length;
  const deOutros = itens.filter((i) => i.usuario_id !== me.id && i.situacao === 'PENDENTE').length;

  useEffect(() => { if (location.hash) history.replaceState(null, '', location.pathname); }, []);
  useEffect(() => { localStorage.setItem(CH_OBRA, String(obra.id)); }, [obra.id]);
  if (!dados) {
    return (
      <div className="tela centro">
        <p>{navigator.onLine ? 'Baixando os dados da obra…' : 'Sem internet e sem dados da obra neste aparelho. Conecte uma vez para baixar.'}</p>
        <button className="link" onClick={sair}>Sair</button>
      </div>
    );
  }
  const comboio = dados.reservatorios.find((r) => r.id === resId) || dados.reservatorios.find((r) => r.tipo === 'COMBOIO') || dados.reservatorios[0];
  const voltar = (msg) => { setTela('inicio'); setEqInicial(null); recarregar(); if (msg) { setAviso(msg); setTimeout(() => setAviso(null), 4000); } };
  const gravar = async (tipo, dadosItem, fotos, resumo) => {
    await enfileirar({ tipo, dados: { ...dadosItem, origem_registro: 'APP' }, fotos, usuarioId: me.id, obraId: obra.id, resumo });
    voltar(navigator.onLine ? 'Gravado. Enviando para o servidor…' : 'Gravado no aparelho. Será enviado quando houver internet.');
  };
  const props = { dados, itens, saldos, comboio, gravar, cancelar: () => voltar() };

  return (
    <div className="app-cel">
      <header className="topo">
        <div>
          <strong>{obra.codigo}</strong> · {me.nome.split(' ')[0]}
          <div className={`rede ${sync.online && !sync.erro ? 'on' : 'off'}`}>{!sync.online ? 'Sem internet' : sync.enviando ? 'Enviando…' : sync.erro ? 'Servidor fora do ar' : 'Online'}</div>
        </div>
        {tela !== 'inicio' && <button className="link claro" onClick={() => voltar()}>Voltar</button>}
      </header>
      {aviso && <div className="toast">{aviso}</div>}
      {tela === 'inicio' && (
        <div className="tela">
          <div className="cartao-res">
            <div className="entre">
              <select value={comboio?.id || ''} onChange={(e) => { localStorage.setItem(CH_RES, e.target.value); setResId(Number(e.target.value)); }}>
                {dados.reservatorios.map((r) => <option key={r.id} value={r.id}>{r.codigo} — {r.tipo === 'TANQUE' ? 'Tanque' : 'Comboio'}</option>)}
              </select>
            </div>
            {comboio && (
              <>
                <div className="saldo">{litros(saldos.get(comboio.id))}</div>
                <div className="barra"><div style={{ width: `${Math.max(0, Math.min(100, (saldos.get(comboio.id) / Number(comboio.capacidade_l)) * 100))}%` }} /></div>
                <div className="dica">de {litros(comboio.capacidade_l)} · {pendentes ? 'estimado com os lançamentos do aparelho' : `atualizado ${dataHora(dados.baixado_em ? isoLocal(dados.baixado_em) : null)}`}</div>
              </>
            )}
          </div>
          <button className="grande principal" onClick={() => setTela('abastecer')}>⛽ Abastecer equipamento</button>
          <button className="grande" onClick={() => setTela('receber')}>⬇ Receber do tanque</button>
          <button className="grande secundario" onClick={() => setTela('medir')}>📏 Medir régua</button>
          <button className={`faixa ${recusados ? 'erro' : pendentes ? 'pendente' : 'ok'}`} onClick={() => setTela('fila')}>
            {recusados ? `${recusados} recusado(s) pelo servidor — toque para ver` : pendentes ? `${pendentes} aguardando envio` : 'Tudo enviado'}
            {sync.ultima && <small>Última sincronização {dataHora(isoLocal(sync.ultima))}</small>}
          </button>
          {deOutros > 0 && <div className="aviso">Há {deOutros} lançamento(s) de outro usuário neste aparelho. Só serão enviados quando essa pessoa entrar.</div>}
          <h2>Hoje</h2>
          <ListaItens itens={meus.filter((i) => i.dados.data_hora.slice(0, 10) === agoraLocal().slice(0, 10))} dados={dados} />
          <div className="rodape">
            {trocarObra && <button className="link" onClick={trocarObra}>Trocar obra</button>}
            <button className="link" onClick={() => { if (!pendentes || window.confirm(`Há ${pendentes} lançamento(s) ainda não enviados. Eles continuam guardados no aparelho. Sair mesmo assim?`)) sair(); }}>Sair</button>
          </div>
        </div>
      )}
      {tela === 'abastecer' && <Abastecer {...props} tokenInicial={eqInicial} />}
      {tela === 'receber' && <Receber {...props} />}
      {tela === 'medir' && <Medir {...props} />}
      {tela === 'fila' && <Fila itens={meus} dados={dados} sync={sync} recarregar={recarregar} me={me} obra={obra} />}
    </div>
  );
}

const isoLocal = (iso) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 19).replace('T', ' '); };

function CampoDataHora({ valor, aoMudar }) {
  const [editar, setEditar] = useState(false);
  if (!editar) return <div className="linha-hora">Data e hora: <strong>agora</strong> <button type="button" className="link" onClick={() => setEditar(true)}>alterar</button></div>;
  return <label>Data e hora<input type="datetime-local" value={valor} max={agoraLocal()} onChange={(e) => aoMudar(e.target.value)} /></label>;
}

function CampoFoto({ foto, setFoto, obrigatoria, rotulo }) {
  const [url, setUrl] = useState(null);
  useEffect(() => { if (!foto) { setUrl(null); return undefined; } const u = URL.createObjectURL(foto); setUrl(u); return () => URL.revokeObjectURL(u); }, [foto]);
  return (
    <div className="foto">
      <span>{rotulo}{obrigatoria ? ' *' : ' (opcional)'}</span>
      {url ? (
        <div className="miniatura"><img src={url} alt="Foto" /><button type="button" className="link" onClick={() => setFoto(null)}>Tirar outra</button></div>
      ) : (
        <label className="botao-foto">📷 Tirar foto
          <input type="file" accept="image/*" capture="environment" onChange={async (e) => { const f = e.target.files[0]; if (f) setFoto(await comprimir(f)); }} />
        </label>
      )}
    </div>
  );
}

function Abastecer({ dados, itens, saldos, comboio, gravar, cancelar, tokenInicial }) {
  const [lendo, setLendo] = useState(false);
  const [busca, setBusca] = useState('');
  const [eqId, setEqId] = useState(() => dados.equipamentos.find((e) => e.qr_token === tokenInicial)?.id || null);
  const [f, setF] = useState({ leitura: '', litros: '', operador_id: localStorage.getItem(CH_OPER) || '', justificativa: '', data_hora: agoraLocal(), quebrado: false });
  const [foto, setFoto] = useState(null);
  const [erro, setErro] = useState(tokenInicial && !dados.equipamentos.some((e) => e.qr_token === tokenInicial) ? 'QR code não corresponde a nenhum equipamento ativo.' : null);
  const eq = dados.equipamentos.find((e) => e.id === eqId);
  const ult = ultimaLeitura(dados, itens, eq);
  const unidade = eq?.medidor === 'HORIMETRO' ? 'h' : 'km';
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const lido = useCallback((token) => {
    setLendo(false);
    const e = dados.equipamentos.find((x) => x.qr_token === token);
    if (e) { setEqId(e.id); setErro(null); } else setErro('QR code não corresponde a nenhum equipamento ativo.');
  }, [dados.equipamentos]);

  if (lendo) return <LeitorQR aoLer={lido} aoFechar={() => setLendo(false)} />;
  if (!eq) {
    const q = busca.trim().toLowerCase();
    const lista = dados.equipamentos.filter((e) => !q || `${e.codigo} ${e.descricao} ${e.placa || ''}`.toLowerCase().includes(q));
    return (
      <div className="tela">
        <h1>Qual equipamento?</h1>
        {erro && <div className="aviso erro">{erro}</div>}
        {leitorDisponivel() && <button className="grande principal" onClick={() => setLendo(true)}>Ler QR code</button>}
        <input className="busca" placeholder="Buscar por código, nome ou placa" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <div className="lista-eq">
          {lista.map((e) => <button key={e.id} onClick={() => setEqId(e.id)}><strong>{e.codigo}</strong> {e.descricao}{e.placa ? ` · ${e.placa}` : ''}</button>)}
          {lista.length === 0 && <p className="dica">Nenhum equipamento encontrado.</p>}
        </div>
        <button className="grande secundario" onClick={cancelar}>Cancelar</button>
      </div>
    );
  }

  const semMedidor = eq.medidor === 'NENHUM';
  const nomeMed = eq.medidor === 'HORIMETRO' ? 'horímetro' : 'odômetro';
  const marcadoQuebrado = !semMedidor && !!eq.medidor_quebrado;
  const semLeitura = semMedidor || marcadoQuebrado || f.quebrado;
  const leitura = semLeitura ? null : lerNumero(f.leitura); const l = lerNumero(f.litros);
  const leituraBaixa = !semLeitura && ult && leitura !== null && !Number.isNaN(leitura) && leitura <= ult.leitura;
  const saldo = saldos.get(comboio.id);
  const capTanque = eq.capacidade_tanque_l === null || eq.capacidade_tanque_l === undefined ? null : Number(eq.capacidade_tanque_l);
  const acimaTanque = capTanque !== null && l > capTanque;
  // Uma justificativa só: serve para leitura baixa, medidor quebrado ou litros acima do tanque
  const pedeJustificativa = leituraBaixa || (f.quebrado && !marcadoQuebrado) || acimaTanque;
  const enviar = async (e) => {
    e.preventDefault();
    if (f.quebrado && !marcadoQuebrado && f.justificativa.trim().length < 5) return setErro(`Escreva a justificativa (ex.: ${nomeMed} quebrado desde ontem).`);
    if (!semLeitura && (leitura === null || Number.isNaN(leitura) || leitura < 0)) return setErro(`Informe o ${eq.medidor === 'HORIMETRO' ? 'horímetro' : 'odômetro'}.`);
    if (!semLeitura && Math.round(leitura * 10) !== leitura * 10) return setErro('Leitura com no máximo 1 casa decimal.');
    if (l === null || Number.isNaN(l) || l <= 0) return setErro('Informe os litros.');
    if (leituraBaixa && f.justificativa.trim().length < 5) return setErro('Leitura menor ou igual à anterior: escreva a justificativa (ex.: troca do horímetro).');
    if (acimaTanque && f.justificativa.trim().length < 5) return setErro(`${litros(l)} é mais do que cabe no tanque do ${eq.codigo} (${litros(capTanque)}). Confira os litros ou escreva a justificativa.`);
    if (dados.obra.exige_foto_abastecimento && !foto) return setErro(semMedidor ? 'Esta obra exige a foto do abastecimento (bomba).' : 'Esta obra exige a foto do horímetro/odômetro.');
    localStorage.setItem(CH_OPER, f.operador_id);
    await gravar('ABASTECIMENTO', {
      origem_id: comboio.id, equipamento_id: eq.id, data_hora: f.data_hora || agoraLocal(), litros: l, leitura_medidor: semLeitura ? undefined : leitura,
      operador_id: f.operador_id ? Number(f.operador_id) : undefined, justificativa: pedeJustificativa ? f.justificativa.trim() : undefined,
    }, foto ? [{ categoria: 'HORIMETRO', blob: foto }] : [], semLeitura ? `${eq.codigo} · ${litros(l)}${semMedidor ? '' : ' · sem leitura'}` : `${eq.codigo} · ${litros(l)} · ${numero(leitura, 1)} ${unidade}`);
  };
  return (
    <form className="tela" onSubmit={enviar}>
      <div className="eq-escolhido">
        <div><strong>{eq.codigo}</strong> {eq.descricao}</div>
        <button type="button" className="link" onClick={() => setEqId(null)}>trocar</button>
      </div>
      <div className="dica">Sai do {comboio.codigo} · saldo {litros(saldo)}</div>
      {erro && <div className="aviso erro">{erro}</div>}
      {semMedidor && <div className="dica">Equipamento sem medidor: informe só os litros.</div>}
      {marcadoQuebrado && <div className="aviso">{nomeMed[0].toUpperCase() + nomeMed.slice(1)} quebrado (marcado pelo gestor): informe só os litros.</div>}
      {!semMedidor && !marcadoQuebrado && (
        <label className="linha-check"><input type="checkbox" checked={f.quebrado} onChange={(e) => setF({ ...f, quebrado: e.target.checked })} /> {nomeMed[0].toUpperCase() + nomeMed.slice(1)} quebrado</label>
      )}
      {f.quebrado && !marcadoQuebrado && <label>Justificativa *<input value={f.justificativa} onChange={set('justificativa')} placeholder={`ex.: ${nomeMed} parou de contar`} /></label>}
      {!semLeitura && (
      <label>{eq.medidor === 'HORIMETRO' ? 'Horímetro (h)' : 'Odômetro (km)'}
        <input inputMode="decimal" value={f.leitura} onChange={set('leitura')} autoFocus />
        <span className="dica">{ult ? `Anterior: ${numero(ult.leitura, 1)} ${unidade} em ${dataHora(ult.em)}${ult.local ? ' (deste aparelho)' : ''}` : 'Primeiro abastecimento deste equipamento.'}</span>
      </label>
      )}
      {leituraBaixa && !(f.quebrado && !marcadoQuebrado) && <label>Justificativa da leitura *<input value={f.justificativa} onChange={set('justificativa')} placeholder="ex.: horímetro trocado" /></label>}
      <label>Litros
        <input inputMode="decimal" value={f.litros} onChange={set('litros')} />
        {acimaTanque && <span className="dica erro-txt">⚠ Mais do que cabe no tanque do {eq.codigo} ({litros(capTanque)}).</span>}
        {l > saldo && <span className="dica erro-txt">Maior que o saldo estimado do {comboio.codigo} ({litros(saldo)}). O servidor vai recusar se faltar diesel.</span>}
      </label>
      {acimaTanque && !leituraBaixa && !(f.quebrado && !marcadoQuebrado) && <label>Justificativa dos litros *<input value={f.justificativa} onChange={set('justificativa')} placeholder="ex.: galões para a bomba d'água" /></label>}
      <label>Operador / motorista
        <select value={f.operador_id} onChange={set('operador_id')}>
          <option value="">—</option>{dados.operadores.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
        </select>
      </label>
      <CampoFoto foto={foto} setFoto={setFoto} obrigatoria={dados.obra.exige_foto_abastecimento} rotulo="Foto do horímetro / bomba" />
      <CampoDataHora valor={f.data_hora} aoMudar={(v) => setF({ ...f, data_hora: v })} />
      <button className="grande principal">Gravar abastecimento</button>
    </form>
  );
}

function Receber({ dados, saldos, comboio, gravar, cancelar }) {
  const tanques = dados.reservatorios.filter((r) => r.tipo === 'TANQUE');
  const [f, setF] = useState({ origem_id: tanques[0]?.id || '', litros: '', data_hora: agoraLocal() });
  const [erro, setErro] = useState(null);
  if (comboio.tipo !== 'COMBOIO') return <div className="tela"><div className="aviso">Escolha um comboio no início para receber diesel do tanque.</div><button className="grande secundario" onClick={cancelar}>Voltar</button></div>;
  const livre = Number(comboio.capacidade_l) - saldos.get(comboio.id);
  const l = lerNumero(f.litros);
  const enviar = async (e) => {
    e.preventDefault();
    if (!f.origem_id) return setErro('Escolha o tanque.');
    if (l === null || Number.isNaN(l) || l <= 0) return setErro('Informe os litros recebidos.');
    const tq = tanques.find((t) => t.id === Number(f.origem_id));
    await gravar('TRANSFERENCIA', { origem_id: Number(f.origem_id), destino_id: comboio.id, data_hora: f.data_hora || agoraLocal(), litros: l }, [], `${tq.codigo} → ${comboio.codigo} · ${litros(l)}`);
  };
  return (
    <form className="tela" onSubmit={enviar}>
      <h1>Receber do tanque</h1>
      <div className="dica">Entra no {comboio.codigo} · cabem cerca de {litros(livre)}</div>
      {erro && <div className="aviso erro">{erro}</div>}
      <label>Tanque<select value={f.origem_id} onChange={(e) => setF({ ...f, origem_id: e.target.value })}>
        {tanques.map((t) => <option key={t.id} value={t.id}>{t.codigo} · saldo {litros(saldos.get(t.id))}</option>)}
      </select></label>
      <label>Litros recebidos<input inputMode="decimal" value={f.litros} onChange={(e) => setF({ ...f, litros: e.target.value })} autoFocus />
        {l > livre && <span className="dica erro-txt">Maior que o espaço livre estimado ({litros(livre)}).</span>}
      </label>
      <CampoDataHora valor={f.data_hora} aoMudar={(v) => setF({ ...f, data_hora: v })} />
      <button className="grande principal">Gravar recebimento</button>
    </form>
  );
}

function Medir({ dados, saldos, comboio, gravar }) {
  const [f, setF] = useState({ reservatorio_id: comboio.id, regua: '', volume: '', data_hora: agoraLocal() });
  const [foto, setFoto] = useState(null);
  const [erro, setErro] = useState(null);
  const res = dados.reservatorios.find((r) => r.id === Number(f.reservatorio_id));
  const calc = textoDaRegua(res, f.regua);
  const enviar = async (e) => {
    e.preventDefault();
    const m = lerMedicao(res, f.volume, f.regua);
    if (m.erro) return setErro(m.erro);
    await gravar('MEDICAO', { reservatorio_id: res.id, data_hora: f.data_hora || agoraLocal(), ...m.corpo },
      foto ? [{ categoria: 'REGUA', blob: foto }] : [], `${res.codigo} · medido ${litros(m.litros)}`);
  };
  return (
    <form className="tela" onSubmit={enviar}>
      <h1>Medir régua</h1>
      {erro && <div className="aviso erro">{erro}</div>}
      <label>Reservatório<select value={f.reservatorio_id} onChange={(e) => setF({ ...f, reservatorio_id: e.target.value })}>
        {dados.reservatorios.map((r) => <option key={r.id} value={r.id}>{r.codigo}</option>)}
      </select></label>
      <div className="dica">Saldo estimado pelo sistema: {litros(saldos.get(res.id))}. Meça antes de olhar este número.</div>
      <label>Altura na régua (cm)<input inputMode="decimal" value={f.regua} onChange={(e) => setF({ ...f, regua: e.target.value })} /></label>
      {!temFormato(res) && <div className="dica">O {res.codigo} não tem formato cadastrado: informe os litros pela tabela. (O gestor pode cadastrar o formato em Cadastros → Reservatórios para o sistema calcular pela régua.)</div>}
      {calc && <div className={calc.erro ? 'aviso erro' : 'dica'} style={calc.erro ? undefined : { fontSize: '1.1em', fontWeight: 700 }}>{calc.erro || calc.texto}</div>}
      <label>{temFormato(res) ? 'Litros (deixe em branco para usar a régua)' : 'Litros (pela tabela do reservatório)'}<input inputMode="decimal" value={f.volume} onChange={(e) => setF({ ...f, volume: e.target.value })} /></label>
      <CampoFoto foto={foto} setFoto={setFoto} rotulo="Foto da régua" />
      <CampoDataHora valor={f.data_hora} aoMudar={(v) => setF({ ...f, data_hora: v })} />
      <button className="grande principal">Gravar medição</button>
    </form>
  );
}

const SELO = { PENDENTE: ['Aguardando envio', 'pendente'], ENVIADO: ['Enviado', 'ok'], RECUSADO: ['Recusado', 'erro'] };
function ListaItens({ itens, acoes }) {
  const ordenados = [...itens].sort((a, b) => b.dados.data_hora.localeCompare(a.dados.data_hora));
  if (!ordenados.length) return <p className="dica">Nenhum lançamento.</p>;
  return (
    <div className="itens">
      {ordenados.map((i) => (
        <div key={i.client_uuid} className={`item ${SELO[i.situacao][1]}`}>
          <div className="entre"><strong>{NOME_TIPO[i.tipo]}</strong><span className={`selo ${SELO[i.situacao][1]}`}>{SELO[i.situacao][0]}</span></div>
          <div>{i.resumo}</div>
          <div className="dica">{dataHora(i.dados.data_hora.replace('T', ' '))}{i.fotos.length ? ` · ${i.fotos.length} foto(s)` : ''}{i.resultado?.id ? ` · nº ${i.resultado.id}` : ''}</div>
          {i.erro && <div className="erro-txt">{i.erro.mensagem}{Array.isArray(i.erro.detalhes) ? `: ${i.erro.detalhes.map((d) => d.mensagem).join('; ')}` : ''}</div>}
          {i.resultado?.consumo && <div className="dica">Consumo {numero(i.resultado.consumo.consumo)} {i.resultado.consumo.unidade} (padrão {numero(i.resultado.consumo.padrao)})</div>}
          {(i.resultado?.alertas || []).map((a, k) => <div key={k} className="alerta-txt">⚠ {a.mensagem}</div>)}
          {acoes && acoes(i)}
        </div>
      ))}
    </div>
  );
}

function Fila({ itens, sync, recarregar, me, obra }) {
  const descartar = async (i) => {
    if (!window.confirm('Descartar este lançamento? Ele não foi aceito pelo servidor e será apagado do aparelho.')) return;
    await fila.remover(i.client_uuid); recarregar();
  };
  const tentarDeNovo = async (i) => { i.situacao = 'PENDENTE'; i.erro = null; await fila.salvar(i); recarregar(); sincronizar({ usuarioId: me.id, obraId: obra.id }); };
  return (
    <div className="tela">
      <h1>Sincronização</h1>
      <div className={`aviso ${sync.online ? '' : 'erro'}`}>
        {sync.online ? 'Conectado.' : 'Sem internet: tudo fica guardado no aparelho.'}
        {sync.erro && <div>{sync.erro}</div>}
      </div>
      <button className="grande" disabled={!sync.online || sync.enviando} onClick={() => sincronizar({ usuarioId: me.id, obraId: obra.id })}>{sync.enviando ? 'Enviando…' : 'Enviar agora'}</button>
      <p className="dica">Recusados não foram gravados no sistema. Veja o motivo: corrija o que faltou (por exemplo, lance antes o recebimento do tanque) e toque em "Tentar de novo", ou descarte e lance outra vez.</p>
      <ListaItens itens={itens} acoes={(i) => i.situacao === 'RECUSADO' && (
        <div className="linha-acoes"><button className="pequeno" onClick={() => tentarDeNovo(i)}>Tentar de novo</button><button className="pequeno perigo" onClick={() => descartar(i)}>Descartar</button></div>
      )} />
    </div>
  );
}

// ------------------------------------------------------------------ início
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/celular/sw.js', { scope: '/celular/' }).catch(() => {}));
}
createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
