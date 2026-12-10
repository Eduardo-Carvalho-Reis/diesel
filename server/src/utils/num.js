/**
 * Litros são somados e comparados em CENTILITROS inteiros, para não acumular erro de ponto flutuante.
 */
const cent = (litros) => Math.round(Number(litros || 0) * 100);
const deCent = (c) => c / 100;
const fmtL = (c) =>
  `${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} L`;
const arred = (x, casas = 2) => (x === null || x === undefined ? null : Number(Number(x).toFixed(casas)));

module.exports = { cent, deCent, fmtL, arred };
