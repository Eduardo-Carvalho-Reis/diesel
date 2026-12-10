/**
 * Lançamentos: saldo inicial, entrada, transferência, abastecimento, correção, estorno,
 * aprovação e rejeição. Cada operação roda numa transação READ COMMITTED, trava os
 * reservatórios envolvidos e valida a linha do tempo antes de gravar.
 */
const { erro } = require('../errors');
const { cent, fmtL, arred } = require('../utils/num');
const tempo = require('../utils/tempo');
const { transacao } = require('./transacao');
const razao = require('./razao');
const medicoes = require('./medicoes');
const auditoria = require('./auditoria');
const anexos = require('./anexos');

// ---------------------------------------------------------------- utilitários
async function obraAtiva(trx, obraId) {
  const obra = await trx('obras').where({ id: obraId }).first();
  if (!obra) throw erro.naoEncontrado('Obra não encontrada.');
  if (!obra.ativo) throw erro.regra('OBRA_INATIVA', 'Esta obra está desativada.');
  return obra;
}

/** Lançamento vindo da importação da planilha antiga (só o servidor marca; a API aceita apenas WEB e APP). */
const importado = (d) => d.origem_registro === 'IMPORTACAO';

async function ativoOuErro(trx, tabela, id, nome, obraId) {
  if (!id) return null;
  const r = await trx(tabela).where({ id }).first();
  if (!r || (obraId && r.obra_id !== undefined && r.obra_id !== obraId)) throw erro.regra('REFERENCIA_INVALIDA', `${nome} não encontrado.`);
  if (r.ativo === 0 || r.ativo === false) throw erro.regra('CADASTRO_INATIVO', `${nome} está desativado.`);
  return r;
}

/** Idempotência para o celular offline: o mesmo client_uuid nunca grava duas vezes. */
async function jaGravado(trx, clientUuid) {
  if (!clientUuid) return null;
  return trx('movimentos').where({ client_uuid: clientUuid }).first();
}

async function inserir(trx, req, linha) {
  const [id] = await trx('movimentos').insert({ ...linha, criado_por_id: req.usuario.id, origem_registro: linha.origem_registro || 'WEB' });
  await auditoria.registrar(trx, req, { acao: 'CRIAR', entidade: 'MOVIMENTO', entidadeId: id, obraId: linha.obra_id, depois: linha });
  return trx('movimentos').where({ id }).first();
}

const resposta = (movimento, extra = {}) => ({ movimento, alertas: [], ...extra });

function exigirTipo(res, tipo, msg) {
  if (res.tipo !== tipo) throw erro.regra('TIPO_DE_RESERVATORIO', msg);
}

// ---------------------------------------------------------------- saldo inicial
async function saldoInicial(req, obraId, d) {
  return transacao(async (trx) => {
    await obraAtiva(trx, obraId);
    const res = (await razao.travar(trx, obraId, [d.reservatorio_id])).get(d.reservatorio_id);
    if (await razao.saldoInicial(trx, res.id)) {
      throw erro.conflito('SALDO_INICIAL_EXISTENTE', `O saldo inicial do ${res.codigo} já foi lançado e não pode ser refeito. Use medições e correções.`);
    }
    if (d.data_hora > tempo.limiteFuturo()) throw erro.regra('DATA_FUTURA', 'A data e hora não podem estar no futuro.');
    d = { ...d, volume_medido_l: medicoes.volumeDaMedicao(res, d).litros };
    if (cent(d.volume_medido_l) > cent(res.capacidade_l)) {
      throw erro.regra('ACIMA_DA_CAPACIDADE', `Volume maior que a capacidade do ${res.codigo} (${fmtL(cent(res.capacidade_l))}).`);
    }
    const [medicaoId] = await trx('medicoes').insert({
      obra_id: obraId, reservatorio_id: res.id, tipo: 'INICIAL', data_hora: d.data_hora, regua_cm: d.regua_cm ?? null,
      volume_medido_l: d.volume_medido_l, situacao: 'INICIAL', observacao: d.observacao || null, criado_por_id: req.usuario.id,
    });
    await auditoria.registrar(trx, req, { acao: 'CRIAR', entidade: 'MEDICAO', entidadeId: medicaoId, obraId, depois: { tipo: 'INICIAL', volume_medido_l: d.volume_medido_l } });
    const movimento = await inserir(trx, req, {
      obra_id: obraId, tipo: 'SALDO_INICIAL', data_hora: d.data_hora, reservatorio_destino_id: res.id,
      litros: d.volume_medido_l, medicao_id: medicaoId, observacao: d.observacao || null, origem_registro: d.origem_registro,
    });
    return resposta(movimento);
  });
}

