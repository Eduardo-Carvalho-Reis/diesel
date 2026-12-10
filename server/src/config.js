require('dotenv').config({ quiet: true });
const path = require('path');

const ambiente = process.env.NODE_ENV || 'development';
const jwtSecret = process.env.JWT_SECRET || '';
if (jwtSecret.length < 32) {
  throw new Error('Defina JWT_SECRET no .env com pelo menos 32 caracteres.');
}

module.exports = {
  ambiente,
  porta: Number(process.env.PORT || 3000),
  jwtSecret,
  acessoValidadeSeg: 15 * 60, // token de acesso: 15 minutos
  refreshValidadeDias: 30, // sessão no aparelho: 30 dias
  fusoObra: 'America/Sao_Paulo',
  toleranciaFuturoMin: 5, // aceita relógio do celular até 5 min adiantado
  // Fotos: pasta fora do banco (os testes usam uma pasta própria, apagada a cada execução)
  uploadDir: path.resolve(__dirname, '..', (process.env.UPLOAD_DIR || './uploads') + (ambiente === 'test' ? '-teste' : '')),
  fotoMaxBytes: 8 * 1024 * 1024,
  itensMaxSync: 200,
};
