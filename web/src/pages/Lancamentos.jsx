import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useSessao } from '../sessao';
import { Cabecalho, Carregando, ErroMsg, Selo, useCarregar } from '../components/comum';
import { useReferencias } from '../components/referencias';
import { dataHora, litros, litrosSinal, NOME_TIPO, numero } from '../formato';

const POR_PAGINA = 50;

export function Lancamentos() {
  const { obra } = useSessao();
  const navegar = useNavigate();
  const [params, setParams] = useSearchParams();
  const { ref } = useReferencias(obra.id);
  const [form, setForm] = useState(() => Object.fromEntries(['de', 'ate', 'tipo', 'reservatorio_id', 'equipamento_id', 'status'].map((k) => [k, params.get(k) || ''])));
  const pagina = Number(params.get('pagina') || 1);

  const query = new URLSearchParams({ ...Object.fromEntries([...params].filter(([, v]) => v)), por_pagina: POR_PAGINA });
  const lista = useCarregar(`/obras/${obra.id}/movimentos?${query}`);
  const filtrarPorRes = !!params.get('reservatorio_id');

  const aplicar = (e) => {
    e.preventDefault();
    setParams(Object.fromEntries(Object.entries(form).filter(([, v]) => v)));
  };
  const mudar = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const totalPaginas = lista.dados ? Math.max(1, Math.ceil(lista.dados.total / POR_PAGINA)) : 1;

  const efeito = (m) => {
    if (m.tipo === 'CORRECAO') return litrosSinal(m.reservatorio_origem_id ? -m.litros : m.litros);
    return litros(m.litros);
  };
  const caminho = (m) => {
    const o = m.origem || (m.tipo === 'ENTRADA' ? m.fornecedor : '');
    const d = m.destino || (m.tipo === 'ABASTECIMENTO' ? m.equipamento : '');
    return [o, d].filter(Boolean).join(' → ');
  };

  return (
    <>
      <Cabecalho titulo="Lançamentos" sub="Todos os movimentos de diesel da obra. Clique numa linha para ver o detalhe, estornar ou aprovar.">
        <Link className="botao" to="/novo">+ Novo lançamento</Link>
      </Cabecalho>

      <form className="cartao filtros" onSubmit={aplicar}>
        <div className="grade g4" style={{ gap: 12 }}>
          <div className="campo"><label>De</label><input type="date" value={form.de} onChange={mudar('de')} /></div>
          <div className="campo"><label>Até</label><input type="date" value={form.ate} onChange={mudar('ate')} /></div>
          <div className="campo"><label>Tipo</label>
            <select value={form.tipo} onChange={mudar('tipo')}>
              <option value="">Todos</option>
              {Object.entries(NOME_TIPO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="campo"><label>Situação</label>
            <select value={form.status} onChange={mudar('status')}>
              <option value="">Todas</option><option value="EFETIVADO">Efetivado</option>
              <option value="PENDENTE">Aguardando aprovação</option><option value="REJEITADO">Rejeitado</option>
            </select>
          </div>
          <div className="campo"><label>Reservatório</label>
            <select value={form.reservatorio_id} onChange={mudar('reservatorio_id')}>
              <option value="">Todos</option>
              {ref?.reservatorios?.map((r) => <option key={r.id} value={r.id}>{r.codigo}</option>)}
            </select>
          </div>
          <div className="campo"><label>Equipamento</label>
            <select value={form.equipamento_id} onChange={mudar('equipamento_id')}>
              <option value="">Todos</option>
              {ref?.equipamentos?.map((e) => <option key={e.id} value={e.id}>{e.codigo} — {e.descricao}</option>)}
            </select>
          </div>
          <div className="linha" style={{ gridColumn: 'span 2', marginBottom: 12 }}>
            <button type="submit">Filtrar</button>
            <button type="button" className="secundario" onClick={() => { setForm({ de: '', ate: '', tipo: '', reservatorio_id: '', equipamento_id: '', status: '' }); setParams({}); }}>Limpar</button>
          </div>
        </div>
        {!filtrarPorRes && <div className="dica" style={{ color: 'var(--texto-2)', fontSize: 12 }}>Escolha um reservatório para ver o saldo após cada lançamento.</div>}
      </form>

      <ErroMsg erro={lista.erro} />
      {lista.carregando && !lista.dados ? <Carregando /> : lista.dados && (
        <div className="cartao" style={{ padding: 0 }}>
          <div className="tabela-envolve">
            <table>
              <thead>
                <tr>
                  <th>Nº</th><th>Data e hora</th><th>Tipo</th><th>Origem → destino</th><th>Leitura</th>
                  <th className="num">Litros</th>{filtrarPorRes && <th className="num">Saldo após</th>}<th>Situação</th><th>Lançado por</th>
                </tr>
              </thead>
              <tbody>
                {lista.dados.itens.map((m) => (
                  <tr key={m.id} className={`clicavel ${m.status === 'REJEITADO' || m.estornado_por_id ? 'riscado' : ''}`} onClick={() => navegar(`/lancamentos/${m.id}`)}>
                    <td>{m.id}</td>
                    <td>{dataHora(m.data_hora)}</td>
                    <td>{NOME_TIPO[m.tipo]}</td>
                    <td>{caminho(m)}</td>
                    <td className="num">{m.leitura_medidor !== null ? numero(m.leitura_medidor, 1) : ''}</td>
                    <td className="num">{efeito(m)}</td>
                    {filtrarPorRes && <td className="num">{m.saldo_apos_l !== null && m.saldo_apos_l !== undefined ? litros(m.saldo_apos_l) : '—'}</td>}
                    <td>{m.estornado_por_id ? <span className="selo neutro">Estornado</span> : <Selo valor={m.status} />}</td>
                    <td>{m.criado_por}</td>
                  </tr>
                ))}
                {lista.dados.itens.length === 0 && <tr><td colSpan={9} className="vazio">Nenhum lançamento encontrado.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="entre" style={{ padding: '12px 16px' }}>
            <span style={{ color: 'var(--texto-2)' }}>{lista.dados.total} lançamento(s)</span>
            <div className="linha">
              <button className="secundario" disabled={pagina <= 1} onClick={() => setParams({ ...Object.fromEntries(params), pagina: pagina - 1 })}>Anterior</button>
              <span>Página {pagina} de {totalPaginas}</span>
              <button className="secundario" disabled={pagina >= totalPaginas} onClick={() => setParams({ ...Object.fromEntries(params), pagina: pagina + 1 })}>Próxima</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
