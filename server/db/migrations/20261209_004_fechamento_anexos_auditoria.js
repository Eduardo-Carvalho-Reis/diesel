/**
 * 004 — Fechamento diário (fotografia do dia ao ser fechado pelo gestor),
 * anexos (fotos de horímetro, bomba, NF, régua) e trilha de auditoria.
 */
exports.up = (knex) =>
  knex.schema
    .createTable('fechamentos_diarios', (t) => {
      t.increments('id').unsigned().primary();
      t.integer('obra_id').unsigned().notNullable().references('obras.id');
      t.integer('reservatorio_id').unsigned().notNullable().references('reservatorios.id');
      t.date('data').notNullable();
      t.enu('status', ['FECHADO', 'REABERTO']).notNullable().defaultTo('FECHADO');
      t.decimal('saldo_inicial_l', 12, 2).notNullable();
      t.decimal('entradas_l', 12, 2).notNullable();
      t.decimal('saidas_l', 12, 2).notNullable();
      t.decimal('correcoes_l', 12, 2).notNullable(); // líquido ±
      t.decimal('saldo_final_l', 12, 2).notNullable();
      t.decimal('medido_l', 12, 2).nullable(); // última régua do dia
      t.decimal('diferenca_medicao_l', 12, 2).nullable();
      t.enu('situacao', ['OK', 'ALERTA_MEDICAO', 'SEM_MEDICAO', 'SALDO_NEGATIVO', 'ACIMA_CAPACIDADE']).notNullable();
      t.integer('fechado_por_id').unsigned().notNullable().references('usuarios.id');
      t.datetime('fechado_em').notNullable();
      t.integer('reaberto_por_id').unsigned().nullable().references('usuarios.id');
      t.datetime('reaberto_em').nullable();
      t.string('motivo_reabertura', 500);
      t.unique(['reservatorio_id', 'data']);
      t.index(['obra_id', 'data']);
    })
    .createTable('anexos', (t) => {
      t.bigIncrements('id').unsigned().primary();
      t.enu('entidade', ['MOVIMENTO', 'MEDICAO', 'NOTA_FISCAL']).notNullable();
      t.bigInteger('entidade_id').unsigned().notNullable();
      t.enu('categoria', ['HORIMETRO', 'BOMBA', 'NOTA_FISCAL', 'REGUA', 'OUTRO']).notNullable();
      t.string('nome_arquivo', 200).notNullable();
      t.string('caminho', 300).notNullable(); // caminho relativo no armazenamento de arquivos
      t.string('mime', 80).notNullable();
      t.integer('tamanho_bytes').unsigned().notNullable();
      t.string('sha256', 64).notNullable();
      t.integer('criado_por_id').unsigned().notNullable().references('usuarios.id');
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
      t.index(['entidade', 'entidade_id']);
    })
    .createTable('auditoria', (t) => {
      t.bigIncrements('id').unsigned().primary();
      t.integer('usuario_id').unsigned().nullable().references('usuarios.id');
      t.integer('obra_id').unsigned().nullable().references('obras.id');
      t.string('acao', 40).notNullable(); // CRIAR, ALTERAR, APROVAR, REJEITAR, ESTORNAR, FECHAR_DIA, LOGIN...
      t.string('entidade', 40).notNullable();
      t.string('entidade_id', 40).nullable();
      t.json('dados_antes').nullable();
      t.json('dados_depois').nullable();
      t.string('ip', 45);
      t.string('user_agent', 255);
      t.datetime('criado_em', { precision: 3 }).notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP(3)'));
      t.index(['entidade', 'entidade_id']);
      t.index(['obra_id', 'criado_em']);
    });

exports.down = (knex) =>
  knex.schema
    .dropTableIfExists('auditoria')
    .dropTableIfExists('anexos')
    .dropTableIfExists('fechamentos_diarios');
