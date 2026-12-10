/**
 * 011 — Equipamento "sem medidor" (alugados, terceiros, máquinas sem horímetro): o diesel é controlado
 * normalmente, mas sem leitura e sem cálculo de consumo. Nesse caso não há consumo padrão.
 */
exports.up = async (knex) => {
  await knex.raw('ALTER TABLE equipamentos DROP CONSTRAINT chk_equipamento_consumo');
  await knex.raw("ALTER TABLE equipamentos MODIFY medidor ENUM('HORIMETRO', 'ODOMETRO', 'NENHUM') NOT NULL, MODIFY consumo_padrao DECIMAL(8,2) NULL");
  await knex.raw(`ALTER TABLE equipamentos ADD CONSTRAINT chk_equipamento_consumo
    CHECK ((medidor = 'NENHUM' AND consumo_padrao IS NULL) OR (medidor <> 'NENHUM' AND consumo_padrao > 0))`);
};

exports.down = async (knex) => {
  await knex.raw('ALTER TABLE equipamentos DROP CONSTRAINT chk_equipamento_consumo');
  await knex.raw("UPDATE equipamentos SET medidor = 'HORIMETRO', consumo_padrao = 1 WHERE medidor = 'NENHUM'");
  await knex.raw("ALTER TABLE equipamentos MODIFY medidor ENUM('HORIMETRO', 'ODOMETRO') NOT NULL, MODIFY consumo_padrao DECIMAL(8,2) NOT NULL");
  await knex.raw('ALTER TABLE equipamentos ADD CONSTRAINT chk_equipamento_consumo CHECK (consumo_padrao > 0)');
};
