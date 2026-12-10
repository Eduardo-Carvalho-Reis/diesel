/**
 * Fase 4: a foto é enviada antes do lançamento (o celular tira a foto offline e manda primeiro);
 * o lançamento depois cita o anexo, que então é vinculado. Até lá, entidade fica NULL.
 */
exports.up = async (knex) => {
  await knex.schema.alterTable('anexos', (t) => {
    t.integer('obra_id').unsigned().nullable().references('obras.id').after('id');
    t.string('client_uuid', 36).nullable().unique();
  });
  await knex.raw("ALTER TABLE anexos MODIFY entidade ENUM('MOVIMENTO','MEDICAO','NOTA_FISCAL') NULL, MODIFY entidade_id BIGINT UNSIGNED NULL");
  await knex.raw('ALTER TABLE anexos ADD CONSTRAINT chk_anexo_vinculo CHECK ((entidade IS NULL) = (entidade_id IS NULL))');
  // Um anexo vinculado não muda mais de dono, e o arquivo nunca é trocado.
  await knex.raw(`
    CREATE TRIGGER trg_anexos_bu BEFORE UPDATE ON anexos FOR EACH ROW
    BEGIN
      IF OLD.entidade IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Anexo já vinculado não pode ser alterado.';
      END IF;
      IF NEW.caminho <> OLD.caminho OR NEW.sha256 <> OLD.sha256 OR NEW.tamanho_bytes <> OLD.tamanho_bytes THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'O arquivo de um anexo não pode ser trocado.';
      END IF;
    END`);
  await knex.raw(`
    CREATE TRIGGER trg_anexos_bd BEFORE DELETE ON anexos FOR EACH ROW
    BEGIN
      IF OLD.entidade IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Anexo vinculado não pode ser apagado.';
      END IF;
    END`);
};

exports.down = async (knex) => {
  await knex.raw('DROP TRIGGER IF EXISTS trg_anexos_bu');
  await knex.raw('DROP TRIGGER IF EXISTS trg_anexos_bd');
  await knex.raw('ALTER TABLE anexos DROP CHECK chk_anexo_vinculo');
  await knex('anexos').whereNull('entidade').del();
  await knex.raw("ALTER TABLE anexos MODIFY entidade ENUM('MOVIMENTO','MEDICAO','NOTA_FISCAL') NOT NULL, MODIFY entidade_id BIGINT UNSIGNED NOT NULL");
  await knex.schema.alterTable('anexos', (t) => {
    t.dropForeign(['obra_id']);
    t.dropColumn('obra_id');
    t.dropUnique(['client_uuid']);
    t.dropColumn('client_uuid');
  });
};
