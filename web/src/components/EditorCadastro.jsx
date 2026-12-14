import { useState } from 'react';
import { patch, post } from '../api';
import { Campo, Carregando, ErroMsg, useCarregar, useEnvio } from './comum';
import { lerNumero } from '../formato';

// Busca sem acento, sem maiúscula e sem traço/espaço: "cb21" acha "CB-21"
const simples = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const compacto = (v) => simples(v).replace(/[^a-z0-9]/g, '');

/**
 * Editor genérico de cadastro: lista + formulário de inclusão/alteração + ativar/desativar.
 * campos: [{ k, rotulo, tipo: 'texto'|'textoLongo'|'numero'|'select'|'bool', opcoes: [[valor, rotulo]], obrigatorio, soNovo, dica, largura }]
 * colunas: [{ k, rotulo, fmt?(valor, linha), num? }]
 */
export function EditorCadastro({ titulo, rotaLista, rotaNovo, rotaAlterar, campos, colunas, podeEditar, transformar, aviso, acoesExtras, previa, aoSalvar, versao = 0, buscaExemplo = '' }) {
  const lista = useCarregar(rotaLista, [versao]);
  const [busca, setBusca] = useState('');
  const [situacao, setSituacao] = useState('ATIVOS');
  const [editando, setEditando] = useState(null); // null = fechado, {} = novo, linha = alterar
  const [valores, setValores] = useState({});
  const [erros, setErros] = useState({});
  const envio = useEnvio();
  const [avisosSalvo, setAvisosSalvo] = useState(null); // { nome, avisos } do último registro salvo

  const abrir = (linha) => {
    envio.limpar(); setErros({}); setAvisosSalvo(null);
    setEditando(linha || {});
    setValores(Object.fromEntries(campos.map((c) => {
      const v = linha ? linha[c.k] : c.padrao;
      if (c.tipo === 'bool') return [c.k, !!v];
      if (v === null || v === undefined) return [c.k, ''];
      return [c.k, c.escala ? String(Math.round(Number(v) * c.escala * 1e6) / 1e6).replace('.', ',') : c.tipo === 'numero' ? String(v).replace('.', ',') : String(v)];
    })));
  };

  const salvar = async (e) => {
    e.preventDefault();
    const novo = !editando.id;
    const corpo = {}; const errs = {};
    for (const c of campos) {
      if (!novo && c.soNovo) continue;
      if (c.visivel && !c.visivel(valores)) continue;
      const bruto = valores[c.k];
      if (c.tipo === 'bool') { corpo[c.k] = !!bruto; continue; }
      const txt = String(bruto ?? '').trim();
      if (!txt) {
        if (c.obrigatorio === 'novo' ? novo : c.obrigatorio) errs[c.k] = 'Obrigatório';
        continue;
      }
      if (c.tipo === 'numero') {
        const n = lerNumero(txt);
        if (Number.isNaN(n)) { errs[c.k] = 'Número inválido'; continue; }
        corpo[c.k] = c.escala ? n / c.escala : n;
      } else if (c.tipo === 'select' && c.numerico) corpo[c.k] = Number(txt);
      else corpo[c.k] = txt;
    }
    setErros(errs);
    if (Object.keys(errs).length) return;
    const final = transformar ? transformar(corpo, novo) : corpo;
    if (!novo) for (const k of Object.keys(final)) if (String(final[k] ?? '') === String(editando[k] ?? '') && typeof final[k] !== 'boolean') delete final[k];
    if (!novo && Object.keys(final).length === 0) { setEditando(null); return; }
    const r = await envio.enviar(() => (novo ? post(rotaNovo, final) : patch(rotaAlterar(editando.id), final)));
    if (r) {
      setEditando(null); lista.recarregar();
      setAvisosSalvo(r.avisos && r.avisos.length ? { nome: r.codigo || r.nome || r.descricao || '', avisos: r.avisos } : null);
      if (aoSalvar) aoSalvar(r, novo);
    }
  };

  const alternarAtivo = async (linha) => {
    const r = await envio.enviar(() => patch(rotaAlterar(linha.id), { ativo: !linha.ativo }));
    if (r) { lista.recarregar(); if (aoSalvar) aoSalvar(r, false); }
  };

  const termo = simples(busca.trim()); const termoC = compacto(busca);
  const filtrados = (lista.dados || []).filter((l) => {
    if (situacao === 'ATIVOS' && !l.ativo) return false;
    if (situacao === 'INATIVOS' && l.ativo) return false;
    if (!termo) return true;
    const textos = colunas.map((c) => l[c.k]).filter((v) => v !== null && v !== undefined && typeof v !== 'object');
    return textos.some((v) => simples(v).includes(termo) || (termoC && compacto(v).includes(termoC)));
  });

  return (
    <div>
      <div className="entre" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>{titulo}</h2>
        {podeEditar && !editando && <button onClick={() => abrir(null)}>+ Incluir</button>}
      </div>
      {aviso}
      {avisosSalvo && !editando && (
        <div className="cartao" role="alert" style={{ borderLeft: '4px solid #d97706', background: 'var(--aviso-fundo)' }}>
          <div className="entre"><strong>⚠ Salvo, mas confira o cadastro de {avisosSalvo.nome}:</strong><button type="button" className="link" onClick={() => setAvisosSalvo(null)}>fechar</button></div>
          <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>{avisosSalvo.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
        </div>
      )}
      {!editando && <ErroMsg erro={envio.erro} />}
      {editando && (
        <form className="cartao" style={{ background: 'var(--superficie-2)' }} onSubmit={salvar}>
          <h3>{editando.id ? `Alterar ${editando.codigo || editando.nome || editando.descricao || ''}` : 'Incluir'}</h3>
          <ErroMsg erro={envio.erro} />
          <div className="grade g3" style={{ gap: '0 14px' }}>
            {campos.filter((c) => (!c.soNovo || !editando.id) && (!c.visivel || c.visivel(valores))).map((c) => (
              <Campo key={c.k} rotulo={c.rotulo} obrigatorio={c.obrigatorio === 'novo' ? !editando.id : c.obrigatorio} erro={erros[c.k]} dica={c.dica}>
                {c.tipo === 'bool' ? (
                  <label className="linha" style={{ fontWeight: 400 }}><input type="checkbox" checked={!!valores[c.k]} onChange={(e) => setValores({ ...valores, [c.k]: e.target.checked })} /> Sim</label>
                ) : c.tipo === 'select' ? (
                  <select value={valores[c.k]} onChange={(e) => setValores({ ...valores, [c.k]: e.target.value })}>
                    {!c.obrigatorio && <option value="">—</option>}
                    {c.obrigatorio && !valores[c.k] && <option value="">Selecione…</option>}
                    {c.opcoes.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                  </select>
                ) : c.tipo === 'textoLongo' ? (
                  <textarea value={valores[c.k]} rows={8} placeholder={c.placeholder} style={{ width: '100%', fontFamily: 'monospace' }}
                    onChange={(e) => setValores({ ...valores, [c.k]: e.target.value })} />
                ) : (
                  <input value={valores[c.k]} inputMode={c.tipo === 'numero' ? 'decimal' : undefined} type={c.senha ? 'password' : 'text'}
                    autoComplete={c.senha ? 'new-password' : 'off'} onChange={(e) => setValores({ ...valores, [c.k]: e.target.value })} />
                )}
              </Campo>
            ))}
          </div>
          {previa && previa(valores)}
          <div className="linha">
            <button type="submit" disabled={envio.enviando}>{envio.enviando ? 'Salvando…' : 'Salvar'}</button>
            <button type="button" className="secundario" onClick={() => setEditando(null)}>Cancelar</button>
          </div>
        </form>
      )}
      {lista.carregando && !lista.dados ? <Carregando /> : lista.erro ? <ErroMsg erro={lista.erro} /> : (
        <>
        <div className="filtros busca-cadastro">
          <input type="search" placeholder={buscaExemplo ? `Buscar (ex.: ${buscaExemplo})` : 'Buscar'} value={busca} onChange={(e) => setBusca(e.target.value)} aria-label={`Buscar em ${titulo}`} />
          <select value={situacao} onChange={(e) => setSituacao(e.target.value)} aria-label="Situação">
            <option value="ATIVOS">Só ativos</option>
            <option value="INATIVOS">Só inativos</option>
            <option value="TODOS">Todos</option>
          </select>
          <span className="sub">{filtrados.length} de {lista.dados.length}</span>
        </div>
        <div className="cartao" style={{ padding: 0 }}>
          <div className="tabela-envolve">
            <table>
              <thead><tr>{colunas.map((c) => <th key={c.k} className={c.num ? 'num' : ''}>{c.rotulo}</th>)}<th>Situação</th>{podeEditar && <th />}</tr></thead>
              <tbody>
                {filtrados.map((l) => (
                  <tr key={l.id} style={l.ativo ? undefined : { color: 'var(--texto-apagado)' }}>
                    {colunas.map((c) => <td key={c.k} className={c.num ? 'num' : ''}>{c.fmt ? c.fmt(l[c.k], l) : l[c.k] ?? '—'}</td>)}
                    <td>{l.ativo ? <span className="selo ok">Ativo</span> : <span className="selo neutro">Inativo</span>}</td>
                    {podeEditar && (
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="link" onClick={() => abrir(l)}>Alterar</button>{' · '}
                        <button className="link" disabled={envio.enviando} onClick={() => alternarAtivo(l)}>{l.ativo ? 'Desativar' : 'Reativar'}</button>
                        {acoesExtras && acoesExtras(l) && <>{' · '}{acoesExtras(l)}</>}
                      </td>
                    )}
                  </tr>
                ))}
                {filtrados.length === 0 && <tr><td colSpan={colunas.length + 2} className="vazio">{lista.dados.length === 0 ? 'Nenhum registro.' : 'Nenhum registro com essa busca.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}
    </div>
  );
}
