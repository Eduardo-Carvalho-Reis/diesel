/**
 * Monta um .xlsx no formato da planilha antiga (abas Cadastro, Lançamentos e Medições),
 * para testar a importação. linhas: { 4: [...], 14: [...] } (número da linha do Excel → células A, B, C...).
 */
const { zip } = require('../src/utils/xlsx');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const letra = (i) => String.fromCharCode(65 + i);

function folha(linhas) {
  const rows = Object.entries(linhas).map(([n, cels]) => `<row r="${n}">${cels.map((v, i) => {
    if (v === null || v === undefined) return '';
    const ref = `${letra(i)}${n}`;
    return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
}

function montarPlanilha(abas) {
  const nomes = Object.keys(abas);
  const arquivos = [
    { nome: '[Content_Types].xml', dados: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${nomes.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { nome: '_rels/.rels', dados: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { nome: 'xl/workbook.xml', dados: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nomes.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { nome: 'xl/_rels/workbook.xml.rels', dados: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${nomes.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>` },
    ...nomes.map((n, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, dados: folha(abas[n]) })),
  ];
  return zip(arquivos);
}

/** Cenário de uma obra com 5 dias de uso (valores em texto brasileiro e em número do Excel, como na vida real). */
function planilhaExemplo({ extra = {} } = {}) {
  return montarPlanilha({
    Cadastro: {
      4: [null, 'Nome da obra', 'Obra Importada'],
      5: [null, 'Tanque fixo — capacidade (L)', 20000],
      6: [null, 'Comboio — identificação', 'CL-09'],
      7: [null, 'Comboio — capacidade máxima (L)', 4000],
      13: [null, 'Reservatório', 'Data da medição', 'Hora', 'Volume medido na régua (L)', 'Responsável'],
      14: [null, 'TANQUE', '01/10/2026', '06:00', 5000, 'João'],
      15: [null, 'COMBOIO', 46296, 0.25, '1.000', 'João'], // 46296 = 01/10/2026 no Excel; 0,25 = 06:00
      18: [null, 'Código (único)', 'Descrição', 'Medidor', 'Unidade', 'Consumo padrão', 'Observação', null, 'Fornecedores', 'Responsáveis', 'Motivos de correção'],
      19: [null, 'ESC-01', 'Escavadeira hidráulica (EXEMPLO)', 'HORÍMETRO', 'L/h', 18, null, null, 'Posto Bom', 'João', 'Vazamento / perda constatada'],
      20: [null, 'CB-07', 'Caminhão basculante', 'ODÔMETRO', 'km/L', '2,5', null, null, 'Fornecedor exemplo (substituir)'],
      21: [null, 'PC-02', 'Pá carregadeira', 'HORÍMETRO', 'L/h', 12],
    },
    Lançamentos: {
      5: ['Nº', 'Data *', 'Hora *', 'Tipo de movimento *', 'Origem / reservatório', 'Equipamento', 'Descrição', 'Horímetro / odômetro', 'Litros', 'Fornecedor', 'Nota fiscal', 'Motivo da correção', 'Correção (± L)', 'Responsável *', 'Observação'],
      6: ['EX.', '05/01/2027', '07:30', 'ABASTECIMENTO', 'COMBOIO', 'ESC-01', 'x', '1.250,5', '180'],
      7: ['INÍCIO', null, null, 'SALDO INICIAL (régua — vem do Cadastro)'],
      8: [1, '02/10/2026', '08:00', 'ENTRADA', 'TANQUE', null, null, null, '4.000', 'Posto Bom', 1234, null, null, 'João'],
      9: [2, '02/10/2026', '08:30', 'ENTRADA', 'TANQUE', null, null, null, 2000, 'Posto Bom', '1234', null, null, 'João'],
      10: [3, '03/10/2026', '07:00', 'TRANSFERÊNCIA', 'TANQUE', null, null, null, '2.500', null, null, null, null, 'João'],
      11: [4, '03/10/2026', '09:00', 'ABASTECIMENTO', 'COMBOIO', 'ESC-01', 'Escavadeira', '1.250,5', '200', null, null, null, null, 'Pedro'],
      12: [5, '03/10/2026', '10:00', 'ABASTECIMENTO', 'TANQUE', 'cb-07', 'Caminhão', 85000, 150, null, null, null, null, 'Pedro'],
      13: [6, '04/10/2026', '09:00', 'ABASTECIMENTO', 'COMBOIO', 'ESC-01', 'Escavadeira', '1.262,5', '210', null, null, null, null, 'Pedro', 'Turno manhã'],
      14: [7, '04/10/2026', '18:00', 'CORREÇÃO', 'COMBOIO', null, null, null, null, null, null, 'Vazamento / perda constatada', -20, 'João', 'Mangueira furada'],
      15: [8, '05/10/2026', '08:00', 'ENTRADA', 'TANQUE', null, null, null, '1000', 'Posto Novo', null, null, null, 'João'],
      16: [9, '05/10/2026', '09:00', 'CORREÇÃO', 'TANQUE', null, null, null, null, null, null, 'Ajuste de inventário antigo', '75', 'João'],
      ...extra,
    },
    Medições: {
      5: ['Nº', 'Data *', 'Hora *', 'Reservatório *', 'Régua (cm)', 'Volume medido (L) *', 'Responsável *', 'Observação'],
      6: ['EX.', '05/01/2027', '17:30', 'COMBOIO', '62', '2.340', 'Almoxarife'],
      7: [1, '04/10/2026', '19:00', 'COMBOIO', null, '2.000', 'João'],
    },
  });
}

