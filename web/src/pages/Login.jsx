import { useState } from 'react';
import { useSessao } from '../sessao';
import { Campo, ErroMsg } from '../components/comum';
import { NOME_PERFIL } from '../formato';
import { MARCA } from '../marca';

export function Login() {
  const { entrar } = useSessao();
  const [login, setLogin] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e) => {
    e.preventDefault();
    setEnviando(true); setErro(null);
    try { await entrar(login.trim(), senha); } catch (err) { setErro(err); } finally { setEnviando(false); }
  };

  return (
    <div className="tela-login">
      <form className="caixa-login" onSubmit={enviar}>
        {MARCA.logoEmpresa && <div className="logo-empresa"><img src={MARCA.logoEmpresa} alt={MARCA.empresa} /></div>}
        <div className="marca"><img src={MARCA.icone} alt="" /><span>{MARCA.sistema}</span></div>
        <ErroMsg erro={erro} />
        <Campo rotulo="Login">
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoFocus required />
        </Campo>
        <Campo rotulo="Senha">
          <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" required />
        </Campo>
        <button type="submit" disabled={enviando} style={{ width: '100%', justifyContent: 'center', marginTop: 6 }}>
          {enviando ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </div>
  );
}

export function EscolherObra() {
  const { usuario, escolherObra, sair } = useSessao();
  return (
    <div className="tela-login">
      <div className="caixa-login" style={{ maxWidth: 460 }}>
        {MARCA.logoEmpresa && <div className="logo-empresa"><img src={MARCA.logoEmpresa} alt={MARCA.empresa} /></div>}
        <div className="marca"><img src={MARCA.icone} alt="" /><span>{MARCA.sistema}</span></div>
        <h2>Olá, {usuario.nome.split(' ')[0]}. Escolha a obra:</h2>
        {usuario.obras.length === 0 && (
          <div className="msg aviso">Você ainda não tem acesso a nenhuma obra. Peça ao administrador para liberar.</div>
        )}
        <div className="lista-obras">
          {usuario.obras.map((o) => (
            <button key={o.id} onClick={() => escolherObra(o.id)}>
              <span><strong>{o.codigo}</strong> — {o.nome}</span>
              <span className="selo">{NOME_PERFIL[o.perfil]}</span>
            </button>
          ))}
        </div>
        <button className="link" style={{ marginTop: 18 }} onClick={sair}>Sair</button>
      </div>
    </div>
  );
}
