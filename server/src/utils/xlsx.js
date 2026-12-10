/**
 * Gerador mínimo de planilha Excel (.xlsx) sem dependências.
 * Um .xlsx é um arquivo ZIP com alguns XMLs; aqui só escrevemos (não lemos), com:
 * título, cabeçalho em negrito congelado, formatos de litros, R$, %, data e linha de total.
 *
 * gerarXlsx([{ nome, titulo, subtitulo, colunas:[{chave,titulo,tipo,largura}], linhas, total }]) → Buffer
 * tipos: texto | litros | moeda | preco | pct | numero | inteiro | data | datahora
 */
const zlib = require('zlib');

// ------------------------------------------------------------------ ZIP
let TABELA_CRC;
function crc32(buf) {
  if (!TABELA_CRC) {
    TABELA_CRC = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; TABELA_CRC[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABELA_CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(arquivos) {
  const partes = []; const central = []; let pos = 0;
  for (const { nome, dados } of arquivos) {
    const bruto = Buffer.from(dados, 'utf8');
    const comp = zlib.deflateRawSync(bruto);
    const n = Buffer.from(nome, 'utf8');
    const crc = crc32(bruto);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(bruto.length, 22);
    local.writeUInt16LE(n.length, 26); local.writeUInt16LE(0, 28);
    const cab = Buffer.alloc(46);
    cab.writeUInt32LE(0x02014b50, 0); cab.writeUInt16LE(20, 4); cab.writeUInt16LE(20, 6); cab.writeUInt16LE(0x0800, 8); cab.writeUInt16LE(8, 10);
    cab.writeUInt32LE(0, 12); cab.writeUInt32LE(crc, 16); cab.writeUInt32LE(comp.length, 20); cab.writeUInt32LE(bruto.length, 24);
    cab.writeUInt16LE(n.length, 28); cab.writeUInt32LE(pos, 42);
    partes.push(local, n, comp); central.push(cab, n);
    pos += 30 + n.length + comp.length;
  }
  const c = Buffer.concat(central);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(c.length, 12); fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...partes, c, fim]);
}

// ------------------------------------------------------------------ planilha
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]))
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); // caracteres que o XML não aceita

const FORMATOS = { litros: 164, moeda: 165, preco: 166, pct: 167, datahora: 168, data: 169, numero: 170, inteiro: 171 };
const NUMFMTS = `<numFmts count="8">
<numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="&quot;R$&quot; #,##0.00"/>
<numFmt numFmtId="166" formatCode="&quot;R$&quot; #,##0.0000"/><numFmt numFmtId="167" formatCode="0.0%"/>
<numFmt numFmtId="168" formatCode="dd/mm/yyyy hh:mm"/><numFmt numFmtId="169" formatCode="dd/mm/yyyy"/>
<numFmt numFmtId="170" formatCode="#,##0.0#"/><numFmt numFmtId="171" formatCode="#,##0"/></numFmts>`;
// Estilos: 0 normal, 1 título, 2 subtítulo, 3 cabeçalho; depois, para cada tipo, normal e negrito (total)
const TIPOS = ['texto', 'litros', 'moeda', 'preco', 'pct', 'datahora', 'data', 'numero', 'inteiro'];
const estilo = (tipo, negrito) => { const t = tipo === 'parte' ? 'pct' : tipo; return 4 + TIPOS.indexOf(TIPOS.includes(t) ? t : 'texto') * 2 + (negrito ? 1 : 0); };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${NUMFMTS}
<fonts count="4"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="14"/><color rgb="FF1F3864"/><name val="Arial"/></font>
<font><sz val="10"/><color rgb="FF5B6474"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDCE3EF"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F4F7"/></patternFill></fill></fills>
<borders count="2"><border/><border><top style="thin"><color rgb="FF8896AB"/></top></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${4 + TIPOS.length * 2}">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment wrapText="1" vertical="center"/></xf>
${TIPOS.map((t) => {
    const nf = FORMATOS[t] || 0;
    return `<xf numFmtId="${nf}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`
      + `<xf numFmtId="${nf}" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>`;
  }).join('\n')}
