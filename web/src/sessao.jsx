import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { get, post, sessao } from './api';

const Contexto = createContext(null);
const CHAVE_OBRA = 'cd_obra';

export function ProvedorSessao({ children }) {
  const [usuario, setUsuario] = useState(null);
  const [iniciando, setIniciando] = useState(true);
  const [obraId, setObraId] = useState(() => Number(localStorage.getItem(CHAVE_OBRA)) || null);

  const carregarUsuario = useCallback(async () => {
    try { setUsuario(await get('/auth/me')); } catch { setUsuario(null); }
  }, []);

  useEffect(() => {
    sessao.aoExpirar(() => setUsuario(null));
    (sessao.temLogin() ? carregarUsuario() : Promise.resolve()).finally(() => setIniciando(false));
  }, [carregarUsuario]);

  const entrar = async (login, senha) => {
    const b = await post('/auth/login', { login, senha, dispositivo: `Web ${navigator.userAgent.slice(0, 120)}` });
    sessao.salvar(b);
    await carregarUsuario();
  };
  const sair = async () => {
    const rt = sessao.refresh();
    sessao.limpar();
    setUsuario(null);
    if (rt) post('/auth/logout', { refresh_token: rt }).catch(() => {});
  };
  const escolherObra = (id) => {
    if (id) localStorage.setItem(CHAVE_OBRA, String(id)); else localStorage.removeItem(CHAVE_OBRA);
    setObraId(id);
  };

  const obra = usuario && obraId ? usuario.obras.find((o) => o.id === obraId) || null : null;
  const perfil = obra ? obra.perfil : null;
  const pode = useMemo(() => ({
    lancarEntrada: ['ADMIN', 'GESTOR', 'ALMOXARIFE'].includes(perfil),
    corrigir: ['ADMIN', 'GESTOR', 'ALMOXARIFE'].includes(perfil),
    estornar: ['ADMIN', 'GESTOR', 'ALMOXARIFE'].includes(perfil),
    aprovar: ['ADMIN', 'GESTOR'].includes(perfil),
    saldoInicial: ['ADMIN', 'GESTOR'].includes(perfil),
    fechar: ['ADMIN', 'GESTOR'].includes(perfil),
    reabrir: !!usuario?.admin,
    cadastros: ['ADMIN', 'GESTOR', 'ALMOXARIFE'].includes(perfil),
    gerirObra: ['ADMIN', 'GESTOR'].includes(perfil),
    auditoria: ['ADMIN', 'GESTOR'].includes(perfil),
    usuarios: !!usuario?.admin,
    verTodos: ['ADMIN', 'GESTOR', 'ALMOXARIFE'].includes(perfil),
  }), [perfil, usuario]);

  const valor = { usuario, iniciando, entrar, sair, obra, obraId: obra ? obra.id : null, perfil, escolherObra, pode, recarregarUsuario: carregarUsuario };
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export const useSessao = () => useContext(Contexto);
