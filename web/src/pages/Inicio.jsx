import { Link, useNavigate } from 'react-router-dom';
import { useSessao } from '../sessao';
import { Cabecalho, Carregando, ErroMsg, Selo, useCarregar } from '../components/comum';
import { dataHora, litros, litrosSinal, NOME_TIPO, pctSimples } from '../formato';

export function Inicio() {
  const { obra, pode } = useSessao();
  const navegar = useNavigate();
  const saldos = useCarregar(`/obras/${obra.id}/saldos`);
  const iniciais = useCarregar(`/obras/${obra.id}/movimentos?tipo=SALDO_INICIAL&por_pagina=50`);
  const ultimos = useCarregar(`/obras/${obra.id}/movimentos?por_pagina=10`);
  const alertas = useCarregar(`/obras/${obra.id}/medicoes?situacao=ALERTA`);
  const pend = useCarregar(pode.aprovar ? `/obras/${obra.id}/aprovacoes` : null);

  if (saldos.carregando) return <Carregando />;
  if (saldos.erro) return <ErroMsg erro={saldos.erro} />;
  const comInicial = new Set((iniciais.dados?.itens || []).map((m) => m.reservatorio_destino_id));
  const semInicial = saldos.dados.filter((s) => !comInicial.has(s.reservatorio_id));

  return (
    <>
      <Cabecalho titulo="Início" sub="Saldos calculados a partir de todos os lançamentos efetivados.">
        <Link className="botao" to="/novo">+ Novo lançamento</Link>
        <Link className="botao secundario" to="/medicoes">Medir régua</Link>
      </Cabecalho>

      {pode.verTodos && !iniciais.carregando && semInicial.length > 0 && (
        <div className="msg aviso">
          <strong>Falta o saldo inicial de: {semInicial.map((s) => s.codigo).join(', ')}.</strong> Nenhum lançamento pode ser feito
          nesses reservatórios antes da medição de régua inicial.{' '}
          {pode.saldoInicial ? <Link to="/saldo-inicial">Lançar saldo inicial</Link> : 'Peça ao gestor da obra.'}
        </div>
      )}
      {pend.dados && pend.dados.length > 0 && (
        <div className="msg aviso">
          <strong>{pend.dados.length} correção(ões) aguardando aprovação.</strong> <Link to="/aprovacoes">Ver aprovações</Link>
        </div>
      )}

      <div className="grade g3" style={{ marginBottom: 18 }}>
        {saldos.dados.map((s) => {
          const oc = Number(s.ocupacao);
          return (
            <div key={s.reservatorio_id} className="res-cartao">
              <div className="entre">
                <strong>{s.codigo}</strong>
                <span className="selo neutro">{s.tipo === 'TANQUE' ? 'Tanque fixo' : 'Comboio'}</span>
              </div>
              <div className="valor num" style={{ textAlign: 'left' }}>{litros(s.saldo_l)}</div>
              <div className={`barra ${oc >= 0.9 ? 'cheia' : oc <= 0.1 ? 'baixa' : ''}`}><div style={{ width: `${Math.min(100, Math.max(0, oc * 100))}%` }} /></div>
              <div className="res-info"><span>{pctSimples(oc)} de {litros(s.capacidade_l)}</span><span>livre {litros(s.espaco_livre_l)}</span></div>
            </div>
          );
        })}
      </div>

      <div className="grade g2">
        <div className="cartao">
          <div className="entre"><h2>Últimos lançamentos</h2><Link to="/lancamentos">Ver todos</Link></div>
          {ultimos.carregando ? <Carregando /> : (
            <table>
              <tbody>
                {(ultimos.dados?.itens || []).map((m) => (
                  <tr key={m.id} className={`clicavel ${m.status === 'REJEITADO' ? 'riscado' : ''}`} onClick={() => navegar(`/lancamentos/${m.id}`)}>
                    <td>{dataHora(m.data_hora)}</td>
                    <td>{NOME_TIPO[m.tipo]}{m.equipamento ? ` · ${m.equipamento}` : ''}</td>
                    <td className="num">{m.tipo === 'CORRECAO' && m.reservatorio_origem_id ? litrosSinal(-m.litros) : litros(m.litros)}</td>
                    <td>{m.status !== 'EFETIVADO' && <Selo valor={m.status} />}</td>
                  </tr>
                ))}
                {ultimos.dados?.itens.length === 0 && <tr><td className="vazio">Nenhum lançamento ainda.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
        <div className="cartao">
          <div className="entre"><h2>Medições fora da tolerância</h2><Link to="/medicoes">Ver medições</Link></div>
          {alertas.carregando ? <Carregando /> : (
            <table>
              <tbody>
                {(alertas.dados || []).slice(0, 8).map((m) => (
                  <tr key={m.id}>
                    <td>{dataHora(m.data_hora)}</td>
                    <td>{m.reservatorio}</td>
                    <td className="num">medido {litros(m.volume_medido_l)}</td>
                    <td className="num"><span className="selo alerta">{litrosSinal(m.diferenca_l)}</span></td>
                  </tr>
                ))}
                {alertas.dados?.length === 0 && <tr><td className="vazio">Nenhuma medição em alerta.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}
