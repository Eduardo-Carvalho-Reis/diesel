import { NavLink, Outlet } from 'react-router-dom';
import { useSessao } from '../sessao';
import { useCarregar } from './comum';
import { NOME_PERFIL } from '../formato';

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
        <div className="marca"><img src="/icone.svg" alt="" />Controle de Diesel</div>
        <div className="obra-atual">
          <small>Obra</small>
          <strong>{obra.codigo}</strong> — {obra.nome}
          {usuario.obras.length > 1 || usuario.admin ? <div><button onClick={() => escolherObra(null)}>Trocar obra</button></div> : null}
        </div>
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
          <a href="/celular/" style={{ display: 'block', color: 'var(--ambar)', fontSize: 12, marginTop: 6 }}>Abrir app do comboio</a>
          <button onClick={sair}>Sair</button>
        </div>
      </aside>
      <main className="conteudo">
        <Outlet context={{ recarregarPendentes: pendentes.recarregar }} />
      </main>
    </div>
  );
}
