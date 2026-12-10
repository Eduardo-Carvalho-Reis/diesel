import { Fragment, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { post } from '../api';
import { useSessao } from '../sessao';
import { AcaoComMotivo, Cabecalho, Campo, Carregando, ErroMsg, Selo, useCarregar, useEnvio } from '../components/comum';
import { SelectReservatorio, useReferencias } from '../components/referencias';
import { agoraLocal, data as fData, dataHora, hojeLocal, litros, litrosSinal, somarDias } from '../formato';
import { lerMedicao } from '../regua';
import { CamposRegua } from './Medicoes';

// ------------------------------------------------------------------ saldo inicial
export function SaldoInicial() {
  const { obra, usuario } = useSessao();
  const { ref, atualizar } = useReferencias(obra.id);
  const [desfazer, setDesfazer] = useState(null);
  const envioDesfazer = useEnvio();
  const iniciais = useCarregar(`/obras/${obra.id}/movimentos?tipo=SALDO_INICIAL&por_pagina=50`);
  const [f, setF] = useState({ reservatorio_id: '', data_hora: agoraLocal(), volume: '', regua_cm: '', observacao: '' });
  const [erro, setErro] = useState(null);
  const envio = useEnvio();
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? e.target.value : e });
  if (!ref || iniciais.carregando) return <Carregando />;
  // Saldo inicial desfeito pelo administrador (estornado) fica só no histórico de lançamentos
  const feitos = new Map((iniciais.dados?.itens || []).filter((m) => !m.estornado_por_id).map((m) => [m.reservatorio_destino_id, m]));
  const confirmarDesfazer = async (justificativa) => {
    const r = await envioDesfazer.enviar(() => post(`/movimentos/${desfazer.id}/estorno`, { justificativa }));
    if (r) { setDesfazer(null); iniciais.recarregar(); atualizar(); }
  };
  const faltam = ref.reservatorios.filter((r) => !feitos.has(r.id));

  const enviar = async (e) => {
    e.preventDefault();
    if (!f.reservatorio_id) return setErro('Escolha o reservatório.');
    const res = ref.reservatorios.find((x) => x.id === Number(f.reservatorio_id));
    const m = lerMedicao(res, f.volume, f.regua_cm);
    if (m.erro) return setErro(m.erro);
    setErro(null);
    if (!window.confirm(`Gravar o saldo inicial de ${litros(m.litros)} no ${res.codigo} em ${dataHora(f.data_hora.replace('T', ' '))}?\n\nDepois de gravado, ele não pode ser alterado. Só o administrador pode desfazê-lo, e apenas enquanto o reservatório não tiver outros lançamentos.`)) return;
    const r = await envio.enviar(() => post(`/obras/${obra.id}/saldo-inicial`, {
      reservatorio_id: Number(f.reservatorio_id), data_hora: f.data_hora, ...m.corpo, observacao: f.observacao.trim() || undefined,
    }));
    if (r) { iniciais.recarregar(); atualizar(); setF({ ...f, reservatorio_id: '', volume: '', regua_cm: '' }); }
  };

  return (
    <>
      <Cabecalho titulo="Saldo inicial" sub="A medição de régua real que dá a partida em cada reservatório. É feita uma única vez e não pode ser alterada. Só o administrador pode desfazer um saldo digitado errado, e apenas enquanto o reservatório não tiver nenhum outro lançamento." />
      <div className="grade g2" style={{ alignItems: 'start' }}>
        <div className="cartao">
          <h2>Reservatórios</h2>
          <table>
            <thead><tr><th>Reservatório</th><th>Data e hora</th><th className="num">Saldo inicial</th>{usuario.admin && <th />}</tr></thead>
            <tbody>
              {ref.reservatorios.map((r) => {
                const m = feitos.get(r.id);
                return (
                  <tr key={r.id}>
                    <td>{r.codigo}</td>
                    <td>{m ? <Link to={`/lancamentos/${m.id}`}>{dataHora(m.data_hora)}</Link> : <span className="selo aviso">Falta lançar</span>}</td>
                    <td className="num">{m ? litros(m.litros) : '—'}</td>
                    {usuario.admin && <td>{m && <button className="link" onClick={() => { envioDesfazer.limpar(); setDesfazer(m); }}>Desfazer</button>}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {envioDesfazer.resultado && !desfazer && <div className="msg ok" style={{ marginTop: 12 }}>Saldo inicial desfeito. Ele continua no histórico de lançamentos; agora lance o valor certo.</div>}
          {desfazer && (
            <div style={{ marginTop: 12 }}>
              <div className="msg aviso">Desfazer o saldo inicial de <strong>{litros(desfazer.litros)}</strong> do <strong>{desfazer.destino}</strong> ({dataHora(desfazer.data_hora)})? Ele fica no histórico como estornado, com o seu nome e a justificativa, e o reservatório volta para "Falta lançar". Só é aceito se o reservatório não tiver nenhum outro lançamento nem medição.</div>
              <ErroMsg erro={envioDesfazer.erro} />
              <AcaoComMotivo key={desfazer.id} botao="Desfazer saldo inicial" classe="perigo" rotulo="Justificativa" placeholder="ex.: digitado 30.000 L em vez de 3.000 L"
                enviando={envioDesfazer.enviando} aoConfirmar={confirmarDesfazer} />
              <button className="link" style={{ marginTop: 8 }} onClick={() => setDesfazer(null)}>Fechar</button>
            </div>
          )}
        </div>
        {faltam.length > 0 ? (
          <form className="cartao" onSubmit={enviar}>
            <h2>Lançar saldo inicial</h2>
            {envio.resultado && <div className="msg ok">Saldo inicial gravado.</div>}
            {erro && <div className="msg erro">{erro}</div>}
            <ErroMsg erro={envio.erro} />
            <div className="msg aviso">Confira bem: depois de gravado, o saldo inicial não pode ser mudado. Diferenças futuras se resolvem com correção.</div>
            <Campo rotulo="Reservatório" obrigatorio><SelectReservatorio lista={faltam} valor={f.reservatorio_id} aoMudar={set('reservatorio_id')} /></Campo>
            <div className="grade g2" style={{ gap: '0 12px' }}>
              <Campo rotulo="Data e hora da medição" obrigatorio><input type="datetime-local" value={f.data_hora} onChange={set('data_hora')} required /></Campo>
              <CamposRegua res={ref.reservatorios.find((x) => x.id === Number(f.reservatorio_id))} f={f} set={set} />
              <Campo rotulo="Observação"><input value={f.observacao} onChange={set('observacao')} maxLength={500} /></Campo>
            </div>
            <button type="submit" disabled={envio.enviando}>{envio.enviando ? 'Gravando…' : 'Gravar saldo inicial'}</button>
          </form>
        ) : <div className="msg ok">Todos os reservatórios ativos já têm saldo inicial.</div>}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ fechamento diário
export function Fechamento() {
  const { obra, pode } = useSessao();
  const [periodo, setPeriodo] = useState({ de: somarDias(hojeLocal(), -6), ate: hojeLocal() });
  const [form, setForm] = useState(periodo);
  const lista = useCarregar(`/obras/${obra.id}/fechamentos?de=${periodo.de}&ate=${periodo.ate}`);
  const envio = useEnvio();

  const porDia = new Map();
  for (const l of lista.dados || []) { if (!porDia.has(l.data)) porDia.set(l.data, []); porDia.get(l.data).push(l); }
  const dias = [...porDia.keys()].sort().reverse();

  const fechar = async (d) => { if (await envio.enviar(() => post(`/obras/${obra.id}/fechamentos/${d}/fechar`))) lista.recarregar(); };
  const reabrir = async (d, motivo) => { if (await envio.enviar(() => post(`/obras/${obra.id}/fechamentos/${d}/reabrir`, { motivo }))) lista.recarregar(); };

  return (
    <>
      <Cabecalho titulo="Fechamento diário" sub="Saldo inicial + entradas − saídas ± correções = saldo final de cada reservatório, conferido com a última régua do dia. Dia fechado não aceita mais lançamentos." />
      <form className="cartao filtros linha" onSubmit={(e) => { e.preventDefault(); setPeriodo(form); }}>
        <Campo rotulo="De"><input type="date" value={form.de} onChange={(e) => setForm({ ...form, de: e.target.value })} /></Campo>
        <Campo rotulo="Até"><input type="date" value={form.ate} max={hojeLocal()} onChange={(e) => setForm({ ...form, ate: e.target.value })} /></Campo>
        <div className="campo"><button type="submit">Ver período</button></div>
        <div className="campo"><button type="button" className="secundario" onClick={() => window.print()}>Imprimir</button></div>
      </form>
      <ErroMsg erro={lista.erro || envio.erro} />
      {lista.carregando && !lista.dados ? <Carregando /> : (
        <div className="cartao" style={{ padding: 0 }}>
          <div className="tabela-envolve">
            <table>
              <thead>
                <tr><th>Dia</th><th>Res.</th><th className="num">Saldo inicial</th><th className="num">Entradas</th><th className="num">Saídas</th>
                  <th className="num">Correções</th><th className="num">Saldo final</th><th className="num">Régua</th><th className="num">Diferença</th><th>Situação</th><th /></tr>
              </thead>
              <tbody>
                {dias.map((d) => {
                  const linhas = porDia.get(d);
                  const fechado = linhas.every((l) => l.status === 'FECHADO');
                  return (
                    <Fragment key={d}>
                      {linhas.map((l, i) => (
                        <tr key={l.reservatorio_id} style={i === 0 ? { borderTop: '2px solid var(--borda)' } : undefined}>
                          {i === 0 && <td rowSpan={linhas.length}><strong>{fData(d)}</strong><div><Selo valor={fechado ? 'FECHADO' : 'ABERTO'} /></div></td>}
                          <td>{l.reservatorio}</td>
                          <td className="num">{litros(l.saldo_inicial_l)}</td>
                          <td className="num">{litros(l.entradas_l)}</td>
                          <td className="num">{litros(l.saidas_l)}</td>
                          <td className="num">{Number(l.correcoes_l) ? litrosSinal(l.correcoes_l) : '—'}</td>
                          <td className="num"><strong>{litros(l.saldo_final_l)}</strong></td>
                          <td className="num">{litros(l.medido_l)}</td>
                          <td className="num">{l.diferenca_medicao_l !== null ? litrosSinal(l.diferenca_medicao_l) : '—'}</td>
                          <td><Selo valor={l.situacao} /></td>
                          {i === 0 && (
                            <td rowSpan={linhas.length} style={{ minWidth: 150 }}>
                              {!fechado && pode.fechar && <button disabled={envio.enviando} onClick={() => fechar(d)}>Fechar dia</button>}
                              {fechado && pode.reabrir && <AcaoComMotivo botao="Reabrir" classe="secundario" rotulo="Motivo da reabertura" enviando={envio.enviando} aoConfirmar={(m) => reabrir(d, m)} />}
                            </td>
                          )}
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
                {dias.length === 0 && <tr><td colSpan={11} className="vazio">Nada no período (os reservatórios precisam de saldo inicial).</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ aprovações
export function Aprovacoes() {
  const { obra, usuario } = useSessao();
  const navegar = useNavigate();
  const ctx = useOutletContext();
  const lista = useCarregar(`/obras/${obra.id}/aprovacoes`);
  const envio = useEnvio();
  const agir = async (id, rota, corpo) => {
    if (await envio.enviar(() => post(`/movimentos/${id}/${rota}`, corpo))) { lista.recarregar(); ctx?.recarregarPendentes?.(); }
  };
  return (
    <>
      <Cabecalho titulo="Aprovações" sub="Correções acima do limite da obra. Só passam a valer no saldo depois de aprovadas por um gestor diferente de quem lançou." />
      <ErroMsg erro={lista.erro || envio.erro} />
      {envio.resultado && <div className="msg ok">Decisão registrada no lançamento nº {envio.resultado.movimento.id}.</div>}
      {lista.carregando && !lista.dados ? <Carregando /> : (
        <div className="cartao" style={{ padding: 0 }}>
          <table>
            <thead><tr><th>Nº</th><th>Data e hora</th><th>Res.</th><th className="num">Ajuste</th><th>Motivo e justificativa</th><th>Lançado por</th><th /></tr></thead>
            <tbody>
              {(lista.dados || []).map((p) => (
                <tr key={p.id}>
                  <td><button className="link" onClick={() => navegar(`/lancamentos/${p.id}`)}>{p.id}</button></td>
                  <td>{dataHora(p.data_hora)}</td><td>{p.reservatorio}</td>
                  <td className="num"><strong>{litrosSinal(p.litros_ajuste)}</strong></td>
                  <td>{p.motivo}<div style={{ color: 'var(--texto-2)' }}>{p.justificativa}</div></td>
                  <td>{p.lancado_por}</td>
                  <td style={{ minWidth: 220 }}>
                    {p.criado_por_id === usuario.id ? <span className="selo neutro">Lançada por você</span> : (
                      <div className="linha" style={{ alignItems: 'flex-start' }}>
                        <button className="ok" disabled={envio.enviando} onClick={() => agir(p.id, 'aprovar', {})}>Aprovar</button>
                        <AcaoComMotivo botao="Rejeitar" classe="perigo" rotulo="Motivo da rejeição" enviando={envio.enviando} aoConfirmar={(t) => agir(p.id, 'rejeitar', { observacao: t })} />
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {lista.dados?.length === 0 && <tr><td colSpan={7} className="vazio">Nenhuma correção aguardando aprovação.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
