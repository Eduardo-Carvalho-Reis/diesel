import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { put } from '../api';
import { useSessao } from '../sessao';
import { Cabecalho, Carregando, ErroMsg, useCarregar, useEnvio } from '../components/comum';
import { EditorCadastro } from '../components/EditorCadastro';
import { dataHora, NOME_PERFIL, NOME_TIPO } from '../formato';

// ------------------------------------------------------------------ obras
export function Obras() {
  const { recarregarUsuario, escolherObra } = useSessao();
  const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
  return (
    <>
      <Cabecalho titulo="Obras" sub="Cada obra tem os próprios reservatórios, equipamentos, fornecedores, operadores e lançamentos. Uma obra não vê nem altera os dados da outra." />
      <EditorCadastro titulo="Obras da empresa" rotaLista="/obras" rotaNovo="/obras" rotaAlterar={(id) => `/obras/${id}`} podeEditar
        aviso={<div className="msg aviso">Depois de criar a obra: <strong>1)</strong> entre nela (botão "Entrar") e cadastre os reservatórios com o formato, fornecedores, equipamentos e centros de custo; <strong>2)</strong> lance o saldo inicial (ou importe a planilha antiga da obra); <strong>3)</strong> em Usuários → Obras e perfis, dê acesso ao gestor, almoxarife e operadores dos comboios. Obras não são apagadas: são desativadas.</div>}
        campos={[
          { k: 'codigo', rotulo: 'Código', tipo: 'texto', obrigatorio: true, dica: 'ex.: BR-163-L2' },
          { k: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true },
          { k: 'cidade', rotulo: 'Cidade', tipo: 'texto' },
          { k: 'uf', rotulo: 'UF', tipo: 'select', opcoes: UFS.map((u) => [u, u]) },
        ]}
        transformar={(c) => (c.codigo ? { ...c, codigo: c.codigo.toUpperCase() } : c)}
        aoSalvar={() => recarregarUsuario()}
        colunas={[
          { k: 'codigo', rotulo: 'Código' }, { k: 'nome', rotulo: 'Nome' },
          { k: 'cidade', rotulo: 'Cidade', fmt: (v, l) => [v, l.uf].filter(Boolean).join(' / ') || '—' },
        ]}
        acoesExtras={(l) => (l.ativo ? <button className="link" onClick={() => escolherObra(l.id)}>Entrar</button> : null)} />
    </>
  );
}

// ------------------------------------------------------------------ usuários
export function Usuarios() {
  const obras = useCarregar('/obras');
  const [perfisDe, setPerfisDe] = useState(null);
  const [versao, setVersao] = useState(0);
  const nomeObra = (id) => (obras.dados || []).find((o) => o.id === id)?.codigo || id;

  return (
    <>
      <Cabecalho titulo="Usuários" sub="Cada pessoa tem o próprio login. O perfil é definido por obra: gestor, almoxarife ou operador." />
      <div className="msg info" style={{ marginBottom: 14 }}>Para colocar uma pessoa numa obra ou <strong>trocar de obra</strong>, clique em <strong>Obras e perfis</strong> na linha dela (ou na coluna Acesso) e escolha o perfil em cada obra. Administradores já veem todas as obras.</div>
      {perfisDe && obras.dados && <EditarPerfis key={perfisDe.id} usuario={perfisDe} obras={obras.dados} aoFechar={(mudou) => { setPerfisDe(null); if (mudou) setVersao((x) => x + 1); }} />}
      <EditorCadastro titulo="Pessoas" buscaExemplo="almox" rotaLista="/usuarios" rotaNovo="/usuarios" rotaAlterar={(id) => `/usuarios/${id}`} podeEditar versao={versao}
        campos={[
          { k: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true },
          { k: 'login', rotulo: 'Login', tipo: 'texto', obrigatorio: true, dica: 'Minúsculas, números, ponto ou hífen' },
          { k: 'email', rotulo: 'E-mail', tipo: 'texto' },
          { k: 'senha', rotulo: 'Senha', tipo: 'texto', senha: true, obrigatorio: 'novo', dica: 'Mínimo 8 caracteres. Ao alterar, deixe em branco para manter; trocar encerra as sessões abertas.' },
          { k: 'admin', rotulo: 'Administrador do sistema?', tipo: 'bool' },
        ]}
        colunas={[
          { k: 'nome', rotulo: 'Nome' }, { k: 'login', rotulo: 'Login' },
          { k: 'admin', rotulo: 'Acesso', fmt: (v, l) => (v ? 'Administrador (todas as obras)' : <button className="link" style={{ textAlign: 'left' }} title="Mudar obras e perfis" onClick={() => setPerfisDe(l)}>{l.obras.length ? l.obras.map((o) => `${nomeObra(o.obra_id)}: ${NOME_PERFIL[o.perfil]}`).join(' · ') : <span className="selo aviso">Sem obra — definir</span>}</button>) },
        ]}
        aoSalvar={(r, novo) => { if (novo && !r.admin) setPerfisDe({ ...r, obras: [], recemCriado: true }); }}
        acoesExtras={(l) => (l.admin ? null : <button className="link" onClick={() => setPerfisDe(l)}>Obras e perfis</button>)} />
    </>
  );
}

