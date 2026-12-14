import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSessao } from '../sessao';
import { Cabecalho, Carregando, ErroMsg, useCarregar } from '../components/comum';
import { Barras, Colunas } from '../components/Graficos';
import { data, dataHora, hojeLocal, litros, moeda, numero, pct, pctSimples, preco, somarDias } from '../formato';

const PERIODOS = [{ dias: 7, nome: '7 dias' }, { dias: 30, nome: '30 dias' }, { dias: 90, nome: '90 dias' }];

function Indicador({ rotulo, valor, sub, alerta }) {
  return (
    <div className={`indicador ${alerta ? 'alerta' : ''}`}>
      <span>{rotulo}</span>
      <strong>{valor}</strong>
      {sub && <small>{sub}</small>}
    </div>
  );
}

const COR = { alta: ['var(--msg-erro-texto)', 'var(--alerta-fundo)', 'Grave'], media: ['var(--msg-aviso-texto)', 'var(--aviso-fundo)', 'Atenção'], info: ['var(--texto-2)', 'var(--superficie-2)', 'Aviso'] };

/** Parâmetros errados e lançamentos que pedem conferência: fica no topo para chamar atenção. */
function QuadroAlertas({ alertas }) {
  const [todos, setTodos] = useState(false);
  if (!alertas || !alertas.length) return <div className="cartao" style={{ borderLeft: '4px solid #12b76a' }}><strong>✓ Nenhum parâmetro errado encontrado.</strong> <span className="sub">Cadastros, abastecimentos e régua sem alerta.</span></div>;
  const graves = alertas.filter((a) => a.gravidade === 'alta').length;
  const lista = todos ? alertas : alertas.slice(0, 6);
  return (
    <div className="cartao" role="alert" style={{ borderLeft: `4px solid ${graves ? '#b42318' : '#d97706'}` }}>
      <h3 style={{ marginTop: 0 }}>⚠ {alertas.length} alerta(s){graves ? ` · ${graves} grave(s)` : ''}</h3>
      <div style={{ display: 'grid', gap: 8 }}>
        {lista.map((a, i) => { const [cor, fundo, nome] = COR[a.gravidade]; return (
          <div key={i} style={{ background: fundo, borderRadius: 8, padding: '8px 12px', borderLeft: `3px solid ${cor}` }}>
            <div className="entre"><strong style={{ color: cor }}>{nome}: {a.titulo}</strong>{a.link && <Link to={a.link} className="link">{a.link.startsWith('/lancamentos') ? 'Ver lançamento' : a.link === '/medicoes' ? 'Medir régua' : 'Corrigir cadastro'}</Link>}</div>
            <div style={{ fontSize: 14 }}>{a.mensagem}</div>
          </div>
        ); })}
      </div>
      {alertas.length > 6 && <button type="button" className="link" style={{ marginTop: 8 }} onClick={() => setTodos(!todos)}>{todos ? 'Mostrar menos' : `Ver todos os ${alertas.length}`}</button>}
    </div>
  );
}

