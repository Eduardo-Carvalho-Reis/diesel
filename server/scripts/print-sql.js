/**
 * Imprime o SQL de todas as migrations (up) sem conectar ao banco.
 * Uso: npm run db:sql > ../docs/schema.sql
 */
const fs = require('fs');
const path = require('path');
const knex = require('knex')({ client: 'mysql2' });

/** knex "de mentira": devolve os construtores normais, mas "await" guarda o SQL em vez de executar. */
function gravador(sqls) {
  const gravar = (b) => { b.then = (ok, erro) => { sqls.push(b.toString()); return Promise.resolve([]).then(ok, erro); }; return b; };
  const fake = (tabela) => gravar(knex(tabela));
  Object.defineProperty(fake, 'schema', { get: () => gravar(knex.schema) });
  fake.raw = (...a) => gravar(knex.raw(...a));
  fake.fn = knex.fn;
  return fake;
}

(async () => {
  const dir = path.join(__dirname, '..', 'db', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
  let out = '-- SQL gerado a partir das migrations Knex (MariaDB 10.6+ / MySQL 8.0.16+)\n';
  for (const f of files) {
    const sqls = [];
    await require(path.join(dir, f)).up(gravador(sqls));
    out += `\n-- ===================== ${f} =====================\n${sqls.map((s) => s.trim().replace(/;?$/, ';')).join('\n')}\n`;
  }
  process.stdout.write(out);
  await knex.destroy();
})();