// ---------------------------------------------------------------- entrada (fornecedor -> tanque)
async function entrada(req, obraId, d) {
  return transacao(async (trx) => {
    const repetido = await jaGravado(trx, d.client_uuid);
    if (repetido) return resposta(repetido, { repetido: true });
    const obra = await obraAtiva(trx, obraId);
    const tq = (await razao.travar(trx, obraId, [d.reservatorio_id])).get(d.reservatorio_id);
    exigirTipo(tq, 'TANQUE', 'Entrada de fornecedor só pode ir para um tanque fixo.');
    await ativoOuErro(trx, 'fornecedores', d.fornecedor_id, 'Fornecedor', obraId);
    await razao.validarData(trx, tq, d.data_hora);

    // Nota fiscal: existente ou nova
    let nf = null;
    if (d.nota_fiscal_id) {
      nf = await trx('notas_fiscais').where({ id: d.nota_fiscal_id, obra_id: obraId }).first();
      if (!nf) throw erro.regra('REFERENCIA_INVALIDA', 'Nota fiscal não encontrada nesta obra.');
      if (nf.fornecedor_id !== d.fornecedor_id) throw erro.regra('NF_DE_OUTRO_FORNECEDOR', 'A nota fiscal é de outro fornecedor.');
    } else if (d.nota_fiscal) {
      const [nfId] = await trx('notas_fiscais').insert({ ...d.nota_fiscal, obra_id: obraId, fornecedor_id: d.fornecedor_id, criado_por_id: req.usuario.id });
      await auditoria.registrar(trx, req, { acao: 'CRIAR', entidade: 'NOTA_FISCAL', entidadeId: nfId, obraId, depois: d.nota_fiscal });
      nf = await trx('notas_fiscais').where({ id: nfId }).first();
    }

    const delta = cent(d.litros);
    const saldos = await razao.validarInclusao(trx, tq, d.data_hora, delta, {
      negativo: () => 'Saldo inválido.',
      acima: (livre) => `Entrada de ${fmtL(delta)} maior que o espaço livre do ${tq.codigo} (${fmtL(livre)}).`,
    });
    if (obra.exige_foto_entrada && !(d.anexos || []).length && !importado(d)) {
      throw erro.regra('FOTO_OBRIGATORIA', 'Esta obra exige a foto da nota fiscal na entrada. Tire ou anexe a foto antes de gravar.');
    }
    const movimento = await inserir(trx, req, {
      obra_id: obraId, tipo: 'ENTRADA', data_hora: d.data_hora, reservatorio_destino_id: tq.id, litros: d.litros,
      fornecedor_id: d.fornecedor_id, nota_fiscal_id: nf ? nf.id : null, observacao: d.observacao || null,
      client_uuid: d.client_uuid || null, origem_registro: d.origem_registro,
    });

    const alertas = [];
    let recebimento = null;
    if (d.regua_antes && d.regua_depois && nf) {
      if (!(d.regua_antes.data_hora < d.data_hora && d.data_hora < d.regua_depois.data_hora)) {
        throw erro.regra('ORDEM_DAS_MEDICOES', 'A régua "antes" deve ser anterior à entrada e a régua "depois", posterior.');
      }
      const antes = await medicoes.registrar(trx, req, obra, tq, { ...d.regua_antes, tipo: 'RECEBIMENTO_ANTES' });
      const depois = await medicoes.registrar(trx, req, obra, tq, { ...d.regua_depois, tipo: 'RECEBIMENTO_DEPOIS' });
      alertas.push(...antes.alertas, ...depois.alertas);
      await trx('recebimentos').insert({
        movimento_id: movimento.id, nota_fiscal_id: nf.id, medicao_antes_id: antes.medicao.id, medicao_depois_id: depois.medicao.id,
        placa_caminhao: d.placa_caminhao || null, motorista: d.motorista || null,
      });
      const medido = cent(depois.medicao.volume_medido_l) - cent(antes.medicao.volume_medido_l);
      const dif = medido - cent(nf.litros_nf);
      const tol = Math.max(cent(obra.tolerancia_medicao_l), Math.round(Number(obra.tolerancia_medicao_pct) * cent(nf.litros_nf)));
      recebimento = { litros_nf: nf.litros_nf, litros_medidos: medido / 100, diferenca_l: dif / 100, tolerancia_l: tol / 100 };
      if (Math.abs(dif) > tol) {
        alertas.push({ codigo: 'RECEBIMENTO_DIVERGENTE', mensagem: `Régua mostra ${fmtL(medido)} recebidos; a NF diz ${fmtL(cent(nf.litros_nf))} (diferença de ${fmtL(dif)}).` });
      }
    }
    const fotos = await anexos.vincular(trx, req, obraId, d.anexos, 'MOVIMENTO', movimento.id);
    return resposta(movimento, { alertas, saldos, nota_fiscal: nf, recebimento, anexos: fotos.map(anexos.publico) });
  });
}