function EditarPerfis({ usuario, obras, aoFechar }) {
  const [perfis, setPerfis] = useState(() => Object.fromEntries(usuario.obras.map((o) => [o.obra_id, o.perfil])));
  const envio = useEnvio();
  const caixa = useRef(null);
  useEffect(() => { caixa.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, []);
  const salvar = async () => {
    const corpo = Object.entries(perfis).filter(([, p]) => p).map(([obra_id, perfil]) => ({ obra_id: Number(obra_id), perfil }));
    if (await envio.enviar(() => put(`/usuarios/${usuario.id}/obras`, corpo))) aoFechar(true);
  };
  return (
    <div className="cartao" ref={caixa} style={{ background: 'var(--superficie-2)', boxShadow: 'inset 3px 0 0 var(--ambar)' }}>
      <h3>Obras e perfis de {usuario.nome}</h3>
      {usuario.recemCriado && <div className="msg ok">Usuário criado. Agora escolha em qual obra ele vai trabalhar e com qual perfil.</div>}
      <p className="sub">Escolha o perfil em cada obra. Para <strong>trocar de obra</strong>: deixe "Sem acesso" na obra antiga e escolha o perfil na nova. Uma pessoa pode ter acesso a várias obras.</p>
      <ErroMsg erro={envio.erro} />
      <table style={{ maxWidth: 560, marginBottom: 12 }}>
        <tbody>
          {obras.filter((o) => o.ativo).map((o) => (
            <tr key={o.id}>
              <td>{o.codigo} — {o.nome}</td>
              <td style={{ width: 200 }}>
                <select value={perfis[o.id] || ''} onChange={(e) => setPerfis({ ...perfis, [o.id]: e.target.value })}>
                  <option value="">Sem acesso</option><option value="GESTOR">Gestor</option><option value="ALMOXARIFE">Almoxarife</option><option value="OPERADOR">Operador</option>
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="linha"><button onClick={salvar} disabled={envio.enviando}>Salvar</button><button className="secundario" onClick={() => aoFechar(false)}>Cancelar</button></div>
    </div>
  );
}

// ------------------------------------------------------------------ auditoria
const NOME_ACAO = {
  CRIAR: 'Criou', ALTERAR: 'Alterou', ESTORNAR: 'Estornou', APROVAR: 'Aprovou', REJEITAR: 'Rejeitou', FECHAR_DIA: 'Fechou o dia',
  REABRIR_DIA: 'Reabriu o dia', LOGIN: 'Entrou', ALTERAR_PERFIS: 'Alterou obras e perfis', IMPORTAR: 'Importou planilha',
  VINCULAR_ANEXO: 'Anexou foto', ALERTA: 'Alerta', RECUSADO: 'Recusado', FALHOU: 'Falhou', INICIAL: 'Saldo inicial',
};
const NOME_ENTIDADE = {
  EQUIPAMENTO: 'Equipamento', RESERVATORIO: 'Reservatório', FORNECEDOR: 'Fornecedor', OPERADOR: 'Operador', TERCEIRO: 'Agregado/terceiro',
  CENTRO_CUSTO: 'Centro de custo', MOTIVO_CORRECAO: 'Motivo de correção', USUARIO: 'Usuário', OBRA: 'Obra', NOTA_FISCAL: 'Nota fiscal',
  ANEXO: 'Foto', FECHAMENTO: 'Fechamento', MOVIMENTO: 'Lançamento', MEDICAO: 'Medição de régua',
};
const NOME_CAMPO = {
  codigo: 'Código', descricao: 'Descrição', nome: 'Nome', login: 'Login', email: 'E-mail', admin: 'Administrador', ativo: 'Ativo',
  tipo: 'Tipo', litros: 'Litros', data_hora: 'Data/hora', data: 'Data', equipamento_id: 'Equipamento', reservatorio_id: 'Reservatório',
  reservatorio_origem_id: 'De', reservatorio_destino_id: 'Para', origem_id: 'De', destino_id: 'Para', operador_id: 'Operador',
  fornecedor_id: 'Fornecedor', centro_custo_id: 'Centro de custo', motivo_correcao_id: 'Motivo', nota_fiscal_id: 'Nota fiscal',
  terceiro_id: 'Agregado/terceiro', leitura_medidor: 'Leitura do medidor', medidor: 'Medidor', medidor_quebrado: 'Medidor quebrado',
  consumo_padrao: 'Consumo padrão', capacidade_tanque_l: 'Capacidade do tanque (L)', capacidade_l: 'Capacidade (L)', placa: 'Placa',
  propriedade: 'Propriedade', categoria: 'Categoria', justificativa: 'Justificativa', observacao: 'Observação', origem_registro: 'Lançado pelo',
  litros_ajuste: 'Ajuste (L)', volume_medido_l: 'Volume medido (L)', regua_cm: 'Régua (cm)', situacao: 'Situação', status: 'Situação',
  numero: 'Número', serie: 'Série', valor_total: 'Valor total', litros_nf: 'Litros da NF', data_emissao: 'Emissão', cnpj: 'CNPJ',
  matricula: 'Matrícula', contato: 'Contato', cidade: 'Cidade', uf: 'UF', perfil: 'Perfil', motivo_reabertura: 'Motivo da reabertura',
  saldo_final_l: 'Saldo final (L)', medido_l: 'Medido (L)', diferenca_medicao_l: 'Diferença (L)', exige_medicao: 'Exige medição',
  tolerancia_medicao_l: 'Tolerância da régua (L)', tolerancia_medicao_pct: 'Tolerância da régua (%)', tolerancia_consumo_pct: 'Tolerância de consumo (%)',
  limite_correcao_sem_aprovacao_l: 'Correção sem aprovação até (L)', exige_foto_abastecimento: 'Foto no abastecimento', exige_foto_entrada: 'Foto na entrada',
  custo_unitario: 'Custo por litro', tolerancia_l: 'Tolerância (L)', saldo_calculado_l: 'Saldo calculado (L)', reaberto_em: 'Reaberto em', reaberto_por_id: 'Reaberto por', fechado_em: 'Fechado em', fechado_por_id: 'Fechado por', anexos: 'Fotos', entradas_l: 'Entradas (L)', saidas_l: 'Saídas (L)', correcoes_l: 'Correções (L)', saldo_inicial_l: 'Saldo inicial (L)', decidido_por_id: 'Decidido por', decidido_em: 'Decidido em', movimento_original_id: 'Lançamento estornado', decisao_obs: 'Observação da decisão', categoria_foto: 'Categoria', nome_arquivo: 'Arquivo',
};
const NOME_VALOR = {
  HORIMETRO: 'horímetro', ODOMETRO: 'odômetro', NENHUM: 'sem medidor', PROPRIO: 'próprio', TERCEIRO: 'terceiro', TANQUE: 'tanque', COMBOIO: 'comboio',
  WEB: 'computador', APP: 'celular', IMPORTACAO: 'planilha importada', EFETIVADO: 'efetivado', PENDENTE: 'aguardando aprovação', REJEITADO: 'rejeitado',
  OK: 'ok', ALERTA: 'alerta', ROTINA: 'rotina', INICIAL: 'inicial', RECEBIMENTO_ANTES: 'antes do recebimento', RECEBIMENTO_DEPOIS: 'depois do recebimento',
  REGUA: 'régua', BOMBA: 'bomba', NOTA_FISCAL: 'nota fiscal', OUTRO: 'outro', FECHADO: 'fechado', REABERTO: 'reaberto',
  ALERTA_MEDICAO: 'régua fora da tolerância', SEM_MEDICAO: 'sem medição', SALDO_NEGATIVO: 'saldo negativo', ACIMA_CAPACIDADE: 'acima da capacidade', ...NOME_TIPO, ...NOME_PERFIL,
};
const OCULTOS = ['senha_hash', 'obra_id', 'criado_por_id', 'client_uuid', 'qr_token', 'id', 'criado_em', 'atualizado_em', 'origem', 'token_hash', 'sha256', 'caminho', 'tamanho_bytes', 'mime'];

function valorLegivel(k, v, refs) {
  if (v === null || v === undefined || v === '') return '—';
  if (refs[`${k}:${v}`]) return refs[`${k}:${v}`];
  if (typeof v === 'boolean' || ((k === 'ativo' || k === 'admin' || k.startsWith('exige_') || k === 'medidor_quebrado') && (v === 0 || v === 1))) return v ? 'sim' : 'não';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(v)) return dataHora(v.replace('T', ' '));
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
  if (typeof v === 'string' && NOME_VALOR[v]) return NOME_VALOR[v];
  if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))) return Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? `nº ${x}` : String(x))).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
