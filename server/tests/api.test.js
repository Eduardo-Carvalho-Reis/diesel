/**
 * Testes da API (fase 2). Rodam no banco de TESTE, recriado do zero a cada execução.
 * Reproduzem o cenário da planilha e tentam burlar cada regra de negócio.
 * Uso: npm test
 */
process.env.NODE_ENV = 'test';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const db = require('../src/db');
const { criarApp } = require('../src/app');

const app = criarApp();
const tok = {};
const ids = {};

function api(metodo, rota, quem, corpo) {
  let r = request(app)[metodo](`/api/v1${rota}`);
  if (quem) r = r.set('Authorization', `Bearer ${tok[quem]}`);
  return corpo === undefined ? r : r.send(corpo);
}
const esperar = (res, status, codigo) => {
  assert.equal(res.status, status, `esperado ${status}, veio ${res.status}: ${JSON.stringify(res.body)}`);
  if (codigo) assert.equal(res.body.erro && res.body.erro.codigo, codigo, JSON.stringify(res.body));
  return res.body;
};
const saldos = async () => {
  const b = esperar(await api('get', '/obras/1/saldos', 'admin'), 200);
  return Object.fromEntries(b.map((s) => [s.codigo, Number(s.saldo_l)]));
};
const temAlerta = (body, codigo) => (body.alertas || []).some((a) => a.codigo === codigo);
// "Foto" mínima: só a assinatura JPEG importa para o servidor
const jpeg = (n = 0) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(64 + n)]);
const enviarFoto = (quem, buf, query) => request(app).post(`/api/v1/obras/1/anexos?${query}`)
  .set('Authorization', `Bearer ${tok[quem]}`).set('Content-Type', 'image/jpeg').send(buf);

before(async () => {
  require('node:fs').rmSync(require('../src/config').uploadDir, { recursive: true, force: true });
  // Apaga tudo do banco de teste (desfazer as migrations com dados dentro nem sempre é possível)
  await db.transaction(async (con) => { // mesma conexão: FOREIGN_KEY_CHECKS vale só para ela
    const [objs] = await con.raw("SELECT table_name AS nome, table_type AS tipo FROM information_schema.tables WHERE table_schema = DATABASE()");
    await con.raw('SET FOREIGN_KEY_CHECKS = 0');
    for (const t of objs) await con.raw(`DROP ${t.tipo === 'VIEW' ? 'VIEW' : 'TABLE'} IF EXISTS ??`, [t.nome]);
    await con.raw('SET FOREIGN_KEY_CHECKS = 1');
  });
  await db.migrate.latest();
  await db.seed.run();
  for (const [quem, senha] of [['admin', 'ADMIN'], ['almox', 'ALMOX'], ['operador', 'OPERADOR']]) {
    const b = esperar(await api('post', '/auth/login', null, { login: quem, senha: process.env[`SEED_SENHA_${senha}`] }), 200);
    tok[quem] = b.token_acesso;
    if (quem === 'almox') tok.refreshAlmox = b.refresh_token;
  }
  ids.tq = (await db('reservatorios').where({ codigo: 'TQ-01' }).first()).id;
  ids.cb = (await db('reservatorios').where({ codigo: 'CL-03' }).first()).id;
  ids.esc = (await db('equipamentos').where({ codigo: 'ESC-01' }).first()).id;
  ids.cam = (await db('equipamentos').where({ codigo: 'CB-01' }).first()).id;
  ids.forn = (await db('fornecedores').first()).id;
  ids.motivoSimples = (await db('motivos_correcao').where({ exige_medicao: false }).first()).id;
  ids.motivoMedicao = (await db('motivos_correcao').where({ exige_medicao: true }).first()).id;
});
after(() => db.destroy());

// ------------------------------------------------------------------------------------------
test('1. autenticação e sessões', async () => {
  esperar(await api('post', '/auth/login', null, { login: 'almox', senha: 'errada' }), 401, 'NAO_AUTENTICADO');
  esperar(await api('get', '/obras/1/saldos'), 401, 'NAO_AUTENTICADO');
  esperar(await request(app).get('/api/v1/obras').set('Authorization', 'Bearer abc'), 401);
  const me = esperar(await api('get', '/auth/me', 'almox'), 200);
  assert.equal(me.obras[0].perfil, 'ALMOXARIFE');
  // Rotação do refresh token: o antigo deixa de valer
  const novo = esperar(await api('post', '/auth/refresh', null, { refresh_token: tok.refreshAlmox }), 200);
  esperar(await api('post', '/auth/refresh', null, { refresh_token: tok.refreshAlmox }), 401);
  esperar(await api('post', '/auth/logout', null, { refresh_token: novo.refresh_token }), 204);
  esperar(await api('post', '/auth/refresh', null, { refresh_token: novo.refresh_token }), 401);
});

test('2. saldo inicial: medição de régua, uma única vez, só o gestor', async () => {
  const corpo = { reservatorio_id: ids.tq, data_hora: '2026-12-01 07:00', volume_medido_l: 20000, regua_cm: 120 };
  esperar(await api('post', '/obras/1/saldo-inicial', 'almox', corpo), 403, 'PROIBIDO');
  esperar(await api('post', '/obras/1/saldo-inicial', 'admin', corpo), 201);
  esperar(await api('post', '/obras/1/saldo-inicial', 'admin', corpo), 409, 'SALDO_INICIAL_EXISTENTE');
  esperar(await api('post', '/obras/1/saldo-inicial', 'admin', { reservatorio_id: ids.cb, data_hora: '2026-12-01 07:00', volume_medido_l: 6000 }), 422, 'ACIMA_DA_CAPACIDADE');
  esperar(await api('post', '/obras/1/saldo-inicial', 'admin', { reservatorio_id: ids.cb, data_hora: '2026-12-01 07:00', volume_medido_l: 1000 }), 201);
  assert.deepEqual(await saldos(), { 'TQ-01': 20000, 'CL-03': 1000 });
});

test('3. entrada de fornecedor com NF e conferência de régua', async () => {
  const base = { reservatorio_id: ids.tq, fornecedor_id: ids.forn, litros: 5000 };
  esperar(await api('post', '/obras/1/movimentos/entrada', 'operador', { ...base, data_hora: '2026-12-01 08:00' }), 403);
  esperar(await api('post', '/obras/1/movimentos/entrada', 'almox', { ...base, data_hora: '2026-11-30 08:00' }), 422, 'ANTES_DO_SALDO_INICIAL');
  esperar(await api('post', '/obras/1/movimentos/entrada', 'almox', { ...base, reservatorio_id: ids.cb, data_hora: '2026-12-01 08:00' }), 422, 'TIPO_DE_RESERVATORIO');
  esperar(await api('post', '/obras/1/movimentos/entrada', 'almox', { ...base, litros: -5, data_hora: '2026-12-01 08:00' }), 400, 'VALIDACAO');
  const nfBase = { ...base, data_hora: '2026-12-01 08:00', nota_fiscal: { numero: '123', data_emissao: '2026-12-01', litros_nf: 5000, valor_total: 31000 } };
  esperar(await api('post', '/obras/1/movimentos/entrada', 'almox', nfBase), 422, 'FOTO_OBRIGATORIA');
  const fotoNf = esperar(await enviarFoto('almox', jpeg(), 'categoria=NOTA_FISCAL'), 201).anexo;
  const b = esperar(await api('post', '/obras/1/movimentos/entrada', 'almox', {
    ...base, data_hora: '2026-12-01 08:00', anexos: [fotoNf.id],
    nota_fiscal: { numero: '123', data_emissao: '2026-12-01', litros_nf: 5000, valor_total: 31000 },
    regua_antes: { data_hora: '2026-12-01 07:55', volume_medido_l: 20000 },
    regua_depois: { data_hora: '2026-12-01 08:05', volume_medido_l: 24950 },
  }), 201);
  assert.equal(b.recebimento.diferenca_l, -50);
  assert.ok(!temAlerta(b, 'RECEBIMENTO_DIVERGENTE'), 'dentro da tolerância de 100 L');
  assert.equal(b.anexos.length, 1);
  assert.equal(b.anexos[0].entidade, 'MOVIMENTO');
  assert.equal(Number(b.nota_fiscal.preco_unitario), 6.2);
  // Entrada maior que o espaço livre do tanque (30.000 − 25.000 = 5.000)
  const e = esperar(await api('post', '/obras/1/movimentos/entrada', 'almox', { ...base, litros: 6000, data_hora: '2026-12-01 08:30' }), 422, 'CAPACIDADE_EXCEDIDA');
  assert.match(e.erro.mensagem, /espaço livre/);
});

test('4. transferência tanque -> comboio: uma linha, saída e entrada automáticas', async () => {
  esperar(await api('post', '/obras/1/movimentos/transferencia', 'operador', { origem_id: ids.cb, destino_id: ids.tq, data_hora: '2026-12-01 09:00', litros: 10 }), 422, 'TIPO_DE_RESERVATORIO');
  esperar(await api('post', '/obras/1/movimentos/transferencia', 'operador', { origem_id: ids.tq, destino_id: ids.cb, data_hora: '2026-12-01 09:00', litros: 4000 }), 201);
  assert.deepEqual(await saldos(), { 'TQ-01': 21000, 'CL-03': 5000 });
});

test('5. abastecimentos e consumo médio (L/h e km/L)', async () => {
  const ab = (o) => api('post', '/obras/1/movimentos/abastecimento', 'operador', o);
  const b1 = esperar(await ab({ origem_id: ids.cb, equipamento_id: ids.esc, data_hora: '2026-12-01 10:00', litros: 200, leitura_medidor: 1000 }), 201);
  assert.equal(b1.consumo, null, 'primeiro abastecimento só serve de base');
  const b2 = esperar(await ab({ origem_id: ids.cb, equipamento_id: ids.esc, data_hora: '2026-12-02 10:00', litros: 180, leitura_medidor: 1010 }), 201);
  assert.deepEqual([b2.consumo.consumo, b2.consumo.unidade, b2.consumo.desvio], [18, 'L/h', 0]);
  assert.ok(!temAlerta(b2, 'CONSUMO_FORA_DO_PADRAO'));
  ids.abEsc2 = b2.movimento.id;
  esperar(await ab({ origem_id: ids.tq, equipamento_id: ids.cam, data_hora: '2026-12-02 11:00', litros: 100, leitura_medidor: 50000 }), 201);
  const b4 = esperar(await ab({ origem_id: ids.tq, equipamento_id: ids.cam, data_hora: '2026-12-03 11:00', litros: 100, leitura_medidor: 50330 }), 201);
  assert.deepEqual([b4.consumo.consumo, b4.consumo.unidade, b4.consumo.desvio], [3.3, 'km/L', 0.5]);
  assert.ok(temAlerta(b4, 'CONSUMO_FORA_DO_PADRAO'));
  assert.deepEqual(await saldos(), { 'TQ-01': 20800, 'CL-03': 4620 });
});

