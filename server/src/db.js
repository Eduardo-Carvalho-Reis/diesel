const { ambiente } = require('./config');
const configuracoes = require('../knexfile');

module.exports = require('knex')(configuracoes[ambiente] || configuracoes.development);
