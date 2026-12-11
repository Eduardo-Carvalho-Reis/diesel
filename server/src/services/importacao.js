/**
 * Importação da planilha antiga (Controle_Diesel_Obra.xlsx), uma planilha por obra.
 *
 * 1. analisar: lê a planilha, confere tudo SIMULANDO a gravação (cada linha passa pelas mesmas regras
 *    de um lançamento normal) e desfaz no fim. Devolve o resumo, os problemas linha a linha e as notas
 *    fiscais encontradas (a planilha só tinha o número da NF; o valor é informado na tela).
 * 2. confirmar: grava tudo de uma vez, numa transação só. Se qualquer linha falhar, nada é gravado.
 *
 * Só entra numa obra sem lançamentos, e cada obra recebe a sua planilha: os cadastros criados
 * (equipamentos, fornecedores) ficam só nessa obra.
 */
const crypto = require('crypto');
const { erro } = require('../errors');
const { lerXlsx, dataDoExcel } = require('../utils/lerXlsx');
const tempo = require('../utils/tempo');
const { transacaoUnica, comTransacao } = require('./transacao');
const servMov = require('./movimentos');
const servMed = require('./medicoes');
const auditoria = require('./auditoria');
const media = require('./importacaoMedia');

const ORIGEM = 'IMPORTACAO';
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
const vazio = (v) => v === null || v === undefined || String(v).trim() === '';
const texto = (v, max = 120) => (vazio(v) ? null : String(v).trim().slice(0, max));