export function Painel() {
  const { obra } = useSessao();
  const [dias, setDias] = useState(30);
  const ate = hojeLocal(); const de = somarDias(ate, -(dias - 1));
  const p = useCarregar(`/obras/${obra.id}/painel?de=${de}&ate=${ate}`);
  if (p.carregando && !p.dados) return <Carregando />;
  if (p.erro) return <ErroMsg erro={p.erro} />;
  const { indicadores: k, saldos, dias: serie, equipamentos, tolerancia_consumo: tol, alertas } = p.dados;
  const lPorDia = (v) => `${numero(v, 0)} L`;

  return (
    <>
      <Cabecalho titulo="Painel" sub={`${data(de)} a ${data(ate)} · custos pelo custo médio ponderado do diesel na obra`}>
        <div className="abas" style={{ margin: 0 }}>
          {PERIODOS.map((x) => <button key={x.dias} className={dias === x.dias ? 'ativa' : ''} onClick={() => setDias(x.dias)}>{x.nome}</button>)}
        </div>
        <Link className="botao secundario" to="/relatorios">Relatórios</Link>
      </Cabecalho>

      <QuadroAlertas alertas={alertas} />

      <div className="indicadores">
        <Indicador rotulo="Estoque na obra" valor={litros(k.estoque_l)} sub={`${moeda(k.estoque_valor)}${k.dias_de_estoque !== null ? ` · dá para ${numero(k.dias_de_estoque, 1)} dias` : ''}`} />
        <Indicador rotulo="Custo médio do litro" valor={preco(k.custo_medio)} sub={k.ultimo_preco_nf !== null ? `última NF ${preco(k.ultimo_preco_nf)} em ${data(k.ultimo_preco_em)}` : 'sem nota fiscal ainda'} />
        <Indicador rotulo="Consumido no período" valor={litros(k.consumo_l)} sub={`${moeda(k.consumo_valor)} · ${k.abastecimentos} abastecimentos · ${lPorDia(k.consumo_medio_dia_l)}/dia`} />
        <Indicador rotulo="Recebido no período" valor={litros(k.entradas_l)} sub={k.terceiros_l ? `${litros(k.terceiros_l)} foram para agregados/terceiros` : 'nada para agregados/terceiros'} />
        <Indicador rotulo="Pendências" valor={k.correcoes_pendentes + k.medicoes_alerta + k.abastecimentos_fora_padrao}
          alerta={k.correcoes_pendentes + k.medicoes_alerta > 0}
          sub={`${k.correcoes_pendentes} correção(ões) para aprovar · ${k.medicoes_alerta} medição(ões) em alerta · ${k.abastecimentos_fora_padrao} abastecimento(s) fora do padrão`} />
      </div>

      <div className="cartao">
        <h3 style={{ marginTop: 0 }}>Consumo por dia (litros)</h3>
        <Colunas formatar={lPorDia} rotuloX={(d) => d.rotulo.slice(0, 5)}
          dados={serie.map((d) => ({ rotulo: data(d.data), valor: d.consumo, dica: data(d.data), extra: `${moeda(d.custo)}${d.entradas ? ` · recebido ${litros(d.entradas)}` : ''}` }))} />
      </div>

      <div className="grade g2" style={{ alignItems: 'start' }}>
        <div className="cartao">
          <h3 style={{ marginTop: 0 }}>Litros por equipamento (10 maiores)</h3>
          {equipamentos.length ? (
            <>
              <Barras formatar={(v) => litros(v)} dados={equipamentos.map((e) => ({ rotulo: e.codigo, valor: e.litros, dica: e.descricao }))} />
              <div className="tabela-envolve" style={{ marginTop: 14 }}>
                <table>
                  <thead><tr><th>Equipamento</th><th className="num">Consumo</th><th className="num">Padrão</th><th className="num">Desvio</th><th className="num">Custo</th></tr></thead>
                  <tbody>
                    {equipamentos.map((e) => (
                      <tr key={e.codigo}>
                        <td><strong>{e.codigo}</strong> {e.descricao}</td>
                        <td className="num">{e.consumo !== null ? `${numero(e.consumo)} ${e.unidade}` : '—'}</td>
                        <td className="num">{e.padrao === null ? 'Sem medidor' : `${numero(e.padrao)} ${e.unidade}`}</td>
                        <td className="num">{e.desvio !== null ? <span className={`selo ${Math.abs(e.desvio) > tol ? 'alerta' : 'ok'}`}>{Math.abs(e.desvio) > tol ? '⚠ ' : ''}{pct(e.desvio)}</span> : '—'}</td>
                        <td className="num">{moeda(e.valor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : <p className="vazio">Nenhum abastecimento no período.</p>}
        </div>
        <div className="cartao">
          <h3 style={{ marginTop: 0 }}>Reservatórios</h3>
          <table>
            <thead><tr><th>Reservatório</th><th className="num">Saldo</th><th className="num">Ocupação</th><th>Última régua</th></tr></thead>
            <tbody>
              {saldos.map((s) => (
                <tr key={s.reservatorio_id}>
                  <td><strong>{s.codigo}</strong> {s.tipo === 'TANQUE' ? 'Tanque' : 'Comboio'}</td>
                  <td className="num">{litros(s.saldo_l)}</td>
                  <td className="num">{pctSimples(s.ocupacao)}</td>
                  <td>{s.ultima_medicao ? (
                    <>{dataHora(s.ultima_medicao.data_hora)} · <span className={`selo ${s.ultima_medicao.situacao === 'ALERTA' ? 'alerta' : 'ok'}`}>{s.ultima_medicao.situacao === 'ALERTA' ? '⚠ ' : ''}dif. {litros(s.ultima_medicao.diferenca_l)}</span></>
                  ) : <span className="sub">nenhuma medição</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
