/**
 * Datas e horas no horário local da obra, sempre como texto 'AAAA-MM-DD HH:MM:SS'.
 * Comparar textos nesse formato equivale a comparar datas.
 */
const { fusoObra, toleranciaFuturoMin } = require('../config');

const fmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: fusoObra, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

const formatar = (date) => fmt.format(date).replace('T', ' ');
const agora = () => formatar(new Date());
const limiteFuturo = () => formatar(new Date(Date.now() + toleranciaFuturoMin * 60000));
const hoje = () => agora().slice(0, 10);
const dataDe = (dataHora) => String(dataHora).slice(0, 10);

/** Aceita 'AAAA-MM-DDTHH:MM', 'AAAA-MM-DD HH:MM' ou com segundos. */
const normalizar = (s) => {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(s).trim());
  if (!m) return null;
  return `${m[1]} ${m[2]}:${m[3]}:${m[4] || '00'}`;
};

const somarDias = (data, dias) => {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

/** dd/mm/aaaa hh:mm para mensagens */
const br = (dataHora) => {
  const s = String(dataHora);
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}${s.length > 10 ? ' ' + s.slice(11, 16) : ''}`;
};

/** Horas de relógio entre duas datas 'AAAA-MM-DD HH:MM[:SS]' (mesmo fuso). */
const horasEntre = (de, ate) => (Date.parse(`${String(ate).replace(' ', 'T')}Z`) - Date.parse(`${String(de).replace(' ', 'T')}Z`)) / 3600000;

module.exports = { agora, limiteFuturo, hoje, dataDe, normalizar, somarDias, br, horasEntre };
