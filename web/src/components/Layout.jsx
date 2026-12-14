import { NavLink, Outlet } from 'react-router-dom';
import { useSessao } from '../sessao';
import { useCarregar } from './comum';
import { NOME_PERFIL } from '../formato';
import { MARCA } from '../marca';
import { BotaoTema } from '../tema';

export function Layout() {
  const { usuario, obra, perfil, pode, sair, escolherObra } = useSessao();
  const pendentes = useCarregar(pode.aprovar ? `/obras/${obra.id}/aprovacoes` : null, [obra.id]);
  const nPend = pendentes.dados ? pendentes.dados.length : 0;

  const itens = [
    { para: '/', nome: 'Início', fim: true },
    pode.verTodos && { para: '/painel', nome: 'Painel' },
    { para: '/lancamentos', nome: 'Lançamentos' },
    { para: '/novo', nome: 'Novo lançamento' },
    { para: '/medicoes', nome: 'Medições de régua' },
    pode.verTodos && { para: '/fechamento', nome: 'Fechamento diário' },
    pode.verTodos && { para: '/relatorios', nome: 'Relatórios' },
    pode.aprovar && { para: '/aprovacoes', nome: 'Aprovações', contador: nPend },
    pode.saldoInicial && { para: '/saldo-inicial', nome: 'Saldo inicial' },
    pode.cadastros && { para: '/cadastros', nome: 'Cadastros' },
    pode.gerirObra && { para: '/importar', nome: 'Importar planilha' },
    pode.usuarios && { para: '/obras', nome: 'Obras' },
    pode.usuarios && { para: '/usuarios', nome: 'Usuários' },
    pode.auditoria && { para: '/auditoria', nome: 'Auditoria' },
  ].filter(Boolean);

  return (
    <div className="app">
      <aside className="lateral">
        {MARCA.logoEmpresa && <div className="logo-empresa"><img src={MARCA.logoEmpresa} alt={MARCA.empresa} /></div>}
        <div className="marca"><img src={MARCA.icone} alt="" /><span>{MARCA.sistema}</span></div>
        <div className="obra-atual">
          <small>Obra</small>
          <strong>{obra.codigo}</strong> — {obra.nome}
          {usuario.obras.length > 1 || usuario.admin ? <div><button onClick={() => escolherObra(null)}>Trocar obra</button></div> : null}
        </div>
        <a className="botao-comboio" href="/celular/" target="_blank" rel="noopener">⛽ Abrir app do comboio</a>
        <nav className="menu">
          {itens.map((i) => (
            <NavLink key={i.para} to={i.para} end={i.fim} className={({ isActive }) => (isActive ? 'ativo' : '')}>
              {i.nome}
              {i.contador ? <span className="contador">{i.contador}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="usuario">
          {usuario.nome}
          <small>{NOME_PERFIL[perfil]}</small>
          <div className="linha-usuario"><button onClick={sair}>Sair</button><BotaoTema /></div>
        </div>
      </aside>
      <main className="conteudo">
        <div className="cabecalho-impressao">
          <img src={MARCA.logoEmpresa} alt={MARCA.empresa} />
          <div><strong>{MARCA.sistema}</strong><span>{MARCA.empresa} · {obra.codigo} — {obra.nome}</span></div>
        </div>
        <Outlet context={{ recarregarPendentes: pendentes.recarregar }} />
      </main>
    </div>
  );
}
