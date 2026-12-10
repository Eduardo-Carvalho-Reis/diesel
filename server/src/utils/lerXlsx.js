/**
 * Leitor mínimo de planilha Excel (.xlsx), sem dependências: só o que a importação precisa.
 * Devolve { abas: [{ nome, linhas: [[valor, ...], ...] }] } com os VALORES das células
 * (números como número, textos como texto, fórmulas pelo último valor calculado salvo no arquivo).
 * Datas vêm como número de série do Excel; use dataDoExcel() para converter.
 */
const zlib = require('zlib');

const LIMITE_DESCOMPACTADO = 200 * 1024 * 1024; // proteção contra arquivo "bomba"

function abrirZip(buf) {
  // Fim do diretório central: procura a assinatura de trás para frente
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error('Arquivo não é uma planilha .xlsx válida.');
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const arquivos = new Map();
  let somado = 0;
  for (let k = 0; k < total; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Planilha corrompida.');
    const metodo = buf.readUInt16LE(p + 10);
    const comp = buf.readUInt32LE(p + 20);
    const tam = buf.readUInt32LE(p + 24);
    const n = buf.readUInt16LE(p + 28); const extra = buf.readUInt16LE(p + 30); const coment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + n);
    arquivos.set(nome, { metodo, comp, tam, local });
    somado += tam;
    p += 46 + n + extra + coment;
  }
  if (somado > LIMITE_DESCOMPACTADO) throw new Error('Planilha grande demais.');
  const ler = (nome) => {
    const a = arquivos.get(nome);
    if (!a) return null;
    const n = buf.readUInt16LE(a.local + 26); const extra = buf.readUInt16LE(a.local + 28);
    const dados = buf.subarray(a.local + 30 + n + extra, a.local + 30 + n + extra + a.comp);
    if (a.metodo === 0) return dados.toString('utf8');
    if (a.metodo === 8) return zlib.inflateRawSync(dados, { maxOutputLength: LIMITE_DESCOMPACTADO }).toString('utf8');
    throw new Error('Compactação da planilha não suportada.');
  };
  return { ler, nomes: [...arquivos.keys()] };
}

const desesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, '&');
const textoDe = (xml) => desesc([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));

function colunaIndice(ref) {
  const letras = /^[A-Z]+/.exec(ref)[0];
  let n = 0; for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function lerXlsx(buf) {
  const zip = abrirZip(buf);
  const wb = zip.ler('xl/workbook.xml');
  if (!wb) throw new Error('Arquivo não é uma planilha .xlsx válida.');
  const rels = zip.ler('xl/_rels/workbook.xml.rels') || '';
  const alvo = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => {
    const id = /Id="([^"]+)"/.exec(m[0])[1]; const t = /Target="([^"]+)"/.exec(m[0])[1];
    return [id, t.startsWith('/') ? t.slice(1) : `xl/${t}`];
  }));
  const ss = zip.ler('xl/sharedStrings.xml');
  const compartilhados = ss ? [...ss.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDe(m[1])) : [];

  const abas = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = desesc(/name="([^"]*)"/.exec(m[0])[1]);
    const rid = /r:id="([^"]+)"/.exec(m[0])[1];
    const xml = zip.ler(alvo.get(rid)) || '';
    const linhas = [];
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const num = Number(/\br="(\d+)"/.exec(r[1])?.[1] || linhas.length + 1);
      const linha = [];
      for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1]; const corpo = c[2] || '';
        const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
        const tipo = /\bt="([^"]+)"/.exec(attrs)?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1];
        let valor = null;
        if (tipo === 's') valor = v !== undefined ? compartilhados[Number(v)] ?? null : null;
        else if (tipo === 'inlineStr') valor = textoDe(corpo);
        else if (tipo === 'str' || tipo === 'e') valor = v !== undefined ? desesc(v) : null;
        else if (tipo === 'b') valor = v === '1';
        else if (v !== undefined) valor = Number(v);
        if (ref) linha[colunaIndice(ref)] = valor;
      }
      linhas[num - 1] = linha;
    }
    abas.push({ nome, linhas: Array.from(linhas, (l) => l || []) });
  }
  return { abas };
}

/** Número de série do Excel → 'AAAA-MM-DD HH:MM:SS' (sem fuso: é a hora escrita na planilha). */
function dataDoExcel(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const ms = Math.round((n - 25569) * 86400) * 1000;
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

module.exports = { lerXlsx, dataDoExcel };
