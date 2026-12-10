import { useState } from 'react';
import { post } from '../api';
import { useSessao } from '../sessao';
import { Cabecalho, Campo, Carregando, ErroMsg, Selo, useCarregar, useEnvio } from '../components/comum';
import { InfoReservatorio, SelectReservatorio, useReferencias } from '../components/referencias';
import { agoraLocal, dataHora, litros, litrosSinal, numero } from '../formato';
import { lerMedicao, temFormato, textoDaRegua } from '../regua';

export function Medicoes() {
  const { obra } = useSessao();
  const { ref, atualizar } = useReferencias(obra.id);
  const [filtro, setFiltro] = useState({ reservatorio_id: '', situacao: '' });
  const q = new URLSearchParams(Object.entries(filtro).filter(([, v]) => v));
  const lista = useCarregar(`/obras/${obra.id}/medicoes?${q}`);
  const [f, setF] = useState({ reservatorio_id: '', data_hora: agoraLocal(), volume: '', regua_cm: '', observacao: '' });
  const [erro, setErro] = useState(null);
  const envio = useEnvio();
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? e.target.value : e });

  const enviar = async (e) => {
    e.preventDefault();
    if (!f.reservatorio_id) return setErro('Escolha o reservatório.');
    const m = lerMedicao(ref.reservatorios.find((x) => x.id === Number(f.reservatorio_id)), f.volume, f.regua_cm);
    if (m.erro) return setErro(m.erro);
    setErro(null);
    const r = await envio.enviar(() => post(`/obras/${obra.id}/medicoes`, {
      reservatorio_id: Number(f.reservatorio_id), data_hora: f.data_hora, ...m.corpo, observacao: f.observacao.trim() || undefined,
    }));
    if (r) { lista.recarregar(); atualizar(); setF({ ...f, volume: '', regua_cm: '', observacao: '', data_hora: agoraLocal() }); }
  };
  const r = envio.resultado;
  const med = r?.medicao;

  return (
    <>
      <Cabecalho titulo="Medições de régua" sub="Compare o volume medido no reservatório com o saldo calculado pelo sistema. Tolerância: o maior entre 100 L e 1% do saldo." />
      <div className="grade g2" style={{ alignItems: 'start' }}>
        <form className="cartao" onSubmit={enviar}>
          <h2>Nova medição</h2>
          {erro && <div className="msg erro">{erro}</div>}
          <ErroMsg erro={envio.erro} />
          {med && (
            <div className={`msg ${med.situacao === 'ALERTA' ? 'erro' : 'ok'}`}>
              <strong>{med.situacao === 'ALERTA' ? 'Diferença acima da tolerância' : 'Medição dentro da tolerância'}</strong>
              <div>Medido {litros(med.volume_medido_l)} · calculado {litros(med.saldo_calculado_l)} · diferença <strong>{litrosSinal(med.diferenca_l)}</strong> (tolerância ±{litros(med.tolerancia_l)})</div>
              {med.situacao === 'ALERTA' && <div style={{ marginTop: 4 }}>Investigue a causa (lançamento faltando, vazamento, desvio). Se confirmada, lance uma correção com o motivo de medição de régua.</div>}
            </div>
          )}
          {!ref ? <Carregando /> : (
            <>
              <Campo rotulo="Reservatório" obrigatorio><SelectReservatorio lista={ref.reservatorios} valor={f.reservatorio_id} aoMudar={set('reservatorio_id')} /></Campo>
              <InfoReservatorio res={ref.reservatorios.find((x) => x.id === Number(f.reservatorio_id))} />
              <div className="grade g2" style={{ gap: '0 12px' }}>
                <Campo rotulo="Data e hora" obrigatorio><input type="datetime-local" value={f.data_hora} onChange={set('data_hora')} required /></Campo>
                <CamposRegua res={ref.reservatorios.find((x) => x.id === Number(f.reservatorio_id))} f={f} set={set} />
                <Campo rotulo="Observação"><input value={f.observacao} onChange={set('observacao')} maxLength={500} /></Campo>
              </div>
              <button type="submit" disabled={envio.enviando}>{envio.enviando ? 'Gravando…' : 'Gravar medição'}</button>
            </>
          )}
        </form>

        <div className="cartao" style={{ padding: 0 }}>
          <div className="linha filtros" style={{ padding: '14px 16px 0' }}>
            <h2 className="espaco" style={{ margin: 0 }}>Histórico</h2>
            <select style={{ width: 'auto' }} value={filtro.reservatorio_id} onChange={(e) => setFiltro({ ...filtro, reservatorio_id: e.target.value })}>
              <option value="">Todos</option>{ref?.reservatorios?.map((x) => <option key={x.id} value={x.id}>{x.codigo}</option>)}
            </select>
            <select style={{ width: 'auto' }} value={filtro.situacao} onChange={(e) => setFiltro({ ...filtro, situacao: e.target.value })}>
              <option value="">Todas</option><option value="OK">OK</option><option value="ALERTA">Alerta</option><option value="INICIAL">Inicial</option>
            </select>
          </div>
          <div className="tabela-envolve" style={{ marginTop: 12 }}>
            {lista.carregando && !lista.dados ? <Carregando /> : (
              <table>
                <thead><tr><th>Data e hora</th><th>Res.</th><th className="num">Medido</th><th className="num">Calculado</th><th className="num">Diferença</th><th>Situação</th></tr></thead>
                <tbody>
                  {(lista.dados || []).map((m) => (
                    <tr key={m.id} title={m.observacao || ''}>
                      <td>{dataHora(m.data_hora)}</td><td>{m.reservatorio}</td>
                      <td className="num">{litros(m.volume_medido_l)}{m.regua_cm !== null ? <div style={{ color: 'var(--texto-2)', fontSize: 12 }}>{numero(m.regua_cm, 1)} cm</div> : null}</td>
                      <td className="num">{litros(m.saldo_calculado_l)}</td>
                      <td className="num">{litrosSinal(m.diferenca_l)}</td>
                      <td><Selo valor={m.situacao} />{m.tipo.startsWith('RECEBIMENTO') && <div style={{ fontSize: 11, color: 'var(--texto-2)' }}>descarga de NF</div>}</td>
                    </tr>
                  ))}
                  {lista.dados?.length === 0 && <tr><td colSpan={6} className="vazio">Nenhuma medição.</td></tr>}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/** Altura na régua + litros. Com o formato do reservatório cadastrado, os litros saem da régua (e podem ser digitados por cima). */
export function CamposRegua({ res, f, set, rotuloLitros = 'Litros medidos' }) {
  const calc = textoDaRegua(res, f.regua_cm);
  const comFormato = temFormato(res);
  return (
    <>
      <Campo rotulo="Altura na régua (cm)" obrigatorio={comFormato} erro={calc?.erro}
        dica={calc?.texto || (comFormato ? 'O sistema calcula os litros pelo formato do reservatório' : undefined)}>
        <input inputMode="decimal" value={f.regua_cm} onChange={set('regua_cm')} />
      </Campo>
      <Campo rotulo={rotuloLitros} obrigatorio={!comFormato}
        dica={comFormato ? 'Deixe em branco para usar o cálculo pela régua' : 'Pela tabela de arqueação (ou cadastre o formato do reservatório em Cadastros)'}>
        <input inputMode="decimal" value={f.volume} onChange={set('volume')} placeholder={calc?.texto ? calc.texto.replace('= ', '').replace(' pela régua', '') : ''} />
      </Campo>
    </>
  );
}