test('6. bloqueios: capacidade, saldo, data futura, leitura e linha do tempo', async () => {
  const t = esperar(await api('post', '/obras/1/movimentos/transferencia', 'almox', { origem_id: ids.tq, destino_id: ids.cb, data_hora: '2026-12-03 12:00', litros: 1500 }), 422, 'CAPACIDADE_EXCEDIDA');
  assert.match(t.erro.mensagem, /espaço livre do CL-03 \(880 L/);
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', { origem_id: ids.cb, equipamento_id: ids.cam, data_hora: '2026-12-03 12:00', litros: 5000, leitura_medidor: 50400 }), 422, 'SALDO_INSUFICIENTE');
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', { origem_id: ids.cb, equipamento_id: ids.cam, data_hora: `${amanha} 08:00`, litros: 10, leitura_medidor: 60000 }), 422, 'DATA_FUTURA');
  const ab = { origem_id: ids.cb, equipamento_id: ids.esc, data_hora: '2026-12-03 14:00', litros: 10, leitura_medidor: 1005 };
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', ab), 422, 'LEITURA_INVALIDA');
  const ok = esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', { ...ab, justificativa: 'Horímetro trocado em 03/12' }), 201);
  assert.ok(temAlerta(ok, 'LEITURA_ACEITA_COM_JUSTIFICATIVA'));
  ids.abJustificado = ok.movimento.id;
  // Lançamento com hora antiga: cabe no saldo daquele instante (4.800 L), mas deixaria negativo depois
  const p = esperar(await api('post', '/obras/1/movimentos/abastecimento', 'almox', { origem_id: ids.cb, equipamento_id: ids.esc, data_hora: '2026-12-01 10:30', litros: 4700, leitura_medidor: 1000.4 }), 422, 'SALDO_NEGATIVO_POSTERIOR');
  assert.match(p.erro.mensagem, /02\/12\/2026 10:00/);
  assert.deepEqual(await saldos(), { 'TQ-01': 20800, 'CL-03': 4610 });
});

test('7. lançamentos simultâneos não furam o saldo (trava do reservatório)', async () => {
  // Espaço livre no comboio: 5.500 − 4.610 = 890 L. Duas transferências de 500 L ao mesmo tempo: só uma cabe.
  const r = await Promise.all([
    api('post', '/obras/1/movimentos/transferencia', 'almox', { origem_id: ids.tq, destino_id: ids.cb, data_hora: '2026-12-04 08:00', litros: 500 }),
    api('post', '/obras/1/movimentos/transferencia', 'operador', { origem_id: ids.tq, destino_id: ids.cb, data_hora: '2026-12-04 08:01', litros: 500 }),
  ]);
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 422], JSON.stringify(r.map((x) => x.body)));
  assert.deepEqual(await saldos(), { 'TQ-01': 20300, 'CL-03': 5110 });
});

test('8. correções: motivo, limite e aprovação por outra pessoa', async () => {
  const c = (quem, o) => api('post', '/obras/1/movimentos/correcao', quem, { reservatorio_id: ids.tq, data_hora: '2026-12-04 09:00', motivo_correcao_id: ids.motivoSimples, justificativa: 'Teste de correção', ...o });
  esperar(await api('post', '/obras/1/movimentos/correcao', 'almox', { reservatorio_id: ids.tq, data_hora: '2026-12-04 09:00', litros_ajuste: -10, motivo_correcao_id: ids.motivoSimples }), 400, 'VALIDACAO');
  esperar(await c('almox', { litros_ajuste: -10, motivo_correcao_id: ids.motivoMedicao }), 422, 'MEDICAO_OBRIGATORIA');
  const pequena = esperar(await c('almox', { litros_ajuste: -30 }), 201);
  assert.equal(pequena.movimento.status, 'EFETIVADO');
  const grande = esperar(await c('almox', { litros_ajuste: -80 }), 201);
  assert.equal(grande.movimento.status, 'PENDENTE');
  assert.ok(temAlerta(grande, 'AGUARDANDO_APROVACAO'));
  assert.equal((await saldos())['TQ-01'], 20270, 'pendente não altera o saldo');
  esperar(await api('post', `/movimentos/${grande.movimento.id}/aprovar`, 'almox', {}), 403);
  esperar(await api('post', `/movimentos/${grande.movimento.id}/aprovar`, 'admin', {}), 200);
  assert.equal((await saldos())['TQ-01'], 20190);
  esperar(await api('post', `/movimentos/${grande.movimento.id}/aprovar`, 'admin', {}), 409, 'NAO_PENDENTE');
  const rej = esperar(await c('almox', { litros_ajuste: 70 }), 201);
  esperar(await api('post', `/movimentos/${rej.movimento.id}/rejeitar`, 'admin', {}), 400, 'VALIDACAO');
  const r2 = esperar(await api('post', `/movimentos/${rej.movimento.id}/rejeitar`, 'admin', { observacao: 'Sem medição que comprove' }), 200);
  assert.equal(r2.movimento.status, 'REJEITADO');
  assert.equal((await saldos())['TQ-01'], 20190);
  const lista = esperar(await api('get', '/obras/1/aprovacoes', 'admin'), 200);
  assert.equal(lista.length, 0);
});

test('9. estorno: anula exatamente o efeito, uma vez só', async () => {
  esperar(await api('post', `/movimentos/${ids.abJustificado}/estorno`, 'operador', { justificativa: 'Lançado errado' }), 403);
  const e = esperar(await api('post', `/movimentos/${ids.abJustificado}/estorno`, 'almox', { justificativa: 'Lançado errado' }), 201);
  assert.equal(e.movimento.tipo, 'ESTORNO');
  assert.equal((await saldos())['CL-03'], 5120);
  esperar(await api('post', `/movimentos/${ids.abJustificado}/estorno`, 'almox', { justificativa: 'De novo' }), 409, 'JA_ESTORNADO');
  // Um abastecimento grande esvazia o comboio (5.120 -> 620 L). Estornar agora a transferência de 4.000 L
  // de 01/12 deixaria o comboio negativo em 04/12: tem de ser recusado.
  const grande = esperar(await api('post', '/obras/1/movimentos/abastecimento', 'almox', { origem_id: ids.cb, equipamento_id: ids.esc, data_hora: '2026-12-04 10:00', litros: 4500, leitura_medidor: 1040 }), 201);
  const transf = await db('movimentos').where({ tipo: 'TRANSFERENCIA' }).orderBy('id').first();
  const neg = esperar(await api('post', `/movimentos/${transf.id}/estorno`, 'almox', { justificativa: 'Teste' }), 422, 'SALDO_NEGATIVO_POSTERIOR');
  assert.match(neg.erro.mensagem, /04\/12\/2026 10:00/);
  esperar(await api('post', `/movimentos/${grande.movimento.id}/estorno`, 'almox', { justificativa: 'Litros digitados errado' }), 201);
  assert.equal((await saldos())['CL-03'], 5120);
  const ini = await db('movimentos').where({ tipo: 'SALDO_INICIAL' }).first();
  esperar(await api('post', `/movimentos/${ini.id}/estorno`, 'almox', { justificativa: 'Teste' }), 403);
  // Nem o administrador desfaz depois que o reservatório já tem lançamentos
  esperar(await api('post', `/movimentos/${ini.id}/estorno`, 'admin', { justificativa: 'Teste de desfazer' }), 422, 'SALDO_INICIAL_EM_USO');
  const det = esperar(await api('get', `/movimentos/${ids.abJustificado}`, 'almox'), 200);
  assert.equal(det.estorno.id, e.movimento.id);
  assert.ok(det.historico.length >= 1);
});

test('10. medições: medido x calculado com tolerância máx(100 L; 1%)', async () => {
  const m1 = esperar(await api('post', '/obras/1/medicoes', 'operador', { reservatorio_id: ids.cb, data_hora: '2026-12-04 18:00', volume_medido_l: 4980, regua_cm: 70 }), 201);
  assert.equal(m1.medicao.situacao, 'ALERTA');
  assert.equal(Number(m1.medicao.saldo_calculado_l), 5120);
  assert.equal(Number(m1.medicao.diferenca_l), -140);
  assert.ok(temAlerta(m1, 'DIFERENCA_DE_MEDICAO'));
  const m2 = esperar(await api('post', '/obras/1/medicoes', 'almox', { reservatorio_id: ids.tq, data_hora: '2026-12-04 18:00', volume_medido_l: 20100 }), 201);
  assert.equal(m2.medicao.situacao, 'OK', 'diferença de 90 L está dentro de máx(100; 201,9)');
  esperar(await api('post', '/obras/1/medicoes', 'almox', { reservatorio_id: ids.cb, data_hora: '2026-12-04 19:00', volume_medido_l: 6000 }), 422, 'ACIMA_DA_CAPACIDADE');
});