</cellXfs></styleSheet>`;

const letra = (i) => { let s = ''; i += 1; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };

/** 'AAAA-MM-DD[ HH:MM[:SS]]' → número de série do Excel (dias desde 30/12/1899), sem fuso. */
function serial(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(texto));
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return ms / 86400000 + 25569;
}

function celula(ref, valor, tipo, negrito) {
  if (valor === null || valor === undefined || valor === '') return '';
  const s = estilo(tipo, negrito);
  if (tipo === 'data' || tipo === 'datahora') {
    const n = serial(valor);
    if (n !== null) return `<c r="${ref}" s="${s}"><v>${n}</v></c>`;
  }
  if (tipo !== 'texto' && typeof valor !== 'boolean' && valor !== '' && Number.isFinite(Number(valor))) {
    return `<c r="${ref}" s="${s}"><v>${Number(valor)}</v></c>`;
  }
  return `<c r="${ref}" s="${estilo('texto', negrito)}" t="inlineStr"><is><t xml:space="preserve">${esc(valor)}</t></is></c>`;
}

function folha({ titulo, subtitulo, resumo, colunas, linhas, total }) {
  const rows = [];
  let r = 1;
  rows.push(`<row r="${r}"><c r="A${r}" s="1" t="inlineStr"><is><t>${esc(titulo || '')}</t></is></c></row>`); r++;
  if (subtitulo) { rows.push(`<row r="${r}"><c r="A${r}" s="2" t="inlineStr"><is><t>${esc(subtitulo)}</t></is></c></row>`); r++; }
  if (resumo && resumo.length) {
    r++;
    for (const x of resumo) {
      rows.push(`<row r="${r}">${celula(`A${r}`, x.rotulo, 'texto', true)}${celula(`B${r}`, x.valor, x.tipo, false)}${x.litros !== undefined ? celula(`C${r}`, x.litros, 'litros', false) : ''}</row>`);
      r++;
    }
  }
  r++;
  const linhaCab = r;
  rows.push(`<row r="${r}" ht="30" customHeight="1">${colunas.map((c, i) => `<c r="${letra(i)}${r}" s="3" t="inlineStr"><is><t>${esc(c.titulo)}</t></is></c>`).join('')}</row>`); r++;
  for (const l of linhas) {
    rows.push(`<row r="${r}">${colunas.map((c, i) => celula(`${letra(i)}${r}`, l[c.chave], c.tipo, !!l._destaque)).join('')}</row>`); r++;
  }
  if (total) {
    rows.push(`<row r="${r}">${colunas.map((c, i) => celula(`${letra(i)}${r}`, i === 0 && total[c.chave] === undefined ? 'Total' : total[c.chave], i === 0 ? 'texto' : c.tipo, true) || `<c r="${letra(i)}${r}" s="${estilo('texto', true)}"/>`).join('')}</row>`);
    r++;
  }
  const largura0 = (c) => c.largura || ({ texto: 24, data: 12, datahora: 16, pct: 10, inteiro: 10 }[c.tipo] || 14);
  // Com resumo, as colunas A–C também mostram rótulo, valor e litros do resumo: não podem ser estreitas
  const minimo = resumo && resumo.length ? [28, 18, 14] : [];
  const largura = (c, i) => Math.max(largura0(c), minimo[i] || 0);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${linhaCab}" topLeftCell="A${linhaCab + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${colunas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${largura(c, i)}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rows.join('')}</sheetData>
${linhas.length ? `<autoFilter ref="A${linhaCab}:${letra(colunas.length - 1)}${linhaCab + linhas.length}"/>` : ''}
<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
}

function gerarXlsx(folhas) {
  const nomes = folhas.map((f, i) => esc((f.nome || `Folha${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31)));
  return zip([
    { nome: '[Content_Types].xml', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${folhas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
</Types>` },
    { nome: '_rels/.rels', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { nome: 'xl/workbook.xml', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${nomes.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>

</workbook>` },
    { nome: 'xl/_rels/workbook.xml.rels', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${folhas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}
<Relationship Id="rId${folhas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { nome: 'xl/styles.xml', dados: STYLES },
    ...folhas.map((f, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, dados: folha(f) })),
  ]);
}

module.exports = { gerarXlsx, serial, zip };
