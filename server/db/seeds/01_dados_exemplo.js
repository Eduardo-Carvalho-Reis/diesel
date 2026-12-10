/**
 * Dados de exemplo para desenvolvimento: 1 obra, 1 tanque, 1 comboio, 2 equipamentos,
 * 1 fornecedor, motivos de correção e 3 usuários (admin, almoxarife, operador).
 * O SALDO INICIAL não é semeado: ele precisa ser uma medição real de régua, lançada pelo sistema.
 * Senhas vêm do .env (SEED_SENHA_*), nunca do código.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

exports.seed = async (knex) => {
  const senha = (nome) => {
    const v = process.env[`SEED_SENHA_${nome}`];
    if (!v) throw new Error(`Defina SEED_SENHA_${nome} no .env antes de rodar o seed.`);
    return bcrypt.hashSync(v, 10);
  };

  const [obraId] = await knex('obras').insert({ codigo: 'OBRA-01', nome: 'Obra Exemplo', cidade: 'Cidade', uf: 'SP' });

  await knex('reservatorios').insert([
    { obra_id: obraId, tipo: 'TANQUE', codigo: 'TQ-01', descricao: 'Tanque fixo', capacidade_l: 30000 },
    { obra_id: obraId, tipo: 'COMBOIO', codigo: 'CL-03', descricao: 'Comboio', capacidade_l: 5500 },
  ]);

  await knex('fornecedores').insert({ obra_id: obraId, nome: 'Fornecedor Exemplo' });
  await knex('centros_custo').insert({ obra_id: obraId, codigo: 'TER-01', descricao: 'Terraplenagem' });
  await knex('motivos_correcao').insert([
    { descricao: 'Erro de digitação em lançamento anterior' },
    { descricao: 'Diferença confirmada em medição de régua', exige_medicao: true },
    { descricao: 'Vazamento / perda constatada' },
    { descricao: 'Drenagem de água ou borra' },
    { descricao: 'Aferição de bomba ou medidor' },
    { descricao: 'Furto ou desvio constatado' },
  ]);

  const qr = () => crypto.randomBytes(16).toString('hex');
  await knex('equipamentos').insert([
    { codigo: 'ESC-01', descricao: 'Escavadeira hidráulica 20 t', categoria: 'Escavadeira',
      medidor: 'HORIMETRO', consumo_padrao: 18, obra_id: obraId, qr_token: qr() },
    { codigo: 'CB-01', descricao: 'Caminhão basculante 6x4', categoria: 'Caminhão', placa: 'ABC1D23',
      medidor: 'ODOMETRO', consumo_padrao: 2.2, obra_id: obraId, qr_token: qr() },
  ]);

  const [adminId] = await knex('usuarios').insert({ nome: 'Administrador', login: 'admin', senha_hash: senha('ADMIN'), admin: true });
  const [almoxId] = await knex('usuarios').insert({ nome: 'Almoxarife Exemplo', login: 'almox', senha_hash: senha('ALMOX') });
  const [operId] = await knex('usuarios').insert({ nome: 'Operador Comboio Exemplo', login: 'operador', senha_hash: senha('OPERADOR') });
  await knex('usuario_obras').insert([
    { usuario_id: adminId, obra_id: obraId, perfil: 'GESTOR' },
    { usuario_id: almoxId, obra_id: obraId, perfil: 'ALMOXARIFE' },
    { usuario_id: operId, obra_id: obraId, perfil: 'OPERADOR' },
  ]);
  await knex('operadores').insert({ obra_id: obraId, nome: 'Operador Exemplo', matricula: '0001' });
};
