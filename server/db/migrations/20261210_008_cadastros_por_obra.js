/**
 * 008 — Cada obra tem os próprios cadastros: uma obra não interfere na outra.
 *
 * Equipamentos, operadores, fornecedores e terceiros passam a pertencer a uma obra (obra_id).
 * O código do equipamento é único DENTRO da obra (duas obras podem ter "ESC-01"); CNPJ e matrícula também.
 * Uma máquina que muda de obra é cadastrada na obra nova: o histórico (e o horímetro) de cada obra fica separado.
 * Motivos de correção continuam valendo para a empresa toda.
 *
 * Registros existentes vão para a obra onde foram usados; sem uso, para a obra atual do equipamento
 * ou para a primeira obra. Um registro usado em mais de uma obra interrompe a migration com aviso.
 */
const USO = {
  equipamentos: `SELECT DISTINCT obra_id FROM movimentos WHERE equipamento_id = ?`,
  fornecedores: `SELECT obra_id FROM movimentos WHERE fornecedor_id = ? UNION SELECT obra_id FROM notas_fiscais WHERE fornecedor_id = ?`,
  operadores: `SELECT DISTINCT obra_id FROM movimentos WHERE operador_id = ?`,
  terceiros: `SELECT obra_id FROM equipamentos WHERE terceiro_id = ? AND obra_id IS NOT NULL UNION SELECT obra_id FROM operadores WHERE terceiro_id = ? AND obra_id IS NOT NULL`,
};

exports.up = async (knex) => {
  const primeira = (await knex('obras').min({ id: 'id' }).first()).id;
  for (const tabela of ['equipamentos', 'fornecedores', 'operadores', 'terceiros']) {
    await knex.schema.alterTable(tabela, (t) => { t.integer('obra_id').unsigned().nullable().after('id'); });
    for (const r of await knex(tabela).select('*')) {
      const binds = (USO[tabela].match(/\?/g) || []).map(() => r.id);
      const [usos] = await knex.raw(USO[tabela], binds);
      const obras = [...new Set(usos.map((u) => u.obra_id).filter(Boolean))];
      if (obras.length > 1) {
        throw new Error(`O cadastro ${tabela} #${r.id} (${r.codigo || r.nome}) foi usado nas obras ${obras.join(', ')}. Separe-o antes de migrar.`);
      }
      const obra = obras[0] || r.obra_atual_id || primeira;
      await knex(tabela).where({ id: r.id }).update({ obra_id: obra });
    }
  }
  await knex.raw('ALTER TABLE equipamentos DROP FOREIGN KEY equipamentos_obra_atual_id_foreign');
  await knex.schema.alterTable('equipamentos', (t) => {
    t.dropColumn('obra_atual_id');
    t.dropUnique(['codigo']);
  });
  await knex.schema.alterTable('fornecedores', (t) => { t.dropUnique(['cnpj']); });
  await knex.schema.alterTable('terceiros', (t) => { t.dropUnique(['cnpj']); });
  await knex.schema.alterTable('operadores', (t) => { t.dropUnique(['matricula']); });
  for (const [tabela, unico] of [['equipamentos', 'codigo'], ['fornecedores', 'cnpj'], ['terceiros', 'cnpj'], ['operadores', 'matricula']]) {
    await knex.raw(`ALTER TABLE ${tabela} MODIFY obra_id INT UNSIGNED NOT NULL`);
    await knex.schema.alterTable(tabela, (t) => {
      t.foreign('obra_id').references('obras.id');
      t.unique(['obra_id', unico]);
    });
  }
};

exports.down = async (knex) => {
  for (const [tabela, unico] of [['equipamentos', 'codigo'], ['fornecedores', 'cnpj'], ['terceiros', 'cnpj'], ['operadores', 'matricula']]) {
    await knex.schema.alterTable(tabela, (t) => {
      t.dropForeign(['obra_id']);
      t.dropUnique(['obra_id', unico]);
      t.unique([unico]);
    });
  }
  await knex.schema.alterTable('equipamentos', (t) => {
    t.integer('obra_atual_id').unsigned().nullable().references('obras.id');
  });
  await knex.raw('UPDATE equipamentos SET obra_atual_id = obra_id');
  for (const tabela of ['equipamentos', 'fornecedores', 'operadores', 'terceiros']) {
    await knex.schema.alterTable(tabela, (t) => { t.dropColumn('obra_id'); });
  }
};
