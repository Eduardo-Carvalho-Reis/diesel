/**
 * 006 — Um reservatório pode começar VAZIO: o saldo inicial (medição de régua) pode ser 0 L.
 * Os demais movimentos continuam exigindo litros > 0.
 */
exports.up = (knex) =>
  knex.schema.raw(
    `ALTER TABLE movimentos
       DROP CONSTRAINT chk_movimento_litros,
       ADD CONSTRAINT chk_movimento_litros CHECK (litros > 0 OR (tipo = 'SALDO_INICIAL' AND litros = 0))`
  );

exports.down = (knex) =>
  knex.schema.raw(
    `ALTER TABLE movimentos
       DROP CONSTRAINT chk_movimento_litros,
       ADD CONSTRAINT chk_movimento_litros CHECK (litros > 0)`
  );