test('11. fechamento diário: cálculo, travamento e reabertura', async () => {
  const dias = esperar(await api('get', '/obras/1/fechamentos?de=2026-12-01&ate=2026-12-04', 'almox'), 200);
  const tq1 = dias.find((d) => d.reservatorio === 'TQ-01' && d.data === '2026-12-01');
  assert.deepEqual([tq1.saldo_inicial_l, tq1.entradas_l, tq1.saidas_l, tq1.saldo_final_l, tq1.medido_l, tq1.diferenca_medicao_l, tq1.situacao],
    [20000, 5000, 4000, 21000, 24950, -50, 'OK']);
  const cb1 = dias.find((d) => d.reservatorio === 'CL-03' && d.data === '2026-12-01');
  assert.deepEqual([cb1.saldo_inicial_l, cb1.entradas_l, cb1.saidas_l, cb1.saldo_final_l, cb1.situacao], [1000, 4000, 200, 4800, 'SEM_MEDICAO']);
  const tq4 = dias.find((d) => d.reservatorio === 'TQ-01' && d.data === '2026-12-04');
  assert.deepEqual([tq4.saldo_inicial_l, tq4.saidas_l, tq4.correcoes_l, tq4.saldo_final_l], [20300 + 500, 500, -110, 20190]);

  // Gestor 2 (criado pelo admin) para decidir a correção lançada pelo próprio admin
  const g2 = esperar(await api('post', '/usuarios', 'admin', { nome: 'Gestor Dois', login: 'gestor2', senha: crypto.randomBytes(12).toString('hex') + 'Aa1' }), 201);
  esperar(await api('put', `/usuarios/${g2.id}/obras`, 'admin', [{ obra_id: 1, perfil: 'GESTOR' }]), 200);
  const senhaG2 = crypto.randomBytes(12).toString('hex');
  esperar(await api('patch', `/usuarios/${g2.id}`, 'admin', { senha: senhaG2 }), 200);
  tok.gestor2 = esperar(await api('post', '/auth/login', null, { login: 'gestor2', senha: senhaG2 }), 200).token_acesso;

  const pend = esperar(await api('post', '/obras/1/movimentos/correcao', 'admin', { reservatorio_id: ids.tq, data_hora: '2026-12-04 20:00', litros_ajuste: -60, motivo_correcao_id: ids.motivoSimples, justificativa: 'Correção do admin' }), 201);
  esperar(await api('post', `/movimentos/${pend.movimento.id}/aprovar`, 'admin', {}), 403);
  esperar(await api('post', '/obras/1/fechamentos/2026-12-04/fechar', 'almox'), 403);
  esperar(await api('post', '/obras/1/fechamentos/2026-12-04/fechar', 'admin'), 409, 'CORRECOES_PENDENTES');
  esperar(await api('post', `/movimentos/${pend.movimento.id}/rejeitar`, 'gestor2', { observacao: 'Refazer com medição' }), 200);
  const f = esperar(await api('post', '/obras/1/fechamentos/2026-12-04/fechar', 'admin'), 200);
  assert.equal(f.length, 2);
  esperar(await api('post', '/obras/1/fechamentos/2026-12-04/fechar', 'admin'), 409, 'DIA_JA_FECHADO');
  const ab = { origem_id: ids.tq, equipamento_id: ids.cam, data_hora: '2026-12-04 21:00', litros: 10, leitura_medidor: 50500 };
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'almox', ab), 409, 'DIA_FECHADO');
  const fechados = esperar(await api('get', '/obras/1/fechamentos?de=2026-12-04&ate=2026-12-04', 'almox'), 200);
  assert.ok(fechados.every((d) => d.status === 'FECHADO'));
  esperar(await api('post', '/obras/1/fechamentos/2026-12-04/reabrir', 'gestor2', { motivo: 'Lançamento esquecido' }), 403);
  esperar(await api('post', '/obras/1/fechamentos/2026-12-04/reabrir', 'admin', { motivo: 'Lançamento esquecido' }), 200);
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'almox', ab), 201);
});

test('12. celular offline: o mesmo client_uuid não grava duas vezes', async () => {
  const corpo = { origem_id: ids.cb, equipamento_id: ids.cam, data_hora: '2026-12-05 07:00', litros: 50, leitura_medidor: 50600, client_uuid: crypto.randomUUID(), origem_registro: 'APP' };
  const a = esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', corpo), 201);
  const b = esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', corpo), 201);
  assert.equal(b.repetido, true);
  assert.equal(a.movimento.id, b.movimento.id);
  assert.equal((await saldos())['CL-03'], 5070);
});

test('13. listagens, extrato e visão do operador', async () => {
  const l = esperar(await api('get', `/obras/1/movimentos?reservatorio_id=${ids.cb}&por_pagina=500`, 'almox'), 200);
  const ultimo = l.itens[0];
  assert.equal(ultimo.saldo_apos_l, 5070);
  const op = esperar(await api('get', '/obras/1/movimentos?por_pagina=500', 'operador'), 200);
  assert.ok(op.itens.length > 0 && op.itens.every((i) => i.criado_por === 'Operador Comboio Exemplo'));
  const ext = esperar(await api('get', `/obras/1/reservatorios/${ids.tq}/extrato`, 'almox'), 200);
  assert.equal(Number(ext.linhas.at(-1).saldo_apos_l), (await saldos())['TQ-01']);
});

test('14. cadastros, isolamento entre obras e auditoria', async () => {
  esperar(await api('post', '/obras/1/fornecedores', 'operador', { nome: 'Posto X' }), 403);
  const terc = esperar(await api('post', '/obras/1/terceiros', 'almox', { nome: 'Locadora Y' }), 201);
  esperar(await api('post', '/obras/1/equipamentos', 'almox', { codigo: 'LOC-01', descricao: 'Retro locada', medidor: 'HORIMETRO', consumo_padrao: 9, propriedade: 'TERCEIRO' }), 400);
  const eq = esperar(await api('post', '/obras/1/equipamentos', 'almox', { codigo: 'loc-01', descricao: 'Retro locada', medidor: 'HORIMETRO', consumo_padrao: 9, propriedade: 'TERCEIRO', terceiro_id: terc.id }), 201);
  assert.equal(eq.codigo, 'LOC-01');
  esperar(await api('get', `/equipamentos/qr/${eq.qr_token}`, 'operador'), 200);
  esperar(await api('post', '/obras/1/equipamentos', 'almox', { codigo: 'LOC-01', descricao: 'Repetido', medidor: 'HORIMETRO', consumo_padrao: 9 }), 409, 'DUPLICADO');
  esperar(await api('patch', `/reservatorios/${ids.cb}`, 'admin', { capacidade_l: 5000 }), 422, 'CAPACIDADE_MENOR_QUE_SALDO');
  esperar(await api('patch', `/reservatorios/${ids.cb}`, 'almox', { capacidade_l: 6000 }), 403);
  const obra2 = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-02', nome: 'Outra obra' }), 201);
  esperar(await api('post', '/obras', 'almox', { codigo: 'OBRA-03', nome: 'X' }), 403);
  esperar(await api('get', `/obras/${obra2.id}/saldos`, 'almox'), 403);
  esperar(await api('get', '/auditoria?obra_id=1', 'almox'), 403);
  const aud = esperar(await api('get', '/auditoria?obra_id=1', 'admin'), 200);
  assert.ok(aud.some((a) => a.acao === 'APROVAR') && aud.some((a) => a.acao === 'FECHAR_DIA') && aud.some((a) => a.acao === 'ESTORNAR'));
});

test('15. fotos: só imagem de verdade, vínculo único e acesso controlado', async () => {
  esperar(await request(app).post('/api/v1/obras/1/anexos?categoria=HORIMETRO').set('Authorization', `Bearer ${tok.operador}`)
    .set('Content-Type', 'image/jpeg').send(Buffer.from('<script>alert(1)</script> nao sou uma foto')), 422, 'TIPO_DE_ARQUIVO');
  esperar(await enviarFoto('operador', jpeg(), 'categoria=QUALQUER'), 400, 'VALIDACAO');
  const uuidFoto = crypto.randomUUID();
  const bytes = jpeg(10);
  const f1 = esperar(await enviarFoto('operador', bytes, `categoria=HORIMETRO&client_uuid=${uuidFoto}`), 201).anexo;
  const f1b = esperar(await enviarFoto('operador', bytes, `categoria=HORIMETRO&client_uuid=${uuidFoto}`), 200);
  assert.equal(f1b.repetido, true);
  assert.equal(f1b.anexo.id, f1.id);
  // Foto ainda solta: só quem enviou vê
  esperar(await api('get', `/anexos/${f1.id}`, 'almox'), 404);
  const baixada = await request(app).get(`/api/v1/anexos/${f1.id}`).set('Authorization', `Bearer ${tok.operador}`).buffer(true).parse((r, cb) => {
    const partes = []; r.on('data', (c) => partes.push(c)); r.on('end', () => cb(null, Buffer.concat(partes)));
  });
  assert.equal(baixada.status, 200);
  assert.equal(baixada.headers['content-type'], 'image/jpeg');
  assert.ok(Buffer.compare(baixada.body, bytes) === 0, 'arquivo devolvido é o mesmo enviado');

  // Obra passa a exigir foto no abastecimento
  esperar(await api('patch', '/obras/1', 'admin', { exige_foto_abastecimento: true }), 200);
  const corpo = { origem_id: ids.cb, equipamento_id: ids.cam, data_hora: '2026-12-05 09:00', litros: 20, leitura_medidor: 50650 };
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', corpo), 422, 'FOTO_OBRIGATORIA');
  const fAlmox = esperar(await enviarFoto('almox', jpeg(), 'categoria=HORIMETRO'), 201).anexo;
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', { ...corpo, anexos: [fAlmox.id] }), 422, 'ANEXO_INVALIDO');
  const ab = esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', { ...corpo, anexos: [f1.id] }), 201);
  assert.equal(ab.anexos[0].id, f1.id);
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'operador', { ...corpo, data_hora: '2026-12-05 09:30', leitura_medidor: 50660, anexos: [f1.id] }), 422, 'ANEXO_JA_VINCULADO');
  esperar(await api('patch', '/obras/1', 'admin', { exige_foto_abastecimento: false }), 200);

  // Depois de vinculada: gestor/almoxarife veem; detalhe lista a foto; não pode ser apagada
  esperar(await api('get', `/anexos/${f1.id}`, 'almox'), 200);
  const det = esperar(await api('get', `/movimentos/${ab.movimento.id}`, 'almox'), 200);
  assert.deepEqual(det.anexos.map((a) => a.id), [f1.id]);
  await assert.rejects(db('anexos').where({ id: f1.id }).del(), /vinculado não pode ser apagado/);
  // Vincular depois: almoxarife anexa a própria foto a um lançamento já gravado
  const f2 = esperar(await enviarFoto('almox', jpeg(), 'categoria=BOMBA'), 201).anexo;
  const v = esperar(await api('post', `/movimentos/${ab.movimento.id}/anexos`, 'almox', { anexos: [f2.id] }), 200);
  assert.equal(v[0].entidade_id, ab.movimento.id);
  // Medição com foto
  const fr = esperar(await enviarFoto('operador', jpeg(), 'categoria=REGUA'), 201).anexo;
  const md = esperar(await api('post', '/obras/1/medicoes', 'operador', { reservatorio_id: ids.cb, data_hora: '2026-12-05 09:40', volume_medido_l: 5050, anexos: [fr.id] }), 201);
  assert.equal(md.anexos[0].entidade, 'MEDICAO');
});

