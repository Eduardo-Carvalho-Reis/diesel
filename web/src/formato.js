/** Formatação e leitura no padrão brasileiro. */
const nf = (casas) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas });

export const litros = (v) => (v === null || v === undefined || v === '' ? '—' : `${nf(2).format(Number(v))} L`);
export const litrosSinal = (v) => (v === null || v === undefined ? '—' : `${Number(v) > 0 ? '+' : ''}${nf(2).format(Number(v))} L`);
export const numero = (v, casas = 2) => (v === null || v === undefined || v === '' ? '—' : nf(casas).format(Number(v)));
export const pct = (v, casas = 1) => (v === null || v === undefined ? '—' : `${Number(v) > 0 ? '+' : ''}${nf(casas).format(Number(v) * 100)}%`);
export const pctSimples = (v) => (v === null || v === undefined ? '—' : `${nf(0).format(Number(v) * 100)}%`);

/** 'AAAA-MM-DD HH:MM:SS' -> 'dd/mm/aaaa hh:mm' */
export const dataHora = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}` : '—');
export const data = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—');

/**
 * Lê número digitado no padrão brasileiro. Devolve null se vazio, NaN se inválido.
 * "20.000" = 20000 · "1.250,5" = 1250.5 · "1250,5" = 1250.5 · "1250.5" = 1250.5
 * (o ponto só vale como decimal quando não forma grupos de milhar).
 */
export function lerNumero(txt) {
  const s = String(txt ?? '').trim().replace(/\s/g, '');
  if (!s) return null;
  let normal;
  if (s.includes(',')) normal = /^-?\d{1,3}(\.\d{3})*,\d+$|^-?\d+,\d+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : 'x';
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) normal = s.replace(/\./g, '');
  else normal = s;
  return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}

/** Data e hora atuais no formato do <input type="datetime-local"> */
export function agoraLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
export const hojeLocal = () => agoraLocal().slice(0, 10);
export function somarDias(dataTxt, dias) {
  const d = new Date(`${dataTxt}T12:00:00`);
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

export const NOME_TIPO = {
  SALDO_INICIAL: 'Saldo inicial', ENTRADA: 'Entrada', TRANSFERENCIA: 'Transferência',
  ABASTECIMENTO: 'Abastecimento', CORRECAO: 'Correção', ESTORNO: 'Estorno',
};
export const NOME_PERFIL = { ADMIN: 'Administrador', GESTOR: 'Gestor', ALMOXARIFE: 'Almoxarife', OPERADOR: 'Operador' };
const moedaFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const moeda = (v) => (v === null || v === undefined || v === '' ? '—' : moedaFmt.format(Number(v)));
const precoFmt = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** Preço do litro com 4 casas (ex.: R$ 6,2647). */
export const preco = (v) => (v === null || v === undefined || v === '' ? '—' : `R$ ${precoFmt.format(Number(v))}`);
