/**
 * Teste das garantias do banco (fase 1). Roda no banco de TESTE:
 * apaga tudo, aplica as migrations, roda o seed e tenta burlar cada regra.
 * Uso: npm run db:test
 */
process.env.NODE_ENV = 'test';
const config = require('../knexfile').test;
const knex = require('knex')(config);

let ok = 0;
let falhas = 0;
const passou = (nome) => { ok++; console.log(`  OK    ${nome}`); };
const falhou = (nome, det) => { falhas++; console.log(`  FALHA ${nome}${det ? ' -> ' + det : ''}`); };

async function deveFuncionar(nome, fn) {
  try { const r = await fn(); passou(nome); return r; } catch (e) { falhou(nome, e.sqlMessage || e.message); return null; }
}
async function deveRecusar(nome, fn, trecho) {
  try { await fn(); falhou(nome, 'foi aceito, mas deveria ser recusado'); }
  catch (e) {
    const msg = e.sqlMessage || e.message;
    if (trecho && !msg.includes(trecho)) falhou(nome, `recusado por outro motivo: ${msg}`);
    else passou(`${nome}  [${msg.slice(0, 70)}]`);
  }
}
function igual(nome, obtido, esperado) {
  const a = obtido === null || obtido === undefined ? null : Number(obtido);
  const iguais = esperado === null ? a === null : Math.abs(a - esperado) < 0.005;
  iguais ? passou(`${nome} = ${esperado}`) : falhou(nome, `obtido ${obtido}, esperado ${esperado}`);
}

