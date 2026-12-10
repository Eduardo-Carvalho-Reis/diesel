const { porta } = require('./config');
const { criarApp } = require('./app');

// HOST=127.0.0.1 em produção: só o proxy HTTPS (Caddy) da própria máquina fala com a API
const host = process.env.HOST || undefined;
criarApp().listen(porta, host, () => {
  console.log(`API do Controle de Diesel em http://localhost:${porta}/api/v1`);
});
