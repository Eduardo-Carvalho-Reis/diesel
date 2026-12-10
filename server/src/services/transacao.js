const { AsyncLocalStorage } = require('node:async_hooks');
const db = require('../db');

/**
 * Transação de escrita. READ COMMITTED é obrigatório aqui: depois de esperar a trava do
 * reservatório (FOR UPDATE), cada SELECT precisa enxergar o que a transação concorrente acabou
 * de gravar. Em REPEATABLE READ (padrão do InnoDB) a transação poderia ler uma "foto" antiga
 * e aprovar um lançamento que já não cabe no saldo.
 *
 * Dentro de uma transacaoUnica() (importação), cada lançamento usa a transação de fora: tudo é
 * gravado junto no fim, ou nada é gravado se uma linha falhar.
 */
const externa = new AsyncLocalStorage();
const opcoes = { isolationLevel: 'read committed' };

const transacao = (fn) => {
  const trx = externa.getStore();
  return trx ? fn(trx) : db.transaction(fn, opcoes);
};

/** Uma transação só para várias operações (cada serviço chamado dentro dela participa dela). */
const transacaoUnica = (fn) => db.transaction((trx) => externa.run(trx, () => fn(trx)), opcoes);

/** Roda fn usando trx como a transação de fora (ex.: um savepoint da importação). */
const comTransacao = (trx, fn) => externa.run(trx, fn);

module.exports = { transacao, transacaoUnica, comTransacao };