// ---------------------------------------------------------------- transferência (tanque -> comboio)
async function transferencia(req, obraId, d) {
  return transacao(async (trx) => {
    const repetido = await jaGravado(trx, d.client_uuid);
    if (repetido) return resposta(repetido, { repetido: true });
    await obraAtiva(trx, obraId);
    if (d.origem_id === d.destino_id) throw erro.regra('MESMO_RESERVATORIO', 'Origem e destino precisam ser diferentes.');
    const res = await razao.travar(trx, obraId, [d.origem_id, d.destino_id]);
    const tq = res.get(d.origem_id);
    const cb = res.get(d.destino_id);
    exigirTipo(tq, 'TANQUE', 'A transferência sai de um tanque fixo.');
    exigirTipo(cb, 'COMBOIO', 'A transferência entra num comboio.');
    await razao.validarData(trx, tq, d.data_hora);
    await razao.validarData(trx, cb, d.data_hora);
    const delta = cent(d.litros);
    const saldoTanque = await razao.validarInclusao(trx, tq, d.data_hora, -delta, {
      negativo: (s) => `Transferência de ${fmtL(delta)} maior que o saldo do ${tq.codigo} (${fmtL(s)}).`,
      acima: () => 'Saldo inválido.',
    });
    const saldoComboio = await razao.validarInclusao(trx, cb, d.data_hora, delta, {
      negativo: () => 'Saldo inválido.',
      acima: (livre) => `Transferência de ${fmtL(delta)} maior que o espaço livre do ${cb.codigo} (${fmtL(livre)} de ${fmtL(cent(cb.capacidade_l))}).`,
    });
    const movimento = await inserir(trx, req, {
      obra_id: obraId, tipo: 'TRANSFERENCIA', data_hora: d.data_hora, reservatorio_origem_id: tq.id, reservatorio_destino_id: cb.id,
      litros: d.litros, observacao: d.observacao || null, client_uuid: d.client_uuid || null, origem_registro: d.origem_registro,
    });
    const fotos = await anexos.vincular(trx, req, obraId, d.anexos, 'MOVIMENTO', movimento.id);
    return resposta(movimento, { saldos: { [tq.codigo]: saldoTanque, [cb.codigo]: saldoComboio }, anexos: fotos.map(anexos.publico) });
  });
}

// ---------------------------------------------------------------- abastecimento (tanque/comboio -> equipamento)
/** Leitura anterior e posterior do equipamento (abastecimentos efetivados e não estornados). */
async function leiturasVizinhas(trx, equipamentoId, dataHora) {
  const base = () => trx('movimentos as m').where({ 'm.equipamento_id': equipamentoId, 'm.tipo': 'ABASTECIMENTO', 'm.status': 'EFETIVADO' })
    .whereNotExists(function () { this.select(1).from('movimentos as s').whereRaw('s.estorno_de = m.id'); })
    .whereNotNull('m.leitura_medidor');
  const anterior = await base().where('m.data_hora', '<=', dataHora).orderBy([{ column: 'm.data_hora', order: 'desc' }, { column: 'm.id', order: 'desc' }]).first('m.leitura_medidor', 'm.data_hora');
  const posterior = await base().where('m.data_hora', '>', dataHora).orderBy([{ column: 'm.data_hora' }, { column: 'm.id' }]).first('m.leitura_medidor', 'm.data_hora');
  return { anterior, posterior };
}