const nomeCampo = (k) => NOME_CAMPO[k] || k.replace(/_id$/, '').replace(/_/g, ' ');

function detalhes(a) {
  const refs = a.refs || {};
  const antes = a.dados_antes; const depois = a.dados_depois;
  // Obras e perfis: lista de { obra_id, perfil }
  if (Array.isArray(depois) || Array.isArray(antes)) {
    const lista = (d) => (Array.isArray(d) && d.length ? d.map((x) => `${refs[`obra_id:${x.obra_id}`] || x.obra_id}: ${NOME_PERFIL[x.perfil] || x.perfil}`).join(', ') : 'sem obra');
    return [`Antes: ${lista(antes)}`, `Depois: ${lista(depois)}`];
  }
  if (!depois || typeof depois !== 'object') return [];
  return Object.entries(depois)
    .filter(([k, v]) => v !== null && v !== undefined && !OCULTOS.includes(k))
    .map(([k, v]) => {
      const mudou = a.acao === 'ALTERAR' && antes && typeof antes === 'object' && k in antes && String(antes[k]) !== String(v);
      return `${nomeCampo(k)}: ${mudou ? `${valorLegivel(k, antes[k], refs)} → ` : ''}${valorLegivel(k, v, refs)}`;
    });
}

function OQue({ a }) {
  const nome = NOME_ENTIDADE[a.entidade] || a.entidade;
  if (a.entidade === 'MOVIMENTO' && a.entidade_id) return <Link to={`/lancamentos/${a.entidade_id}`}>{nome} nº {a.entidade_id}</Link>;
  if (a.entidade === 'MEDICAO' && a.entidade_id) return <>{nome} nº {a.entidade_id}</>;
  if (a.entidade === 'FECHAMENTO' && /^\d{4}-\d{2}-\d{2}$/.test(String(a.entidade_id))) return <>{nome} do dia {a.entidade_id.split('-').reverse().join('/')}</>;
  return <>{nome}{a.alvo ? <> <strong>{a.alvo}</strong></> : a.entidade_id ? ` nº ${a.entidade_id}` : ''}</>;
}

