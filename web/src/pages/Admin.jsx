import { useEffect, useRef, useState } from 'react';
import { put } from '../api';
import { useSessao } from '../sessao';
import { Cabecalho, Carregando, ErroMsg, useCarregar, useEnvio } from '../components/comum';
import { EditorCadastro } from '../components/EditorCadastro';
import { dataHora, NOME_PERFIL } from '../formato';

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
    <div className="cartao" ref={caixa} style={{ background: '#fbfcfe', boxShadow: 'inset 3px 0 0 var(--ambar)' }}>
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
  REABRIR_DIA: 'Reabriu o dia', LOGIN: 'Entrou', ALTERAR_PERFIS: 'Alterou perfis',
};
function resumo(a) {
  const d = a.dados_depois;
  if (!d || typeof d !== 'object') return '';
  const partes = Object.entries(d).filter(([k, v]) => v !== null && v !== undefined && !['senha_hash', 'obra_id', 'criado_por_id', 'client_uuid', 'qr_token'].includes(k))
    .slice(0, 6).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  return partes.join(' · ');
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
          <option value="RESERVATORIO">Reservatórios</option><option value="CENTRO_CUSTO">Centros de custo</option>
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
                    <td>{a.entidade} {a.entidade_id}</td>
                    <td style={{ fontSize: 12, color: 'var(--texto-2)', maxWidth: 520 }}>{resumo(a)}</td>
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
