/**
 * 010 — O administrador pode desfazer (estornar) um saldo inicial enquanto o reservatório não tiver
 * nenhum outro lançamento. O saldo inicial desfeito continua no histórico, marcado como "desfeito",
 * e deixa de ocupar a vaga de "um saldo inicial por reservatório"; o reservatório pode receber outro.
 * Saldo inicial de 0 L gera estorno de 0 L: a regra de litros passa a aceitar isso.
 */
exports.up = async (knex) => {
  await knex.raw(`ALTER TABLE movimentos
    DROP CONSTRAINT chk_movimento_litros,
    ADD CONSTRAINT chk_movimento_litros CHECK (litros > 0 OR (tipo IN ('SALDO_INICIAL', 'ESTORNO') AND litros = 0))`);
  await knex.raw('ALTER TABLE movimentos ADD COLUMN saldo_inicial_desfeito BOOLEAN NOT NULL DEFAULT FALSE');
  await knex.raw('ALTER TABLE movimentos DROP INDEX uq_movimento_saldo_inicial, DROP COLUMN saldo_inicial_de');
  await knex.raw(`ALTER TABLE movimentos
    ADD COLUMN saldo_inicial_de INT UNSIGNED AS (IF(tipo = 'SALDO_INICIAL' AND NOT saldo_inicial_desfeito, reservatorio_destino_id, NULL)) STORED,
    ADD UNIQUE KEY uq_movimento_saldo_inicial (saldo_inicial_de)`);
  await knex.raw('ALTER TABLE medicoes ADD COLUMN desfeita BOOLEAN NOT NULL DEFAULT FALSE');
  await knex.raw('ALTER TABLE medicoes DROP INDEX uq_medicao_inicial, DROP COLUMN inicial_de_reservatorio');
  await knex.raw(`ALTER TABLE medicoes
    ADD COLUMN inicial_de_reservatorio INT UNSIGNED AS (IF(tipo = 'INICIAL' AND NOT desfeita, reservatorio_id, NULL)) STORED,
    ADD UNIQUE KEY uq_medicao_inicial (inicial_de_reservatorio)`);
  // Medição desfeita não impede relançar no mesmo horário
  await knex.raw(`ALTER TABLE medicoes
    ADD COLUMN data_hora_valida DATETIME AS (IF(desfeita, NULL, data_hora)) STORED,
    ADD UNIQUE KEY uq_medicao_res_data (reservatorio_id, data_hora_valida)`);
  await knex.raw('ALTER TABLE medicoes DROP INDEX medicoes_reservatorio_id_data_hora_unique');
};

exports.down = async (knex) => {
  await knex.raw('ALTER TABLE medicoes ADD UNIQUE KEY medicoes_reservatorio_id_data_hora_unique (reservatorio_id, data_hora)');
  await knex.raw('ALTER TABLE medicoes DROP INDEX uq_medicao_res_data, DROP COLUMN data_hora_valida');
  await knex.raw('ALTER TABLE medicoes DROP INDEX uq_medicao_inicial, DROP COLUMN inicial_de_reservatorio');
  await knex.raw(`ALTER TABLE medicoes
    ADD COLUMN inicial_de_reservatorio INT UNSIGNED AS (IF(tipo = 'INICIAL', reservatorio_id, NULL)) STORED,
    ADD UNIQUE KEY uq_medicao_inicial (inicial_de_reservatorio)`);
  await knex.raw('ALTER TABLE medicoes DROP COLUMN desfeita');
  await knex.raw('ALTER TABLE movimentos DROP INDEX uq_movimento_saldo_inicial, DROP COLUMN saldo_inicial_de');
  await knex.raw(`ALTER TABLE movimentos
    ADD COLUMN saldo_inicial_de INT UNSIGNED AS (IF(tipo = 'SALDO_INICIAL', reservatorio_destino_id, NULL)) STORED,
    ADD UNIQUE KEY uq_movimento_saldo_inicial (saldo_inicial_de)`);
  await knex.raw('ALTER TABLE movimentos DROP COLUMN saldo_inicial_desfeito');
  await knex.raw(`ALTER TABLE movimentos
    DROP CONSTRAINT chk_movimento_litros,
    ADD CONSTRAINT chk_movimento_litros CHECK (litros > 0 OR (tipo = 'SALDO_INICIAL' AND litros = 0))`);
};
