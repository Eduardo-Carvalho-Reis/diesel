/**
 * 001 — Obras, usuários, vínculo usuário×obra (perfil por obra) e refresh tokens.
 * Cada migration devolve UMA cadeia do schema builder, para que
 * `npm run db:sql` consiga imprimir o SQL sem conectar ao banco.
 */
exports.up = (knex) =>
  knex.schema
    .createTable('obras', (t) => {
      t.increments('id').unsigned().primary();
      t.string('codigo', 20).notNullable().unique();
      t.string('nome', 120).notNullable();
      t.string('cidade', 80);
      t.string('uf', 2);
      t.boolean('ativo').notNullable().defaultTo(true);
      // Parâmetros herdados da aba Cadastro da planilha
      t.decimal('tolerancia_medicao_l', 10, 2).notNullable().defaultTo(100);
      t.decimal('tolerancia_medicao_pct', 6, 4).notNullable().defaultTo(0.01); // 1%
      t.decimal('tolerancia_consumo_pct', 6, 4).notNullable().defaultTo(0.2); // ±20%
      t.decimal('limite_correcao_sem_aprovacao_l', 10, 2).notNullable().defaultTo(50);
      t.boolean('exige_foto_abastecimento').notNullable().defaultTo(false);
      t.boolean('exige_foto_entrada').notNullable().defaultTo(true);
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
      t.timestamp('atualizado_em').nullable();
    })
    .createTable('usuarios', (t) => {
      t.increments('id').unsigned().primary();
      t.string('nome', 120).notNullable();
      t.string('login', 40).notNullable().unique();
      t.string('email', 160).nullable().unique();
      t.string('senha_hash', 255).notNullable();
      t.boolean('admin').notNullable().defaultTo(false);
      t.boolean('ativo').notNullable().defaultTo(true);
      t.datetime('ultimo_login_em').nullable();
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
      t.timestamp('atualizado_em').nullable();
    })
    .createTable('usuario_obras', (t) => {
      t.integer('usuario_id').unsigned().notNullable().references('usuarios.id');
      t.integer('obra_id').unsigned().notNullable().references('obras.id');
      t.enu('perfil', ['GESTOR', 'ALMOXARIFE', 'OPERADOR']).notNullable();
      t.primary(['usuario_id', 'obra_id']);
    })
    .createTable('refresh_tokens', (t) => {
      t.bigIncrements('id').unsigned().primary();
      t.integer('usuario_id').unsigned().notNullable().references('usuarios.id');
      t.string('token_hash', 128).notNullable().unique();
      t.string('dispositivo', 160);
      t.datetime('expira_em').notNullable();
      t.datetime('revogado_em').nullable();
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
    });

exports.down = (knex) =>
  knex.schema
    .dropTableIfExists('refresh_tokens')
    .dropTableIfExists('usuario_obras')
    .dropTableIfExists('usuarios')
    .dropTableIfExists('obras');
