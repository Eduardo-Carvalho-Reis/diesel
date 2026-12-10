import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useSessao } from '../sessao';
import { Cabecalho, Carregando, ErroMsg, useCarregar } from '../components/comum';
import { data, dataHora, hojeLocal, litros, moeda, numero, pct, preco } from '../formato';

const TIPOS = [
  { id: 'consumo', nome: 'Consumo por equipamento', ajuda: 'Litros, horas/km, consumo médio × padrão e custo de cada máquina.' },
  { id: 'custos', nome: 'Custos', ajuda: 'Quanto o diesel custou por centro de custo ou por equipamento, com o estoque valorizado no início e no fim.' },
  { id: 'terceiros', nome: 'Agregados e terceiros', ajuda: 'Diesel fornecido a agregados, locadoras e subempreiteiros, cobrado pelo mesmo preço de compra (custo médio das notas fiscais), sem margem: é ressarcimento de custo, não venda.' },
  { id: 'recebimentos', nome: 'Recebimentos (NF × régua)', ajuda: 'Cada entrada de fornecedor: litros da nota, régua antes e depois, diferença e preço pago.' },
  { id: 'medicoes', nome: 'Diferenças de medição', ajuda: 'Régua × saldo do sistema, recalculado com os lançamentos de hoje.' },
];

/** Formata uma célula pelo tipo da coluna (o mesmo tipo vai para o Excel). */
function celula(v, tipo) {
  if (v === null || v === undefined || v === '') return '—';
  switch (tipo) {
    case 'litros': return litros(v);
    case 'moeda': return moeda(v);
    case 'preco': return preco(v);
    case 'pct': return pct(v);
    case 'parte': return `${numero(Number(v) * 100, 1)}%`;
    case 'numero': return numero(v);
    case 'inteiro': return numero(v, 0);
    case 'data': return data(v);
    case 'datahora': return dataHora(v);
    default: return v;
  }
}
const ehNumero = (t) => ['litros', 'moeda', 'preco', 'pct', 'parte', 'numero', 'inteiro'].includes(t);

function Tabela({ colunas, linhas, total }) {
  return (
    <div className="tabela-envolve">
      <table className="relatorio">
        <thead><tr>{colunas.map((c) => <th key={c.chave} className={ehNumero(c.tipo) ? 'num' : ''}>{c.titulo}</th>)}</tr></thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className={l._destaque ? 'destaque' : ''}>
              {colunas.map((c, j) => <td key={c.chave} className={ehNumero(c.tipo) ? 'num' : ''}>{l._destaque && j === 0 ? '⚠ ' : ''}{celula(l[c.chave], c.tipo)}</td>)}
            </tr>
          ))}
          {linhas.length === 0 && <tr><td colSpan={colunas.length} className="vazio">Nada no período.</td></tr>}
        </tbody>
        {total && linhas.length > 0 && (
          <tfoot><tr>{colunas.map((c, j) => <td key={c.chave} className={ehNumero(c.tipo) ? 'num' : ''}>{j === 0 ? (total[c.chave] ?? 'Total') : celula(total[c.chave], c.tipo) === '—' ? '' : celula(total[c.chave], c.tipo)}</td>)}</tr></tfoot>
        )}
      </table>
    </div>
  );
}

