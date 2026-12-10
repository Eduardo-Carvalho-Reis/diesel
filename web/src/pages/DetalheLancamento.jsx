import { Fragment } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { post } from '../api';
import { useSessao } from '../sessao';
import { AcaoComMotivo, Cabecalho, Carregando, ErroMsg, FotoAnexo, Selo, useCarregar, useEnvio } from '../components/comum';
import { dataHora, litros, litrosSinal, NOME_TIPO, numero } from '../formato';

const NOME_ACAO = { CRIAR: 'Lançado', ESTORNAR: 'Estornado', APROVAR: 'Aprovado', REJEITAR: 'Rejeitado' };

export function DetalheLancamento() {
  const { id } = useParams();
  const navegar = useNavigate();
  const ctx = useOutletContext();
  const { usuario, pode } = useSessao();
  const det = useCarregar(`/movimentos/${id}`, [id]);
  const envio = useEnvio();

  if (det.carregando && !det.dados) return <Carregando />;
  if (det.erro) return <ErroMsg erro={det.erro} />;
  const { movimento: m, nomes: n, estorno, historico, anexos = [] } = det.dados;

  const agir = async (rota, corpo) => {
    const r = await envio.enviar(() => post(`/movimentos/${m.id}/${rota}`, corpo));
    if (r) { det.recarregar(); ctx?.recarregarPendentes?.(); if (rota === 'estorno' && r.movimento) navegar(`/lancamentos/${r.movimento.id}`); }
  };

  const ajuste = m.tipo === 'CORRECAO' ? (m.reservatorio_origem_id ? -m.litros : Number(m.litros)) : null;
  const podeEstornar = pode.estornar && m.status === 'EFETIVADO' && !estorno && !['ESTORNO', 'SALDO_INICIAL'].includes(m.tipo);
  const podeDecidir = pode.aprovar && m.status === 'PENDENTE' && m.criado_por_id !== usuario.id;

  const linhas = [
    ['Data e hora', dataHora(m.data_hora)],
    ['Tipo', NOME_TIPO[m.tipo]],
    m.tipo === 'ESTORNO' && ['Estorna o lançamento', <Link to={`/lancamentos/${m.movimento_original_id}`}>nº {m.movimento_original_id}</Link>],
    ['Litros', ajuste !== null ? litrosSinal(ajuste) : litros(m.litros)],
    n.origem && ['Sai de', n.origem],
    n.destino && ['Entra em', n.destino],
    n.fornecedor && ['Fornecedor', n.fornecedor],
    n.nota_fiscal && ['Nota fiscal', `${n.nota_fiscal.numero}/${n.nota_fiscal.serie} — ${litros(n.nota_fiscal.litros_nf)}, R$ ${numero(n.nota_fiscal.valor_total)} (R$ ${numero(n.nota_fiscal.preco_unitario, 4)}/L)`],
    n.equipamento && ['Equipamento', `${n.equipamento.codigo} — ${n.equipamento.descricao}`],
    m.leitura_medidor !== null && m.leitura_medidor !== undefined && [n.equipamento?.medidor === 'ODOMETRO' ? 'Odômetro' : 'Horímetro', numero(m.leitura_medidor, 1)],
    n.operador && ['Operador', n.operador],
    n.centro_custo && ['Centro de custo', n.centro_custo],
    n.motivo && ['Motivo', n.motivo],
    m.justificativa && ['Justificativa', m.justificativa],
    m.observacao && ['Observação', m.observacao],
    ['Lançado por', `${n.criado_por} em ${dataHora(m.criado_em)}${m.origem_registro === 'APP' ? ' (celular)' : ''}`],
    n.decidido_por && [m.status === 'REJEITADO' ? 'Rejeitado por' : 'Aprovado por', `${n.decidido_por} em ${dataHora(m.decidido_em)}${m.decisao_obs ? ` — ${m.decisao_obs}` : ''}`],
  ].filter(Boolean);

  return (
    <>
      <Cabecalho titulo={`Lançamento nº ${m.id}`} sub={<Link to="/lancamentos">← Voltar aos lançamentos</Link>}>
        {estorno ? <span className="selo neutro">Estornado</span> : <Selo valor={m.status} />}
      </Cabecalho>
      <ErroMsg erro={envio.erro} />
      {estorno && (
        <div className="msg aviso">Este lançamento foi estornado pelo <Link to={`/lancamentos/${estorno.id}`}>nº {estorno.id}</Link>: {estorno.justificativa}</div>
      )}
      {m.status === 'PENDENTE' && (
        <div className="msg aviso">
          Correção aguardando aprovação: ainda não altera o saldo.
          {pode.aprovar && m.criado_por_id === usuario.id && ' Outro gestor precisa aprovar, porque foi você que lançou.'}
        </div>
      )}
      <div className="grade g2">
        <div className="cartao detalhe">
          <dl>{linhas.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
          {anexos.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <h3>Fotos</h3>
              <div className="linha">{anexos.map((a) => <FotoAnexo key={a.id} anexo={a} />)}</div>
            </div>
          )}
        </div>
        <div>
          {(podeEstornar || podeDecidir) && (
            <div className="cartao">
              <h2>Ações</h2>
              {podeDecidir && (
                <div className="linha" style={{ alignItems: 'flex-start' }}>
                  <button className="ok" disabled={envio.enviando} onClick={() => agir('aprovar', {})}>Aprovar correção</button>
                  <AcaoComMotivo botao="Rejeitar" classe="perigo" rotulo="Motivo da rejeição" enviando={envio.enviando} aoConfirmar={(t) => agir('rejeitar', { observacao: t })} />
                </div>
              )}
              {podeEstornar && (
                <>
                  <p className="sub" style={{ marginBottom: 10 }}>O estorno anula este lançamento por completo, no mesmo horário, e fica registrado. Lançamentos nunca são apagados.</p>
                  <AcaoComMotivo botao="Estornar lançamento" classe="perigo" rotulo="Motivo do estorno" placeholder="ex.: litros digitados errado, equipamento trocado"
                    enviando={envio.enviando} aoConfirmar={(t) => agir('estorno', { justificativa: t })} />
                </>
              )}
            </div>
          )}
          <div className="cartao">
            <h2>Histórico</h2>
            <table>
              <tbody>
                {historico.map((h, i) => (
                  <tr key={i}><td>{dataHora(h.criado_em)}</td><td>{NOME_ACAO[h.acao] || h.acao}</td><td>{h.usuario}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