/**
 * Planilha no formato "MÉDIA DE ABASTECIMENTOS": aba Controle (dia a dia do tanque e do comboio),
 * aba Equipamentos e uma ficha por máquina. Datas como número do Excel (46296 = 01/10/2026).
 * O comboio recebe mais do que cabe no dia 02 (como na planilha real): vira correção explícita.
 */
function planilhaMedia() {
  const ficha = (titulo, leituras) => ({
    5: [null, 'Equipamento', titulo, null, null, 'Gasto médio'],
    7: [null, 'Horímetro inicial', leituras[0]?.[1] ?? 0, 'Horímetro final', 0, 'Motorista'],
    8: [null, null, null, null, null, 'ZÉ'],
    11: [null, 'Data', 'Horímetro inicial', 'Horímetro final', 'Quantidade', 'Média'],
    ...Object.fromEntries(leituras.map((x, i) => [12 + i, [null, ...x]])),
  });
  return montarPlanilha({
    Controle: {
      1: [null, null, null, 'CONTROLE DE COMBUSTÍVEL - TANQUE', null, null, null, null, null, null, 'CONTROLE DE COMBUSTÍVEL - COMBOIO - CL-07'],
      3: [null, 'Obra:', 'Obra Média'],
      5: [null, 'Mês:', 46296, 'Saldo inicial:', 1000],
      9: [null, 'Data', 'Marcador inicial', 'Entrada no tanque', 'Saída para o comboio', 'Total abastecido', 'Marcador final', null, 'Data', 'Marcador inicial', 'Entrada no comboio', 'Total abastecido', 'Marcador final'],
      10: [null, 46296, 0, 5000, 2000, 300, 0, null, 46296, 0, 2500, 1800],
      11: [null, 46297, 0, 0, 3000, 0, 0, null, 46297, 0, 3000, 100],
      12: [null, 46298, 0, 0, 0, 0, 0, null, 46298, 0, 0, 200],
      14: [null, 'Totais:'],
    },
    Equipamentos: {
      2: [null, 'Equipamento', null, null, 'Capacidade do tanque:', 10000, 'Litros'],
      3: [null, 'Prefixo', 'Modelo', null, 'Saldo atual no tanque:', 0],
      4: [null, 'EH-01', 'ESCAVADEIRA 320', null, 'Capacidade do comboio CL-07:', 3000, 'Litros'],
      5: [null, 'CA-01', 'HILUX'],
    },
    'EH-01': ficha('EH-01 - ESCAVADEIRA', [[46296, 100, 110, 150, 15], [46297, 110, 118, 100, 12.5], [46298, 118, 130, 200, 16]]),
    'CA-01': ficha('CA-01 - HILUX', [[46296, 50000, 50400, 40, 0]]),
    'ON-01': ficha('ON-01 - ÔNIBUS', [[46296, 0, 1, 60, 60]]),
    'CB-99': ficha('CB-99 - VAZIO', []),
  });
}

module.exports = { montarPlanilha, planilhaExemplo, planilhaMedia };
