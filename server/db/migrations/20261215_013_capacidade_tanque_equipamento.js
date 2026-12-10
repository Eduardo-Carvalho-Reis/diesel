/**
 * 013 — Capacidade do tanque de cada equipamento: abastecimento acima do que cabe no tanque
 * (ou um 2º abastecimento que não caberia pelo tempo trabalhado) só entra com justificativa e gera alerta.
 */
exports.up = (knex) => knex.schema.alterTable('equipamentos', (t) => { t.decimal('capacidade_tanque_l', 10, 2).nullable(); })
  .then(() => knex.raw('ALTER TABLE equipamentos ADD CONSTRAINT chk_equip_capacidade_tanque CHECK (capacidade_tanque_l IS NULL OR capacidade_tanque_l > 0)'));
exports.down = (knex) => knex.raw('ALTER TABLE equipamentos DROP CHECK chk_equip_capacidade_tanque')
  .then(() => knex.schema.alterTable('equipamentos', (t) => { t.dropColumn('capacidade_tanque_l'); }));
