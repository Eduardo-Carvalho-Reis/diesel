import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { patch } from '../api';
import { useSessao } from '../sessao';
import { Cabecalho, Campo, Carregando, ErroMsg, useCarregar, useEnvio } from '../components/comum';
import { EditorCadastro } from '../components/EditorCadastro';
import { lerNumero, litros, numero } from '../formato';
import { FORMATOS, capacidadeGeometrica, conferirFormato, litrosPelaRegua } from '../arqueamento';

export function Cadastros() {
  const { obra, pode } = useSessao();
  const [params, setParams] = useSearchParams();
  const terceiros = useCarregar(`/obras/${obra.id}/terceiros`, [obra.id]);
  const opTerceiros = (terceiros.dados || []).map((t) => [t.id, t.nome]);
  const nomeTerceiro = (id) => (terceiros.dados || []).find((t) => t.id === id)?.nome || '—';

  const abas = [
    {
      id: 'equipamentos', nome: 'Equipamentos', render: () => (
        <EditorCadastro titulo="Equipamentos" buscaExemplo="CB-21" aviso={<p className="sub"><Link to="/etiquetas">Imprimir etiquetas QR</Link> para o operador do comboio escolher a máquina pela câmera.</p>} rotaLista={`/obras/${obra.id}/equipamentos?todos=1`} rotaNovo={`/obras/${obra.id}/equipamentos`} rotaAlterar={(id) => `/equipamentos/${id}`} podeEditar={pode.cadastros}
          campos={[
            { k: 'codigo', rotulo: 'Código', tipo: 'texto', obrigatorio: true, dica: 'ex.: ESC-02' },
            { k: 'descricao', rotulo: 'Descrição', tipo: 'texto', obrigatorio: true },
            { k: 'categoria', rotulo: 'Categoria', tipo: 'texto', dica: 'ex.: Escavadeira, Caminhão' },
            { k: 'placa', rotulo: 'Placa', tipo: 'texto' },
            { k: 'medidor', rotulo: 'Medidor', tipo: 'select', obrigatorio: true, padrao: 'HORIMETRO', dica: 'Caçambas e caminhões também podem usar horímetro', opcoes: [['HORIMETRO', 'Horímetro (horas)'], ['ODOMETRO', 'Odômetro (km)'], ['NENHUM', 'Sem medidor (só litros, sem consumo)']] },
            { k: 'consumo_padrao', rotulo: 'Consumo padrão', tipo: 'numero', obrigatorio: true, dica: 'L/h para horímetro, km/L para odômetro', visivel: (v) => v.medidor !== 'NENHUM' },
            { k: 'capacidade_tanque_l', rotulo: 'Capacidade do tanque (L)', tipo: 'numero', dica: 'Quanto cabe no tanque da máquina. Abastecimento acima disso exige justificativa e gera alerta.' },
            { k: 'medidor_quebrado', rotulo: 'Medidor quebrado (abastece sem leitura até o conserto)', tipo: 'bool', visivel: (v) => v.medidor && v.medidor !== 'NENHUM' },
            { k: 'propriedade', rotulo: 'Propriedade', tipo: 'select', obrigatorio: true, padrao: 'PROPRIO', opcoes: [['PROPRIO', 'Próprio'], ['TERCEIRO', 'Agregado / terceiro (locado, subempreiteiro)']] },
            { k: 'terceiro_id', rotulo: 'Agregado / terceiro', tipo: 'select', numerico: true, opcoes: opTerceiros, visivel: (v) => v.propriedade === 'TERCEIRO' },
          ]}
          transformar={(c) => { const x = c.propriedade === 'PROPRIO' ? { ...c, terceiro_id: null } : c; return x.medidor === 'NENHUM' ? { ...x, consumo_padrao: null } : x; }}
          colunas={[
            { k: 'codigo', rotulo: 'Código' }, { k: 'descricao', rotulo: 'Descrição' }, { k: 'placa', rotulo: 'Placa' },
            { k: 'consumo_padrao', rotulo: 'Padrão', num: true, fmt: (v, l) => (l.medidor === 'NENHUM' ? 'Sem medidor' : <>{numero(v)} {l.medidor === 'HORIMETRO' ? 'L/h' : 'km/L'}{l.medidor_quebrado ? <> <span className="selo aviso">Medidor quebrado</span></> : null}</>) },
            { k: 'capacidade_tanque_l', rotulo: 'Tanque', num: true, fmt: (v) => (v === null || v === undefined ? <span className="selo aviso">Sem capacidade</span> : `${numero(v, 0)} L`) },
            { k: 'propriedade', rotulo: 'Propriedade', fmt: (v, l) => (v === 'TERCEIRO' ? `Agregado/terceiro: ${nomeTerceiro(l.terceiro_id)}` : 'Próprio') },
          ]} />
      ),
    },
    {
      id: 'reservatorios', nome: 'Reservatórios', render: () => (
        <EditorCadastro titulo="Reservatórios da obra" rotaLista={`/obras/${obra.id}/reservatorios`} rotaNovo={`/obras/${obra.id}/reservatorios`} rotaAlterar={(id) => `/reservatorios/${id}`}
          podeEditar={pode.gerirObra}
          aviso={<p className="sub">A capacidade não pode ficar menor que o maior saldo já registrado, e o reservatório só pode ser desativado com saldo zero.</p>}
          campos={[
            { k: 'tipo', rotulo: 'Tipo', tipo: 'select', obrigatorio: true, soNovo: true, opcoes: [['TANQUE', 'Tanque fixo'], ['COMBOIO', 'Caminhão comboio']] },
            { k: 'codigo', rotulo: 'Código', tipo: 'texto', obrigatorio: true },
            { k: 'descricao', rotulo: 'Descrição', tipo: 'texto' },
            { k: 'capacidade_l', rotulo: 'Capacidade (L)', tipo: 'numero', obrigatorio: true },
            { k: 'formato', rotulo: 'Formato (para calcular os litros pela régua)', tipo: 'select', obrigatorio: true, padrao: 'NENHUM', opcoes: [['NENHUM', 'Sem formato: litros digitados'], ...FORMATOS] },
            { k: 'comprimento_cm', rotulo: 'Comprimento interno (cm)', tipo: 'numero', obrigatorio: true, visivel: (v) => ['RETANGULAR', 'RETANGULAR_FUNDO_CURVO', 'CILINDRO_DEITADO'].includes(v.formato) },
            { k: 'largura_cm', rotulo: 'Largura interna (cm)', tipo: 'numero', obrigatorio: true, visivel: (v) => ['RETANGULAR', 'RETANGULAR_FUNDO_CURVO'].includes(v.formato) },
            { k: 'altura_cm', rotulo: 'Altura interna total (cm)', tipo: 'numero', obrigatorio: true, dica: 'Do ponto mais baixo do fundo até o topo', visivel: (v) => ['RETANGULAR', 'RETANGULAR_FUNDO_CURVO', 'CILINDRO_EM_PE'].includes(v.formato) },
            { k: 'curva_cm', rotulo: 'Altura da parte curva (cm)', tipo: 'numero', obrigatorio: true, dica: 'Do ponto mais baixo até onde a parede fica reta. Meia-lua = metade da largura', visivel: (v) => v.formato === 'RETANGULAR_FUNDO_CURVO' },
            { k: 'diametro_cm', rotulo: 'Diâmetro interno (cm)', tipo: 'numero', obrigatorio: true, visivel: (v) => ['CILINDRO_DEITADO', 'CILINDRO_EM_PE'].includes(v.formato) },
            { k: 'tabela_arqueamento', rotulo: 'Tabela de arqueamento: uma linha por ponto, centímetros;litros', tipo: 'textoLongo', obrigatorio: true, placeholder: '0;0\n10;480\n20;1.350\n...', visivel: (v) => v.formato === 'TABELA' },
          ]}
          previa={(v) => <PreviaFormato valores={v} />}
          colunas={[
            { k: 'codigo', rotulo: 'Código' }, { k: 'tipo', rotulo: 'Tipo', fmt: (v) => (v === 'TANQUE' ? 'Tanque fixo' : 'Comboio') },
            { k: 'descricao', rotulo: 'Descrição' }, { k: 'capacidade_l', rotulo: 'Capacidade', num: true, fmt: litros },
            { k: 'formato', rotulo: 'Litros pela régua', fmt: (v, l) => (v && v !== 'NENHUM' ? `${NOME_FORMATO[v]} · cheio: ${litros(capacidadeGeometrica(l))}` : 'Digitados') },
          ]} />
      ),
    },
    {
      id: 'fornecedores', nome: 'Fornecedores', render: () => (
        <EditorCadastro titulo="Fornecedores de diesel" rotaLista={`/obras/${obra.id}/fornecedores?todos=1`} rotaNovo={`/obras/${obra.id}/fornecedores`} rotaAlterar={(id) => `/fornecedores/${id}`} podeEditar={pode.cadastros}
          campos={[{ k: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true }, { k: 'cnpj', rotulo: 'CNPJ', tipo: 'texto' }]}
          colunas={[{ k: 'nome', rotulo: 'Nome' }, { k: 'cnpj', rotulo: 'CNPJ' }]} />
      ),
    },
    {
      id: 'operadores', nome: 'Operadores', render: () => (
        <EditorCadastro titulo="Operadores e motoristas" rotaLista={`/obras/${obra.id}/operadores?todos=1`} rotaNovo={`/obras/${obra.id}/operadores`} rotaAlterar={(id) => `/operadores/${id}`} podeEditar={pode.cadastros}
          campos={[
            { k: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true }, { k: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
            { k: 'terceiro_id', rotulo: 'Agregado / terceiro', tipo: 'select', numerico: true, opcoes: opTerceiros, dica: 'Deixe em branco se for próprio' },
          ]}
          colunas={[{ k: 'nome', rotulo: 'Nome' }, { k: 'matricula', rotulo: 'Matrícula' }, { k: 'terceiro_id', rotulo: 'Empresa', fmt: (v) => (v ? nomeTerceiro(v) : 'Própria') }]} />
      ),
    },
    {
      id: 'terceiros', nome: 'Agregados e terceiros', render: () => (
        <EditorCadastro titulo="Agregados e terceiros (donos de máquinas que recebem diesel da obra)" rotaLista={`/obras/${obra.id}/terceiros?todos=1`} rotaNovo={`/obras/${obra.id}/terceiros`} rotaAlterar={(id) => `/terceiros/${id}`} podeEditar={pode.cadastros}
          versao={0}
          campos={[{ k: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true }, { k: 'cnpj', rotulo: 'CNPJ', tipo: 'texto' }, { k: 'contato', rotulo: 'Contato', tipo: 'texto' }]}
          colunas={[{ k: 'nome', rotulo: 'Nome' }, { k: 'cnpj', rotulo: 'CNPJ' }, { k: 'contato', rotulo: 'Contato' }]} />
      ),
    },
    {
      id: 'motivos', nome: 'Motivos de correção', render: () => (
        <EditorCadastro titulo="Motivos de correção" rotaLista="/motivos-correcao?todos=1" rotaNovo="/motivos-correcao" rotaAlterar={(id) => `/motivos-correcao/${id}`} podeEditar={pode.usuarios}
          aviso={<p className="sub">Lista única para todas as obras; só o administrador altera.</p>}
          campos={[{ k: 'descricao', rotulo: 'Descrição', tipo: 'texto', obrigatorio: true }, { k: 'exige_medicao', rotulo: 'Exige medição de régua?', tipo: 'bool' }]}
          colunas={[{ k: 'descricao', rotulo: 'Descrição' }, { k: 'exige_medicao', rotulo: 'Exige medição', fmt: (v) => (v ? 'Sim' : 'Não') }]} />
      ),
    },
    {
      id: 'centros', nome: 'Centros de custo', render: () => (
        <EditorCadastro titulo="Centros de custo / frentes de serviço" rotaLista={`/obras/${obra.id}/centros-custo?todos=1`} rotaNovo={`/obras/${obra.id}/centros-custo`} rotaAlterar={(id) => `/centros-custo/${id}`}
          podeEditar={pode.cadastros}
          campos={[{ k: 'codigo', rotulo: 'Código', tipo: 'texto', obrigatorio: true }, { k: 'descricao', rotulo: 'Descrição', tipo: 'texto', obrigatorio: true }]}
          colunas={[{ k: 'codigo', rotulo: 'Código' }, { k: 'descricao', rotulo: 'Descrição' }]} />
      ),
    },
    { id: 'obra', nome: 'Parâmetros da obra', render: () => <ParametrosObra /> },
  ];
  const aba = abas.find((a) => a.id === params.get('aba')) || abas[0];

  return (
    <>
      <Cabecalho titulo="Cadastros" sub="Nada é apagado: um cadastro que não é mais usado é desativado e some das listas de lançamento." />
      <div className="abas">{abas.map((a) => <button key={a.id} className={aba.id === a.id ? 'ativa' : ''} onClick={() => setParams({ aba: a.id })}>{a.nome}</button>)}</div>
      {aba.render()}
    </>
  );
}

function ParametrosObra() {
  const { obra, pode } = useSessao();
  const dados = useCarregar(`/obras/${obra.id}`);
  const [f, setF] = useState(null);
  const envio = useEnvio();
  if (dados.carregando && !dados.dados) return <Carregando />;
  if (dados.erro) return <ErroMsg erro={dados.erro} />;
  const o = dados.dados;
  const v = f || {
    tol_l: String(o.tolerancia_medicao_l), tol_pct: String(o.tolerancia_medicao_pct * 100), cons_pct: String(o.tolerancia_consumo_pct * 100),
    limite: String(o.limite_correcao_sem_aprovacao_l), foto_ab: !!o.exige_foto_abastecimento, foto_en: !!o.exige_foto_entrada,
  };
  const set = (k) => (e) => setF({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const salvar = async (e) => {
    e.preventDefault();
    const n = (x) => lerNumero(x);
    const corpo = {
      tolerancia_medicao_l: n(v.tol_l), tolerancia_medicao_pct: n(v.tol_pct) / 100, tolerancia_consumo_pct: n(v.cons_pct) / 100,
      limite_correcao_sem_aprovacao_l: n(v.limite), exige_foto_abastecimento: v.foto_ab, exige_foto_entrada: v.foto_en,
    };
    if (Object.values(corpo).some((x) => typeof x === 'number' && (Number.isNaN(x) || x < 0))) return;
    if (await envio.enviar(() => patch(`/obras/${obra.id}`, corpo))) { setF(null); dados.recarregar(); }
  };
  const ro = !pode.gerirObra;
  return (
    <form className="cartao" style={{ maxWidth: 720 }} onSubmit={salvar}>
      <h2>Parâmetros de {o.codigo} — {o.nome}</h2>
      <ErroMsg erro={envio.erro} />
      {envio.resultado && <div className="msg ok">Parâmetros salvos.</div>}
      <div className="grade g2" style={{ gap: '0 16px' }}>
        <Campo rotulo="Tolerância da medição (L)" dica="Alerta quando a diferença passar do maior entre este valor e o percentual"><input value={v.tol_l} onChange={set('tol_l')} readOnly={ro} /></Campo>
        <Campo rotulo="Tolerância da medição (% do saldo)"><input value={v.tol_pct} onChange={set('tol_pct')} readOnly={ro} /></Campo>
        <Campo rotulo="Tolerância de consumo (±%)" dica="Alerta de consumo fora do padrão do equipamento"><input value={v.cons_pct} onChange={set('cons_pct')} readOnly={ro} /></Campo>
        <Campo rotulo="Correção sem aprovação até (L)"><input value={v.limite} onChange={set('limite')} readOnly={ro} /></Campo>
      </div>
      <label className="linha" style={{ marginBottom: 8 }}><input type="checkbox" checked={v.foto_en} onChange={set('foto_en')} disabled={ro} /> Foto obrigatória na entrada de fornecedor</label>
      <label className="linha" style={{ marginBottom: 16 }}><input type="checkbox" checked={v.foto_ab} onChange={set('foto_ab')} disabled={ro} /> Foto obrigatória no abastecimento</label>
      {!ro && <button type="submit" disabled={envio.enviando}>Salvar parâmetros</button>}
    </form>
  );
}

const NOME_FORMATO = Object.fromEntries(FORMATOS);

/** Prévia no formulário do reservatório: capacidade pela geometria e alguns pontos da régua, para conferir as medidas. */
function PreviaFormato({ valores }) {
  if (!valores.formato || valores.formato === 'NENHUM') return null;
  const r = { codigo: valores.codigo || 'reservatório', formato: valores.formato, tabela_arqueamento: valores.tabela_arqueamento };
  for (const k of ['comprimento_cm', 'largura_cm', 'altura_cm', 'curva_cm', 'diametro_cm']) r[k] = lerNumero(valores[k] || '');
  const problema = conferirFormato(r);
  if (problema) return <div className="msg aviso">{problema}</div>;
  const cheio = capacidadeGeometrica(r);
  const cap = lerNumero(valores.capacidade_l || '');
  const max = r.formato === 'CILINDRO_DEITADO' ? r.diametro_cm : r.formato === 'TABELA' ? null : r.altura_cm;
  const pontos = max ? [0.1, 0.25, 0.5, 0.75, 1].map((p) => Math.round(max * p)) : [];
  const diferenca = cap > 0 && cheio ? Math.abs(cheio - cap) / cap : 0;
  return (
    <div className={`msg ${diferenca > 0.05 ? 'aviso' : 'ok'}`}>
      <strong>Cheio até o topo: {litros(cheio)}</strong>
      {diferenca > 0.05 && <> — confira as medidas: a capacidade informada é {litros(cap)}.</>}
      {pontos.length > 0 && <div>Régua: {pontos.map((cm) => `${numero(cm, 0)} cm = ${litros(litrosPelaRegua(r, cm).litros)}`).join(' · ')}</div>}
    </div>
  );
}
