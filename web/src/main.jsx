import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles.css';
import { ProvedorSessao, useSessao } from './sessao';
import { Layout } from './components/Layout';
import { Carregando } from './components/comum';
import { EscolherObra, Login } from './pages/Login';
import { Inicio } from './pages/Inicio';
import { Lancamentos } from './pages/Lancamentos';
import { NovoLancamento } from './pages/NovoLancamento';
import { DetalheLancamento } from './pages/DetalheLancamento';
import { Medicoes } from './pages/Medicoes';
import { Aprovacoes, Fechamento, SaldoInicial } from './pages/Gestao';
import { Cadastros } from './pages/Cadastros';
import { Etiquetas } from './pages/Etiquetas';
import { Painel } from './pages/Painel';
import { Relatorios } from './pages/Relatorios';
import { Importar } from './pages/Importar';
import { Auditoria, Obras, Usuarios } from './pages/Admin';

function App() {
  const { usuario, iniciando, obra, pode } = useSessao();
  if (iniciando) return <div className="conteudo"><Carregando /></div>;
  if (!usuario) return <Login />;
  if (!obra) return <EscolherObra />;
  const so = (permitido, el) => (permitido ? el : <Navigate to="/" replace />);
  return (
    <Routes>
      <Route element={<Layout key={obra.id} />}>
        <Route index element={<Inicio />} />
        <Route path="lancamentos" element={<Lancamentos />} />
        <Route path="lancamentos/:id" element={<DetalheLancamento />} />
        <Route path="novo" element={<NovoLancamento />} />
        <Route path="medicoes" element={<Medicoes />} />
        <Route path="painel" element={so(pode.verTodos, <Painel />)} />
        <Route path="relatorios" element={so(pode.verTodos, <Relatorios />)} />
        <Route path="importar" element={so(pode.gerirObra, <Importar />)} />
        <Route path="fechamento" element={so(pode.verTodos, <Fechamento />)} />
        <Route path="aprovacoes" element={so(pode.aprovar, <Aprovacoes />)} />
        <Route path="saldo-inicial" element={so(pode.saldoInicial, <SaldoInicial />)} />
        <Route path="cadastros" element={so(pode.cadastros, <Cadastros />)} />
        <Route path="etiquetas" element={so(pode.cadastros, <Etiquetas />)} />
        <Route path="obras" element={so(pode.usuarios, <Obras />)} />
        <Route path="usuarios" element={so(pode.usuarios, <Usuarios />)} />
        <Route path="auditoria" element={so(pode.auditoria, <Auditoria />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ProvedorSessao><App /></ProvedorSessao>
    </BrowserRouter>
  </StrictMode>,
);
