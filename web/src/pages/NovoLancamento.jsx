import { useEffect, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import { enviarFoto, get, post } from '../api';
import { useSessao } from '../sessao';
import { Alertas, Cabecalho, Campo, Carregando, ErroMsg, EscolherFoto, useCarregar, useEnvio } from '../components/comum';
import { InfoReservatorio, SelectReservatorio, useReferencias } from '../components/referencias';
import { agoraLocal, dataHora, hojeLocal, lerNumero, litros, numero, pct } from '../formato';
import { lerMedicao, temFormato, textoDaRegua } from '../regua';

const ABAS = [
  { id: 'abastecimento', nome: 'Abastecimento' },
  { id: 'transferencia', nome: 'Transferência tanque → comboio' },
  { id: 'entrada', nome: 'Entrada de fornecedor', perm: 'lancarEntrada' },
  { id: 'correcao', nome: 'Correção', perm: 'corrigir' },
];

/** Valida um número digitado e devolve [valor, mensagemDeErro] */
function num(txt, { obrigatorio = true, positivo = true, casas = 2 } = {}) {
  const v = lerNumero(txt);
  if (v === null) return [null, obrigatorio ? 'Obrigatório' : null];
  if (Number.isNaN(v)) return [null, 'Número inválido'];
  if (positivo && v <= 0) return [null, 'Deve ser maior que zero'];
  if (Math.round(v * 10 ** casas) !== v * 10 ** casas && Math.abs(Math.round(v * 10 ** casas) - v * 10 ** casas) > 1e-6) return [null, `No máximo ${casas} casa(s) decimal(is)`];
  return [v, null];
}

function Sucesso({ r, aoNovo }) {
  return (
    <div className="msg ok">
      <div className="entre">
        <strong>Lançamento nº {r.movimento.id} gravado{r.movimento.status === 'PENDENTE' ? ' — aguardando aprovação do gestor' : ''}.</strong>
        <div className="linha"><Link to={`/lancamentos/${r.movimento.id}`}>Ver detalhe</Link><button className="secundario" onClick={aoNovo}>Lançar outro</button></div>
      </div>
      {r.saldos && (
        <div style={{ marginTop: 6 }}>
          {'saldo_apos_l' in r.saldos
            ? <>Saldo após o lançamento: {litros(r.saldos.saldo_apos_l)}</>
            : Object.entries(r.saldos).map(([cod, s]) => <div key={cod}>{cod}: {litros(s.saldo_antes_l)} → {litros(s.saldo_apos_l)}</div>)}
        </div>
      )}
      {r.consumo && <div>Consumo: <strong>{numero(r.consumo.consumo)} {r.consumo.unidade}</strong> (padrão {numero(r.consumo.padrao)} {r.consumo.unidade}, {pct(r.consumo.desvio)}) em {numero(r.consumo.rodado, 1)} {r.consumo.unidade === 'L/h' ? 'h' : 'km'}</div>}
      {r.recebimento && <div>Conferência da NF: régua mediu {litros(r.recebimento.litros_medidos)} para {litros(r.recebimento.litros_nf)} da nota (diferença {litros(r.recebimento.diferenca_l)})</div>}
    </div>
  );
}

export function NovoLancamento() {
  const { obra, pode } = useSessao();
  const [params, setParams] = useSearchParams();
  const abas = ABAS.filter((a) => !a.perm || pode[a.perm]);
  const aba = abas.find((a) => a.id === params.get('tipo')) ? params.get('tipo') : abas[0].id;
  const { ref, atualizar } = useReferencias(obra.id);
  const param = useCarregar(`/obras/${obra.id}`);

  return (
    <>
      <Cabecalho titulo="Novo lançamento" sub="Cada litro é lançado uma vez só. O sistema confere saldo, capacidade e datas antes de gravar." />
      <div className="abas">
        {abas.map((a) => <button key={a.id} className={aba === a.id ? 'ativa' : ''} onClick={() => setParams({ tipo: a.id })}>{a.nome}</button>)}
      </div>
      {!ref || !param.dados ? <Carregando /> : ref.erro ? <div className="msg erro">Não foi possível carregar os cadastros.</div> : (
        <div className="cartao" style={{ maxWidth: 860 }}>
          {aba === 'abastecimento' && <FormAbastecimento obra={obra} param={param.dados} refs={ref} aoGravar={atualizar} />}
          {aba === 'transferencia' && <FormTransferencia obra={obra} refs={ref} aoGravar={atualizar} />}
          {aba === 'entrada' && <FormEntrada obra={obra} param={param.dados} refs={ref} aoGravar={atualizar} />}
          {aba === 'correcao' && <FormCorrecao obra={obra} refs={ref} aoGravar={atualizar} />}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ abastecimento
function FormAbastecimento({ obra, param, refs, aoGravar }) {
  const comboio = refs.reservatorios.find((r) => r.tipo === 'COMBOIO');
  const vazio = { origem_id: comboio ? comboio.id : '', equipamento_id: '', data_hora: agoraLocal(), litros: '', leitura: '', operador_id: '', centro_custo_id: '', justificativa: '', observacao: '', quebrado: false };
  const [f, setF] = useState(vazio);
  const [erros, setErros] = useState({});
  const [ultima, setUltima] = useState(null);
  const [foto, setFoto] = useState(null); // { blob, uuid }: o mesmo uuid em nova tentativa não duplica a foto
  const envio = useEnvio();
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? e.target.value : e });
  const eq = refs.equipamentos.find((e) => e.id === Number(f.equipamento_id));

  useEffect(() => {
    setUltima(null);
    if (!f.equipamento_id) return;
    get(`/obras/${obra.id}/movimentos?tipo=ABASTECIMENTO&status=EFETIVADO&equipamento_id=${f.equipamento_id}&por_pagina=5`)
      .then((r) => setUltima(r.itens.find((m) => !m.estornado_por_id) || false)).catch(() => setUltima(false));
  }, [f.equipamento_id, obra.id]);

  const enviar = async (e) => {
    e.preventDefault();
    const [l, el] = num(f.litros);
    const semMed = eq?.medidor === 'NENHUM' || !!eq?.medidor_quebrado || f.quebrado;
    if (f.quebrado && !eq?.medidor_quebrado && f.justificativa.trim().length < 5) { setErros({ justificativa: 'Escreva a justificativa' }); return; }
    const [leit, eleit] = semMed ? [undefined, null] : num(f.leitura, { positivo: false, casas: 1 });
    const novos = { origem_id: f.origem_id ? null : 'Obrigatório', equipamento_id: f.equipamento_id ? null : 'Obrigatório', litros: el, leitura: eleit,
      foto: param.exige_foto_abastecimento && !foto ? 'Tire ou escolha a foto do horímetro' : null };
    setErros(novos);
    if (Object.values(novos).some(Boolean)) return;
    const r = await envio.enviar(async () => post(`/obras/${obra.id}/movimentos/abastecimento`, {
      anexos: foto ? [(await enviarFoto(obra.id, foto.blob, 'HORIMETRO', foto.uuid)).id] : undefined,
      origem_id: Number(f.origem_id), equipamento_id: Number(f.equipamento_id), data_hora: f.data_hora, litros: l, leitura_medidor: leit,
      operador_id: f.operador_id ? Number(f.operador_id) : undefined, centro_custo_id: f.centro_custo_id ? Number(f.centro_custo_id) : undefined,
      justificativa: f.justificativa.trim() || undefined, observacao: f.observacao.trim() || undefined,
    }));
    if (r) aoGravar();
  };
  const novo = () => { setF({ ...vazio, origem_id: f.origem_id, data_hora: agoraLocal() }); setFoto(null); envio.limpar(); };

  if (envio.resultado) return <><Sucesso r={envio.resultado} aoNovo={novo} /><Alertas alertas={envio.resultado.alertas} /></>;
  const precisaJustificativa = envio.erro && ['LEITURA_INVALIDA', 'LITROS_ACIMA_DO_TANQUE'].includes(envio.erro.codigo);
  const capTanque = eq && eq.capacidade_tanque_l !== null && eq.capacidade_tanque_l !== undefined ? Number(eq.capacidade_tanque_l) : null;
  const litrosDigitados = lerNumero(String(f.litros || ''));
  const acimaTanque = capTanque !== null && litrosDigitados > capTanque;
  const unidade = eq ? (eq.medidor === 'HORIMETRO' ? 'h' : 'km') : '';
  const semMedidor = eq?.medidor === 'NENHUM';
  const nomeMed = eq?.medidor === 'ODOMETRO' ? 'Odômetro' : 'Horímetro';
  const marcadoQuebrado = !semMedidor && !!eq?.medidor_quebrado;
  return (
    <form onSubmit={enviar}>
      <ErroMsg erro={envio.erro} />
      <div className="grade g2" style={{ gap: '0 16px' }}>
        <Campo rotulo="Abastecido de" obrigatorio erro={erros.origem_id}>
          <SelectReservatorio lista={refs.reservatorios} valor={f.origem_id} aoMudar={set('origem_id')} />
        </Campo>
        <Campo rotulo="Data e hora" obrigatorio><input type="datetime-local" value={f.data_hora} onChange={set('data_hora')} required /></Campo>
      </div>
      <InfoReservatorio res={refs.reservatorios.find((r) => r.id === Number(f.origem_id))} />
      <div className="grade g2" style={{ gap: '0 16px' }}>
        <Campo rotulo="Equipamento" obrigatorio erro={erros.equipamento_id}>
          <select value={f.equipamento_id} onChange={set('equipamento_id')}>
            <option value="">Selecione…</option>
            {refs.equipamentos.map((e) => <option key={e.id} value={e.id}>{e.codigo} — {e.descricao}</option>)}
          </select>
        </Campo>
        {semMedidor || marcadoQuebrado || f.quebrado ? (
          <Campo rotulo="Horímetro / odômetro" dica={semMedidor ? 'Equipamento cadastrado sem medidor: controla os litros, sem cálculo de consumo.' : 'Sem leitura: este trecho fica fora do cálculo de consumo.'}>
            <input value={semMedidor ? 'Sem medidor' : `${nomeMed} quebrado${marcadoQuebrado ? ' (marcado no cadastro)' : ''}`} disabled />
            {f.quebrado && <button type="button" className="link" onClick={() => setF({ ...f, quebrado: false })}>tenho a leitura</button>}
          </Campo>
        ) : (
        <Campo rotulo={eq ? (eq.medidor === 'HORIMETRO' ? 'Horímetro (h)' : 'Odômetro (km)') : 'Horímetro / odômetro'} obrigatorio erro={erros.leitura}
          dica={ultima ? `Última leitura: ${numero(ultima.leitura_medidor, 1)} ${unidade} em ${dataHora(ultima.data_hora)}` : ultima === false ? 'Primeiro abastecimento deste equipamento.' : ''}>
          <input inputMode="decimal" value={f.leitura} onChange={set('leitura')} placeholder="ex.: 1.250,5" />
          {eq && <button type="button" className="link" onClick={() => setF({ ...f, quebrado: true, leitura: '' })}>{nomeMed} quebrado?</button>}
        </Campo>
        )}
        <Campo rotulo="Litros" obrigatorio erro={erros.litros} dica={acimaTanque ? <span style={{ color: "var(--alerta)", fontWeight: 600 }}>⚠ Mais do que cabe no tanque do {eq.codigo} ({numero(capTanque, 0)} L). Só grava com justificativa.</span> : capTanque !== null ? `Tanque de ${numero(capTanque, 0)} L` : ""}><input inputMode="decimal" value={f.litros} onChange={set('litros')} placeholder="ex.: 180" /></Campo>
        <Campo rotulo="Operador / motorista">
          <select value={f.operador_id} onChange={set('operador_id')}>
            <option value="">—</option>{refs.operadores.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Centro de custo / frente">
          <select value={f.centro_custo_id} onChange={set('centro_custo_id')}>
            <option value="">—</option>{refs.centros.map((c) => <option key={c.id} value={c.id}>{c.codigo} — {c.descricao}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Observação"><input value={f.observacao} onChange={set('observacao')} maxLength={500} /></Campo>
      </div>
      {(precisaJustificativa || acimaTanque || f.justificativa || (f.quebrado && !marcadoQuebrado)) && (
        <Campo rotulo={acimaTanque || envio.erro?.codigo === "LITROS_ACIMA_DO_TANQUE" ? "Justificativa dos litros" : "Justificativa da leitura"} obrigatorio erro={erros.justificativa} dica="Ex.: horímetro trocado, painel com defeito, horímetro parou de contar. Fica registrada no lançamento.">
          <input value={f.justificativa} onChange={set('justificativa')} maxLength={500} autoFocus />
        </Campo>
      )}
      <EscolherFoto rotulo="Foto do horímetro / bomba" foto={foto?.blob} obrigatoria={!!param.exige_foto_abastecimento} erro={erros.foto}
        aoMudar={(b) => setFoto(b ? { blob: b, uuid: crypto.randomUUID() } : null)} />
      <button type="submit" disabled={envio.enviando}>{envio.enviando ? 'Gravando…' : 'Gravar abastecimento'}</button>
    </form>
  );
}

// ------------------------------------------------------------------ transferência
function FormTransferencia({ obra, refs, aoGravar }) {
  const tq = refs.reservatorios.find((r) => r.tipo === 'TANQUE');
  const cb = refs.reservatorios.find((r) => r.tipo === 'COMBOIO');
  const vazio = { origem_id: tq ? tq.id : '', destino_id: cb ? cb.id : '', data_hora: agoraLocal(), litros: '', observacao: '' };
  const [f, setF] = useState(vazio);
  const [erros, setErros] = useState({});
  const envio = useEnvio();
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? e.target.value : e });
  const destino = refs.reservatorios.find((r) => r.id === Number(f.destino_id));

  const enviar = async (e) => {
    e.preventDefault();
    const [l, el] = num(f.litros);
    const novos = { origem_id: f.origem_id ? null : 'Obrigatório', destino_id: f.destino_id ? null : 'Obrigatório', litros: el };
    setErros(novos);
    if (Object.values(novos).some(Boolean)) return;
    const r = await envio.enviar(() => post(`/obras/${obra.id}/movimentos/transferencia`, {
      origem_id: Number(f.origem_id), destino_id: Number(f.destino_id), data_hora: f.data_hora, litros: l, observacao: f.observacao.trim() || undefined,
    }));
    if (r) aoGravar();
  };
  if (envio.resultado) return <Sucesso r={envio.resultado} aoNovo={() => { setF({ ...vazio, data_hora: agoraLocal() }); envio.limpar(); }} />;
  return (
    <form onSubmit={enviar}>
      <p className="sub">Uma linha só: o sistema tira do tanque e soma no comboio automaticamente.</p>
      <ErroMsg erro={envio.erro} />
      <div className="grade g2" style={{ gap: '0 16px' }}>
        <div>
          <Campo rotulo="Sai do tanque" obrigatorio erro={erros.origem_id}><SelectReservatorio lista={refs.reservatorios} tipo="TANQUE" valor={f.origem_id} aoMudar={set('origem_id')} /></Campo>
          <InfoReservatorio res={refs.reservatorios.find((r) => r.id === Number(f.origem_id))} />
        </div>
        <div>
          <Campo rotulo="Entra no comboio" obrigatorio erro={erros.destino_id}><SelectReservatorio lista={refs.reservatorios} tipo="COMBOIO" valor={f.destino_id} aoMudar={set('destino_id')} /></Campo>
          <InfoReservatorio res={destino} />
        </div>
        <Campo rotulo="Data e hora" obrigatorio><input type="datetime-local" value={f.data_hora} onChange={set('data_hora')} required /></Campo>
        <Campo rotulo="Litros" obrigatorio erro={erros.litros} dica={destino?.saldo ? `Cabem no máximo ${litros(destino.saldo.espaco_livre_l)} no ${destino.codigo} agora.` : ''}>
          <input inputMode="decimal" value={f.litros} onChange={set('litros')} />
        </Campo>
      </div>
      <Campo rotulo="Observação"><input value={f.observacao} onChange={set('observacao')} maxLength={500} /></Campo>
      <button type="submit" disabled={envio.enviando}>{envio.enviando ? 'Gravando…' : 'Gravar transferência'}</button>
    </form>
  );
}

// ------------------------------------------------------------------ entrada
function FormEntrada({ obra, param, refs, aoGravar }) {
  const [foto, setFoto] = useState(null);
  const tq = refs.reservatorios.find((r) => r.tipo === 'TANQUE');
  const vazio = {
    reservatorio_id: tq ? tq.id : '', fornecedor_id: '', data_hora: agoraLocal(), litros: '', observacao: '',
    comNf: true, nf_numero: '', nf_serie: '1', nf_emissao: hojeLocal(), nf_litros: '', nf_valor: '',
    comRegua: false, antes_hora: '', antes_volume: '', antes_cm: '', depois_hora: '', depois_volume: '', depois_cm: '', placa: '', motorista: '',
  };
  const [f, setF] = useState(vazio);
  const [erros, setErros] = useState({});
  const envio = useEnvio();
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
  const tanqueEntrada = refs.reservatorios.find((r) => r.id === Number(f.reservatorio_id));
  const comFormato = temFormato(tanqueEntrada);

  const enviar = async (e) => {
    e.preventDefault();
    const [l, el] = num(f.litros);
    const novos = { reservatorio_id: f.reservatorio_id ? null : 'Obrigatório', fornecedor_id: f.fornecedor_id ? null : 'Obrigatório', litros: el };
    const corpo = {
      reservatorio_id: Number(f.reservatorio_id), fornecedor_id: Number(f.fornecedor_id), data_hora: f.data_hora, litros: l,
      observacao: f.observacao.trim() || undefined,
    };
    if (f.comNf) {
      const [nl, enl] = num(f.nf_litros); const [nv, env] = num(f.nf_valor, { positivo: false });
      Object.assign(novos, { nf_numero: f.nf_numero.trim() ? null : 'Obrigatório', nf_litros: enl, nf_valor: env });
      corpo.nota_fiscal = { numero: f.nf_numero.trim(), serie: f.nf_serie.trim() || '1', data_emissao: f.nf_emissao, litros_nf: nl, valor_total: nv };
    }
    if (f.comRegua) {
      // Litros digitados ou calculados pela altura da régua (tanque com formato cadastrado)
      const tanque = refs.reservatorios.find((r) => r.id === Number(f.reservatorio_id));
      const ma = lerMedicao(tanque, f.antes_volume, f.antes_cm); const md = lerMedicao(tanque, f.depois_volume, f.depois_cm);
      Object.assign(novos, { antes_volume: ma.erro || null, depois_volume: md.erro || null, antes_hora: f.antes_hora ? null : 'Obrigatório', depois_hora: f.depois_hora ? null : 'Obrigatório' });
      corpo.regua_antes = { data_hora: f.antes_hora, ...ma.corpo };
      corpo.regua_depois = { data_hora: f.depois_hora, ...md.corpo };
      corpo.placa_caminhao = f.placa.trim() || undefined; corpo.motorista = f.motorista.trim() || undefined;
    }
    if (param.exige_foto_entrada && !foto) novos.foto = 'Tire ou escolha a foto da nota fiscal';
    setErros(novos);
    if (Object.values(novos).some(Boolean)) return;
    const r = await envio.enviar(async () => post(`/obras/${obra.id}/movimentos/entrada`, {
      ...corpo, anexos: foto ? [(await enviarFoto(obra.id, foto.blob, 'NOTA_FISCAL', foto.uuid)).id] : undefined,
    }));
    if (r) aoGravar();
  };
  if (envio.resultado) return <><Sucesso r={envio.resultado} aoNovo={() => { setF({ ...vazio, data_hora: agoraLocal() }); setFoto(null); envio.limpar(); }} /><Alertas alertas={envio.resultado.alertas} /></>;
  return (
    <form onSubmit={enviar}>
      <ErroMsg erro={envio.erro} />
      <div className="grade g2" style={{ gap: '0 16px' }}>
        <Campo rotulo="Tanque que recebe" obrigatorio erro={erros.reservatorio_id}><SelectReservatorio lista={refs.reservatorios} tipo="TANQUE" valor={f.reservatorio_id} aoMudar={set('reservatorio_id')} /></Campo>
        <Campo rotulo="Fornecedor" obrigatorio erro={erros.fornecedor_id}>
          <select value={f.fornecedor_id} onChange={set('fornecedor_id')}>
            <option value="">Selecione…</option>{refs.fornecedores.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </Campo>
      </div>
      <InfoReservatorio res={refs.reservatorios.find((r) => r.id === Number(f.reservatorio_id))} />
      <div className="grade g2" style={{ gap: '0 16px' }}>
        <Campo rotulo="Data e hora da descarga" obrigatorio><input type="datetime-local" value={f.data_hora} onChange={set('data_hora')} required /></Campo>
        <Campo rotulo="Litros recebidos" obrigatorio erro={erros.litros}><input inputMode="decimal" value={f.litros} onChange={set('litros')} /></Campo>
      </div>

      <label className="linha" style={{ margin: '6px 0 12px', fontWeight: 600 }}><input type="checkbox" checked={f.comNf} onChange={set('comNf')} /> Nota fiscal</label>
      {f.comNf && (
        <div className="grade g4" style={{ gap: '0 12px' }}>
          <Campo rotulo="Número" obrigatorio erro={erros.nf_numero}><input value={f.nf_numero} onChange={set('nf_numero')} maxLength={20} /></Campo>
          <Campo rotulo="Série"><input value={f.nf_serie} onChange={set('nf_serie')} maxLength={5} /></Campo>
          <Campo rotulo="Emissão"><input type="date" value={f.nf_emissao} onChange={set('nf_emissao')} /></Campo>
          <div />
          <Campo rotulo="Litros na NF" obrigatorio erro={erros.nf_litros}><input inputMode="decimal" value={f.nf_litros} onChange={set('nf_litros')} /></Campo>
          <Campo rotulo="Valor total (R$)" obrigatorio erro={erros.nf_valor}><input inputMode="decimal" value={f.nf_valor} onChange={set('nf_valor')} /></Campo>
        </div>
      )}

      <label className="linha" style={{ margin: '6px 0 12px', fontWeight: 600 }}><input type="checkbox" checked={f.comRegua} onChange={set('comRegua')} disabled={!f.comNf} /> Conferir descarga na régua (antes e depois)</label>
      {f.comRegua && (
        <div className="grade g4" style={{ gap: '0 12px' }}>
          <Campo rotulo="Régua antes — hora" obrigatorio erro={erros.antes_hora}><input type="datetime-local" value={f.antes_hora} onChange={set('antes_hora')} /></Campo>
          {comFormato && <Campo rotulo="Régua antes — cm" dica={textoDaRegua(tanqueEntrada, f.antes_cm)?.texto}><input inputMode="decimal" value={f.antes_cm} onChange={set('antes_cm')} /></Campo>}
          <Campo rotulo="Régua antes — litros" obrigatorio={!comFormato} erro={erros.antes_volume} dica={comFormato ? 'Em branco: usa a régua' : undefined}><input inputMode="decimal" value={f.antes_volume} onChange={set('antes_volume')} /></Campo>
          <Campo rotulo="Régua depois — hora" obrigatorio erro={erros.depois_hora}><input type="datetime-local" value={f.depois_hora} onChange={set('depois_hora')} /></Campo>
          {comFormato && <Campo rotulo="Régua depois — cm" dica={textoDaRegua(tanqueEntrada, f.depois_cm)?.texto}><input inputMode="decimal" value={f.depois_cm} onChange={set('depois_cm')} /></Campo>}
          <Campo rotulo="Régua depois — litros" obrigatorio={!comFormato} erro={erros.depois_volume} dica={comFormato ? 'Em branco: usa a régua' : undefined}><input inputMode="decimal" value={f.depois_volume} onChange={set('depois_volume')} /></Campo>
          <Campo rotulo="Placa do caminhão"><input value={f.placa} onChange={set('placa')} maxLength={10} /></Campo>
          <Campo rotulo="Motorista"><input value={f.motorista} onChange={set('motorista')} maxLength={120} /></Campo>
        </div>
      )}
      <EscolherFoto rotulo="Foto da nota fiscal" foto={foto?.blob} obrigatoria={!!param.exige_foto_entrada} erro={erros.foto}
        aoMudar={(b) => setFoto(b ? { blob: b, uuid: crypto.randomUUID() } : null)} />
      <Campo rotulo="Observação"><input value={f.observacao} onChange={set('observacao')} maxLength={500} /></Campo>
      <button type="submit" disabled={envio.enviando}>{envio.enviando ? 'Gravando…' : 'Gravar entrada'}</button>
    </form>
  );
}

// ------------------------------------------------------------------ correção
function FormCorrecao({ obra, refs, aoGravar }) {
  const ctx = useOutletContext();
  const param = useCarregar(`/obras/${obra.id}`);
  const vazio = { reservatorio_id: '', data_hora: agoraLocal(), sentido: '-', litros: '', motivo_correcao_id: '', medicao_id: '', justificativa: '' };
  const [f, setF] = useState(vazio);
  const [erros, setErros] = useState({});
  const [medicoes, setMedicoes] = useState([]);
  const envio = useEnvio();
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? e.target.value : e });
  const motivo = refs.motivos.find((m) => m.id === Number(f.motivo_correcao_id));

  useEffect(() => {
    setMedicoes([]);
    if (!f.reservatorio_id || !motivo?.exige_medicao) return;
    get(`/obras/${obra.id}/medicoes?reservatorio_id=${f.reservatorio_id}`).then((m) => setMedicoes(m.filter((x) => x.tipo !== 'INICIAL').slice(0, 30))).catch(() => {});
  }, [f.reservatorio_id, motivo, obra.id]);

  const enviar = async (e) => {
    e.preventDefault();
    const [l, el] = num(f.litros);
    const novos = {
      reservatorio_id: f.reservatorio_id ? null : 'Obrigatório', motivo_correcao_id: f.motivo_correcao_id ? null : 'Obrigatório', litros: el,
      justificativa: f.justificativa.trim().length >= 5 ? null : 'Explique a correção (mínimo 5 caracteres)',
      medicao_id: motivo?.exige_medicao && !f.medicao_id ? 'Este motivo exige a medição que comprova a diferença' : null,
    };
    setErros(novos);
    if (Object.values(novos).some(Boolean)) return;
    const r = await envio.enviar(() => post(`/obras/${obra.id}/movimentos/correcao`, {
      reservatorio_id: Number(f.reservatorio_id), data_hora: f.data_hora, litros_ajuste: f.sentido === '-' ? -l : l,
      motivo_correcao_id: Number(f.motivo_correcao_id), justificativa: f.justificativa.trim(), medicao_id: f.medicao_id ? Number(f.medicao_id) : undefined,
    }));
    if (r) { aoGravar(); ctx?.recarregarPendentes?.(); }
  };
  if (envio.resultado) return <><Sucesso r={envio.resultado} aoNovo={() => { setF({ ...vazio, data_hora: agoraLocal() }); envio.limpar(); }} /><Alertas alertas={envio.resultado.alertas} /></>;
  return (
    <form onSubmit={enviar}>
      <p className="sub">Correções ficam registradas com motivo e justificativa. Acima de {param.dados ? litros(param.dados.limite_correcao_sem_aprovacao_l) : '…'} precisam da aprovação de outro gestor.</p>
      <ErroMsg erro={envio.erro} />
      <div className="grade g2" style={{ gap: '0 16px' }}>
        <Campo rotulo="Reservatório" obrigatorio erro={erros.reservatorio_id}><SelectReservatorio lista={refs.reservatorios} valor={f.reservatorio_id} aoMudar={set('reservatorio_id')} /></Campo>
        <Campo rotulo="Data e hora" obrigatorio><input type="datetime-local" value={f.data_hora} onChange={set('data_hora')} required /></Campo>
      </div>
      <InfoReservatorio res={refs.reservatorios.find((r) => r.id === Number(f.reservatorio_id))} />
      <div className="grade g2" style={{ gap: '0 16px' }}>
        <Campo rotulo="Ajuste" obrigatorio>
          <select value={f.sentido} onChange={set('sentido')}><option value="-">Retirar litros (−)</option><option value="+">Somar litros (+)</option></select>
        </Campo>
        <Campo rotulo="Litros" obrigatorio erro={erros.litros}><input inputMode="decimal" value={f.litros} onChange={set('litros')} /></Campo>
        <Campo rotulo="Motivo" obrigatorio erro={erros.motivo_correcao_id}>
          <select value={f.motivo_correcao_id} onChange={set('motivo_correcao_id')}>
            <option value="">Selecione…</option>{refs.motivos.map((m) => <option key={m.id} value={m.id}>{m.descricao}</option>)}
          </select>
        </Campo>
        {motivo?.exige_medicao && (
          <Campo rotulo="Medição que comprova" obrigatorio erro={erros.medicao_id}>
            <select value={f.medicao_id} onChange={set('medicao_id')}>
              <option value="">Selecione…</option>
              {medicoes.map((m) => <option key={m.id} value={m.id}>{dataHora(m.data_hora)} — medido {litros(m.volume_medido_l)} (dif. {litros(m.diferenca_l)})</option>)}
            </select>
          </Campo>
        )}
      </div>
      <Campo rotulo="Justificativa" obrigatorio erro={erros.justificativa}><textarea rows={2} value={f.justificativa} onChange={set('justificativa')} maxLength={500} /></Campo>
      <button type="submit" disabled={envio.enviando}>{envio.enviando ? 'Gravando…' : 'Gravar correção'}</button>
    </form>
  );
}