// ------------------------------------------------------------------ leitura de valores (número do Excel ou texto brasileiro)
function numero(v) {
  if (vazio(v)) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  let s = String(v).trim().replace(/\s|L$/gi, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
function data(v) {
  if (vazio(v)) return null;
  if (typeof v === 'number') return dataDoExcel(v).slice(0, 10);
  const s = String(v).trim();
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)/.exec(s);
  if (m) {
    const ano = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${ano}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}
function hora(v) {
  if (vazio(v)) return null;
  if (typeof v === 'number') return dataDoExcel(v % 1).slice(11, 16);
  const m = /^(\d{1,2})[:hH](\d{2})?/.exec(String(v).trim());
  if (!m || Number(m[1]) > 23) return undefined;
  return `${m[1].padStart(2, '0')}:${m[2] || '00'}`;
}
/** Data e hora da linha em 'AAAA-MM-DD HH:MM:00', ou o motivo de não ter. */
function dataHora(vData, vHora) {
  const d = data(vData);
  if (!d) return { erro: d === null ? 'Data não preenchida.' : `Data "${vData}" não reconhecida.` };
  const h = hora(vHora);
  if (h === undefined) return { erro: `Hora "${vHora}" não reconhecida.` };
  if (Number(d.slice(5, 7)) > 12 || Number(d.slice(8, 10)) > 31) return { erro: `Data "${vData}" não reconhecida.` };
  return { valor: `${d} ${h || '00:00'}:00`, semHora: h === null };
}

// ------------------------------------------------------------------ leitura da planilha
function aba(planilha, nome) {
  return planilha.abas.find((a) => norm(a.nome) === norm(nome));
}
const celula = (linhas, l, c) => (linhas[l] || [])[c] ?? null;
const ehExemplo = (s) => /EXEMPLO|\(SUBSTITUIR\)/.test(norm(s));

function lerPlanilha(buf) {
  let planilha;
  try { planilha = lerXlsx(buf); } catch {
    throw erro.validacao('Não consegui abrir o arquivo. Envie a planilha no formato .xlsx (Excel).');
  }
  // Outro formato conhecido: planilha MÉDIA DE ABASTECIMENTOS (Controle + Equipamentos + uma ficha por máquina)
  if (media.reconhece(planilha)) {
    try { return media.ler(planilha); } catch (e) { throw erro.validacao(e.message); }
  }
  const cad = aba(planilha, 'Cadastro'); const lanc = aba(planilha, 'Lançamentos'); const med = aba(planilha, 'Medições');
  if (!cad || !lanc) throw erro.validacao('Formato de planilha não reconhecido. O sistema importa a planilha padrão (abas "Cadastro" e "Lançamentos") e a planilha MÉDIA DE ABASTECIMENTOS (abas "Controle", "Equipamentos" e uma ficha por máquina).');
  const problemas = []; const avisos = [];
  const problema = (abaNome, linha, mensagem) => problemas.push({ aba: abaNome, linha, mensagem });

  // --- Cadastro: parâmetros (linhas 4 a 10, coluna C)
  const C = cad.linhas;
  const param = (rotulo) => {
    for (let l = 2; l < 12; l += 1) if (norm(celula(C, l, 1)).startsWith(norm(rotulo))) return celula(C, l, 2);
    return null;
  };
  const parametros = {
    nome_obra: texto(param('Nome da obra')),
    capacidade_tanque_l: numero(param('Tanque fixo')) || null,
    comboio_codigo: texto(param('Comboio — identificação'), 20)?.toUpperCase() || null,
    capacidade_comboio_l: numero(param('Comboio — capacidade')) || null,
    tolerancia_medicao_l: numero(param('Tolerância da medição (L)')),
    tolerancia_medicao_pct: numero(param('Tolerância da medição (%')),
    tolerancia_consumo_pct: numero(param('Tolerância do consumo')),
  };

  // --- Saldo inicial (linhas TANQUE e COMBOIO logo abaixo do título)
  const saldoInicial = [];
  for (let l = 10; l < 18; l += 1) {
    const tipo = norm(celula(C, l, 1));
    if (tipo !== 'TANQUE' && tipo !== 'COMBOIO') continue;
    if (vazio(celula(C, l, 2)) && vazio(celula(C, l, 4))) { avisos.push(`Saldo inicial do ${tipo === 'TANQUE' ? 'tanque' : 'comboio'} não preenchido na planilha.`); continue; }
    const dh = dataHora(celula(C, l, 2), celula(C, l, 3));
    const vol = numero(celula(C, l, 4));
    if (dh.erro) { problema('Cadastro', l + 1, `Saldo inicial: ${dh.erro}`); continue; }
    if (vol === null || Number.isNaN(vol) || vol < 0) { problema('Cadastro', l + 1, 'Saldo inicial: volume medido inválido.'); continue; }
    saldoInicial.push({ aba: 'Cadastro', linha: l + 1, reservatorio: tipo, data_hora: dh.valor, litros: vol, responsavel: texto(celula(C, l, 5)), observacao: texto(celula(C, l, 6), 300) });
  }

  // --- Equipamentos e listas (a partir da linha de títulos "Código")
  let inicio = C.findIndex((lin) => lin && norm(lin[1]).startsWith('CODIGO'));
  if (inicio < 0) inicio = 17;
  const equipamentos = []; const fornecedores = []; const motivos = []; const codigos = new Set();
  for (let l = inicio + 1; l < C.length; l += 1) {
    const cod = texto(celula(C, l, 1), 20);
    if (cod) {
      const descricao = texto(celula(C, l, 2)) || cod;
      const tipoMed = norm(celula(C, l, 3));
      const medidor = tipoMed.startsWith('ODO') ? 'ODOMETRO' : tipoMed.startsWith('SEM') || tipoMed.startsWith('NEN') ? 'NENHUM' : 'HORIMETRO';
      const padrao = medidor === 'NENHUM' ? null : numero(celula(C, l, 5));
      const codigo = cod.toUpperCase();
      if (codigos.has(codigo)) problema('Cadastro', l + 1, `Equipamento ${codigo} repetido no cadastro.`);
      else if (medidor !== 'NENHUM' && (!padrao || Number.isNaN(padrao) || padrao <= 0)) problema('Cadastro', l + 1, `Equipamento ${codigo}: consumo padrão inválido.`);
      else {
        codigos.add(codigo);
        equipamentos.push({ linha: l + 1, codigo, descricao: descricao.replace(/\s*\(EXEMPLO\)\s*/i, ' ').trim(), medidor, consumo_padrao: padrao, exemplo: ehExemplo(descricao) });
      }
    }
    const forn = texto(celula(C, l, 8)); if (forn) fornecedores.push({ nome: forn, exemplo: ehExemplo(forn) });
    const mot = texto(celula(C, l, 10)); if (mot) motivos.push(mot);
  }

  // --- Lançamentos (uma linha por movimento)
  const L = lanc.linhas;
  let cab = L.findIndex((lin) => lin && norm(lin[1]).startsWith('DATA') && norm(lin[3]).startsWith('TIPO'));
  if (cab < 0) throw erro.validacao('Não encontrei a linha de títulos da aba Lançamentos (Data, Hora, Tipo de movimento...).');
  const lancamentos = [];
  const TIPOS = { ENTRADA: 'ENTRADA', TRANSFERENCIA: 'TRANSFERENCIA', ABASTECIMENTO: 'ABASTECIMENTO', CORRECAO: 'CORRECAO' };
  for (let l = cab + 1; l < L.length; l += 1) {
    const r = L[l] || [];
    const marca = norm(r[0]);
    if (marca === 'EX.' || marca === 'INICIO' || norm(r[3]).startsWith('SALDO INICIAL')) continue;
    if ([1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12].every((c) => vazio(r[c]))) continue;
    const linha = l + 1;
    const tipo = TIPOS[norm(r[3])];
    if (!tipo) { problema('Lançamentos', linha, vazio(r[3]) ? 'Tipo de movimento não preenchido.' : `Tipo de movimento "${r[3]}" não reconhecido.`); continue; }
    const dh = dataHora(r[1], r[2]);
    if (dh.erro) { problema('Lançamentos', linha, dh.erro); continue; }
    if (dh.semHora) avisos.push(`Lançamentos, linha ${linha}: sem hora; considerei 00:00.`);
    const item = {
      aba: 'Lançamentos', linha, tipo, data_hora: dh.valor, origem: norm(r[4]) || null,
      equipamento: texto(r[5], 20)?.toUpperCase() || null, leitura: numero(r[7]), litros: numero(r[8]),
      fornecedor: texto(r[9]), nf: texto(r[10], 20), motivo: texto(r[11]), correcao: numero(r[12]),
      responsavel: texto(r[13]), observacao: texto(r[14], 300),
    };
    if (tipo === 'CORRECAO') {
      if (!item.correcao || Number.isNaN(item.correcao)) { problema('Lançamentos', linha, 'Correção sem o valor (± L).'); continue; }
    } else if (!item.litros || Number.isNaN(item.litros) || item.litros <= 0) { problema('Lançamentos', linha, 'Litros não preenchidos ou inválidos.'); continue; }
    if (tipo === 'ABASTECIMENTO') {
      if (!item.equipamento) { problema('Lançamentos', linha, 'Abastecimento sem o equipamento.'); continue; }
      if (!codigos.has(item.equipamento)) { problema('Lançamentos', linha, `Equipamento ${item.equipamento} não está no cadastro da planilha.`); continue; }
      const semMedidor = equipamentos.find((e) => e.codigo === item.equipamento)?.medidor === 'NENHUM';
      if (semMedidor) item.leitura = null;
      else if (item.leitura === null || Number.isNaN(item.leitura)) { item.leitura = null; avisos.push(`Lançamentos, linha ${linha}: abastecimento do ${item.equipamento} sem horímetro/odômetro; entra sem leitura (fora do cálculo de consumo).`); }
    }
    if ((tipo === 'ABASTECIMENTO' || tipo === 'CORRECAO') && item.origem !== 'TANQUE' && item.origem !== 'COMBOIO') {
      problema('Lançamentos', linha, 'Origem / reservatório deve ser TANQUE ou COMBOIO.'); continue;
    }
    if (tipo === 'ENTRADA' && !item.fornecedor) { problema('Lançamentos', linha, 'Entrada sem o fornecedor.'); continue; }
    if (tipo === 'CORRECAO' && !item.motivo) { problema('Lançamentos', linha, 'Correção sem o motivo.'); continue; }
    if (item.fornecedor && !fornecedores.some((f) => norm(f.nome) === norm(item.fornecedor))) fornecedores.push({ nome: item.fornecedor, exemplo: false });
    if (item.motivo && !motivos.some((m) => norm(m) === norm(item.motivo))) motivos.push(item.motivo);
    lancamentos.push(item);
  }

  // --- Medições de régua
  const medicoes = [];
  if (med) {
    const M = med.linhas;
    const cabM = M.findIndex((lin) => lin && norm(lin[1]).startsWith('DATA') && norm(lin[3]).startsWith('RESERVATORIO'));
    for (let l = (cabM < 0 ? 5 : cabM + 1); l < M.length; l += 1) {
      const r = M[l] || [];
      if (norm(r[0]) === 'EX.' || [1, 2, 3, 4, 5].every((c) => vazio(r[c]))) continue;
      const linha = l + 1;
      const dh = dataHora(r[1], r[2]);
      if (dh.erro) { problema('Medições', linha, dh.erro); continue; }
      const resv = norm(r[3]);
      if (resv !== 'TANQUE' && resv !== 'COMBOIO') { problema('Medições', linha, 'Reservatório deve ser TANQUE ou COMBOIO.'); continue; }
      const vol = numero(r[5]);
      if (vol === null || Number.isNaN(vol) || vol < 0) { problema('Medições', linha, 'Volume medido inválido.'); continue; }
      const regua = numero(r[4]);
      medicoes.push({ aba: 'Medições', linha, reservatorio: resv, data_hora: dh.valor, litros: vol, regua_cm: regua && !Number.isNaN(regua) ? regua : null, responsavel: texto(r[6]), observacao: texto(r[7], 300) });
    }
  }

  // Notas fiscais: agrupadas por fornecedor + número (várias entradas podem ser da mesma NF)
  const nfs = new Map();
  for (const e of lancamentos.filter((x) => x.tipo === 'ENTRADA' && x.nf)) {
    const chave = `${norm(e.fornecedor)}|${norm(e.nf)}`;
    const nf = nfs.get(chave) || { chave, fornecedor: e.fornecedor, numero: e.nf, data: e.data_hora.slice(0, 10), litros: 0, linhas: [] };
    nf.litros = Math.round((nf.litros + e.litros) * 100) / 100;
    nf.linhas.push(e.linha);
    nfs.set(chave, nf);
  }
  return { parametros, saldoInicial, equipamentos, fornecedores, motivos, lancamentos, medicoes, nfs: [...nfs.values()], problemas, avisos };
}

// ------------------------------------------------------------------ simulação e gravação
class Desfazer extends Error {}

const juntarObs = (...partes) => partes.filter(Boolean).join(' · ').slice(0, 500) || null;

/**
 * Grava a planilha na obra dentro de uma transação. Com confirmar=false (ou se houver problema),
 * desfaz tudo no fim e devolve só o relatório.
 */
async function executar(req, obraId, p, { confirmar, valoresNF = {} }) {
  const rel = { problemas: [...p.problemas], avisos: [...p.avisos], alertas: [], criados: { reservatorios: [], equipamentos: [], fornecedores: [], motivos: [] }, gravados: { SALDO_INICIAL: 0, ENTRADA: 0, TRANSFERENCIA: 0, ABASTECIMENTO: 0, CORRECAO: 0, MEDICAO: 0 }, nfs_com_valor: 0 };
  const executarNaTransacao = async (trx) => {
    const obra = await trx('obras').where({ id: obraId }).forUpdate().first();
    if (!obra) throw erro.naoEncontrado('Obra não encontrada.');
    if (!obra.ativo) throw erro.regra('OBRA_INATIVA', 'A obra está desativada.');
    const ja = await trx('movimentos').where({ obra_id: obraId }).first('id');
    if (ja) throw erro.conflito('OBRA_COM_LANCAMENTOS', 'Esta obra já tem lançamentos. A planilha antiga só pode ser importada numa obra nova, ainda sem lançamentos (crie a obra e importe antes de começar a usar).');

    const registrar = (entidade, id, depois) => auditoria.registrar(trx, req, { acao: 'CRIAR', entidade, entidadeId: id, obraId, depois: { ...depois, origem: ORIGEM } });

    // Reservatórios: usa os da obra (tanque único; comboio pelo código) ou cria
    const resv = await trx('reservatorios').where({ obra_id: obraId, ativo: true });
    const destino = {};
    const tanques = resv.filter((r) => r.tipo === 'TANQUE');
    const comboios = resv.filter((r) => r.tipo === 'COMBOIO');
    destino.TANQUE = tanques.length === 1 ? tanques[0] : tanques.find((r) => r.codigo === 'TQ-01');
    destino.COMBOIO = comboios.find((r) => r.codigo === p.parametros.comboio_codigo) || (comboios.length === 1 ? comboios[0] : null);
    if (tanques.length > 1 && !destino.TANQUE) throw erro.regra('VARIOS_TANQUES', 'A obra tem mais de um tanque fixo; deixe só um ativo (ou um com código TQ-01) para importar.');
    for (const [tipo, codigo, cap] of [['TANQUE', 'TQ-01', p.parametros.capacidade_tanque_l || 30000], ['COMBOIO', p.parametros.comboio_codigo || 'CL-01', p.parametros.capacidade_comboio_l || 5500]]) {
      if (destino[tipo]) continue;
      if (resv.some((r) => r.codigo === codigo)) throw erro.regra('CODIGO_EM_USO', `Já existe o reservatório ${codigo} nesta obra com outro tipo.`);
      const linha = { obra_id: obraId, tipo, codigo, descricao: tipo === 'TANQUE' ? 'Tanque fixo' : 'Comboio', capacidade_l: cap };
      const [id] = await trx('reservatorios').insert(linha);
      await registrar('RESERVATORIO', id, linha);
      destino[tipo] = await trx('reservatorios').where({ id }).first();
      rel.criados.reservatorios.push(`${codigo} (${tipo === 'TANQUE' ? 'tanque' : 'comboio'}, ${cap} L)`);
    }
    rel.reservatorios = { TANQUE: destino.TANQUE.codigo, COMBOIO: destino.COMBOIO.codigo };

    // Cadastros da obra: aproveita os que já existem (mesmo código / nome) e cria os que faltam
    const equipIds = new Map();
    for (const e of await trx('equipamentos').where({ obra_id: obraId })) equipIds.set(e.codigo, e.id);
    const usados = new Set(p.lancamentos.map((x) => x.equipamento).filter(Boolean));
    for (const e of p.equipamentos) {
      if (equipIds.has(e.codigo)) continue;
      if (e.exemplo && !usados.has(e.codigo)) { rel.avisos.push(`Equipamento de exemplo ${e.codigo} ignorado (não tem lançamentos).`); continue; }
      const linha = { obra_id: obraId, codigo: e.codigo, descricao: e.descricao, medidor: e.medidor, consumo_padrao: e.consumo_padrao, qr_token: crypto.randomBytes(16).toString('hex') };
      const [id] = await trx('equipamentos').insert(linha);
      await registrar('EQUIPAMENTO', id, linha);
      equipIds.set(e.codigo, id);
      rel.criados.equipamentos.push(`${e.codigo} — ${e.descricao}`);
    }
    const fornIds = new Map();
    for (const f of await trx('fornecedores').where({ obra_id: obraId })) fornIds.set(norm(f.nome), f.id);
    const fornUsados = new Set(p.lancamentos.map((x) => norm(x.fornecedor)).filter(Boolean));
    for (const f of p.fornecedores) {
      const chave = norm(f.nome);
      if (fornIds.has(chave)) continue;
      if (f.exemplo && !fornUsados.has(chave)) continue;
      const linha = { obra_id: obraId, nome: f.nome };
      const [id] = await trx('fornecedores').insert(linha);
      await registrar('FORNECEDOR', id, linha);
      fornIds.set(chave, id);
      rel.criados.fornecedores.push(f.nome);
    }
    // Motivos de correção são da empresa: só cria os que aparecem em correções da planilha e não existem
    const motIds = new Map();
    for (const m of await trx('motivos_correcao')) motIds.set(norm(m.descricao), m.id);
    for (const desc of new Set(p.lancamentos.filter((x) => x.tipo === 'CORRECAO').map((x) => x.motivo))) {
      if (motIds.has(norm(desc))) continue;
      const linha = { descricao: desc.slice(0, 120) };
      const [id] = await trx('motivos_correcao').insert(linha);
      await auditoria.registrar(trx, req, { acao: 'CRIAR', entidade: 'MOTIVO_CORRECAO', entidadeId: id, depois: { ...linha, origem: ORIGEM } });
      motIds.set(norm(desc), id);
      rel.criados.motivos.push(desc);
    }

    // Tudo em ordem cronológica: saldo inicial, depois os lançamentos (na ordem da planilha), depois as medições do mesmo horário
    const eventos = [
      ...p.saldoInicial.map((x) => ({ ...x, tipo: 'SALDO_INICIAL', ordem: 0 })),
      ...p.lancamentos.map((x) => ({ ...x, ordem: 1 })),
      ...p.medicoes.map((x) => ({ ...x, tipo: 'MEDICAO', ordem: 2 })),
    ].map((x, i) => ({ ...x, i })).sort((a, b) => (a.data_hora < b.data_hora ? -1 : a.data_hora > b.data_hora ? 1 : a.ordem - b.ordem || a.i - b.i));

    const nfCriada = new Map();
    const nfLista = new Map(p.nfs.map((n) => [n.chave, n]));
    for (const ev of eventos) {
      const obs = juntarObs(ev.observacao, ev.nf && !valorNF(valoresNF, ev) ? `NF ${ev.nf}` : null, ev.responsavel ? `Resp.: ${ev.responsavel}` : null, `Planilha antiga, ${ev.aba} linha ${ev.linha}`);
      try {
        // Cada linha num ponto de salvamento: se falhar, só ela é desfeita e a conferência continua
        // eslint-disable-next-line no-await-in-loop
        const r = await trx.transaction((sp) => comTransacao(sp, () => gravarEvento(req, obraId, ev, { destino, equipIds, fornIds, motIds, nfCriada, nfLista, valoresNF, obs })));
        rel.gravados[ev.tipo] += 1;
        if (ev.tipo === 'ENTRADA' && r.movimento?.nota_fiscal_id && !nfCriada.has(chaveNF(ev))) { nfCriada.set(chaveNF(ev), r.movimento.nota_fiscal_id); rel.nfs_com_valor += 1; }
        for (const a of r.alertas || []) rel.alertas.push({ aba: ev.aba, linha: ev.linha, mensagem: a.mensagem });
      } catch (e) {
        if (!e.status && !e.codigo) throw e; // erro inesperado (banco, programa): não mascara
        rel.problemas.push({ aba: ev.aba, linha: ev.linha, mensagem: e.message });
      }
    }
    if (!confirmar || rel.problemas.length) throw new Desfazer();
    await auditoria.registrar(trx, req, { acao: 'IMPORTAR', entidade: 'OBRA', entidadeId: obraId, obraId, depois: { gravados: rel.gravados, criados: rel.criados } });
    rel.gravado = true;
  };
  try {
    await transacaoUnica(executarNaTransacao);
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e;
    rel.gravado = false;
  }
  return rel;
}

const chaveNF = (ev) => `${norm(ev.fornecedor)}|${norm(ev.nf)}`;
function valorNF(valores, ev) {
  const v = Number(valores[chaveNF(ev)]);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}

async function gravarEvento(req, obraId, ev, ctx) {
  const { destino, equipIds, fornIds, motIds, nfCriada, valoresNF, obs } = ctx;
  const base = { data_hora: ev.data_hora, observacao: obs, origem_registro: ORIGEM };
  const outro = (t) => (t === 'TANQUE' ? 'COMBOIO' : 'TANQUE');
  switch (ev.tipo) {
    case 'SALDO_INICIAL':
      return servMov.saldoInicial(req, obraId, { reservatorio_id: destino[ev.reservatorio].id, data_hora: ev.data_hora, volume_medido_l: ev.litros, observacao: obs, origem_registro: ORIGEM });
    case 'MEDICAO':
      return servMed.registrarRotina(req, obraId, { reservatorio_id: destino[ev.reservatorio].id, data_hora: ev.data_hora, volume_medido_l: ev.litros, regua_cm: ev.regua_cm ?? undefined, observacao: obs });
    case 'ENTRADA': {
      const d = { ...base, reservatorio_id: destino.TANQUE.id, fornecedor_id: fornIds.get(norm(ev.fornecedor)), litros: ev.litros };
      const valor = ev.nf ? valorNF(valoresNF, ev) : null;
      if (valor && nfCriada.has(chaveNF(ev))) d.nota_fiscal_id = nfCriada.get(chaveNF(ev));
      else if (valor) {
        const nf = ctx.nfLista.get(chaveNF(ev));
        d.nota_fiscal = { numero: ev.nf, serie: '1', data_emissao: ev.data_hora.slice(0, 10), litros_nf: nf ? nf.litros : ev.litros, valor_total: valor };
      }
      return servMov.entrada(req, obraId, d);
    }
    case 'TRANSFERENCIA': {
      const de = ev.origem === 'COMBOIO' ? 'COMBOIO' : 'TANQUE';
      return servMov.transferencia(req, obraId, { ...base, origem_id: destino[de].id, destino_id: destino[outro(de)].id, litros: ev.litros });
    }
    case 'ABASTECIMENTO':
      return servMov.abastecimento(req, obraId, { ...base, origem_id: destino[ev.origem].id, equipamento_id: equipIds.get(ev.equipamento), litros: ev.litros, leitura_medidor: ev.leitura === null ? null : Math.round(ev.leitura * 10) / 10 });
    case 'CORRECAO':
      return servMov.correcao(req, obraId, {
        ...base, reservatorio_id: destino[ev.origem].id, litros_ajuste: Math.round(ev.correcao * 100) / 100,
        motivo_correcao_id: motIds.get(norm(ev.motivo)), justificativa: juntarObs(`Correção da planilha antiga: ${ev.motivo}`, ev.observacao),
      });
    default:
      throw erro.validacao('Tipo desconhecido.');
  }
}

// ------------------------------------------------------------------ API do serviço
// A planilha lida fica guardada por 1 hora entre "analisar" e "confirmar" (o usuário digita os valores das NFs).
const guardadas = new Map();
const VALIDADE_MS = 60 * 60 * 1000;
function guardar(dono, planilha) {
  const agora = Date.now();
  for (const [k, v] of guardadas) if (v.expira < agora) guardadas.delete(k);
  while (guardadas.size >= 20) guardadas.delete(guardadas.keys().next().value);
  const token = crypto.randomBytes(16).toString('hex');
  guardadas.set(token, { ...dono, planilha, expira: agora + VALIDADE_MS });
  return token;
}

function resumo(p) {
  const datas = [...p.saldoInicial, ...p.lancamentos, ...p.medicoes].map((x) => x.data_hora).sort();
  const conta = (t) => p.lancamentos.filter((x) => x.tipo === t).length;
  return {
    parametros: p.parametros,
    periodo: datas.length ? { de: datas[0].slice(0, 10), ate: datas[datas.length - 1].slice(0, 10) } : null,
    linhas: { SALDO_INICIAL: p.saldoInicial.length, ENTRADA: conta('ENTRADA'), TRANSFERENCIA: conta('TRANSFERENCIA'), ABASTECIMENTO: conta('ABASTECIMENTO'), CORRECAO: conta('CORRECAO'), MEDICAO: p.medicoes.length },
    nfs: p.nfs.map(({ linhas, ...nf }) => ({ ...nf, linhas: linhas.length })),
    entradas_sem_nf: p.lancamentos.filter((x) => x.tipo === 'ENTRADA' && !x.nf).length,
  };
}

async function analisar(req, obraId, buf) {
  const p = lerPlanilha(buf);
  const rel = await executar(req, obraId, p, { confirmar: false, valoresNF: {} });
  delete rel.gravado;
  return { token: guardar({ usuarioId: req.usuario.id, obraId }, p), ...resumo(p), ...rel };
}

async function confirmar(req, obraId, token, valoresNF) {
  const g = guardadas.get(token);
  if (!g || g.expira < Date.now() || g.usuarioId !== req.usuario.id || g.obraId !== obraId) {
    throw erro.regra('IMPORTACAO_EXPIRADA', 'A conferência expirou ou é de outra obra. Envie a planilha de novo.');
  }
  const rel = await executar(req, obraId, g.planilha, { confirmar: true, valoresNF });
  if (rel.gravado) guardadas.delete(token);
  return { ...resumo(g.planilha), ...rel };
}

module.exports = { analisar, confirmar, lerPlanilha, _numero: numero, _dataHora: dataHora };
