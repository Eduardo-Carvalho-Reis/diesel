/**
 * Leitor da planilha "MÉDIA DE ABASTECIMENTOS" (formato de outra obra):
 *   - aba "Controle": uma linha por dia, com o tanque (entrada, saída para o comboio, abastecido direto)
 *     e o comboio (entrada, total abastecido);
 *   - aba "Equipamentos": prefixo e modelo de cada máquina, capacidade do tanque e do comboio;
 *   - uma aba por máquina (ficha): data, leitura inicial, leitura final e litros de cada abastecimento.
 *
 * Transforma tudo no mesmo formato do importador da planilha padrão (importacao.js), que confere e grava.
 * Separa só o que interessa ao sistema; médias, totais e fórmulas da planilha são ignorados.
 *
 * O que a planilha não tem e como fica:
 *   - hora: entrada 06:00, comboio 06:30, abastecimentos a partir das 07:00 na ordem das fichas;
 *   - de onde saiu cada abastecimento das fichas: distribuído pelo total do dia do comboio e do tanque;
 *   - litros do Controle que não estão em ficha nenhuma: vão para o equipamento "SEM-FICHA";
 *   - quando a planilha passa da capacidade ou deixa saldo negativo (fisicamente impossível), entra uma
 *     CORREÇÃO explícita com o motivo, em vez de esconder a diferença. Ela aparece nos relatórios.
 */