test('16. sincronização do celular: ordem cronológica, recusas com motivo e reenvio sem duplicar', async () => {
  const dados = esperar(await api('get', '/obras/1/app-dados', 'operador'), 200);
  assert.equal(dados.perfil, 'OPERADOR');
  const cb = dados.reservatorios.find((r) => r.codigo === 'CL-03');
  const saldoCb = (await saldos())['CL-03'];
  assert.equal(Number(cb.saldo_l), saldoCb);
  const esc = dados.equipamentos.find((e) => e.codigo === 'ESC-01');
  assert.ok(esc.qr_token && esc.ultima_leitura !== null, 'última leitura do equipamento vai para o celular');
  const livre = 5500 - saldoCb;

  const u = () => crypto.randomUUID();
  // O abastecimento grande vem ANTES na lista, mas só cabe depois da transferência das 08:00
  const itens = [
    { tipo: 'ABASTECIMENTO', dados: { client_uuid: u(), origem_id: ids.cb, equipamento_id: ids.esc, data_hora: '2026-12-06 10:00', litros: saldoCb + 100, leitura_medidor: Number(esc.ultima_leitura) + 30 } },
    { tipo: 'TRANSFERENCIA', dados: { client_uuid: u(), origem_id: ids.tq, destino_id: ids.cb, data_hora: '2026-12-06 08:00', litros: livre } },
    { tipo: 'MEDICAO', dados: { client_uuid: u(), reservatorio_id: ids.cb, data_hora: '2026-12-06 11:00', volume_medido_l: 5500 - (saldoCb + 100) } },
    { tipo: 'ABASTECIMENTO', dados: { client_uuid: u(), origem_id: ids.cb, equipamento_id: ids.cam, data_hora: '2026-12-06 12:00', litros: 99999, leitura_medidor: 50700 } },
    { tipo: 'ABASTECIMENTO', dados: { client_uuid: u(), origem_id: ids.cb, equipamento_id: ids.cam, data_hora: '2026-12-06 12:30' } },
  ];
  const r1 = esperar(await api('post', '/obras/1/sync', 'operador', { itens }), 200);
  assert.deepEqual(r1.resultados.map((r) => r.client_uuid), itens.map((i) => i.dados.client_uuid), 'resposta na ordem enviada');
  assert.deepEqual(r1.resultados.map((r) => r.situacao), ['ACEITO', 'ACEITO', 'ACEITO', 'RECUSADO', 'RECUSADO']);
  assert.equal(r1.resultados[3].erro.codigo, 'SALDO_INSUFICIENTE');
  assert.equal(r1.resultados[4].erro.codigo, 'VALIDACAO');
  assert.equal(r1.resultados[2].medicao.situacao, 'OK');
  const mov = esperar(await api('get', `/movimentos/${r1.resultados[0].id}`, 'operador'), 200);
  assert.equal(mov.movimento.origem_registro, 'APP');
  const depois = (await saldos())['CL-03'];
  assert.equal(depois, 5500 - (saldoCb + 100));

  // Reenvio do mesmo lote (ex.: a resposta se perdeu no caminho): nada duplica
  const r2 = esperar(await api('post', '/obras/1/sync', 'operador', { itens }), 200);
  assert.deepEqual(r2.resultados.map((r) => r.situacao), ['JA_RECEBIDO', 'JA_RECEBIDO', 'JA_RECEBIDO', 'RECUSADO', 'RECUSADO']);
  assert.deepEqual(r2.resultados.slice(0, 3).map((r) => r.id), r1.resultados.slice(0, 3).map((r) => r.id));
  assert.equal((await saldos())['CL-03'], depois);

  esperar(await api('post', '/obras/1/sync', 'operador', { itens: [] }), 400, 'VALIDACAO');
  esperar(await api('post', '/obras/1/sync', 'operador', { itens: [{ tipo: 'CORRECAO', dados: { client_uuid: u() } }] }), 400, 'VALIDACAO');
  const atual = esperar(await api('get', '/obras/1/app-dados', 'operador'), 200);
  assert.equal(Number(atual.equipamentos.find((e) => e.codigo === 'ESC-01').ultima_leitura), Number(esc.ultima_leitura) + 30);
});

// ------------------------------------------------------------------------------------------
// Fase 5: obra separada, com números fáceis de conferir à mão.
const c5 = {};
test('17. custo médio ponderado: entradas, saldo inicial, estorno e correção', async () => {
  const obra = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-C', nome: 'Obra dos custos' }), 201);
  const o = obra.id; c5.obra = o;
  esperar(await api('patch', `/obras/${o}`, 'admin', { exige_foto_entrada: false }), 200);
  const tq = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-C', capacidade_l: 10000 }), 201);
  const cb = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'COMBOIO', codigo: 'CB-C', capacidade_l: 3000 }), 201);
  const terc = esperar(await api('post', `/obras/${o}/terceiros`, 'admin', { nome: 'Locadora Z', cnpj: '11.222.333/0001-44' }), 201);
  const e1 = esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'EQ-C1', descricao: 'Pá carregadeira', medidor: 'HORIMETRO', consumo_padrao: 10 }), 201);
  const e2 = esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'EQ-C2', descricao: 'Caminhão locado', medidor: 'ODOMETRO', consumo_padrao: 2.5, propriedade: 'TERCEIRO', terceiro_id: terc.id }), 201);
  c5.forn = esperar(await api('post', `/obras/${o}/fornecedores`, 'admin', { nome: 'Distribuidora C' }), 201).id;
  const cc = esperar(await api('post', `/obras/${o}/centros-custo`, 'admin', { codigo: 'CC-1', descricao: 'Terraplenagem' }), 201);
  Object.assign(c5, { tq: tq.id, cb: cb.id, e1: e1.id, e2: e2.id, cc: cc.id });
  const L = (rota, corpo) => api('post', `/obras/${o}/${rota}`, 'admin', corpo);

  esperar(await L('saldo-inicial', { reservatorio_id: tq.id, data_hora: '2026-11-02 07:00', volume_medido_l: 1000 }), 201);
  esperar(await L('saldo-inicial', { reservatorio_id: cb.id, data_hora: '2026-11-02 07:00', volume_medido_l: 0 }), 201);
  // 4.000 L a R$ 6,00 → o saldo inicial (sem preço) vale o preço da 1ª NF: estoque 5.000 L = R$ 30.000
  esperar(await L('movimentos/entrada', { reservatorio_id: tq.id, fornecedor_id: c5.forn, litros: 4000, data_hora: '2026-11-02 08:00',
    nota_fiscal: { numero: 'C1', data_emissao: '2026-11-02', litros_nf: 4000, valor_total: 24000 } }), 201);
  esperar(await L('movimentos/transferencia', { origem_id: tq.id, destino_id: cb.id, data_hora: '2026-11-02 09:00', litros: 2000 }), 201);
  const a1 = esperar(await L('movimentos/abastecimento', { origem_id: cb.id, equipamento_id: e1.id, data_hora: '2026-11-02 10:00', litros: 500, leitura_medidor: 100, centro_custo_id: cc.id }), 201);
  // 4.500 L a R$ 6,50: (4.500 × 6 + 4.500 × 6,5) / 9.000 = R$ 6,25
  esperar(await L('movimentos/entrada', { reservatorio_id: tq.id, fornecedor_id: c5.forn, litros: 4500, data_hora: '2026-11-03 08:00',
    nota_fiscal: { numero: 'C2', data_emissao: '2026-11-03', litros_nf: 4500, valor_total: 29250 } }), 201);
  const a2 = esperar(await L('movimentos/abastecimento', { origem_id: cb.id, equipamento_id: e1.id, data_hora: '2026-11-04 10:00', litros: 400, leitura_medidor: 140, centro_custo_id: cc.id }), 201);
  esperar(await L('movimentos/abastecimento', { origem_id: cb.id, equipamento_id: e2.id, data_hora: '2026-11-03 11:00', litros: 300, leitura_medidor: 1000 }), 201);
  const a4 = esperar(await L('movimentos/abastecimento', { origem_id: tq.id, equipamento_id: e2.id, data_hora: '2026-11-03 14:00', litros: 100, leitura_medidor: 1250 }), 201);
  esperar(await api('post', `/movimentos/${a4.movimento.id}/estorno`, 'admin', { justificativa: 'Lançado em dobro' }), 201);
  esperar(await L('movimentos/correcao', { reservatorio_id: tq.id, data_hora: '2026-11-03 13:00', litros_ajuste: -50, motivo_correcao_id: ids.motivoSimples, justificativa: 'Vazamento no registro' }), 201);
  Object.assign(c5, { a1: a1.movimento.id, a2: a2.movimento.id });

  const { calcular } = require('../src/services/custos');
  const r = await calcular(o);
  assert.equal(r.precoInicial, 6);
  assert.deepEqual(r.custoDe.get(c5.a1), { ...r.custoDe.get(c5.a1), unitario: 6, valor: 3000 });
  assert.equal(r.custoDe.get(c5.a2).unitario, 6.25);
  assert.equal(r.custoDe.get(c5.a2).valor, 2500);
  // estoque: 1.000 + 4.000 − 500 + 4.500 − 400 − 300 − 100 + 100 − 50 = 8.250 L; R$ 30.000 − 3.000 + 29.250 − 2.500 − 1.875 − 312,50
  assert.deepEqual(r.final, { litros: 8250, valor: 51562.5, medio: 6.25 });
  // Um lançamento retroativo muda o custo de tudo que vem depois (sem gravar nada)
  const antes = r.estado('2026-11-03 00:00:00');
  assert.deepEqual(antes, { litros: 4500, valor: 27000, medio: 6 });
});