/**
 * Litros que não cabem na máquina. Devolve as frases dos problemas (vazio = tudo certo).
 * 1) acima da capacidade do tanque cadastrada;
 * 2) 2º abastecimento em menos de 24 h: após o anterior o tanque estava cheio, então só cabe o que a máquina
 *    pode ter gasto nas horas de relógio desde então (3 vezes o consumo padrão, mais 20 L de folga).
 */
async function litrosQueNaoCabem(trx, eq, d) {
  const litros = Number(d.litros);
  const cap = eq.capacidade_tanque_l === null || eq.capacidade_tanque_l === undefined ? null : Number(eq.capacidade_tanque_l);
  const frases = [];
  if (cap && litros > cap) frases.push(`${fmtL(cent(litros))} é mais do que cabe no tanque do ${eq.codigo} (${fmtL(cent(cap))})`);
  if (eq.medidor === 'HORIMETRO' && Number(eq.consumo_padrao) > 0) {
    const desde = tempo.normalizar(new Date(Date.parse(`${String(d.data_hora).replace(' ', 'T')}Z`) - 24 * 3600000).toISOString().slice(0, 16));
    const ultimo = await trx('movimentos as m').where({ 'm.equipamento_id': eq.id, 'm.tipo': 'ABASTECIMENTO', 'm.status': 'EFETIVADO' })
      .where('m.data_hora', '>=', desde).where('m.data_hora', '<=', d.data_hora).whereNull('m.estorno_de')
      .whereNotExists(function semEstorno() { this.select(1).from('movimentos as s').whereRaw('s.estorno_de = m.id'); })
      .orderBy([{ column: 'm.data_hora', order: 'desc' }, { column: 'm.id', order: 'desc' }]).first('m.data_hora', 'm.litros');
    if (ultimo) {
      const horas = Math.max(0, tempo.horasEntre(ultimo.data_hora, d.data_hora));
      let cabe = horas * Number(eq.consumo_padrao) * 3 + 20;
      if (cap) cabe = Math.min(cabe, cap);
      if (litros > cabe && !(cap && litros > cap)) {
        frases.push(`o ${eq.codigo} já foi abastecido com ${fmtL(cent(ultimo.litros))} em ${tempo.br(ultimo.data_hora)}, ${String(arred(horas, 1)).replace('.', ',')} h antes; nesse tempo ele gasta no máximo uns ${fmtL(cent(arred(cabe, 0)))}, e não ${fmtL(cent(litros))}`);
      }
    }
  }
  return frases;
}

