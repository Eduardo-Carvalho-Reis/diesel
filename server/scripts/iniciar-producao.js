/**
 * Prepara um banco de produção vazio: cria o usuário administrador (sem senha válida) e os motivos de correção.
 * NÃO cria obra, equipamento nem dado de exemplo. Depois rode "npm run trocar-senha -- admin" para definir a senha.
 * Só age se o banco ainda não tiver nenhum usuário (rodar de novo não estraga nada).
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../src/db');

(async () => {
  const n = await db('usuarios').count({ n: '*' }).first();
  if (Number(n.n) > 0) { console.log('O banco já tem usuários: nada foi feito.'); return; }
  await db.transaction(async (trx) => {
    const motivos = await trx('motivos_correcao').count({ n: '*' }).first();
    if (Number(motivos.n) === 0) {
      await trx('motivos_correcao').insert([
        { descricao: 'Erro de digitação em lançamento anterior' },
        { descricao: 'Diferença confirmada em medição de régua', exige_medicao: true },
        { descricao: 'Vazamento / perda constatada' },
        { descricao: 'Drenagem de água ou borra' },
        { descricao: 'Aferição de bomba ou medidor' },
        { descricao: 'Furto ou desvio constatado' },
      ]);
    }
    // Senha aleatória descartada: ninguém entra até o "trocar-senha" definir a senha de verdade
    await trx('usuarios').insert({ nome: 'Administrador', login: 'admin', admin: true, senha_hash: bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10) });
  });
  console.log('Administrador "admin" criado. Agora defina a senha: npm run trocar-senha -- admin');
})()
  .catch((e) => { console.error(`Erro: ${e.message}`); process.exitCode = 1; })
  .finally(() => db.destroy());
