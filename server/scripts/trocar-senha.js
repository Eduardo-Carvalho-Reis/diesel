/**
 * Troca a senha de um usuário pelo terminal, sem precisar entrar no sistema.
 * A senha é digitada escondida (aparecem só asteriscos) e não fica gravada em nenhum arquivo.
 * Uso (na pasta do projeto):  npm.cmd --prefix server run trocar-senha -- admin
 */
const bcrypt = require('bcryptjs');
const db = require('../src/db');
const auditoria = require('../src/services/auditoria');

function perguntarEscondido(texto) {
  return new Promise((resolve, reject) => {
    const entrada = process.stdin;
    if (!entrada.isTTY) { reject(new Error('Rode este comando num terminal (PowerShell).')); return; }
    process.stdout.write(texto);
    entrada.setRawMode(true); entrada.resume(); entrada.setEncoding('utf8');
    let valor = '';
    const aoDigitar = (teclas) => {
      for (const c of teclas) {
        if (c === '\r' || c === '\n') {
          entrada.setRawMode(false); entrada.pause(); entrada.removeListener('data', aoDigitar);
          process.stdout.write('\n'); resolve(valor); return;
        }
        if (c === '\u0003') { process.stdout.write('\nCancelado.\n'); process.exit(1); }
        if (c === '\u0008' || c === '\u007f') {
          if (valor.length) { valor = valor.slice(0, -1); process.stdout.write('\b \b'); }
        } else if (c >= ' ') { valor += c; process.stdout.write('*'); }
      }
    };
    entrada.on('data', aoDigitar);
  });
}

(async () => {
  const login = (process.argv[2] || 'admin').trim().toLowerCase();
  const u = await db('usuarios').whereRaw('LOWER(login) = ?', [login]).first();
  if (!u) throw new Error(`Usuário "${login}" não encontrado.`);
  console.log(`Trocar a senha de: ${u.nome} (login: ${u.login})`);
  const senha = await perguntarEscondido('Senha nova (mínimo 8 caracteres): ');
  if (senha.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres. Nada foi alterado.');
  if (senha.length > 100) throw new Error('Senha muito longa. Nada foi alterado.');
  const repetida = await perguntarEscondido('Repita a senha nova: ');
  if (senha !== repetida) throw new Error('As duas senhas não são iguais. Nada foi alterado.');

  const agora = new Date().toISOString().slice(0, 19).replace('T', ' ');
  await db.transaction(async (trx) => {
    await trx('usuarios').where({ id: u.id }).update({ senha_hash: await bcrypt.hash(senha, 10) });
    // Sessões abertas com a senha antiga deixam de valer
    await trx('refresh_tokens').where({ usuario_id: u.id }).whereNull('revogado_em').update({ revogado_em: agora });
    await auditoria.registrar(trx, { usuario: null, headers: {}, ip: 'terminal' }, {
      acao: 'TROCAR_SENHA', entidade: 'USUARIO', entidadeId: u.id, depois: { origem: 'comando trocar-senha no servidor' },
    });
  });
  console.log(`Senha de "${u.login}" trocada. Entre no sistema com a senha nova.`);
})()
  .catch((e) => { console.error(`\nErro: ${e.message}`); process.exitCode = 1; })
  .finally(() => db.destroy());
