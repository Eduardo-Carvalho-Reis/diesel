/**
 * 002 — Cadastros: reservatórios (tanques e comboios), equipamentos, terceiros,
 * operadores, fornecedores, centros de custo e motivos de correção.
 */
exports.up = (knex) =>
  knex.schema
    .createTable('reservatorios', (t) => {
      t.increments('id').unsigned().primary();
      t.integer('obra_id').unsigned().notNullable().references('obras.id');
      t.enu('tipo', ['TANQUE', 'COMBOIO']).notNullable();
      t.string('codigo', 20).notNullable(); // ex.: TQ-01, CL-03
      t.string('descricao', 120);
      t.decimal('capacidade_l', 12, 2).notNullable();
      t.boolean('ativo').notNullable().defaultTo(true);
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
      t.unique(['obra_id', 'codigo']);
      // Saldo NÃO é coluna: é sempre calculado a partir de movimentos (v_saldo_reservatorio).
    })
    .raw('ALTER TABLE reservatorios ADD CONSTRAINT chk_reservatorio_capacidade CHECK (capacidade_l > 0)')

    .createTable('terceiros', (t) => {
      t.increments('id').unsigned().primary();
      t.string('nome', 120).notNullable();
      t.string('cnpj', 18).nullable().unique();
      t.string('contato', 120);
      t.boolean('ativo').notNullable().defaultTo(true);
    })
    .createTable('fornecedores', (t) => {
      t.increments('id').unsigned().primary();
      t.string('nome', 120).notNullable();
      t.string('cnpj', 18).nullable().unique();
      t.boolean('ativo').notNullable().defaultTo(true);
    })
    .createTable('operadores', (t) => {
      t.increments('id').unsigned().primary();
      t.string('nome', 120).notNullable();
      t.string('matricula', 30).nullable().unique();
      t.integer('terceiro_id').unsigned().nullable().references('terceiros.id');
      t.boolean('ativo').notNullable().defaultTo(true);
    })
    .createTable('centros_custo', (t) => {
      t.increments('id').unsigned().primary();
      t.integer('obra_id').unsigned().notNullable().references('obras.id');
      t.string('codigo', 20).notNullable();
      t.string('descricao', 120).notNullable();
      t.boolean('ativo').notNullable().defaultTo(true);
      t.unique(['obra_id', 'codigo']);
    })
    .createTable('motivos_correcao', (t) => {
      t.increments('id').unsigned().primary();
      t.string('descricao', 120).notNullable().unique();
      t.boolean('exige_medicao').notNullable().defaultTo(false);
      t.boolean('ativo').notNullable().defaultTo(true);
    })
    .createTable('equipamentos', (t) => {
      t.increments('id').unsigned().primary();
      t.string('codigo', 20).notNullable().unique(); // ex.: ESC-01
      t.string('descricao', 120).notNullable();
      t.string('categoria', 60);
      t.string('placa', 10).nullable();
      t.enu('medidor', ['HORIMETRO', 'ODOMETRO']).notNullable();
      t.decimal('consumo_padrao', 8, 2).notNullable(); // L/h (horímetro) ou km/L (odômetro)
      t.enu('propriedade', ['PROPRIO', 'TERCEIRO']).notNullable().defaultTo('PROPRIO');
      t.integer('terceiro_id').unsigned().nullable().references('terceiros.id');
      t.integer('obra_atual_id').unsigned().nullable().references('obras.id');
      t.string('qr_token', 32).notNullable().unique(); // conteúdo do QR code colado no equipamento
      t.boolean('ativo').notNullable().defaultTo(true);
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
    })
    .raw(
      `ALTER TABLE equipamentos
         ADD CONSTRAINT chk_equipamento_consumo CHECK (consumo_padrao > 0),
         ADD CONSTRAINT chk_equipamento_terceiro CHECK (propriedade = 'PROPRIO' OR terceiro_id IS NOT NULL)`
    );

exports.down = (knex) =>
  knex.schema
    .dropTableIfExists('equipamentos')
    .dropTableIfExists('motivos_correcao')
    .dropTableIfExists('centros_custo')
    .dropTableIfExists('operadores')
    .dropTableIfExists('fornecedores')
    .dropTableIfExists('terceiros')
    .dropTableIfExists('reservatorios');
