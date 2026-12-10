/**
 * Arqueamento: litros a partir da altura medida na régua (cm), pelo formato do reservatório.
 * Este arquivo é usado pelas telas, pelo celular (offline) e pelo servidor: a conta é a mesma em todo lugar.
 *
 * Formatos (medidas internas, em cm):
 *   RETANGULAR              comprimento × largura × altura
 *   RETANGULAR_FUNDO_CURVO  como o retangular, mas o fundo é um arco: "curva_cm" é a altura da parte curva
 *                           (do ponto mais baixo até onde as paredes ficam retas). Curva = metade da largura
 *                           é um fundo em meia-lua (U).
 *   CILINDRO_DEITADO        diâmetro × comprimento (tanque "charuto")
 *   CILINDRO_EM_PE          diâmetro × altura
 *   TABELA                  tabela de arqueamento do fabricante/aferição: uma linha por ponto "cm;litros"
 * 1 litro = 1.000 cm³.
 */

export const FORMATOS = [
  ['RETANGULAR', 'Retangular (fundo reto)'],
  ['RETANGULAR_FUNDO_CURVO', 'Retangular com fundo curvo'],
  ['CILINDRO_DEITADO', 'Cilindro deitado'],
  ['CILINDRO_EM_PE', 'Cilindro em pé'],
  ['TABELA', 'Tabela de arqueamento (cm → litros)'],
];

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Área do segmento circular de raio r cheio até a altura h (0 ≤ h ≤ 2r), em cm². */
function segmento(r, h) {
  if (h <= 0) return 0;
  if (h >= 2 * r) return Math.PI * r * r;
  return r * r * Math.acos((r - h) / r) - (r - h) * Math.sqrt(2 * r * h - h * h);
}

/** Lê a tabela "cm;litros" (uma linha por ponto; aceita vírgula decimal, ";" ou tab). */
export function lerTabela(texto) {
  const pontos = [];
  const linhas = String(texto || '').split(/\r?\n/);
  for (let i = 0; i < linhas.length; i += 1) {
    const l = linhas[i].trim();
    if (!l) continue;
    const partes = l.split(/\s*[;\t]\s*|\s+/).filter(Boolean);
    const valor = (s) => Number(String(s).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    const cm = valor(partes[0]); const litros = valor(partes[1]);
    if (partes.length !== 2 || !Number.isFinite(cm) || !Number.isFinite(litros) || cm < 0 || litros < 0) {
      return { erro: `Linha ${i + 1} da tabela inválida ("${l}"). Use: centímetros;litros` };
    }
    pontos.push([cm, litros]);
  }
  if (pontos.length < 2) return { erro: 'A tabela precisa de pelo menos 2 pontos (centímetros;litros).' };
  for (let i = 1; i < pontos.length; i += 1) {
    if (pontos[i][0] <= pontos[i - 1][0] || pontos[i][1] < pontos[i - 1][1]) {
      return { erro: `A tabela precisa estar em ordem crescente de centímetros e litros (veja a linha com ${pontos[i][0]} cm).` };
    }
  }
  return { pontos };
}

/** Confere as medidas do formato. Devolve a mensagem do problema ou null. */
export function conferirFormato(r) {
  const f = r.formato || 'NENHUM';
  if (f === 'NENHUM') return null;
  const c = num(r.comprimento_cm); const l = num(r.largura_cm); const a = num(r.altura_cm);
  const cv = num(r.curva_cm); const d = num(r.diametro_cm);
  const pos = (v) => v !== null && Number.isFinite(v) && v > 0;
  switch (f) {
    case 'RETANGULAR':
      return pos(c) && pos(l) && pos(a) ? null : 'Informe comprimento, largura e altura internos (cm).';
    case 'RETANGULAR_FUNDO_CURVO':
      if (!(pos(c) && pos(l) && pos(a) && pos(cv))) return 'Informe comprimento, largura, altura total e altura da parte curva (cm).';
      if (cv > l / 2) return 'A altura da parte curva não pode passar da metade da largura (fundo em meia-lua).';
      if (cv >= a) return 'A altura da parte curva precisa ser menor que a altura total.';
      return null;
    case 'CILINDRO_DEITADO':
      return pos(d) && pos(c) ? null : 'Informe diâmetro e comprimento internos (cm).';
    case 'CILINDRO_EM_PE':
      return pos(d) && pos(a) ? null : 'Informe diâmetro e altura internos (cm).';
    case 'TABELA':
      return lerTabela(r.tabela_arqueamento).erro || null;
    default:
      return 'Formato desconhecido.';
  }
}

/** Altura máxima que a régua pode marcar, em cm. */
export function alturaMaxima(r) {
  switch (r.formato) {
    case 'CILINDRO_DEITADO': return num(r.diametro_cm);
    case 'TABELA': { const t = lerTabela(r.tabela_arqueamento).pontos; return t ? t[t.length - 1][0] : null; }
    default: return num(r.altura_cm);
  }
}

/**
 * Litros com a régua marcando `cm`. Devolve { litros } (inteiro) ou { erro }.
 * Reservatório sem formato cadastrado: { erro } — aí o volume é digitado.
 */
export function litrosPelaRegua(r, cm) {
  if (!r || !r.formato || r.formato === 'NENHUM') return { erro: `O ${r?.codigo || 'reservatório'} não tem formato cadastrado: informe o volume em litros.` };
  const problema = conferirFormato(r);
  if (problema) return { erro: `Formato do ${r.codigo} incompleto: ${problema}` };
  const h = Number(cm);
  if (!Number.isFinite(h) || h < 0) return { erro: 'Altura da régua inválida.' };
  const max = alturaMaxima(r);
  if (h > max + 1e-9) return { erro: `A régua não pode marcar mais que ${String(max).replace('.', ',')} cm no ${r.codigo}.` };

  const c = num(r.comprimento_cm); const l = num(r.largura_cm);
  let cm3;
  switch (r.formato) {
    case 'RETANGULAR': cm3 = c * l * h; break;
    case 'RETANGULAR_FUNDO_CURVO': {
      const f = num(r.curva_cm);
      const raio = (l * l / 4 + f * f) / (2 * f); // raio do arco que tem a largura como corda e "f" de altura
      const area = h <= f ? segmento(raio, h) : segmento(raio, f) + l * (h - f);
      cm3 = area * c; break;
    }
    case 'CILINDRO_DEITADO': cm3 = segmento(num(r.diametro_cm) / 2, h) * c; break;
    case 'CILINDRO_EM_PE': { const raio = num(r.diametro_cm) / 2; cm3 = Math.PI * raio * raio * h; break; }
    case 'TABELA': {
      const p = lerTabela(r.tabela_arqueamento).pontos;
      const pontos = p[0][0] > 0 ? [[0, 0], ...p] : p;
      let i = 1; while (i < pontos.length - 1 && pontos[i][0] < h) i += 1;
      const [c0, l0] = pontos[i - 1]; const [c1, l1] = pontos[i];
      return { litros: Math.round(l0 + (l1 - l0) * ((h - c0) / (c1 - c0))) };
    }
    default: return { erro: 'Formato desconhecido.' };
  }
  return { litros: Math.round(cm3 / 1000) };
}

/** Capacidade pela geometria (régua no máximo), para comparar com a capacidade cadastrada. */
export function capacidadeGeometrica(r) {
  if (!r || !r.formato || r.formato === 'NENHUM' || conferirFormato(r)) return null;
  return litrosPelaRegua(r, alturaMaxima(r)).litros ?? null;
}
