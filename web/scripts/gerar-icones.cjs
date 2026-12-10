/**
 * Gera os ícones PNG do app do comboio (fundo azul-marinho, gota âmbar), sem bibliotecas.
 * Uso: node scripts/gerar-icones.cjs
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MARINHO = [0x1f, 0x38, 0x64];
const AMBAR = [0xf2, 0xb5, 0x44];

function crc32(buf) {
  let c; const t = [];
  for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  let crc = 0xffffffff;
  for (const b of buf) crc = t[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function bloco(tipo, dados) {
  const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length);
  const td = Buffer.concat([Buffer.from(tipo), dados]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([tam, td, crc]);
}

/** Gota: círculo embaixo + triângulo em cima (coordenadas em fração do tamanho), com suavização 4x4. */
function dentroDaGota(x, y) {
  const cx = 0.5; const cy = 0.6; const r = 0.22;
  if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) return true;
  const topo = 0.18;
  if (y < topo || y > cy) return false;
  const meia = ((y - topo) / (cy - topo)) * r * 0.98;
  return Math.abs(x - cx) <= meia;
}

function png(tamanho) {
  const linhas = [];
  for (let y = 0; y < tamanho; y++) {
    const linha = Buffer.alloc(1 + tamanho * 3);
    for (let x = 0; x < tamanho; x++) {
      let cobertura = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        if (dentroDaGota((x + (sx + 0.5) / 4) / tamanho, (y + (sy + 0.5) / 4) / tamanho)) cobertura++;
      }
      const a = cobertura / 16;
      for (let c = 0; c < 3; c++) linha[1 + x * 3 + c] = Math.round(MARINHO[c] * (1 - a) + AMBAR[c] * a);
    }
    linhas.push(linha);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(tamanho, 0); ihdr.writeUInt32BE(tamanho, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8 bits, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(Buffer.concat(linhas), { level: 9 })), bloco('IEND', Buffer.alloc(0)),
  ]);
}

const destino = path.join(__dirname, '..', 'public', 'celular');
fs.mkdirSync(destino, { recursive: true });
for (const t of [192, 512]) {
  fs.writeFileSync(path.join(destino, `icone-${t}.png`), png(t));
  console.log(`icone-${t}.png`);
}