test('18. relatórios, painel e exportação Excel', async () => {
  const o = c5.obra; const q = '?de=2026-11-01&ate=2026-11-30';
  esperar(await api('get', `/obras/${o}/relatorios/consumo${q}`, 'operador'), 403);
  esperar(await api('get', `/obras/${o}/relatorios/nao-existe${q}`, 'admin'), 404);
  esperar(await api('get', `/obras/${o}/relatorios/consumo?de=2026-11-30&ate=2026-11-01`, 'admin'), 400, 'VALIDACAO');

  const con = esperar(await api('get', `/obras/${o}/relatorios/consumo${q}`, 'admin'), 200);
  const l1 = con.linhas.find((l) => l.codigo === 'EQ-C1');
  assert.equal(l1.litros, 900); assert.equal(l1.abastecimentos, 2);
  assert.equal(l1.rodado, 40); assert.equal(l1.consumo, 10); assert.equal(l1.desvio, 0); // 400 L em 40 h
  assert.equal(l1.valor, 5500);
  const l2 = con.linhas.find((l) => l.codigo === 'EQ-C2');
  assert.equal(l2.litros, 300, 'o abastecimento estornado não conta'); assert.equal(l2.consumo, null);
  assert.equal(con.total.litros, 1200); assert.equal(con.total.valor, 7375);
  assert.equal(con.detalhe.linhas.length, 3);

  const ter = esperar(await api('get', `/obras/${o}/relatorios/terceiros${q}`, 'admin'), 200);
  assert.equal(ter.linhas.length, 1);
  assert.deepEqual([ter.linhas[0].terceiro, ter.linhas[0].litros, ter.linhas[0].valor, ter.linhas[0].preco_medio], ['Locadora Z', 300, 1875, 6.25]);

  const cus = esperar(await api('get', `/obras/${o}/relatorios/custos${q}`, 'admin'), 200);
  const porCc = Object.fromEntries(cus.linhas.map((l) => [l.codigo, l.valor]));
  assert.deepEqual(porCc, { 'CC-1': 5500, '—': 1875 });
  const res = Object.fromEntries(cus.resumo.map((x) => [x.rotulo, x]));
  assert.equal(res['Estoque no início'].valor, 0);
  assert.equal(res['Entradas'].valor, 59250); // 6.000 (saldo inicial) + 24.000 + 29.250
  assert.equal(res['Consumo (abastecimentos)'].valor, 7375);
  assert.equal(res['Correções (perdas/sobras)'].valor, -312.5);
  assert.equal(res['Estoque no fim'].valor, 51562.5);
  assert.equal(res['Estoque no início'].valor + res['Entradas'].valor - res['Consumo (abastecimentos)'].valor + res['Correções (perdas/sobras)'].valor, res['Estoque no fim'].valor);
  const porEq = esperar(await api('get', `/obras/${o}/relatorios/custos${q}&agrupar=equipamento`, 'admin'), 200);
  assert.deepEqual(porEq.linhas.map((l) => l.codigo), ['EQ-C1', 'EQ-C2']);
  // Período só com o dia 3: estoque inicial é o do fim do dia 2
  const dia3 = esperar(await api('get', `/obras/${o}/relatorios/custos?de=2026-11-03&ate=2026-11-03`, 'admin'), 200);
  assert.equal(dia3.resumo[0].valor, 27000); assert.equal(dia3.resumo[0].litros, 4500);

  const rec = esperar(await api('get', `/obras/${o}/relatorios/recebimentos${q}`, 'admin'), 200);
  assert.equal(rec.linhas.length, 2);
  assert.ok(rec.linhas.every((l) => l.situacao === 'Sem régua'));
  assert.equal(rec.resumo.find((x) => x.rotulo === 'Preço médio pago').valor, 6.2647); // 53.250 / 8.500 L (só as notas)

  const med = esperar(await api('get', `/obras/${o}/relatorios/medicoes${q}`, 'admin'), 200);
  assert.equal(med.linhas.length, 2); // as duas medições iniciais
  // Na obra 1, a medição em alerta do teste 7 continua em alerta
  const med1 = esperar(await api('get', '/obras/1/relatorios/medicoes?de=2026-12-01&ate=2026-12-31', 'almox'), 200);
  assert.ok(med1.linhas.some((l) => l.situacao.startsWith('Alerta')));

  const pn = esperar(await api('get', `/obras/${o}/painel${q}`, 'admin'), 200);
  assert.equal(pn.indicadores.estoque_l, 8250); assert.equal(pn.indicadores.estoque_valor, 51562.5);
  assert.equal(pn.indicadores.consumo_l, 1200); assert.equal(pn.indicadores.terceiros_l, 300);
  assert.equal(pn.dias.length, 30);
  assert.equal(pn.dias.find((d) => d.data === '2026-11-03').entradas, 4500);
  assert.equal(pn.saldos.length, 2);
  esperar(await api('get', `/obras/${o}/painel`, 'operador'), 403);

  // Excel: ZIP válido, com as duas folhas e os números
  const x = await api('get', `/obras/${o}/relatorios/consumo${q}&formato=xlsx`, 'admin').buffer(true).parse((r, cb) => {
    const partes = []; r.on('data', (c) => partes.push(c)); r.on('end', () => cb(null, Buffer.concat(partes)));
  });
  assert.equal(x.status, 200);
  assert.match(x.headers['content-type'], /spreadsheetml/);
  assert.match(x.headers['content-disposition'], /consumo_OBRA-C_2026-11-01_a_2026-11-30\.xlsx/);
  assert.equal(x.body.readUInt32LE(0), 0x04034b50, 'assinatura ZIP');
  const zlib = require('node:zlib');
  const arquivos = {}; let p = 0;
  while (x.body.readUInt32LE(p) === 0x04034b50) {
    const tam = x.body.readUInt32LE(p + 18); const n = x.body.readUInt16LE(p + 26); const extra = x.body.readUInt16LE(p + 28);
    const nome = x.body.toString('utf8', p + 30, p + 30 + n);
    arquivos[nome] = zlib.inflateRawSync(x.body.subarray(p + 30 + n + extra, p + 30 + n + extra + tam)).toString('utf8');
    p += 30 + n + extra + tam;
  }
  assert.ok(arquivos['xl/worksheets/sheet1.xml'] && arquivos['xl/worksheets/sheet2.xml']);
  assert.match(arquivos['xl/worksheets/sheet1.xml'], /Pá carregadeira/);
  assert.match(arquivos['xl/worksheets/sheet1.xml'], /<v>5500<\/v>/);
  assert.match(arquivos['xl/workbook.xml'], /name="Relatório"/);
});