async function abastecimento(req, obraId, d) {
  return transacao(async (trx) => {
    const repetido = await jaGravado(trx, d.client_uuid);
    if (repetido) return resposta(repetido, { repetido: true });
    const obra = await obraAtiva(trx, obraId);
    const origem = (await razao.travar(trx, obraId, [d.origem_id])).get(d.origem_id);
    const eq = await ativoOuErro(trx, 'equipamentos', d.equipamento_id, 'Equipamento', obraId);
    await ativoOuErro(trx, 'operadores', d.operador_id, 'Operador', obraId);
    await ativoOuErro(trx, 'centros_custo', d.centro_custo_id, 'Centro de custo', obraId);
    await razao.validarData(trx, origem, d.data_hora);
    // Trava as leituras do equipamento: dois abastecimentos simultâneos da mesma máquina são serializados.
    await trx('equipamentos').where({ id: eq.id }).forUpdate().first('id');

    const semMedidor = eq.medidor === 'NENHUM';
    if (semMedidor) d = { ...d, leitura_medidor: null };
    const nomeMedidor = eq.medidor === 'HORIMETRO' ? 'horímetro' : 'odômetro';
    // Sem leitura: medidor quebrado (marcado no cadastro, ou informado com justificativa no próprio abastecimento)
    const semLeitura = !semMedidor && (d.leitura_medidor === undefined || d.leitura_medidor === null);
    if (semLeitura) {
      if (eq.medidor_quebrado && !d.justificativa) d = { ...d, justificativa: `${nomeMedidor[0].toUpperCase()}${nomeMedidor.slice(1)} quebrado (marcado no cadastro)` };
      if (!d.justificativa && importado(d)) d = { ...d, justificativa: 'Sem leitura na planilha antiga' };
      if (!d.justificativa) {
        throw erro.regra('LEITURA_OBRIGATORIA', `Informe o ${nomeMedidor} do ${eq.codigo}. Se ele estiver quebrado, marque "${nomeMedidor} quebrado" e escreva a justificativa.`);
      }
      d = { ...d, leitura_medidor: null };
    }
    const { anterior, posterior } = semMedidor || semLeitura ? {} : await leiturasVizinhas(trx, eq.id, d.data_hora);
    const unidadeLeitura = eq.medidor === 'HORIMETRO' ? 'h' : 'km';
    const problemas = [];
    if (anterior && Number(d.leitura_medidor) <= Number(anterior.leitura_medidor)) {
      problemas.push(`menor ou igual à anterior (${anterior.leitura_medidor} ${unidadeLeitura} em ${tempo.br(anterior.data_hora)})`);
    }
    if (posterior && Number(d.leitura_medidor) >= Number(posterior.leitura_medidor)) {
      problemas.push(`maior ou igual à posterior (${posterior.leitura_medidor} ${unidadeLeitura} em ${tempo.br(posterior.data_hora)})`);
    }
    // Salto impossível (leitura digitada a mais, como "109815" no lugar de "59815"): o horímetro não anda mais
    // horas do que o relógio, e o veículo não roda mais que 120 km por hora de relógio.
    const saltoMaximo = (de, ate) => {
      const horas = Math.max(0, tempo.horasEntre(de, ate));
      return eq.medidor === 'HORIMETRO' ? horas + 1 : horas * 120 + 50;
    };
    const salto = (de, ate, rodado) => {
      const max = saltoMaximo(de, ate);
      return rodado > max ? `andou ${arred(rodado, 1)} ${unidadeLeitura} desde ${tempo.br(de)}, mais do que o possível no período (até ${arred(max, 1)} ${unidadeLeitura})` : null;
    };
    if (anterior && Number(d.leitura_medidor) > Number(anterior.leitura_medidor)) {
      const p = salto(anterior.data_hora, d.data_hora, Number(d.leitura_medidor) - Number(anterior.leitura_medidor)); if (p) problemas.push(p);
    }
    if (posterior && Number(posterior.leitura_medidor) > Number(d.leitura_medidor)) {
      const p = salto(d.data_hora, posterior.data_hora, Number(posterior.leitura_medidor) - Number(d.leitura_medidor));
      if (p) problemas.push(`faz a leitura seguinte (${posterior.leitura_medidor} ${unidadeLeitura} em ${tempo.br(posterior.data_hora)}) parecer impossível: ${p}`);
    }
    // Litros que não cabem na máquina: acima da capacidade do tanque, ou um 2º abastecimento pouco depois do anterior
    // (o tanque ficou cheio no anterior; só cabe o que a máquina pode ter gasto desde então).
    const excessos = await litrosQueNaoCabem(trx, eq, d);
    if (excessos.length && !d.justificativa && importado(d)) d.justificativa = 'Litros acima do tanque na planilha antiga (importada)';
    // Na planilha antiga não havia trava de leitura: aceita, registrando o motivo, e o alerta aparece
    if (problemas.length && !d.justificativa && importado(d)) d.justificativa = 'Leitura fora de ordem na planilha antiga (importada)';
    if (problemas.length && !d.justificativa) {
      throw erro.regra('LEITURA_INVALIDA', `Leitura do ${eq.medidor === 'HORIMETRO' ? 'horímetro' : 'odômetro'} ${problemas.join(' e ')}. Confira a leitura ou informe uma justificativa (ex.: troca do medidor).`);
    }

    const delta = cent(d.litros);
    const saldos = await razao.validarInclusao(trx, origem, d.data_hora, -delta, {
      negativo: (s) => `Abastecimento de ${fmtL(delta)} maior que o saldo do ${origem.codigo} (${fmtL(s)}).`,
      acima: () => 'Saldo inválido.',
    });
    // Depois do saldo: falta de diesel é o erro mais importante
    if (excessos.length && !d.justificativa) {
      throw erro.regra('LITROS_ACIMA_DO_TANQUE', `${excessos.join(' e ')}. Confira os litros ou informe uma justificativa (ex.: tanque auxiliar, galões para outra máquina).`);
    }
    if (obra.exige_foto_abastecimento && !(d.anexos || []).length && !importado(d)) {
      throw erro.regra('FOTO_OBRIGATORIA', 'Esta obra exige a foto do horímetro/odômetro no abastecimento.');
    }
    const movimento = await inserir(trx, req, {
      obra_id: obraId, tipo: 'ABASTECIMENTO', data_hora: d.data_hora, reservatorio_origem_id: origem.id, litros: d.litros,
      equipamento_id: eq.id, leitura_medidor: d.leitura_medidor, operador_id: d.operador_id || null,
      centro_custo_id: d.centro_custo_id || null, justificativa: d.justificativa || null, observacao: d.observacao || null,
      client_uuid: d.client_uuid || null, origem_registro: d.origem_registro,
    });

    // Consumo desde o abastecimento anterior (alerta não bloqueante)
    const alertas = [];
    let consumo = null;
    if (problemas.length) alertas.push({ codigo: 'LEITURA_ACEITA_COM_JUSTIFICATIVA', mensagem: `Leitura ${problemas.join(' e ')}, aceita com justificativa.` });
    if (excessos.length) alertas.push({ codigo: 'LITROS_ACIMA_DO_TANQUE', mensagem: `${excessos.join(' e ')}. Aceito com justificativa: ${d.justificativa}. Confira se o diesel foi mesmo para esta máquina.` });
    if (semLeitura) alertas.push({ codigo: 'SEM_LEITURA', mensagem: `Abastecimento do ${eq.codigo} sem leitura do ${nomeMedidor} (${d.justificativa}). Este trecho fica fora do cálculo de consumo.` });
    // Abastecimento sem leitura entre o anterior e este: as horas/km do trecho não são confiáveis, não calcula consumo
    const trechoSemLeitura = anterior && await trx('movimentos as m').where({ 'm.equipamento_id': eq.id, 'm.tipo': 'ABASTECIMENTO', 'm.status': 'EFETIVADO' })
      .whereNull('m.leitura_medidor').where('m.data_hora', '>=', anterior.data_hora).where('m.data_hora', '<=', d.data_hora).whereNot('m.id', movimento.id)
      .whereNotExists(function semEstorno() { this.select(1).from('movimentos as s').whereRaw('s.estorno_de = m.id'); }).first('m.id');
    if (anterior && !trechoSemLeitura && Number(d.leitura_medidor) > Number(anterior.leitura_medidor)) {
      const rodado = Number(d.leitura_medidor) - Number(anterior.leitura_medidor);
      const valor = eq.medidor === 'HORIMETRO' ? Number(d.litros) / rodado : rodado / Number(d.litros);
      const desvio = valor / Number(eq.consumo_padrao) - 1;
      const unidade = eq.medidor === 'HORIMETRO' ? 'L/h' : 'km/L';
      consumo = { rodado: arred(rodado, 1), consumo: arred(valor, 2), unidade, padrao: Number(eq.consumo_padrao), desvio: arred(desvio, 4) };
      if (Math.abs(desvio) > Number(obra.tolerancia_consumo_pct)) {
        alertas.push({ codigo: 'CONSUMO_FORA_DO_PADRAO', mensagem: `${eq.codigo}: ${consumo.consumo} ${unidade} contra padrão de ${consumo.padrao} ${unidade} (${desvio > 0 ? '+' : ''}${(desvio * 100).toFixed(1)}%).` });
      }
    }
    const fotos = await anexos.vincular(trx, req, obraId, d.anexos, 'MOVIMENTO', movimento.id);
    return resposta(movimento, { alertas, saldos, consumo, anexos: fotos.map(anexos.publico) });
  });
}

