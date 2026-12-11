import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, post } from '../api';
import { useSessao } from '../sessao';
import { Cabecalho, ErroMsg } from '../components/comum';
import { data, lerNumero, litros, numero, preco } from '../formato';

const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NOMES = { SALDO_INICIAL: 'Saldo inicial', ENTRADA: 'Entradas de fornecedor', TRANSFERENCIA: 'Transferências tanque → comboio', ABASTECIMENTO: 'Abastecimentos', CORRECAO: 'Correções', MEDICAO: 'Medições de régua' };

/**
 * Importação da planilha antiga da obra. Primeiro confere (nada é gravado), depois grava tudo de uma vez.
 */
export function Importar() {
  const { obra } = useSessao();
  const [arquivo, setArquivo] = useState(null);
  const [conf, setConf] = useState(null);
  const [valores, setValores] = useState({});
  const [fim, setFim] = useState(null);
  const [erro, setErro] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [verAlertas, setVerAlertas] = useState(false);

  async function conferir() {
    setErro(null); setConf(null); setFim(null); setEnviando(true);
    try {
      setConf(await api('POST', `/obras/${obra.id}/importacao/analisar`, new Blob([arquivo], { type: TIPO_XLSX })));
      setValores({});
    } catch (e) { setErro(e); } finally { setEnviando(false); }
  }

  async function importar() {
    setErro(null); setEnviando(true);
    try {
      const valores_nf = {};
      for (const [chave, txt] of Object.entries(valores)) { const v = lerNumero(txt); if (v > 0) valores_nf[chave] = v; }
      const r = await post(`/obras/${obra.id}/importacao/confirmar`, { token: conf.token, valores_nf });
      if (r.gravado) { setFim(r); setConf(null); } else setConf({ ...conf, ...r });
    } catch (e) { setErro(e); } finally { setEnviando(false); }
  }

  if (fim) {
    const total = Object.values(fim.gravados).reduce((a, b) => a + b, 0);
    return (
      <>
        <Cabecalho titulo="Importar planilha antiga" sub={obra.nome} />
        <div className="msg ok"><strong>Planilha importada: {numero(total, 0)} registros gravados na obra {obra.codigo}.</strong>
          <ul>{Object.entries(fim.gravados).filter(([, n]) => n).map(([t, n]) => <li key={t}>{NOMES[t]}: {numero(n, 0)}</li>)}</ul>
        </div>
        {fim.alertas.length > 0 && <div className="msg aviso">{fim.alertas.length} alerta(s) da planilha antiga (medições fora da tolerância, leituras fora de ordem…) ficaram registrados nos lançamentos e no painel.</div>}
        <p><Link to="/painel">Ver o painel</Link> · <Link to="/lancamentos">Ver os lançamentos</Link> · <Link to="/cadastros">Conferir os cadastros</Link> · <Link to="/etiquetas">Imprimir etiquetas QR</Link></p>
      </>
    );
  }

  return (
    <>
      <Cabecalho titulo="Importar planilha antiga" sub={`${obra.codigo} — ${obra.nome}`} />
      <div className="cartao">
        <p>Envie a planilha que esta obra usava. Cada obra importa a sua própria planilha:
          os equipamentos e fornecedores criados ficam só nesta obra. O sistema reconhece sozinho dois formatos:</p>
        <ul>
          <li><strong>Controle_Diesel_Obra.xlsx</strong> (abas Cadastro e Lançamentos);</li>
          <li><strong>MÉDIA DE ABASTECIMENTOS</strong> (aba Controle do tanque e do comboio, aba Equipamentos e uma ficha por máquina). Ele separa só o que interessa (datas, litros, horímetros) e ignora médias e totais.
            Como essa planilha não tem hora, os lançamentos de cada dia entram numa ordem que respeita a capacidade; o que for impossível
            (passar da capacidade, saldo negativo) entra como <strong>correção</strong>, com o motivo, para a diferença ficar visível.</li>
        </ul>
        <ul className="sub">
          <li>A importação só é aceita numa obra ainda sem lançamentos no sistema.</li>
          <li>Primeiro o sistema <strong>confere</strong> a planilha linha por linha, com as mesmas regras de um lançamento normal. Nada é gravado nessa etapa.</li>
          <li>Se houver qualquer problema, corrija na planilha e envie de novo. Só é possível gravar quando não houver nenhum problema, e aí tudo é gravado de uma vez.</li>
        </ul>
        <div className="linha">
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { setArquivo(e.target.files[0] || null); setConf(null); }} />
          <button type="button" disabled={!arquivo || enviando} onClick={conferir}>{enviando && !conf ? 'Conferindo…' : 'Conferir planilha'}</button>
        </div>
      </div>
      <ErroMsg erro={erro} />

      {conf && (
        <>
          {conf.problemas.length > 0 ? (
            <div className="msg erro" role="alert">
              <strong>{conf.problemas.length} problema(s) encontrados. Corrija na planilha e envie de novo (nada foi gravado).</strong>
              <ul>{conf.problemas.slice(0, 200).map((p, i) => <li key={i}>{p.aba}{p.linha ? `, linha ${p.linha}` : ''}: {p.mensagem}</li>)}</ul>
              {conf.problemas.length > 200 && <p>… e mais {conf.problemas.length - 200}.</p>}
            </div>
          ) : <div className="msg ok"><strong>Planilha conferida sem problemas.</strong> Confira o resumo, informe os valores das notas fiscais e clique em Importar.</div>}

          <div className="grade g2" style={{ alignItems: 'start' }}>
            <div className="cartao">
              <h3>O que será gravado</h3>
              <p className="sub">{conf.periodo ? `De ${data(conf.periodo.de)} a ${data(conf.periodo.ate)}` : 'Sem datas'}{conf.parametros.nome_obra ? ` · planilha da obra "${conf.parametros.nome_obra}"` : ''}{conf.parametros.formato === 'MEDIA' ? ' · formato MÉDIA DE ABASTECIMENTOS' : ''}</p>
              <table><tbody>
                {Object.entries(conf.linhas).map(([t, n]) => <tr key={t}><td>{NOMES[t]}</td><td className="num">{numero(n, 0)}</td></tr>)}
              </tbody></table>
            </div>
            <div className="cartao">
              <h3>Cadastros</h3>
              {conf.reservatorios && <p>Tanque: <strong>{conf.reservatorios.TANQUE}</strong> · Comboio: <strong>{conf.reservatorios.COMBOIO}</strong></p>}
              <Lista titulo="Reservatórios novos" itens={conf.criados.reservatorios} />
              <Lista titulo="Equipamentos novos" itens={conf.criados.equipamentos} />
              <Lista titulo="Fornecedores novos" itens={conf.criados.fornecedores} />
              <Lista titulo="Motivos de correção novos (valem para todas as obras)" itens={conf.criados.motivos} />
            </div>
          </div>

          {conf.avisos.length > 0 && <div className="msg aviso"><strong>Avisos</strong><ul>{conf.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
          {conf.alertas.length > 0 && (
            <div className="msg aviso">
              <strong>{conf.alertas.length} alerta(s) da planilha antiga</strong> (não impedem a importação; ficam registrados como no uso normal).{' '}
              <button type="button" className="link" onClick={() => setVerAlertas(!verAlertas)}>{verAlertas ? 'Esconder' : 'Ver'}</button>
              {verAlertas && <ul>{conf.alertas.map((a, i) => <li key={i}>{a.aba}, linha {a.linha}: {a.mensagem}</li>)}</ul>}
            </div>
          )}

          <div className="cartao">
            <h3>Valor das notas fiscais</h3>
            <p className="sub">A planilha antiga só tinha o número da nota. Informe o valor total de cada uma para o sistema calcular o custo do diesel
              (preço médio de compra, usado também no ressarcimento dos agregados). Nota sem valor e entrada sem nota entram pelo preço médio do momento.</p>
            {conf.nfs.length === 0 ? <p className="vazio">Nenhuma nota fiscal na planilha.</p> : (
              <div className="tabela-envolve">
                <table>
                  <thead><tr><th>Fornecedor</th><th>NF</th><th>Data</th><th className="num">Litros</th><th>Valor total da NF (R$)</th><th className="num">Preço por litro</th></tr></thead>
                  <tbody>
                    {conf.nfs.map((n) => {
                      const v = lerNumero(valores[n.chave] || '');
                      return (
                        <tr key={n.chave}>
                          <td>{n.fornecedor}</td><td>{n.numero}{n.linhas > 1 ? ` (${n.linhas} entradas)` : ''}</td><td>{data(n.data)}</td>
                          <td className="num">{litros(n.litros)}</td>
                          <td><input inputMode="decimal" placeholder="ex.: 36.000,00" value={valores[n.chave] || ''} onChange={(e) => setValores({ ...valores, [n.chave]: e.target.value })} style={{ width: 140 }} /></td>
                          <td className="num">{v > 0 ? preco(v / n.litros) : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {conf.entradas_sem_nf > 0 && <p className="sub">{conf.entradas_sem_nf} entrada(s) sem número de nota na planilha.</p>}
          </div>

          <div className="linha">
            <button type="button" className="ok" disabled={enviando || conf.problemas.length > 0} onClick={importar}>{enviando ? 'Gravando…' : 'Importar para a obra'}</button>
            <span className="sub">Grava tudo de uma vez. Depois de importada, a planilha não pode ser importada de novo nesta obra.</span>
          </div>
        </>
      )}
    </>
  );
}

function Lista({ titulo, itens }) {
  if (!itens || !itens.length) return null;
  return <><p style={{ marginBottom: 4 }}><strong>{titulo}:</strong> {itens.length}</p><ul className="sub" style={{ marginTop: 0 }}>{itens.map((i) => <li key={i}>{i}</li>)}</ul></>;
}
