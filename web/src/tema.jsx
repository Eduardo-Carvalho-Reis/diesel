import { useState } from 'react';

const ler = () => (document.documentElement.getAttribute('data-tema') === 'escuro' ? 'escuro' : 'claro');

/** Tema claro/escuro: guarda a escolha neste aparelho. */
export function useTema() {
  const [tema, setTema] = useState(ler);
  const alternar = () => {
    const novo = ler() === 'escuro' ? 'claro' : 'escuro';
    document.documentElement.setAttribute('data-tema', novo);
    try { localStorage.setItem('cd_tema', novo); } catch { /* sem localStorage */ }
    setTema(novo);
  };
  return { tema, alternar };
}

export function BotaoTema({ className }) {
  const { tema, alternar } = useTema();
  return (
    <button type="button" className={className || 'botao-tema'} onClick={alternar} title="Trocar entre modo claro e escuro">
      {tema === 'escuro' ? '☀ Modo claro' : '🌙 Modo escuro'}
    </button>
  );
}
