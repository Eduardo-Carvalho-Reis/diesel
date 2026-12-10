/**
 * 009 — Formato do reservatório (arqueamento): o sistema calcula os litros pela altura da régua.
 * Medidas internas em cm. Sem formato (NENHUM), o volume continua sendo digitado.
 * A conta fica em web/src/arqueamento.js (a mesma no servidor, nas telas e no celular).
 */
exports.up = async (knex) => {
  await knex.schema.alterTable('reservatorios', (t) => {
    t.enu('formato', ['NENHUM', 'RETANGULAR', 'RETANGULAR_FUNDO_CURVO', 'CILINDRO_DEITADO', 'CILINDRO_EM_PE', 'TABELA']).notNullable().defaultTo('NENHUM');
    t.decimal('comprimento_cm', 8, 1);
    t.decimal('largura_cm', 8, 1);
    t.decimal('altura_cm', 8, 1);
    t.decimal('curva_cm', 8, 1); // altura da parte curva do fundo
    t.decimal('diametro_cm', 8, 1);
    t.text('tabela_arqueamento'); // "cm;litros", uma linha por ponto
  });
};

exports.down = async (knex) => {
  await knex.schema.alterTable('reservatorios', (t) => {
    t.dropColumn('formato'); t.dropColumn('comprimento_cm'); t.dropColumn('largura_cm'); t.dropColumn('altura_cm');
    t.dropColumn('curva_cm'); t.dropColumn('diametro_cm'); t.dropColumn('tabela_arqueamento');
  });
};