// ---------------------------------------------------------------- correção (± litros, motivo obrigatório)
async function correcao(req, obraId, d) {
  return transacao(async (trx) => {
    const repetido = await jaGravado(trx, d.client_uuid);
    if (repetido) return resposta(repetido, { repetido: true });
    const obra = await obraAtiva(trx, obraId);
    const res = (await razao.travar(trx, obraId, [d.reservatorio_id])).get(d.reservatorio_id);
    const motivo = await ativoOuErro(trx, 'motivos_correcao', d.motivo_correcao_id, 'Motivo de correção');
    await razao.validarData(trx, res, d.data_hora);
    if (motivo.exige_medicao && !importado(d)) {
      if (!d.medicao_id) throw erro.regra('MEDICAO_OBRIGATORIA', `O motivo "${motivo.descricao}" exige informar a medição de régua que comprova a diferença.`);
      const med = await trx('medicoes').where({ id: d.medicao_id, reservatorio_id: res.id }).first('id');
      if (!med) throw erro.regra('REFERENCIA_INVALIDA', 'Medição não encontrada para este reservatório.');
    }
    const delta = cent(d.litros_ajuste);
    // Correção histórica da planilha já aconteceu: entra efetivada
    const precisaAprovacao = !importado(d) && Math.abs(delta) > cent(obra.limite_correcao_sem_aprovacao_l);
    let saldos = null;
    if (!precisaAprovacao) {
      saldos = await razao.validarInclusao(trx, res, d.data_hora, delta, {
        negativo: (s) => `Correção de ${fmtL(delta)} deixaria o ${res.codigo} negativo (saldo ${fmtL(s)}).`,
        acima: (livre) => `Correção de +${fmtL(delta)} passa do espaço livre do ${res.codigo} (${fmtL(livre)}).`,
      });
    }
    const movimento = await inserir(trx, req, {
      obra_id: obraId, tipo: 'CORRECAO', status: precisaAprovacao ? 'PENDENTE' : 'EFETIVADO', data_hora: d.data_hora,
      reservatorio_origem_id: delta < 0 ? res.id : null, reservatorio_destino_id: delta > 0 ? res.id : null,
      litros: Math.abs(delta) / 100, motivo_correcao_id: motivo.id, medicao_id: d.medicao_id || null,
      justificativa: d.justificativa, observacao: d.observacao || null, client_uuid: d.client_uuid || null, origem_registro: d.origem_registro,
    });
    const alertas = precisaAprovacao
      ? [{ codigo: 'AGUARDANDO_APROVACAO', mensagem: `Correção acima de ${fmtL(cent(obra.limite_correcao_sem_aprovacao_l))}: só altera o saldo depois de aprovada pelo gestor.` }]
      : [];
    return resposta(movimento, { alertas, saldos });
  });
}