(async () => {
  console.log('Preparando banco de teste (apaga tudo, migrations, desfaz tudo, migrations + seed)...');
  // Apaga o que sobrou de execuções anteriores (desfazer migrations com dados dentro nem sempre é possível)
  await knex.transaction(async (con) => { // mesma conexão: FOREIGN_KEY_CHECKS vale só para ela
    const [objs] = await con.raw("SELECT table_name AS nome, table_type AS tipo FROM information_schema.tables WHERE table_schema = DATABASE()");
    await con.raw('SET FOREIGN_KEY_CHECKS = 0');
    for (const t of objs) await con.raw(`DROP ${t.tipo === 'VIEW' ? 'VIEW' : 'TABLE'} IF EXISTS ??`, [t.nome]);
    await con.raw('SET FOREIGN_KEY_CHECKS = 1');
  });
  // Confere que todas as migrations sobem e descem no banco vazio
  await knex.migrate.latest();
  await knex.migrate.rollback(undefined, true);
  await knex.migrate.latest();
  await knex.seed.run();

  const obra = await knex('obras').where({ codigo: 'OBRA-01' }).first();
  const tq = await knex('reservatorios').where({ codigo: 'TQ-01' }).first();
  const cb = await knex('reservatorios').where({ codigo: 'CL-03' }).first();
  const esc = await knex('equipamentos').where({ codigo: 'ESC-01' }).first();
  const cam = await knex('equipamentos').where({ codigo: 'CB-01' }).first();
  const forn = await knex('fornecedores').first();
  const user = await knex('usuarios').where({ login: 'almox' }).first();
  const motivo = await knex('motivos_correcao').first();
  const base = { obra_id: obra.id, criado_por_id: user.id };
  const mov = (o) => knex('movimentos').insert({ ...base, ...o });
  const med = (o) => knex('medicoes').insert({ ...base, situacao: 'OK', ...o });

  console.log('\n1. Saldo inicial (medição de régua, uma vez só)');
  const [mTq] = await med({ reservatorio_id: tq.id, tipo: 'INICIAL', data_hora: '2026-12-01 07:00:00', volume_medido_l: 20000, situacao: 'INICIAL' });
  const [mCb] = await med({ reservatorio_id: cb.id, tipo: 'INICIAL', data_hora: '2026-12-01 07:00:00', volume_medido_l: 1000, situacao: 'INICIAL' });
  await deveFuncionar('saldo inicial do tanque', () => mov({ tipo: 'SALDO_INICIAL', data_hora: '2026-12-01 07:00:00', reservatorio_destino_id: tq.id, litros: 20000, medicao_id: mTq }));
  await deveFuncionar('saldo inicial do comboio', () => mov({ tipo: 'SALDO_INICIAL', data_hora: '2026-12-01 07:00:00', reservatorio_destino_id: cb.id, litros: 1000, medicao_id: mCb }));
  await deveRecusar('segundo saldo inicial do tanque', () => mov({ tipo: 'SALDO_INICIAL', data_hora: '2026-12-02 07:00:00', reservatorio_destino_id: tq.id, litros: 500 }), 'Duplicate');
  await deveRecusar('segunda medição INICIAL do tanque', () => med({ reservatorio_id: tq.id, tipo: 'INICIAL', data_hora: '2026-12-02 07:00:00', volume_medido_l: 1, situacao: 'INICIAL' }), 'Duplicate');

  console.log('\n2. Entrada de fornecedor');
  const [entrada] = await deveFuncionar('entrada de 5.000 L no tanque', () => mov({ tipo: 'ENTRADA', data_hora: '2026-12-01 08:00:00', reservatorio_destino_id: tq.id, litros: 5000, fornecedor_id: forn.id })) || [];
  await deveRecusar('entrada direto no comboio', () => mov({ tipo: 'ENTRADA', data_hora: '2026-12-01 08:10:00', reservatorio_destino_id: cb.id, litros: 100, fornecedor_id: forn.id }), 'so pode ir para tanque');
  await deveRecusar('entrada sem fornecedor', () => mov({ tipo: 'ENTRADA', data_hora: '2026-12-01 08:20:00', reservatorio_destino_id: tq.id, litros: 100 }), 'chk_movimento_forma');

  console.log('\n3. Transferência tanque -> comboio (uma linha só)');
  await deveFuncionar('transferência de 4.000 L', () => mov({ tipo: 'TRANSFERENCIA', data_hora: '2026-12-01 09:00:00', reservatorio_origem_id: tq.id, reservatorio_destino_id: cb.id, litros: 4000 }));
  await deveRecusar('transferência comboio -> tanque', () => mov({ tipo: 'TRANSFERENCIA', data_hora: '2026-12-01 09:10:00', reservatorio_origem_id: cb.id, reservatorio_destino_id: tq.id, litros: 10 }), 'tanque para comboio');
  await deveRecusar('transferência para o mesmo reservatório', () => mov({ tipo: 'TRANSFERENCIA', data_hora: '2026-12-01 09:20:00', reservatorio_origem_id: tq.id, reservatorio_destino_id: tq.id, litros: 10 }), 'tanque para comboio');

  console.log('\n4. Abastecimentos e formato dos lançamentos');
  await deveFuncionar('abastecimento ESC-01 (1.000 h, 200 L, comboio)', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-01 10:00:00', reservatorio_origem_id: cb.id, litros: 200, equipamento_id: esc.id, leitura_medidor: 1000 }));
  const [ab2] = await deveFuncionar('abastecimento ESC-01 (1.010 h, 180 L, comboio)', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-02 10:00:00', reservatorio_origem_id: cb.id, litros: 180, equipamento_id: esc.id, leitura_medidor: 1010 })) || [];
  await deveFuncionar('abastecimento CB-01 (50.000 km, 100 L, tanque)', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-02 11:00:00', reservatorio_origem_id: tq.id, litros: 100, equipamento_id: cam.id, leitura_medidor: 50000 }));
  await deveFuncionar('abastecimento CB-01 (50.330 km, 100 L, tanque)', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-03 11:00:00', reservatorio_origem_id: tq.id, litros: 100, equipamento_id: cam.id, leitura_medidor: 50330 }));
  await deveRecusar('litros = 0', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-03 12:00:00', reservatorio_origem_id: tq.id, litros: 0, equipamento_id: cam.id }), 'chk_movimento_litros');
  await deveRecusar('abastecimento sem equipamento', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-03 12:00:00', reservatorio_origem_id: tq.id, litros: 10 }), 'chk_movimento_forma');
  await deveRecusar('abastecimento com status PENDENTE', () => mov({ tipo: 'ABASTECIMENTO', status: 'PENDENTE', data_hora: '2026-12-03 12:00:00', reservatorio_origem_id: tq.id, litros: 10, equipamento_id: cam.id }), 'chk_movimento_pendente');

  console.log('\n5. Saldos e consumo calculados pelas views');
  const saldo = async (id) => (await knex('v_saldo_reservatorio').where({ reservatorio_id: id }).first());
  igual('saldo do tanque (20.000 + 5.000 − 4.000 − 100 − 100)', (await saldo(tq.id)).saldo_l, 20800);
  igual('saldo do comboio (1.000 + 4.000 − 200 − 180)', (await saldo(cb.id)).saldo_l, 4620);
  igual('espaço livre do comboio (5.500 − 4.620)', (await saldo(cb.id)).espaco_livre_l, 880);
  const ultimoExtrato = await knex('v_extrato_reservatorio').where({ reservatorio_id: tq.id }).orderBy([{ column: 'data_hora', order: 'desc' }, { column: 'movimento_id', order: 'desc' }]).first();
  igual('extrato: saldo após o último movimento do tanque', ultimoExtrato.saldo_apos_l, 20800);
  const consEsc = await knex('v_consumo_abastecimentos').where({ equipamento_id: esc.id }).orderBy('data_hora');
  igual('ESC-01: 1º abastecimento sem consumo (base)', consEsc[0].consumo, null);
  igual('ESC-01: consumo 180 L / 10 h (L/h)', consEsc[1].consumo, 18);
  igual('ESC-01: desvio do padrão 18 L/h', consEsc[1].desvio, 0);
  const consCam = await knex('v_consumo_abastecimentos').where({ equipamento_id: cam.id }).orderBy('data_hora');
  igual('CB-01: consumo 330 km / 100 L (km/L)', consCam[1].consumo, 3.3);
  igual('CB-01: desvio do padrão 2,2 km/L (+50%)', consCam[1].desvio, 0.5);

  console.log('\n6. Correções (motivo obrigatório, aprovação)');
  await deveRecusar('correção sem motivo', () => mov({ tipo: 'CORRECAO', data_hora: '2026-12-03 13:00:00', reservatorio_origem_id: tq.id, litros: 50 }), 'chk_movimento_forma');
  await deveRecusar('correção com origem e destino ao mesmo tempo', () => mov({ tipo: 'CORRECAO', data_hora: '2026-12-03 13:00:00', reservatorio_origem_id: tq.id, reservatorio_destino_id: cb.id, litros: 50, motivo_correcao_id: motivo.id }), 'chk_movimento_forma');
  const [corr] = await deveFuncionar('correção −80 L no tanque, PENDENTE', () => mov({ tipo: 'CORRECAO', status: 'PENDENTE', data_hora: '2026-12-03 13:00:00', reservatorio_origem_id: tq.id, litros: 80, motivo_correcao_id: motivo.id })) || [];
  igual('pendente não mexe no saldo do tanque', (await saldo(tq.id)).saldo_l, 20800);
  await deveFuncionar('gestor aprova a correção', () => knex('movimentos').where({ id: corr }).update({ status: 'EFETIVADO', decidido_por_id: user.id, decidido_em: knex.fn.now() }));
  igual('saldo do tanque após aprovação', (await saldo(tq.id)).saldo_l, 20720);
  await deveRecusar('voltar a correção de EFETIVADO para REJEITADO', () => knex('movimentos').where({ id: corr }).update({ status: 'REJEITADO' }), 'Transicao de status');

  console.log('\n7. Imutabilidade (nada se apaga nem se altera)');
  await deveRecusar('alterar os litros de um lançamento', () => knex('movimentos').where({ id: entrada }).update({ litros: 9999 }), 'nao pode ser alterado');
  await deveRecusar('alterar a data de um lançamento', () => knex('movimentos').where({ id: entrada }).update({ data_hora: '2026-11-01 08:00:00' }), 'nao pode ser alterado');
  await deveRecusar('apagar um lançamento', () => knex('movimentos').where({ id: entrada }).del(), 'nao podem ser apagados');
  await deveFuncionar('alterar só a observação', () => knex('movimentos').where({ id: entrada }).update({ observacao: 'conferido' }));

  console.log('\n8. Estorno');
  await deveFuncionar('estornar o 2º abastecimento da ESC-01 (devolve 180 L ao comboio)', () => mov({ tipo: 'ESTORNO', data_hora: '2026-12-03 14:00:00', reservatorio_destino_id: cb.id, litros: 180, movimento_original_id: ab2, justificativa: 'lançado em duplicidade' }));
  igual('saldo do comboio após o estorno', (await saldo(cb.id)).saldo_l, 4800);
  await deveRecusar('estornar o mesmo lançamento duas vezes', () => mov({ tipo: 'ESTORNO', data_hora: '2026-12-03 14:10:00', reservatorio_destino_id: cb.id, litros: 180, movimento_original_id: ab2 }), 'Duplicate');
  igual('abastecimento estornado sai do cálculo de consumo (restam 1 da ESC-01)', (await knex('v_consumo_abastecimentos').where({ equipamento_id: esc.id })).length, 1);

  console.log('\n9. Dia fechado');
  await deveFuncionar('gestor fecha o dia 03/12 do tanque', () => knex('fechamentos_diarios').insert({ obra_id: obra.id, reservatorio_id: tq.id, data: '2026-12-03', saldo_inicial_l: 0, entradas_l: 0, saidas_l: 0, correcoes_l: 0, saldo_final_l: 0, situacao: 'OK', fechado_por_id: user.id, fechado_em: '2026-12-03 23:00:00' }));
  await deveRecusar('lançar no tanque em 03/12 (dia fechado)', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-03 18:00:00', reservatorio_origem_id: tq.id, litros: 10, equipamento_id: cam.id, leitura_medidor: 50400 }), 'Dia fechado');
  await deveFuncionar('lançar no tanque em 04/12 (dia aberto)', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-04 08:00:00', reservatorio_origem_id: tq.id, litros: 10, equipamento_id: cam.id, leitura_medidor: 50400 }));
  await deveFuncionar('reabrir o dia 03/12', () => knex('fechamentos_diarios').where({ reservatorio_id: tq.id, data: '2026-12-03' }).update({ status: 'REABERTO', reaberto_por_id: user.id, reaberto_em: knex.fn.now(), motivo_reabertura: 'teste' }));
  await deveFuncionar('lançar em 03/12 depois de reaberto', () => mov({ tipo: 'ABASTECIMENTO', data_hora: '2026-12-03 18:00:00', reservatorio_origem_id: tq.id, litros: 10, equipamento_id: cam.id, leitura_medidor: 50380 }));

  console.log('\n10. Medições e auditoria');
  const [mRot] = await deveFuncionar('medição de rotina do comboio', () => med({ reservatorio_id: cb.id, data_hora: '2026-12-03 18:00:00', volume_medido_l: 4780, saldo_calculado_l: 4800, tolerancia_l: 100 })) || [];
  igual('diferença da medição calculada pelo banco (4.780 − 4.800)', (await knex('medicoes').where({ id: mRot }).first()).diferenca_l, -20);
  await deveRecusar('alterar o volume medido', () => knex('medicoes').where({ id: mRot }).update({ volume_medido_l: 4800 }), 'nao pode ser alterada');
  await deveRecusar('apagar medição', () => knex('medicoes').where({ id: mRot }).del(), 'nao podem ser apagadas');
  await deveRecusar('duas medições do comboio no mesmo instante', () => med({ reservatorio_id: cb.id, data_hora: '2026-12-03 18:00:00', volume_medido_l: 1 }), 'Duplicate');
  const [aud] = await deveFuncionar('registrar auditoria', () => knex('auditoria').insert({ usuario_id: user.id, obra_id: obra.id, acao: 'CRIAR', entidade: 'MOVIMENTO', entidade_id: String(entrada), dados_depois: JSON.stringify({ litros: 5000 }) })) || [];
  await deveRecusar('alterar auditoria', () => knex('auditoria').where({ id: aud }).update({ acao: 'X' }), 'somente leitura');
  await deveRecusar('apagar auditoria', () => knex('auditoria').where({ id: aud }).del(), 'somente leitura');

  console.log('\n11. Recebimento (NF x régua) e isolamento entre obras');
  const [nf] = await knex('notas_fiscais').insert({ obra_id: obra.id, fornecedor_id: forn.id, numero: '123', data_emissao: '2026-12-01', litros_nf: 5000, valor_total: 31000, criado_por_id: user.id });
  igual('preço unitário da NF calculado pelo banco (31.000 / 5.000)', (await knex('notas_fiscais').where({ id: nf }).first()).preco_unitario, 6.2);
  const [ma] = await med({ reservatorio_id: tq.id, tipo: 'RECEBIMENTO_ANTES', data_hora: '2026-12-01 07:55:00', volume_medido_l: 20000 });
  const [md] = await med({ reservatorio_id: tq.id, tipo: 'RECEBIMENTO_DEPOIS', data_hora: '2026-12-01 08:05:00', volume_medido_l: 24950 });
  await knex('recebimentos').insert({ movimento_id: entrada, nota_fiscal_id: nf, medicao_antes_id: ma, medicao_depois_id: md });
  igual('recebimento: régua mostra 50 L a menos que a NF', (await knex('v_recebimentos').first()).diferenca_l, -50);
  const [obra2] = await knex('obras').insert({ codigo: 'OBRA-02', nome: 'Outra obra' });
  const [tq2] = await knex('reservatorios').insert({ obra_id: obra2, tipo: 'TANQUE', codigo: 'TQ-01', capacidade_l: 10000 });
  await deveRecusar('lançar na obra 1 usando tanque da obra 2', () => mov({ tipo: 'ENTRADA', data_hora: '2026-12-05 08:00:00', reservatorio_destino_id: tq2, litros: 100, fornecedor_id: forn.id }), 'outra obra');
  await deveRecusar('reservatório com capacidade zero', () => knex('reservatorios').insert({ obra_id: obra2, tipo: 'COMBOIO', codigo: 'X', capacidade_l: 0 }), 'chk_reservatorio_capacidade');
  await deveRecusar('equipamento de terceiro sem informar o terceiro', () => knex('equipamentos').insert({ obra_id: obra2, codigo: 'LOC-01', descricao: 'Locado', medidor: 'HORIMETRO', consumo_padrao: 10, propriedade: 'TERCEIRO', qr_token: 'abc' }), 'chk_equipamento_terceiro');

  console.log(`\nResultado: ${ok} OK, ${falhas} falha(s).`);
  await knex.destroy();
  process.exit(falhas ? 1 : 0);
})().catch(async (e) => { console.error('ERRO INESPERADO:', e.sqlMessage || e.message); await knex.destroy(); process.exit(2); });