test('19. isolamento: cada obra com os próprios cadastros, leituras e celular', async () => {
  const o2 = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-I2', nome: 'Obra isolada' }), 201).id;
  // Mesmo código de equipamento em outra obra: permitido (cada obra tem o seu ESC-01)
  const esc2 = esperar(await api('post', `/obras/${o2}/equipamentos`, 'admin', { codigo: 'ESC-01', descricao: 'Escavadeira da obra 2', medidor: 'HORIMETRO', consumo_padrao: 15 }), 201);
  // Quem é só da obra 1 não vê nem altera os cadastros da obra 2
  esperar(await api('get', `/obras/${o2}/equipamentos`, 'almox'), 403);
  esperar(await api('patch', `/equipamentos/${esc2.id}`, 'almox', { consumo_padrao: 99 }), 403);
  esperar(await api('post', `/obras/${o2}/fornecedores`, 'almox', { nome: 'Posto Y' }), 403);
  esperar(await api('get', `/equipamentos/qr/${esc2.qr_token}`, 'operador'), 404);
  // Lançar na obra 1 com a máquina da obra 2: recusado
  esperar(await api('post', '/obras/1/movimentos/abastecimento', 'almox', { origem_id: ids.cb, equipamento_id: esc2.id, data_hora: '2026-12-08 10:00', litros: 10, leitura_medidor: 999999 }), 422, 'REFERENCIA_INVALIDA');
  // O celular da obra 1 só recebe as máquinas da obra 1
  const app = esperar(await api('get', '/obras/1/app-dados', 'operador'), 200);
  assert.ok(app.equipamentos.every((e) => e.id !== esc2.id));
  assert.ok(app.equipamentos.some((e) => e.codigo === 'ESC-01'));
  // O horímetro da obra 2 começa do zero, sem conflito com o ESC-01 da obra 1 (que já passou de 1.000 h)
  const tq2 = esperar(await api('post', `/obras/${o2}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-01', capacidade_l: 10000 }), 201);
  esperar(await api('post', `/obras/${o2}/saldo-inicial`, 'admin', { reservatorio_id: tq2.id, data_hora: '2026-12-01 06:00', volume_medido_l: 1000 }), 201);
  esperar(await api('post', `/obras/${o2}/movimentos/abastecimento`, 'admin', { origem_id: tq2.id, equipamento_id: esc2.id, data_hora: '2026-12-02 08:00', litros: 50, leitura_medidor: 10 }), 201);
  // Os saldos da obra 1 não mudaram
  const s1 = await saldos(); assert.ok(s1['TQ-01'] > 0);
  // Motivos de correção são da empresa: só o administrador altera
  esperar(await api('post', '/motivos-correcao', 'almox', { descricao: 'Outro motivo' }), 403);
});

test('20. importação da planilha antiga: conferência, problemas, gravação e isolamento', async () => {
  const { planilhaExemplo } = require('./planilhaAntiga');
  const o = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-IMP', nome: 'Obra importada' }), 201).id;
  const enviar = (buf, quem = 'admin', obra = o) => api('post', `/obras/${obra}/importacao/analisar`, quem)
    .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buf);

  // Só o gestor importa; o almoxarife da obra 1 nem enxerga a obra nova
  esperar(await enviar(planilhaExemplo(), 'almox'), 403);
  esperar(await enviar(Buffer.from('não é planilha')), 400);

  // Uma linha com problema: aparece na conferência e nada é gravado
  const ruim = esperar(await enviar(planilhaExemplo({ extra: { 17: [10, '06/10/2026', '08:00', 'ABASTECIMENTO', 'COMBOIO', 'XX-99', null, 10, 50] , 18: [11, '06/10/2026', '09:00', 'ABASTECIMENTO', 'COMBOIO', 'PC-02', null, 100, 9999] } })), 200);
  assert.ok(ruim.problemas.some((p) => p.linha === 17 && /XX-99/.test(p.mensagem)), JSON.stringify(ruim.problemas));
  assert.ok(ruim.problemas.some((p) => p.linha === 18 && /maior que o saldo/.test(p.mensagem)), JSON.stringify(ruim.problemas));
  esperar(await api('post', `/obras/${o}/importacao/confirmar`, 'admin', { token: ruim.token, valores_nf: {} }), 200);
  assert.equal((await db('movimentos').where({ obra_id: o }).count({ n: '*' }).first()).n, 0);
  assert.equal((await db('reservatorios').where({ obra_id: o }).count({ n: '*' }).first()).n, 0);

  // Planilha certa: conferência
  const conf = esperar(await enviar(planilhaExemplo()), 200);
  assert.deepEqual(conf.problemas, []);
  assert.deepEqual(conf.linhas, { SALDO_INICIAL: 2, ENTRADA: 3, TRANSFERENCIA: 1, ABASTECIMENTO: 3, CORRECAO: 2, MEDICAO: 1 });
  assert.deepEqual(conf.periodo, { de: '2026-10-01', ate: '2026-10-05' });
  assert.equal(conf.nfs.length, 1);
  assert.deepEqual({ ...conf.nfs[0], chave: undefined }, { chave: undefined, fornecedor: 'Posto Bom', numero: '1234', data: '2026-10-02', litros: 6000, linhas: 2 });
  assert.equal(conf.entradas_sem_nf, 1);
  assert.ok(conf.alertas.some((a) => a.aba === 'Medições'), 'a medição do comboio difere do calculado');
  assert.equal(await db('movimentos').where({ obra_id: o }).first('id'), undefined, 'a conferência não grava');

  // Confirma com o valor da NF (R$ 6,00/L)
  const fim = esperar(await api('post', `/obras/${o}/importacao/confirmar`, 'admin', { token: conf.token, valores_nf: { [conf.nfs[0].chave]: 36000 } }), 200);
  assert.equal(fim.gravado, true, JSON.stringify(fim.problemas));
  assert.deepEqual(fim.gravados, { SALDO_INICIAL: 2, ENTRADA: 3, TRANSFERENCIA: 1, ABASTECIMENTO: 3, CORRECAO: 2, MEDICAO: 1 });
  assert.deepEqual(fim.criados.reservatorios, ['TQ-01 (tanque, 20000 L)', 'CL-09 (comboio, 4000 L)']);
  assert.equal(fim.criados.equipamentos.length, 3); // ESC-01 é exemplo mas tem lançamentos: entra
  assert.deepEqual(fim.criados.fornecedores, ['Posto Bom', 'Posto Novo']); // o "exemplo" sem uso fica de fora
  assert.deepEqual(fim.criados.motivos, ['Ajuste de inventário antigo']);
  const s = Object.fromEntries((esperar(await api('get', `/obras/${o}/saldos`, 'admin'), 200)).map((x) => [x.codigo, Number(x.saldo_l)]));
  assert.deepEqual(s, { 'TQ-01': 9425, 'CL-09': 3070 });
  const nf = await db('notas_fiscais').where({ obra_id: o }).first();
  assert.equal(Number(nf.valor_total), 36000); assert.equal(Number(nf.litros_nf), 6000);
  assert.equal((await db('movimentos').where({ obra_id: o, nota_fiscal_id: nf.id }).count({ n: '*' }).first()).n, 2);
  assert.equal((await db('movimentos').where({ obra_id: o }).whereNot('origem_registro', 'IMPORTACAO').count({ n: '*' }).first()).n, 0);
  const corr = await db('movimentos').where({ obra_id: o, tipo: 'CORRECAO' }).orderBy('data_hora');
  assert.ok(corr.every((c) => c.status === 'EFETIVADO')); // correção antiga de 75 L não espera aprovação
  assert.match(corr[0].observacao, /Resp\.: João · Planilha antiga, Lançamentos linha 14/);

  // Os equipamentos importados são só desta obra (a obra 1 continua com o seu ESC-01)
  const eqs = await db('equipamentos').where({ codigo: 'ESC-01' });
  assert.equal(new Set(eqs.map((e) => e.obra_id)).size, eqs.length);
  // Importar de novo na mesma obra: recusado
  esperar(await enviar(planilhaExemplo()), 409, 'OBRA_COM_LANCAMENTOS');
  esperar(await api('post', `/obras/${o}/importacao/confirmar`, 'admin', { token: conf.token, valores_nf: {} }), 422, 'IMPORTACAO_EXPIRADA');
});

test('21. arqueamento: litros calculados pela altura da régua', async () => {
  const arq = require('../src/utils/arqueamento');
  // Conta conferida à mão: fundo em meia-lua (curva = metade da largura) até a curva = meio cilindro
  const meiaLua = { codigo: 'X', formato: 'RETANGULAR_FUNDO_CURVO', comprimento_cm: 600, largura_cm: 250, altura_cm: 220, curva_cm: 125 };
  assert.equal(arq.litrosPelaRegua(meiaLua, 125).litros, Math.round((Math.PI * 125 * 125 / 2) * 600 / 1000));
  assert.equal(arq.litrosPelaRegua(meiaLua, 135).litros - arq.litrosPelaRegua(meiaLua, 125).litros, 1500); // parte reta: 250 × 600 × 10 cm
  assert.equal(arq.litrosPelaRegua({ codigo: 'X', formato: 'RETANGULAR', comprimento_cm: 200, largura_cm: 100, altura_cm: 100 }, 50).litros, 1000);
  assert.equal(arq.litrosPelaRegua({ codigo: 'X', formato: 'CILINDRO_DEITADO', diametro_cm: 200, comprimento_cm: 500 }, 100).litros, 7854);
  assert.equal(arq.litrosPelaRegua({ codigo: 'X', formato: 'TABELA', tabela_arqueamento: '10;500\n20;1.200\n30;2000' }, 25).litros, 1600);

  const o = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-ARQ', nome: 'Obra arqueamento' }), 201).id;
  // Formato incompleto ou impossível: recusado
  esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-A', capacidade_l: 30000, formato: 'RETANGULAR_FUNDO_CURVO', comprimento_cm: 600, largura_cm: 250, altura_cm: 220 }), 400);
  esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-A', capacidade_l: 30000, formato: 'RETANGULAR_FUNDO_CURVO', comprimento_cm: 600, largura_cm: 250, altura_cm: 220, curva_cm: 130 }), 400);
  const tq = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-A', capacidade_l: 31000, formato: 'RETANGULAR_FUNDO_CURVO', comprimento_cm: 600, largura_cm: 250, altura_cm: 220, curva_cm: 50 }), 201);
  const cb = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'COMBOIO', codigo: 'CB-A', capacidade_l: 5000 }), 201);
  // Alterar só uma medida confere junto com as gravadas
  esperar(await api('patch', `/reservatorios/${tq.id}`, 'admin', { curva_cm: 200 }), 400);

  // Saldo inicial só com a régua: 100 cm = 12.657 L (fundo curvo de 50 cm + 50 cm retos)
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-11-01 06:00', regua_cm: 100 }), 201);
  // Comboio sem formato: só a régua não basta
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: cb.id, data_hora: '2026-11-01 06:00', regua_cm: 50 }), 422, 'SEM_FORMATO');
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: cb.id, data_hora: '2026-11-01 06:00' }), 400);
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: cb.id, data_hora: '2026-11-01 06:00', volume_medido_l: 1000 }), 201);
  const s = Object.fromEntries((esperar(await api('get', `/obras/${o}/saldos`, 'admin'), 200)).map((x) => [x.codigo, Number(x.saldo_l)]));
  assert.deepEqual(s, { 'TQ-A': 12657, 'CB-A': 1000 });

  // Medição de rotina pela régua: 99 cm = 12.507 L → diferença de -150 L (acima da tolerância de 100 L)
  const m = esperar(await api('post', `/obras/${o}/medicoes`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-11-02 06:00', regua_cm: 99 }), 201);
  assert.equal(Number(m.medicao.volume_medido_l), 12507); assert.equal(Number(m.medicao.regua_cm), 99);
  assert.equal(m.medicao.situacao, 'ALERTA');
  // Volume digitado vale mais que a conta (correção manual)
  const m2 = esperar(await api('post', `/obras/${o}/medicoes`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-11-02 07:00', regua_cm: 99, volume_medido_l: 12600 }), 201);
  assert.equal(Number(m2.medicao.volume_medido_l), 12600);
  // Régua acima da altura do tanque
  esperar(await api('post', `/obras/${o}/medicoes`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-11-02 08:00', regua_cm: 230 }), 422, 'REGUA_INVALIDA');
  // O celular recebe o formato para calcular offline
  const app = esperar(await api('get', `/obras/${o}/app-dados`, 'admin'), 200);
  const r = app.reservatorios.find((x) => x.id === tq.id);
  assert.equal(r.formato, 'RETANGULAR_FUNDO_CURVO'); assert.equal(arq.litrosPelaRegua(r, 100).litros, 12657);
});

test('22. administrador desfaz saldo inicial digitado errado (só sem outros lançamentos)', async () => {
  const o = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-DSF', nome: 'Obra desfazer' }), 201).id;
  const tq = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-D', capacidade_l: 30000 }), 201);
  const cb = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'COMBOIO', codigo: 'CB-D', capacidade_l: 5000 }), 201);
  const errado = esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-11-01 06:00', volume_medido_l: 30000 }), 201);
  // Sem desfazer, não dá para lançar outro
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-11-01 06:00', volume_medido_l: 3000 }), 409, 'SALDO_INICIAL_EXISTENTE');
  esperar(await api('post', `/movimentos/${errado.movimento.id}/estorno`, 'admin', { justificativa: 'Digitado 30.000 em vez de 3.000' }), 201);
  let s = Object.fromEntries((esperar(await api('get', `/obras/${o}/saldos`, 'admin'), 200)).map((x) => [x.codigo, Number(x.saldo_l)]));
  assert.equal(s['TQ-D'], 0);
  // Agora o certo, inclusive numa data anterior
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-10-31 18:00', volume_medido_l: 3000 }), 201);
  // Saldo inicial de 0 L também pode ser desfeito; e um segundo desfazer funciona apesar do primeiro já estornado
  const zero = esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: cb.id, data_hora: '2026-11-01 06:00', volume_medido_l: 0 }), 201);
  esperar(await api('post', `/movimentos/${zero.movimento.id}/estorno`, 'admin', { justificativa: 'Comboio não estava vazio' }), 201);
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: cb.id, data_hora: '2026-11-01 06:00', volume_medido_l: 1000 }), 201);
  esperar(await api('post', `/obras/${o}/movimentos/transferencia`, 'admin', { origem_id: tq.id, destino_id: cb.id, data_hora: '2026-11-02 08:00', litros: 500 }), 201);
  s = Object.fromEntries((esperar(await api('get', `/obras/${o}/saldos`, 'admin'), 200)).map((x) => [x.codigo, Number(x.saldo_l)]));
  assert.deepEqual(s, { 'TQ-D': 2500, 'CB-D': 1500 });
  // Com lançamento em cima, o novo saldo inicial já não pode ser desfeito
  const atual = await db('movimentos as m').where({ 'm.tipo': 'SALDO_INICIAL', 'm.reservatorio_destino_id': tq.id }).whereNotExists(function f() { this.select(1).from('movimentos as e').whereRaw('e.estorno_de = m.id'); }).first();
  esperar(await api('post', `/movimentos/${atual.id}/estorno`, 'admin', { justificativa: 'Tentativa tardia' }), 422, 'SALDO_INICIAL_EM_USO');
  // Tudo fica na auditoria
  assert.equal((await db('auditoria').where({ acao: 'ESTORNAR', obra_id: o }).count({ n: '*' }).first()).n, 2);
});

test('23. erros da planilha antiga não passam no sistema (consumo e leituras)', async () => {
  const o = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-PLN', nome: 'Erros da planilha' }), 201).id;
  const tq = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-P', capacidade_l: 30000 }), 201);
  const cb = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'COMBOIO', codigo: 'CL-P', capacidade_l: 5500 }), 201);
  const eh = esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'EH-P', descricao: 'Escavadeira', medidor: 'HORIMETRO', consumo_padrao: 14 }), 201);
  const ca = esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'CA-P', descricao: 'Caminhão', medidor: 'ODOMETRO', consumo_padrao: 2.5 }), 201);
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-10-01 06:00', volume_medido_l: 20000 }), 201);
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: cb.id, data_hora: '2026-10-01 06:00', volume_medido_l: 0 }), 201);
  const ab = (x) => api('post', `/obras/${o}/movimentos/abastecimento`, 'admin', { origem_id: tq.id, ...x });
  // Comboio não recebe além da capacidade (planilha chegou a 8.460 L num comboio de 5.500 L)
  esperar(await api('post', `/obras/${o}/movimentos/transferencia`, 'admin', { origem_id: tq.id, destino_id: cb.id, data_hora: '2026-10-01 07:00', litros: 5500 }), 201);
  esperar(await api('post', `/obras/${o}/movimentos/transferencia`, 'admin', { origem_id: tq.id, destino_id: cb.id, data_hora: '2026-10-01 07:30', litros: 100 }), 422, 'CAPACIDADE_EXCEDIDA');
  // Comboio não entrega mais do que tem (planilha ficou negativa em julho)
  esperar(await ab({ origem_id: cb.id, equipamento_id: eh.id, data_hora: '2026-10-01 08:00', litros: 6000, leitura_medidor: 1000 }), 422, 'SALDO_INSUFICIENTE');
  // Sem horímetro não grava (planilha: litros sem horímetro final → média negativa)
  esperar(await ab({ equipamento_id: eh.id, data_hora: '2026-10-01 08:00', litros: 100 }), 422, 'LEITURA_OBRIGATORIA');
  esperar(await ab({ equipamento_id: eh.id, data_hora: '2026-10-01 08:00', litros: 100, leitura_medidor: 1000 }), 201);
  // Horímetro repetido ou para trás (planilha: #DIV/0! e média negativa)
  esperar(await ab({ equipamento_id: eh.id, data_hora: '2026-10-02 08:00', litros: 100, leitura_medidor: 1000 }), 422, 'LEITURA_INVALIDA');
  esperar(await ab({ equipamento_id: eh.id, data_hora: '2026-10-02 08:00', litros: 100, leitura_medidor: 990 }), 422, 'LEITURA_INVALIDA');
  // Salto impossível: 30 h de horímetro em 24 h de relógio; 52.528 km em 2 dias (CA-88)
  esperar(await ab({ equipamento_id: eh.id, data_hora: '2026-10-02 08:00', litros: 100, leitura_medidor: 1030 }), 422, 'LEITURA_INVALIDA');
  esperar(await ab({ equipamento_id: ca.id, data_hora: '2026-10-01 09:00', litros: 60, leitura_medidor: 49348 }), 201);
  esperar(await ab({ equipamento_id: ca.id, data_hora: '2026-10-03 09:00', litros: 60, leitura_medidor: 101876 }), 422, 'LEITURA_INVALIDA');
  // Troca de medidor: aceita com justificativa e fica o alerta
  const troca = esperar(await ab({ equipamento_id: ca.id, data_hora: '2026-10-03 09:00', litros: 60, leitura_medidor: 101876, justificativa: 'Painel trocado na oficina' }), 201);
  assert.ok(troca.alertas.some((a) => a.codigo === 'LEITURA_ACEITA_COM_JUSTIFICATIVA'));
  // Média ponderada (litros ÷ horas), não média das médias: 100 L em 10 h + 50 L em 1 h = 13,64 L/h (a planilha daria 30)
  esperar(await ab({ equipamento_id: eh.id, data_hora: '2026-10-02 08:00', litros: 100, leitura_medidor: 1010 }), 201);
  const ult = esperar(await ab({ equipamento_id: eh.id, data_hora: '2026-10-02 10:00', litros: 50, leitura_medidor: 1011 }), 201);
  assert.equal(ult.consumo.consumo, 50); assert.ok(ult.alertas.some((a) => a.codigo === 'CONSUMO_FORA_DO_PADRAO'));
  const con = esperar(await api('get', `/obras/${o}/relatorios/consumo?de=2026-10-01&ate=2026-10-31`, 'admin'), 200);
  const l = con.linhas.find((x) => x.codigo === 'EH-P');
  assert.equal(l.rodado, 11); assert.equal(l.consumo, 13.64);
  // Odômetro em km/L, não "l/h"
  assert.equal(con.linhas.find((x) => x.codigo === 'CA-P').unidade, 'km/L');
  // Ajuste "escondido" não existe: lançamento gravado não pode ser alterado nem apagado no banco
  await assert.rejects(db('movimentos').where({ id: ult.movimento.id }).update({ litros: 49 }), /nao pode ser alterado/);
  await assert.rejects(db('movimentos').where({ id: ult.movimento.id }).del(), /nao podem ser apagados/);
});

test('24. equipamento sem medidor: controla litros, sem leitura e sem consumo', async () => {
  const o = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-SM', nome: 'Sem medidor' }), 201).id;
  const tq = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-S', capacidade_l: 10000 }), 201);
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-10-01 06:00', volume_medido_l: 5000 }), 201);
  // Com medidor, o consumo padrão continua obrigatório; sem medidor, ele é descartado
  esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'EH-S', descricao: 'Escavadeira', medidor: 'HORIMETRO' }), 400, 'VALIDACAO');
  const on = esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'ON-01', descricao: 'Ônibus locado', medidor: 'NENHUM', consumo_padrao: 99 }), 201);
  assert.equal(on.consumo_padrao, null);
  const ab = (x) => api('post', `/obras/${o}/movimentos/abastecimento`, 'admin', { origem_id: tq.id, equipamento_id: on.id, ...x });
  const a1 = esperar(await ab({ data_hora: '2026-10-01 08:00', litros: 120 }), 201);
  assert.equal(a1.movimento.leitura_medidor, null); assert.equal(a1.consumo, null);
  // Leitura enviada por engano é ignorada (não vira "horímetro" falso de 1, 2, 3…)
  const a2 = esperar(await ab({ data_hora: '2026-10-02 08:00', litros: 130, leitura_medidor: 2 }), 201);
  assert.equal(a2.movimento.leitura_medidor, null);
  const con = esperar(await api('get', `/obras/${o}/relatorios/consumo?de=2026-10-01&ate=2026-10-31`, 'admin'), 200);
  const l = con.linhas.find((x) => x.codigo === 'ON-01');
  assert.equal(l.litros, 250); assert.equal(l.medidor, 'Sem medidor'); assert.equal(l.consumo, null); assert.equal(l.padrao, null); assert.equal(l.desvio, null);
  const s = Object.fromEntries((esperar(await api('get', `/obras/${o}/saldos`, 'admin'), 200)).map((x) => [x.codigo, Number(x.saldo_l)]));
  assert.equal(s['TQ-S'], 4750);
  // Passar a ter horímetro exige o consumo padrão; depois disso a leitura é obrigatória
  esperar(await api('patch', `/equipamentos/${on.id}`, 'admin', { medidor: 'HORIMETRO' }), 400, 'VALIDACAO');
  esperar(await api('patch', `/equipamentos/${on.id}`, 'admin', { medidor: 'HORIMETRO', consumo_padrao: 12 }), 200);
  esperar(await ab({ data_hora: '2026-10-03 08:00', litros: 100 }), 422, 'LEITURA_OBRIGATORIA');
  // E voltar para sem medidor limpa o padrão (o banco não aceita os dois juntos)
  const volta = esperar(await api('patch', `/equipamentos/${on.id}`, 'admin', { medidor: 'NENHUM' }), 200);
  assert.equal(volta.consumo_padrao, null);
  await assert.rejects(db('equipamentos').where({ id: on.id }).update({ consumo_padrao: 5 }), /chk_equipamento_consumo/);
  // O celular recebe o medidor do equipamento
  const dados = esperar(await api('get', `/obras/${o}/app-dados`, 'admin'), 200);
  assert.equal(dados.equipamentos.find((e) => e.codigo === 'ON-01').medidor, 'NENHUM');
});

test('25. horímetro quebrado: abastece sem leitura e o trecho fica fora do consumo', async () => {
  const o = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-HQ', nome: 'Horímetro quebrado' }), 201).id;
  const tq = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-H', capacidade_l: 20000 }), 201);
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-10-01 06:00', volume_medido_l: 10000 }), 201);
  const eh = esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'EH-H', descricao: 'Escavadeira', medidor: 'HORIMETRO', consumo_padrao: 15 }), 201);
  const ab = (x) => api('post', `/obras/${o}/movimentos/abastecimento`, 'admin', { origem_id: tq.id, equipamento_id: eh.id, ...x });
  esperar(await ab({ data_hora: '2026-10-01 07:00', litros: 150, leitura_medidor: 1000 }), 201);
  esperar(await ab({ data_hora: '2026-10-02 07:00', litros: 150, leitura_medidor: 1010 }), 201); // 15 L/h
  // Quebrou: sem leitura e sem justificativa não passa
  const msg = esperar(await ab({ data_hora: '2026-10-03 07:00', litros: 150 }), 422, 'LEITURA_OBRIGATORIA');
  assert.match(msg.erro.mensagem, /quebrado/);
  // Com justificativa no próprio abastecimento (operador no campo)
  const q1 = esperar(await ab({ data_hora: '2026-10-03 07:00', litros: 150, justificativa: 'Horímetro parou de contar' }), 201);
  assert.equal(q1.movimento.leitura_medidor, null); assert.equal(q1.consumo, null);
  assert.ok(q1.alertas.some((a) => a.codigo === 'SEM_LEITURA'));
  // Gestor marca no cadastro: não precisa mais justificar a cada abastecimento
  esperar(await api('patch', `/equipamentos/${eh.id}`, 'admin', { medidor_quebrado: true }), 200);
  const dados = esperar(await api('get', `/obras/${o}/app-dados`, 'admin'), 200);
  assert.ok(dados.equipamentos.find((e) => e.codigo === 'EH-H').medidor_quebrado);
  const q2 = esperar(await ab({ data_hora: '2026-10-04 07:00', litros: 150 }), 201);
  assert.match(q2.movimento.justificativa, /quebrado \(marcado no cadastro\)/);
  // Consertado: a primeira leitura depois do conserto não calcula consumo (o trecho quebrado não é confiável)
  esperar(await api('patch', `/equipamentos/${eh.id}`, 'admin', { medidor_quebrado: false }), 200);
  const c1 = esperar(await ab({ data_hora: '2026-10-05 07:00', litros: 150, leitura_medidor: 1015 }), 201);
  assert.equal(c1.consumo, null, 'sem alerta falso de consumo baixo/alto');
  const c2 = esperar(await ab({ data_hora: '2026-10-06 07:00', litros: 150, leitura_medidor: 1025 }), 201);
  assert.equal(c2.consumo.consumo, 15);
  // Relatório: todos os litros contam no total; consumo só com os trechos válidos (300 L em 20 h)
  const con = esperar(await api('get', `/obras/${o}/relatorios/consumo?de=2026-10-01&ate=2026-10-31`, 'admin'), 200);
  const l = con.linhas.find((x) => x.codigo === 'EH-H');
  assert.equal(l.litros, 900); assert.equal(l.rodado, 20); assert.equal(l.consumo, 15);
  // Com leitura, as travas continuam: horímetro abaixo do anterior pede justificativa
  esperar(await ab({ data_hora: '2026-10-07 07:00', litros: 100, leitura_medidor: 1020 }), 422, 'LEITURA_INVALIDA');
});

test('26. parâmetros errados: litros acima do tanque, 2º abastecimento impossível e alertas de cadastro', async () => {
  const o = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-AL', nome: 'Alertas' }), 201).id;
  const tq = esperar(await api('post', `/obras/${o}/reservatorios`, 'admin', { tipo: 'TANQUE', codigo: 'TQ-A', capacidade_l: 20000 }), 201);
  esperar(await api('post', `/obras/${o}/saldo-inicial`, 'admin', { reservatorio_id: tq.id, data_hora: '2026-10-01 06:00', volume_medido_l: 15000 }), 201);
  // Cadastro sem capacidade do tanque e padrão absurdo: grava, mas devolve avisos
  const eh = esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'EH-A', descricao: 'Escavadeira', medidor: 'HORIMETRO', consumo_padrao: 200 }), 201);
  assert.ok(eh.avisos.some((a) => /fora do normal/.test(a)));
  assert.ok(eh.avisos.some((a) => /Sem capacidade do tanque/.test(a)));
  const ok = esperar(await api('patch', `/equipamentos/${eh.id}`, 'admin', { consumo_padrao: 18, capacidade_tanque_l: 400 }), 200);
  assert.deepEqual(ok.avisos, []);
  esperar(await api('patch', `/equipamentos/${eh.id}`, 'admin', { capacidade_tanque_l: 0 }), 400, 'VALIDACAO');
  const ab = (x) => api('post', `/obras/${o}/movimentos/abastecimento`, 'admin', { origem_id: tq.id, equipamento_id: eh.id, ...x });
  // 5.500 L numa escavadeira de tanque 400 L: não passa sem justificativa
  const e1 = esperar(await ab({ data_hora: '2026-10-01 07:00', litros: 5500, leitura_medidor: 1000 }), 422, 'LITROS_ACIMA_DO_TANQUE');
  assert.match(e1.erro.mensagem, /mais do que cabe no tanque do EH-A \(400/);
  const j = esperar(await ab({ data_hora: '2026-10-01 07:00', litros: 450, leitura_medidor: 1000, justificativa: 'Tanque auxiliar instalado' }), 201);
  assert.ok(j.alertas.some((a) => a.codigo === 'LITROS_ACIMA_DO_TANQUE'));
  // 2º abastecimento 1,5 h depois: em 1,5 h a máquina gasta uns 18×1,5 (cabe no máximo 3× isso + 20 L = 101 L)
  const e2 = esperar(await ab({ data_hora: '2026-10-01 08:30', litros: 242, leitura_medidor: 1001.5 }), 422, 'LITROS_ACIMA_DO_TANQUE');
  assert.match(e2.erro.mensagem, /1,5 h antes/);
  esperar(await ab({ data_hora: '2026-10-01 08:30', litros: 60, leitura_medidor: 1001.5 }), 201);
  esperar(await ab({ data_hora: '2026-10-02 07:00', litros: 300, leitura_medidor: 1018 }), 201); // dia seguinte: normal
  // Caçamba trocada de odômetro para horímetro sem ajustar o padrão (2,2 km/L virou 2,2 L/h)
  const cb = esperar(await api('post', `/obras/${o}/equipamentos`, 'admin', { codigo: 'CB-A', descricao: 'Caçamba', medidor: 'ODOMETRO', consumo_padrao: 2.2, capacidade_tanque_l: 300 }), 201);
  const troca = esperar(await api('patch', `/equipamentos/${cb.id}`, 'admin', { medidor: 'HORIMETRO' }), 200);
  assert.ok(troca.avisos.some((a) => /mudou de odômetro .* para horímetro/.test(a)));
  // Painel lista os alertas: graves primeiro
  const p = esperar(await api('get', `/obras/${o}/painel?de=2026-10-01&ate=2026-10-31`, 'admin'), 200);
  const cod = p.alertas.map((a) => a.codigo);
  assert.ok(cod.includes('MEDIDOR_TROCADO_SEM_PADRAO'), JSON.stringify(cod));
  assert.ok(cod.includes('LITROS_ACIMA_DO_TANQUE'));
  assert.ok(cod.includes('REGUA_ATRASADA'));
  assert.equal(p.alertas[0].gravidade, 'alta');
  // Corrigiu o padrão: o alerta some
  esperar(await api('patch', `/equipamentos/${cb.id}`, 'admin', { consumo_padrao: 5.5 }), 200);
  const p2 = esperar(await api('get', `/obras/${o}/painel?de=2026-10-01&ate=2026-10-31`, 'admin'), 200);
  assert.ok(!p2.alertas.some((a) => a.codigo === 'MEDIDOR_TROCADO_SEM_PADRAO'));
  // O celular recebe a capacidade do tanque para avisar antes de gravar
  const dados = esperar(await api('get', `/obras/${o}/app-dados`, 'admin'), 200);
  assert.equal(Number(dados.equipamentos.find((e) => e.codigo === 'EH-A').capacidade_tanque_l), 400);
});

test('27. importação da planilha MÉDIA DE ABASTECIMENTOS (outro formato)', async () => {
  const { planilhaMedia } = require('./planilhaAntiga');
  const o = esperar(await api('post', '/obras', 'admin', { codigo: 'OBRA-MED', nome: 'Obra formato média' }), 201).id;
  const enviar = (buf) => api('post', `/obras/${o}/importacao/analisar`, 'admin')
    .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buf);
  const conf = esperar(await enviar(planilhaMedia()), 200);
  assert.deepEqual(conf.problemas, []);
  assert.equal(conf.parametros.formato, 'MEDIA');
  assert.equal(conf.parametros.comboio_codigo, 'CL-07');
  assert.deepEqual(conf.linhas, { SALDO_INICIAL: 2, ENTRADA: 1, TRANSFERENCIA: 2, ABASTECIMENTO: 7, CORRECAO: 1, MEDICAO: 0 });
  const av = conf.avisos.join('\n');
  assert.match(av, /Comboio CL-07: 1 correç/); // recebeu mais do que cabe: fica explícito
  assert.match(av, /sem estar na ficha de nenhuma máquina/);
  assert.match(av, /Fichas sem nenhum abastecimento \(ignoradas\): CB-99/);
  const fim = esperar(await api('post', `/obras/${o}/importacao/confirmar`, 'admin', { token: conf.token, valores_nf: {} }), 200);
  assert.equal(fim.gravado, true);
  // Cadastro: horímetro, odômetro e "só litros" deduzidos das fichas; padrão estimado da própria ficha
  const eqs = esperar(await api('get', `/obras/${o}/equipamentos`, 'admin'), 200);
  const eq = (c) => eqs.find((e) => e.codigo === c);
  assert.equal(eq('EH-01').medidor, 'HORIMETRO');
  assert.equal(eq('EH-01').descricao, 'ESCAVADEIRA 320');
  assert.equal(eq('CA-01').medidor, 'ODOMETRO');
  assert.equal(eq('ON-01').medidor, 'NENHUM');
  assert.ok(eq('SEM-FICHA'));
  assert.ok(!eq('CB-99'));
  // Saldos finais batem com a conta: tanque 1000+5000-2000-300-3000; comboio 500+2000-1800+3000(-600 que não cabia)-100-200
  const s = Object.fromEntries((await db('v_saldo_reservatorio').where({ obra_id: o })).map((r) => [r.codigo, Number(r.saldo_l)]));
  assert.deepEqual(s, { 'TQ-01': 700, 'CL-07': 2800 });
});