const { dataDoExcel } = require('../utils/lerXlsx');

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const vazio = (v) => v === null || v === undefined || String(v).trim() === '';
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => {
  if (vazio(v)) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim().replace(/\s|L$/gi, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
function dia(v) {
  if (typeof v === 'number' && v > 30000 && v < 80000) return dataDoExcel(v).slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v ?? '').trim());
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`;
const mediana = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const fmtL = (n) => `${Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} L`;

const ABAS_GERAIS = ['CONTROLE', 'EQUIPAMENTOS', 'ABASTECIMENTOS'];
const SEM_FICHA = 'SEM-FICHA';
const MOTIVO_SOBRA = 'Planilha antiga: diesel sem destino (passava da capacidade do reservatório)';
const MOTIVO_FALTA = 'Planilha antiga: saída maior que o saldo registrado';
const FORNECEDOR = 'Fornecedor não informado (planilha antiga)';

/** É a planilha "MÉDIA DE ABASTECIMENTOS"? */
function reconhece(planilha) {
  const nomes = planilha.abas.map((a) => norm(a.nome));
  return nomes.includes('CONTROLE') && nomes.includes('EQUIPAMENTOS');
}

function ler(planilha) {
  const problemas = []; const avisos = [];
  const abaDe = (nome) => planilha.abas.find((a) => norm(a.nome) === nome);
  const ctrl = abaDe('CONTROLE').linhas; const eqs = abaDe('EQUIPAMENTOS').linhas;
  const cel = (L, l, c) => (L[l] || [])[c] ?? null;

  // ---------------- parâmetros (aba Equipamentos, colunas E/F; título do Controle)
  const rotulo = (inicio) => {
    for (let l = 0; l < Math.min(eqs.length, 20); l += 1) if (norm(cel(eqs, l, 4)).startsWith(norm(inicio))) return { l, v: num(cel(eqs, l, 5)), txt: cel(eqs, l, 4) };
    return null;
  };
  const capTq = rotulo('Capacidade do tanque');
  const capCb = rotulo('Capacidade do comboio');
  let comboio = /COMBOIO\s*-?\s*([A-Z]{1,4}-?\d{1,4})/.exec(norm((ctrl[0] || []).join(' ')))?.[1]
    || /COMBOIO\s+([A-Z]{1,4}-?\d{1,4})/.exec(norm(capCb?.txt))?.[1] || 'CL-01';
  comboio = comboio.replace(/^([A-Z]+)(\d)/, '$1-$2');
  const parametros = {
    formato: 'MEDIA', nome_obra: vazio(cel(ctrl, 2, 2)) ? null : String(cel(ctrl, 2, 2)).trim().slice(0, 120),
    capacidade_tanque_l: capTq?.v || 30000, comboio_codigo: comboio, capacidade_comboio_l: capCb?.v || 5500,
  };
  const capacidade = { TANQUE: parametros.capacidade_tanque_l, COMBOIO: parametros.capacidade_comboio_l };

  // ---------------- cadastro de modelos (Prefixo | Modelo)
  const modelos = new Map();
  const cabEq = eqs.findIndex((r) => r && norm(r[1]) === 'PREFIXO');
  for (let l = cabEq + 1; cabEq >= 0 && l < eqs.length; l += 1) {
    const cod = norm(cel(eqs, l, 1)); if (cod) modelos.set(cod, String(cel(eqs, l, 2) ?? '').trim());
  }

  // ---------------- Controle: uma linha por dia
  const cab = ctrl.findIndex((r) => r && norm(r[1]) === 'DATA' && norm(r[3]).startsWith('ENTRADA'));
  if (cab < 0) throw new Error('Não encontrei a linha de títulos da aba Controle (Data, Marcador inicial, Entrada no tanque...).');
  const dias = [];
  for (let l = cab + 1; l < ctrl.length; l += 1) {
    const r = ctrl[l] || []; const d = dia(r[1]);
    if (!d) { if (typeof r[1] === 'number') problemas.push({ aba: 'Controle', linha: l + 1, mensagem: `Data "${r[1]}" não reconhecida.` }); continue; }
    dias.push({ linha: l + 1, data: d, entrada: num(r[3]) || 0, paraComboio: num(r[4]) || 0, diretoTanque: num(r[5]) || 0, entradaComboio: num(r[10]) || 0, saidaComboio: num(r[11]) || 0 });
  }
  if (!dias.length) throw new Error('A aba Controle não tem nenhum dia preenchido.');
  const porDia = new Map(dias.map((x) => [x.data, x]));

  // ---------------- fichas das máquinas
  const equipamentos = []; const fichasVazias = [];
  const fills = []; // { codigo, data, leitura, litros, aba, linha, motorista }
  for (const a of planilha.abas) {
    if (ABAS_GERAIS.includes(norm(a.nome))) continue;
    const L = a.linhas;
    const h = L.findIndex((r) => r && norm(r[1]) === 'DATA' && /^(HORIMETRO|ODOMETRO|KM)/.test(norm(r[2])));
    if (h < 0) continue;
    const titulo = String(cel(L, 4, 2) ?? '');
    const codigo = norm(a.nome);
    const codTitulo = norm(titulo.split(' - ')[0]);
    if (codTitulo && codTitulo !== codigo) avisos.push(`Aba ${a.nome}: o título da ficha diz "${codTitulo}"; usei o nome da aba (${codigo}).`);
    const motorista = vazio(cel(L, 7, 5)) ? null : String(cel(L, 7, 5)).trim();
    const linhas = [];
    for (let l = h + 1; l < L.length; l += 1) {
      const r = L[l] || []; const litros = num(r[4]);
      if (!litros || litros <= 0) continue;
      const d = dia(r[1]);
      if (!d) { problemas.push({ aba: a.nome, linha: l + 1, mensagem: `Data "${r[1] ?? ''}" não reconhecida.` }); continue; }
      linhas.push({ linha: l + 1, data: d, ini: num(r[2]), fim: num(r[3]), litros });
    }
    if (!linhas.length) { fichasVazias.push(a.nome); continue; }
    // Tipo de medidor pelo comportamento das leituras
    const deltas = linhas.map((x) => (x.fim !== null && x.ini !== null ? x.fim - x.ini : NaN)).filter(Number.isFinite);
    const contador = deltas.length && deltas.every((x) => x === 1) && linhas[0].ini === 0; // 0,1,2,3…: só numeração
    const md = mediana(deltas.filter((x) => x > 0));
    const medidor = contador || md === null ? 'NENHUM' : md > 60 ? 'ODOMETRO' : 'HORIMETRO';
    let padrao = null;
    if (medidor !== 'NENHUM') {
      const taxas = linhas.filter((x) => x.fim > x.ini).map((x) => (medidor === 'HORIMETRO' ? x.litros / (x.fim - x.ini) : (x.fim - x.ini) / x.litros));
      padrao = mediana(taxas);
      padrao = padrao && padrao > 0 ? r2(padrao) : medidor === 'HORIMETRO' ? 10 : 3;
    }
    const modelo = modelos.get(codigo) || titulo.split(' - ').slice(1).join(' - ').trim() || codigo;
    equipamentos.push({ linha: h + 1, codigo, descricao: modelo.slice(0, 120), medidor, consumo_padrao: padrao, exemplo: false });
    avisos.push(`${codigo}: ${linhas.length} abastecimento(s); medidor ${medidor === 'NENHUM' ? 'não informado (só litros)' : `${medidor === 'HORIMETRO' ? 'horímetro' : 'odômetro'}, consumo padrão estimado em ${String(padrao).replace('.', ',')} ${medidor === 'HORIMETRO' ? 'L/h' : 'km/L'} pela própria ficha (confira no cadastro)`}.`);
    for (const x of linhas) fills.push({ codigo, data: x.data, leitura: medidor === 'NENHUM' ? null : x.fim, litros: x.litros, aba: a.nome, linha: x.linha, motorista, semLeitura: medidor !== 'NENHUM' && x.fim === null });
  }
  if (fichasVazias.length) avisos.push(`Fichas sem nenhum abastecimento (ignoradas): ${fichasVazias.join(', ')}.`);

  // ---------------- monta os eventos dia a dia
  const brutos = []; // { tipo, data_hora, ... }
  const primeiro = dias[0].data;
  const saldoInicialTq = num(cel(ctrl, 4, 4)) || 0;
  const saldoInicialCb = Math.max(0, dias[0].entradaComboio - dias[0].paraComboio);
  const saldoInicial = [
    { aba: 'Controle', linha: 5, reservatorio: 'TANQUE', data_hora: `${primeiro} 00:00:00`, litros: r2(saldoInicialTq), observacao: 'Saldo inicial da planilha' },
    { aba: 'Controle', linha: dias[0].linha, reservatorio: 'COMBOIO', data_hora: `${primeiro} 00:00:00`, litros: r2(saldoInicialCb), observacao: 'Saldo inicial do comboio (entrada do 1º dia sem saída do tanque)' },
  ];
  const fillsPorDia = new Map();
  for (const f of fills) { if (!fillsPorDia.has(f.data)) fillsPorDia.set(f.data, []); fillsPorDia.get(f.data).push(f); }
  let semFichaL = 0; let fichaSemControle = 0; let excessoFichas = 0;
  const todasDatas = [...new Set([...dias.map((x) => x.data), ...fillsPorDia.keys()])].sort();
  for (const data of todasDatas) {
    const d = porDia.get(data); const fs = fillsPorDia.get(data) || [];
    let min = 6 * 60;
    if (d) {
      if (d.entrada > 0) brutos.push({ aba: 'Controle', linha: d.linha, tipo: 'ENTRADA', data_hora: `${data} ${hhmm(min)}`, litros: r2(d.entrada), fornecedor: FORNECEDOR, nf: null, observacao: 'Entrada no tanque' });
      const extraCb = data === primeiro ? 0 : r2(d.entradaComboio - d.paraComboio);
      if (Math.abs(extraCb) > 0.5) avisos.push(`Controle, linha ${d.linha}: entrada no comboio (${fmtL(d.entradaComboio)}) diferente da saída do tanque (${fmtL(d.paraComboio)}); usei a saída do tanque.`);
      if (d.paraComboio > 0) brutos.push({ aba: 'Controle', linha: d.linha, tipo: 'TRANSFERENCIA', data_hora: `${data} ${hhmm(min + 30)}`, origem: 'TANQUE', litros: r2(d.paraComboio) });
    } else fichaSemControle += fs.length;
    // Distribui os abastecimentos das fichas: primeiro pelo total do comboio, depois pelo do tanque
    let usadoCb = 0; let usadoTq = 0; min = 7 * 60;
    for (const f of fs) {
      let origem;
      if (!d) origem = 'TANQUE';
      else if (usadoCb + f.litros <= d.saidaComboio + 0.5) origem = 'COMBOIO';
      else if (usadoTq + f.litros <= d.diretoTanque + 0.5) origem = 'TANQUE';
      else { origem = d.saidaComboio - usadoCb >= d.diretoTanque - usadoTq ? 'COMBOIO' : 'TANQUE'; excessoFichas += f.litros; }
      if (origem === 'COMBOIO') usadoCb += f.litros; else usadoTq += f.litros;
      brutos.push({ aba: f.aba, linha: f.linha, tipo: 'ABASTECIMENTO', data_hora: `${data} ${hhmm(min)}`, origem, equipamento: f.codigo, leitura: f.leitura, litros: r2(f.litros), observacao: f.motorista ? `Motorista: ${f.motorista}` : null });
      min += 2;
    }
    // O que o Controle registra como abastecido e não está em ficha nenhuma
    if (d) {
      for (const [origem, total, usado, m] of [['COMBOIO', d.saidaComboio, usadoCb, 18 * 60], ['TANQUE', d.diretoTanque, usadoTq, 18 * 60 + 1]]) {
        const resto = r2(total - usado);
        if (resto > 0.5) {
          brutos.push({ aba: 'Controle', linha: d.linha, tipo: 'ABASTECIMENTO', data_hora: `${data} ${hhmm(m)}`, origem, equipamento: SEM_FICHA, leitura: null, litros: resto, observacao: `Abastecido pelo ${origem === 'COMBOIO' ? 'comboio' : 'tanque'} sem ficha de equipamento` });
          semFichaL += resto;
        }
      }
    }
  }
  if (fichaSemControle) avisos.push(`${fichaSemControle} abastecimento(s) de fichas em dias que não estão no Controle: considerados como saída do tanque.`);
  if (excessoFichas > 0.5) avisos.push(`Em alguns dias as fichas somam ${fmtL(excessoFichas)} a mais do que o Controle registra como abastecido.`);
  if (semFichaL > 0.5) {
    equipamentos.push({ linha: 0, codigo: SEM_FICHA, descricao: 'Abastecimentos sem ficha de equipamento (planilha antiga)', medidor: 'NENHUM', consumo_padrao: null, exemplo: false });
    avisos.push(`${fmtL(r2(semFichaL))} saíram do tanque/comboio pelo Controle sem estar na ficha de nenhuma máquina: entram no equipamento ${SEM_FICHA}.`);
  }

  // ---------------- saldo dia a dia: o que é fisicamente impossível vira correção explícita
  const saldo = { TANQUE: saldoInicial[0].litros, COMBOIO: saldoInicial[1].litros };
  const ajustes = { TANQUE: { sobra: 0, falta: 0, n: 0 }, COMBOIO: { sobra: 0, falta: 0, n: 0 } };
  const lancamentos = [];
  const corrigir = (ev, res, valor) => {
    const v = r2(valor); if (Math.abs(v) < 0.01) return;
    lancamentos.push({ aba: ev.aba, linha: ev.linha, tipo: 'CORRECAO', data_hora: ev.data_hora, origem: res, correcao: v, motivo: v < 0 ? MOTIVO_SOBRA : MOTIVO_FALTA, observacao: 'Ajuste automático da importação' });
    saldo[res] = r2(saldo[res] + v);
    ajustes[res].n += 1; if (v < 0) ajustes[res].sobra += -v; else ajustes[res].falta += v;
  };
  const sai = (ev, res, litros) => { if (saldo[res] - litros < -0.001) corrigir(ev, res, litros - saldo[res]); saldo[res] = r2(saldo[res] - litros); };
  const entra = (ev, res, litros) => { if (saldo[res] + litros > capacidade[res] + 0.001) corrigir(ev, res, capacidade[res] - saldo[res] - litros); saldo[res] = r2(saldo[res] + litros); };
  // A planilha não tem hora: dentro de cada dia, escolhe a ordem que respeita capacidade e saldo
  // (uma entrada só depois de sair diesel suficiente para caber; uma saída só depois de chegar diesel).
  const cabe = (e) => (e.tipo === 'ENTRADA'
    ? saldo.TANQUE + e.litros <= capacidade.TANQUE + 0.001
    : saldo.TANQUE >= e.litros - 0.001 && saldo.COMBOIO + e.litros <= capacidade.COMBOIO + 0.001);
  const porData = new Map();
  for (const ev of brutos) { const d = ev.data_hora.slice(0, 10); if (!porData.has(d)) porData.set(d, []); porData.get(d).push(ev); }
  for (const [data, evs] of porData) {
    let minuto = 6 * 60;
    const aplicar = (ev) => {
      ev.data_hora = `${data} ${hhmm(minuto)}`; minuto += 2;
      if (ev.tipo === 'ENTRADA') entra(ev, 'TANQUE', ev.litros);
      else if (ev.tipo === 'TRANSFERENCIA') { sai(ev, 'TANQUE', ev.litros); entra(ev, 'COMBOIO', ev.litros); }
      else sai(ev, ev.origem, ev.litros);
      lancamentos.push(ev);
    };
    const pend = evs.filter((e) => e.tipo !== 'ABASTECIMENTO');
    const saidas = evs.filter((e) => e.tipo === 'ABASTECIMENTO');
    const tira = (cond) => { const k = pend.findIndex(cond); return k < 0 ? null : pend.splice(k, 1)[0]; };
    let i = 0;
    while (pend.length || i < saidas.length) {
      const pronta = tira(cabe);
      if (pronta) { aplicar(pronta); continue; }
      if (i < saidas.length) {
        const sd = saidas[i];
        if (saldo[sd.origem] - sd.litros >= -0.001) { aplicar(sd); i += 1; continue; }
        // Falta diesel para esta saída: traz primeiro o que abastece o reservatório dela
        if (sd.origem === 'COMBOIO' && pend.some((e) => e.tipo === 'TRANSFERENCIA')) {
          const tr = pend.find((e) => e.tipo === 'TRANSFERENCIA');
          if (saldo.TANQUE < tr.litros && pend.some((e) => e.tipo === 'ENTRADA')) { aplicar(tira((e) => e.tipo === 'ENTRADA')); continue; }
          aplicar(tira((e) => e.tipo === 'TRANSFERENCIA')); continue;
        }
        if (sd.origem === 'TANQUE' && pend.some((e) => e.tipo === 'ENTRADA')) { aplicar(tira((e) => e.tipo === 'ENTRADA')); continue; }
        aplicar(sd); i += 1; continue;
      }
      // Só entradas que não cabem: a transferência primeiro (libera espaço no tanque)
      aplicar(tira((e) => e.tipo === 'TRANSFERENCIA' && saldo.TANQUE >= e.litros) || pend[0] && pend.shift());
    }
  }
  for (const [res, a] of Object.entries(ajustes)) {
    if (!a.n) continue;
    const nome = res === 'TANQUE' ? 'Tanque' : `Comboio ${comboio}`;
    avisos.unshift(`${nome}: ${a.n} correção(ões) automática(s) para a conta fechar${a.sobra ? ` — ${fmtL(r2(a.sobra))} lançados como "diesel sem destino" (passavam da capacidade)` : ''}${a.falta ? ` — ${fmtL(r2(a.falta))} de saída maior que o saldo` : ''}. Ficam registradas como correções, com o motivo.`);
  }
  const motivos = [...new Set(lancamentos.filter((x) => x.tipo === 'CORRECAO').map((x) => x.motivo))];
  return { parametros, saldoInicial, equipamentos, fornecedores: [{ nome: FORNECEDOR, exemplo: false }], motivos, lancamentos, medicoes: [], nfs: [], problemas, avisos };
}

module.exports = { reconhece, ler, SEM_FICHA };
