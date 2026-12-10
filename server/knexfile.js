require('dotenv').config({ quiet: true });
const fs = require('fs');

// TLS: com DB_SSL_CA o certificado do servidor é verificado (obrigatório fora do localhost).
// Em 127.0.0.1/localhost a conexão não sai da máquina, então aceita o certificado autogerado do MySQL.
function ssl() {
  const host = process.env.DB_HOST || '127.0.0.1';
  if (process.env.DB_SSL_CA) return { ca: fs.readFileSync(process.env.DB_SSL_CA), rejectUnauthorized: true };
  if (['127.0.0.1', 'localhost', '::1'].includes(host)) return { rejectUnauthorized: false };
  throw new Error('Banco remoto: defina DB_SSL_CA com o certificado da autoridade do servidor MariaDB/MySQL.');
}

const base = {
  client: 'mysql2', // o driver mysql2 funciona com MariaDB
  connection: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'controle_diesel',
    charset: 'utf8mb4',
    ssl: ssl(),
    timezone: 'local', // DATETIME guardado no horário local da obra (America/Sao_Paulo)
    dateStrings: true, // DATE e DATETIME como texto 'AAAA-MM-DD HH:MM:SS' (sem conversão de fuso)
    decimalNumbers: true, // a API compara e soma sempre em centilitros inteiros (utils/num.js)
  },
  pool: { min: 0, max: 10 },
  migrations: { directory: './db/migrations', tableName: 'knex_migrations' },
  seeds: { directory: './db/seeds' },
};

module.exports = {
  development: base,
  test: { ...base, connection: { ...base.connection, database: process.env.DB_NAME_TEST || 'controle_diesel_test' } },
  production: base,
};
