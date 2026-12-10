const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const { tratadorDeErros, erro } = require('./errors');
const { autenticar } = require('./middleware/auth');

function criarApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(helmet({
    contentSecurityPolicy: { directives: { 'img-src': ["'self'", 'data:', 'blob:'] } }, // blob: = prévia da foto antes de enviar
  }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/v1/saude', (req, res) => res.json({ ok: true }));
  app.use('/api/v1/auth', require('./routes/auth'));
  app.use('/api/v1', autenticar, require('./routes/cadastros'), require('./routes/operacao'), require('./routes/anexos'), require('./routes/campo'), require('./routes/relatorios'), require('./routes/importacao'));

  // Telas (web/dist, gerado por "npm run build" na pasta web): servidas pelo mesmo servidor da API.
  const telas = path.join(__dirname, '..', '..', 'web', 'dist');
  if (fs.existsSync(path.join(telas, 'index.html'))) {
    // O service worker precisa ser conferido sempre (é ele que atualiza o app do celular)
    app.get('/celular/sw.js', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(telas, 'celular', 'sw.js')));
    app.use(express.static(telas, { index: false, maxAge: '1h' }));
    app.get(/^\/celular(\/.*)?$/, (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(telas, 'celular', 'index.html')));
    app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(telas, 'index.html')));
  }

  app.use((req, res, next) => next(erro.naoEncontrado('Rota não encontrada.')));
  app.use(tratadorDeErros);
  return app;
}

module.exports = { criarApp };