// ---------------------------------------------------------------- estorno, aprovação e rejeição
async function carregarParaDecisao(trx, id) {
  const m = await trx('movimentos').where({ id }).forUpdate().first();
  if (!m) throw erro.naoEncontrado('Lançamento não encontrado.');
  return m;
}

/** Valida o efeito (deltas) de um movimento em cada reservatório envolvido. */
async function validarEfeito(trx, obraId, m, sinal, contexto) {
  const res = await razao.travar(trx, obraId, [m.reservatorio_origem_id, m.reservatorio_destino_id]);
  const delta = cent(m.litros);
  const resultado = {};
  for (const [resId, d] of [[m.reservatorio_origem_id, -delta * sinal], [m.reservatorio_destino_id, delta * sinal]]) {
    if (!resId) continue;
    const r = res.get(resId);
    await razao.validarData(trx, r, m.data_hora);
    resultado[r.codigo] = await razao.validarInclusao(trx, r, m.data_hora, d, {
      negativo: (s) => `${contexto} deixaria o ${r.codigo} negativo (saldo ${fmtL(s)} em ${tempo.br(m.data_hora)}).`,
      acima: (livre) => `${contexto} passaria da capacidade do ${r.codigo} (espaço livre ${fmtL(livre)} em ${tempo.br(m.data_hora)}).`,
    });
  }
  return resultado;
}

/**
 * Desfazer o saldo inicial: só o administrador, e só enquanto o reservatório não tiver nenhum outro
 * lançamento nem medição. Depois disso, diferenças se resolvem com correção (com motivo e aprovação).
 */
async function liberarEstornoDoSaldoInicial(trx, req, m) {
  const resId = m.reservatorio_destino_id;
  const codigo = (await trx('reservatorios').where({ id: resId }).first('codigo')).codigo;
  if (!req.usuario.admin) throw erro.proibido('Só o administrador pode desfazer um saldo inicial. Para ajustar o saldo, lance uma correção com motivo.');
  // Saldos iniciais já desfeitos antes (e os estornos deles) não contam
  const outro = await trx('movimentos as x').whereNot('x.tipo', 'SALDO_INICIAL')
    .where((q) => q.where('x.reservatorio_origem_id', resId).orWhere('x.reservatorio_destino_id', resId))
    .whereNotExists(function estornoDeSaldoInicial() { this.select(1).from('movimentos as o').whereRaw('o.id = x.movimento_original_id').where('o.tipo', 'SALDO_INICIAL'); })
    .first('x.id');
  const medicao = await trx('medicoes').where({ reservatorio_id: resId }).whereNot('tipo', 'INICIAL').first('id');
  if (outro || medicao) {
    throw erro.regra('SALDO_INICIAL_EM_USO', `O ${codigo} já tem ${outro ? `lançamentos (nº ${outro.id})` : 'medições'} depois do saldo inicial. Ele não pode mais ser desfeito: ajuste a diferença com uma correção com motivo.`);
  }
}

