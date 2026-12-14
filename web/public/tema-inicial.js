// Aplica o tema (claro/escuro) antes de a página aparecer, para não piscar.
(function () {
  try {
    var t = localStorage.getItem('cd_tema');
    if (t !== 'claro' && t !== 'escuro') t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro';
    document.documentElement.setAttribute('data-tema', t);
  } catch (e) { /* sem localStorage: fica no claro */ }
})();