export function Auditoria() {
  const { obra } = useSessao();
  const [pagina, setPagina] = useState(1);
  const [entidade, setEntidade] = useState('');
  const q = new URLSearchParams({ obra_id: obra.id, pagina, ...(entidade ? { entidade } : {}) });
  const lista = useCarregar(`/auditoria?${q}`);
  return (
    <>
      <Cabecalho titulo="Auditoria" sub="Quem fez o quê e quando. Este registro não pode ser alterado nem apagado." />
      <div className="cartao filtros linha">
        <select style={{ width: 'auto' }} value={entidade} onChange={(e) => { setEntidade(e.target.value); setPagina(1); }}>
          <option value="">Tudo</option><option value="MOVIMENTO">Lançamentos</option><option value="MEDICAO">Medições</option>
          <option value="FECHAMENTO">Fechamentos</option><option value="NOTA_FISCAL">Notas fiscais</option><option value="OBRA">Obra</option>
          <option value="RESERVATORIO">Reservatórios</option><option value="EQUIPAMENTO">Equipamentos</option><option value="FORNECEDOR">Fornecedores</option><option value="OPERADOR">Operadores</option><option value="CENTRO_CUSTO">Centros de custo</option>
        </select>
      </div>
      <ErroMsg erro={lista.erro} />
      {lista.carregando && !lista.dados ? <Carregando /> : lista.dados && (
        <div className="cartao" style={{ padding: 0 }}>
          <div className="tabela-envolve">
            <table>
              <thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>O quê</th><th>Detalhes</th></tr></thead>
              <tbody>
                {lista.dados.map((a) => (
                  <tr key={a.id}>
                    <td>{dataHora(a.criado_em)}</td><td>{a.usuario || '—'}</td><td>{NOME_ACAO[a.acao] || a.acao}</td>
                    <td><OQue a={a} /></td>
                    <td style={{ fontSize: 12, color: 'var(--texto-2)', maxWidth: 560 }}>{detalhes(a).join(' · ')}</td>
                  </tr>
                ))}
                {lista.dados.length === 0 && <tr><td colSpan={5} className="vazio">Nenhum registro.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="linha" style={{ padding: '12px 16px' }}>
            <button className="secundario" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Mais recentes</button>
            <span>Página {pagina}</span>
            <button className="secundario" disabled={lista.dados.length < 200} onClick={() => setPagina(pagina + 1)}>Mais antigos</button>
          </div>
        </div>
      )}
    </>
  );
}