async function estorno(req, movimentoId, d, checarAcesso) {
  return transacao(async (trx) => {
    const m = await carregarParaDecisao(trx, movimentoId);
    checarAcesso(m.obra_id);
    if (m.tipo === 'ESTORNO') throw erro.regra('ESTORNO_DE_ESTORNO', 'Um estorno não pode ser estornado. Faça um novo lançamento.');
    if (m.tipo === 'SALDO_INICIAL') await liberarEstornoDoSaldoInicial(trx, req, m);
    if (m.status !== 'EFETIVADO') throw erro.regra('NAO_EFETIVADO', 'Só lançamentos efetivados podem ser estornados (correção pendente deve ser rejeitada).');
    const existente = await trx('movimentos').where({ estorno_de: m.id }).first('id');
    if (existente) throw erro.conflito('JA_ESTORNADO', `Este lançamento já foi estornado (lançamento nº ${existente.id}).`);
    // O estorno entra no MESMO instante do original e com sentido inverso: anula exatamente o efeito.
    const saldos = await validarEfeito(trx, m.obra_id, m, -1, 'O estorno');
    const movimento = await inserir(trx, req, {
      obra_id: m.obra_id, tipo: 'ESTORNO', data_hora: m.data_hora, reservatorio_origem_id: m.reservatorio_destino_id,
      reservatorio_destino_id: m.reservatorio_origem_id, litros: m.litros, equipamento_id: m.equipamento_id,
      movimento_original_id: m.id, justificativa: d.justificativa,
    });
    if (m.tipo === 'SALDO_INICIAL') {
      // Fica no histórico como desfeito e libera o reservatório para um novo saldo inicial
      await trx('movimentos').where({ id: m.id }).update({ saldo_inicial_desfeito: true });
      if (m.medicao_id) await trx('medicoes').where({ id: m.medicao_id }).update({ desfeita: true });
    }
    await auditoria.registrar(trx, req, { acao: 'ESTORNAR', entidade: 'MOVIMENTO', entidadeId: m.id, obraId: m.obra_id, depois: { estorno_id: movimento.id, justificativa: d.justificativa } });
    return resposta(movimento, { saldos });
  });
}

async function decidir(req, movimentoId, d, aprovar, checarAcesso) {
  return transacao(async (trx) => {
    const m = await carregarParaDecisao(trx, movimentoId);
    checarAcesso(m.obra_id);
    if (m.status !== 'PENDENTE') throw erro.conflito('NAO_PENDENTE', 'Este lançamento não está aguardando aprovação.');
    if (m.criado_por_id === req.usuario.id) throw erro.proibido('Quem lançou a correção não pode aprová-la nem rejeitá-la.');
    let saldos = null;
    if (aprovar) saldos = await validarEfeito(trx, m.obra_id, m, 1, 'A correção');
    const mudanca = { status: aprovar ? 'EFETIVADO' : 'REJEITADO', decidido_por_id: req.usuario.id, decidido_em: tempo.agora(), decisao_obs: d.observacao || null };
    await trx('movimentos').where({ id: m.id }).update(mudanca);
    await auditoria.registrar(trx, req, { acao: aprovar ? 'APROVAR' : 'REJEITAR', entidade: 'MOVIMENTO', entidadeId: m.id, obraId: m.obra_id, antes: { status: m.status }, depois: mudanca });
    return resposta(await trx('movimentos').where({ id: m.id }).first(), { saldos });
  });
}

module.exports = {
  saldoInicial, entrada, transferencia, abastecimento, correcao, estorno,
  aprovar: (req, id, d, c) => decidir(req, id, d, true, c),
  rejeitar: (req, id, d, c) => decidir(req, id, d, false, c),
};