export function Relatorios() {
  const { obra } = useSessao();
  const [params, setParams] = useSearchParams();
  const hoje = hojeLocal();
  const tipo = TIPOS.some((t) => t.id === params.get('tipo')) ? params.get('tipo') : 'consumo';
  const de = params.get('de') || `${hoje.slice(0, 7)}-01`;
  const ate = params.get('ate') || hoje;
  const agrupar = params.get('agrupar') || 'centro';
  const [form, setForm] = useState({ de, ate });
  const [baixando, setBaixando] = useState(false);
  const [erroBaixar, setErroBaixar] = useState(null);
  const [verDetalhe, setVerDetalhe] = useState(false);
  const consulta = `de=${de}&ate=${ate}${tipo === 'custos' ? `&agrupar=${agrupar}` : ''}`;
  const rel = useCarregar(`/obras/${obra.id}/relatorios/${tipo}?${consulta}`);
  const mudar = (x) => setParams({ tipo, de, ate, agrupar, ...x });
  const atalho = (d1, d2) => { setForm({ de: d1, ate: d2 }); mudar({ de: d1, ate: d2 }); };
  const mesPassado = (() => { const d = new Date(`${hoje.slice(0, 7)}-01T12:00:00`); d.setMonth(d.getMonth() - 1); const m = d.toISOString().slice(0, 7); const fim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return [`${m}-01`, `${m}-${String(fim).padStart(2, '0')}`]; })();

  const baixarExcel = async () => {
    setBaixando(true); setErroBaixar(null);
    try {
      const blob = await api('GET', `/obras/${obra.id}/relatorios/${tipo}?${consulta}&formato=xlsx`, undefined, { resposta: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${tipo}_${obra.codigo}_${de}_a_${ate}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { setErroBaixar(e); } finally { setBaixando(false); }
  };

  const r = rel.dados;
  return (
    <>
      <Cabecalho titulo="Relatórios" sub={TIPOS.find((t) => t.id === tipo).ajuda}>
        <button className="secundario" onClick={() => window.print()} disabled={!r}>Imprimir / PDF</button>
        <button onClick={baixarExcel} disabled={!r || baixando}>{baixando ? 'Gerando…' : 'Baixar Excel'}</button>
      </Cabecalho>
      <div className="abas nao-imprimir">
        {TIPOS.map((t) => <button key={t.id} className={tipo === t.id ? 'ativa' : ''} onClick={() => { setVerDetalhe(false); setParams({ tipo: t.id, de, ate, agrupar }); }}>{t.nome}</button>)}
      </div>
      <form className="cartao filtros nao-imprimir" onSubmit={(e) => { e.preventDefault(); mudar(form); }}>
        <div className="linha" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="campo" style={{ margin: 0 }}><label>De</label><input type="date" value={form.de} max={form.ate} onChange={(e) => setForm({ ...form, de: e.target.value })} /></div>
          <div className="campo" style={{ margin: 0 }}><label>Até</label><input type="date" value={form.ate} max={hoje} onChange={(e) => setForm({ ...form, ate: e.target.value })} /></div>
          <button type="submit">Ver</button>
          <button type="button" className="secundario" onClick={() => atalho(`${hoje.slice(0, 7)}-01`, hoje)}>Este mês</button>
          <button type="button" className="secundario" onClick={() => atalho(...mesPassado)}>Mês passado</button>
          {tipo === 'custos' && (
            <div className="campo" style={{ margin: 0 }}><label>Agrupar por</label>
              <select value={agrupar} onChange={(e) => mudar({ agrupar: e.target.value })}>
                <option value="centro">Centro de custo</option><option value="equipamento">Equipamento</option>
              </select>
            </div>
          )}
        </div>
      </form>
      <ErroMsg erro={erroBaixar} />
      <ErroMsg erro={rel.erro} />
      {rel.carregando && !r ? <Carregando /> : r && (
        <div className={rel.carregando ? 'carregando-leve' : ''}>
          <div className="so-imprimir"><h2 style={{ margin: 0 }}>{r.titulo}</h2><p className="sub">{r.subtitulo}</p></div>
          {r.resumo?.length > 0 && (
            <div className="indicadores">
              {r.resumo.map((x) => (
                <div key={x.rotulo} className="indicador">
                  <span>{x.rotulo}</span>
                  <strong>{celula(x.valor, x.tipo)}</strong>
                  {x.litros !== undefined && <small>{litros(x.litros)}</small>}
                </div>
              ))}
            </div>
          )}
          <div className="cartao" style={{ padding: 0 }}>
            <Tabela colunas={r.colunas} linhas={r.linhas} total={r.total} />
          </div>
          {r.detalhe && r.detalhe.linhas.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <button className="secundario nao-imprimir" onClick={() => setVerDetalhe(!verDetalhe)}>
                {verDetalhe ? 'Esconder' : 'Ver'} {r.detalhe.titulo.toLowerCase()} ({r.detalhe.linhas.length})
              </button>
              {verDetalhe && (
                <div className="cartao" style={{ padding: 0, marginTop: 10 }}>
                  <h3 style={{ padding: '12px 16px 0', margin: 0 }}>{r.detalhe.titulo}</h3>
                  <Tabela colunas={r.detalhe.colunas} linhas={r.detalhe.linhas} />
                </div>
              )}
            </div>
          )}
          <p className="sub" style={{ marginTop: 12 }}>Linhas com ⚠ estão fora da tolerância da obra. O Excel traz o resumo, a tabela e, quando houver, a lista detalhada em outra aba.</p>
        </div>
      )}
    </>
  );
}
