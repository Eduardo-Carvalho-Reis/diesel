/**
 * 012 — Horímetro/odômetro quebrado: o gestor marca no cadastro e os abastecimentos entram sem leitura
 * (com justificativa automática) até o conserto. O trecho sem leitura fica fora do cálculo de consumo.
 */
exports.up = (knex) => knex.schema.alterTable('equipamentos', (t) => { t.boolean('medidor_quebrado').notNullable().defaultTo(false); });
exports.down = (knex) => knex.schema.alterTable('equipamentos', (t) => { t.dropColumn('medidor_quebrado'); });
