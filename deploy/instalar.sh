#!/usr/bin/env bash
# =============================================================================
# Instala o Controle de Diesel num VPS Ubuntu 22.04 ou 24.04 (rodar como root).
#
#   Uso, dentro da pasta do projeto copiada para o VPS:
#     sudo bash deploy/instalar.sh diesel.seudominio.com.br
#
# O que faz:
#   - instala Node.js 20, MySQL 8 e Caddy (HTTPS automático com Let's Encrypt);
#   - firewall: só SSH (22), HTTP (80) e HTTPS (443) abertos; banco e API só na própria máquina;
#   - usuário de sistema "diesel" sem login, que só consegue gravar na pasta de fotos;
#   - dois usuários no banco: um para o sistema (só ler e gravar dados) e outro só para
#     atualizar a estrutura e fazer backup;
#   - senhas e segredos gerados na hora, guardados em /etc/controle-diesel (só root lê);
#   - banco ZERADO: só o administrador, sem obra nem dados de exemplo;
#   - backup diário automático às 02:30 (banco + fotos), guardando 30 dias.
#
# Pode rodar de novo (para corrigir algo): não apaga dados nem troca senhas já criadas.
# =============================================================================
set -euo pipefail

DOMINIO="${1:-}"
[[ -n "$DOMINIO" ]] || { echo "Uso: sudo bash deploy/instalar.sh diesel.seudominio.com.br"; exit 1; }
[[ $EUID -eq 0 ]] || { echo "Rode como root (sudo)."; exit 1; }
ORIGEM="$(cd "$(dirname "$0")/.." && pwd)"
[[ -f "$ORIGEM/server/package.json" && -f "$ORIGEM/web/package.json" ]] || { echo "Rode de dentro da pasta do projeto."; exit 1; }

APP=/opt/controle-diesel          # código (só leitura para o sistema)
DADOS=/var/lib/controle-diesel    # fotos (única pasta em que o sistema grava)
CONF=/etc/controle-diesel         # senhas e segredos
BACKUP=/var/backups/controle-diesel
BANCO=controle_diesel

passo() { echo; echo "==> $*"; }
segredo() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "$1"; }

passo "1/9 Pacotes do sistema"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q curl ca-certificates gnupg ufw rsync gzip openssl age debian-keyring debian-archive-keyring apt-transport-https mysql-server
if ! command -v node >/dev/null || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y -q nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -y -q caddy
fi
timedatectl set-timezone America/Sao_Paulo || true

passo "2/9 Firewall (só SSH, HTTP e HTTPS)"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

passo "3/9 Usuário de sistema e pastas com permissão mínima"
id diesel >/dev/null 2>&1 || useradd --system --home-dir "$APP" --shell /usr/sbin/nologin diesel
install -d -m 755 -o root -g root "$APP"
install -d -m 750 -o diesel -g diesel "$DADOS" "$DADOS/uploads"
install -d -m 750 -o root -g diesel "$CONF"
install -d -m 700 -o root -g root "$BACKUP"

passo "4/9 Banco de dados MySQL (só na própria máquina)"
cat > /etc/mysql/mysql.conf.d/60-controle-diesel.cnf <<'CNF'
[mysqld]
bind-address = 127.0.0.1
mysqlx = 0
character-set-server = utf8mb4
collation-server = utf8mb4_unicode_ci
default-time-zone = '-03:00'
# Os gatilhos de proteção (lançamento não pode ser apagado) são criados com o log binário ligado
log_bin_trust_function_creators = 1
binlog_expire_logs_seconds = 604800
CNF
systemctl restart mysql
if [[ ! -f "$CONF/app.env" ]]; then
  SENHA_APP="$(segredo 32)"; SENHA_MIGRA="$(segredo 32)"; JWT="$(segredo 64)"
  mysql <<SQL
CREATE DATABASE IF NOT EXISTS $BANCO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'diesel_app'@'localhost' IDENTIFIED BY '$SENHA_APP';
CREATE USER IF NOT EXISTS 'diesel_migra'@'localhost' IDENTIFIED BY '$SENHA_MIGRA';
ALTER USER 'diesel_app'@'localhost' IDENTIFIED BY '$SENHA_APP' REQUIRE SSL;
ALTER USER 'diesel_migra'@'localhost' IDENTIFIED BY '$SENHA_MIGRA' REQUIRE SSL;
-- O sistema só lê e grava dados: não cria, altera nem apaga tabelas, gatilhos ou visões
GRANT SELECT, INSERT, UPDATE, DELETE ON $BANCO.* TO 'diesel_app'@'localhost';
-- Estrutura (atualizações de versão) e backup
GRANT ALL PRIVILEGES ON $BANCO.* TO 'diesel_migra'@'localhost';
GRANT PROCESS ON *.* TO 'diesel_migra'@'localhost';
FLUSH PRIVILEGES;
SQL
  # Segredos do sistema: root grava, o usuário diesel só lê
  umask 027
  cat > "$CONF/app.env" <<ENV
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=$BANCO
DB_USER=diesel_app
DB_PASSWORD=$SENHA_APP
JWT_SECRET=$JWT
UPLOAD_DIR=$DADOS/uploads
ENV
  chown root:diesel "$CONF/app.env"; chmod 640 "$CONF/app.env"
  # Usuário de estrutura e backup: só root lê
  umask 077
  cat > "$CONF/migra.env" <<ENV
DB_USER=diesel_migra
DB_PASSWORD=$SENHA_MIGRA
ENV
  cat > "$CONF/backup.cnf" <<ENV
[client]
user=diesel_migra
password=$SENHA_MIGRA
host=127.0.0.1
ssl-mode=REQUIRED
ENV
  chmod 600 "$CONF/migra.env" "$CONF/backup.cnf"
  umask 022
else
  echo "Banco e senhas já existiam: mantidos."
fi

passo "5/9 Código do sistema e telas"
rsync -a --delete --exclude node_modules --exclude '.env' --exclude 'uploads*' --exclude '.git' --exclude '.claude' \
  --exclude '*.xlsx' --exclude 'server/db/setup-mysql-local.sql' "$ORIGEM/" "$APP/"
(cd "$APP/server" && npm ci --omit=dev --no-audit --no-fund)
(cd "$APP/web" && npm ci --no-audit --no-fund && npm run build && rm -rf node_modules)
# Código: dono root, o sistema só lê (não consegue alterar o próprio programa)
chown -R root:diesel "$APP"
find "$APP" -type d -exec chmod 750 {} +
find "$APP" -type f -exec chmod 640 {} +
chmod 755 "$APP"
install -m 750 -o root -g root "$APP/deploy/backup-diesel.sh" /usr/local/sbin/backup-diesel
install -m 750 -o root -g root "$APP/deploy/restaurar-backup.sh" /usr/local/sbin/restaurar-backup-diesel
install -m 750 -o root -g root "$APP/deploy/atualizar.sh" /usr/local/sbin/atualizar-diesel

passo "6/9 Estrutura do banco (migrations)"
comAdmin() { (cd "$APP/server" && set -a && . "$CONF/app.env" && . "$CONF/migra.env" && set +a && "$@"); }
comAdmin node node_modules/knex/bin/cli.js migrate:latest --env production
comAdmin node scripts/iniciar-producao.js

passo "7/9 Serviço do sistema (reinicia sozinho se cair ou se o VPS reiniciar)"
install -m 644 "$APP/deploy/controle-diesel.service" /etc/systemd/system/controle-diesel.service
systemctl daemon-reload
systemctl enable --now controle-diesel
systemctl restart controle-diesel

passo "8/9 HTTPS com o domínio $DOMINIO"
sed "s/DOMINIO_AQUI/$DOMINIO/" "$APP/deploy/Caddyfile" > /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

passo "9/9 Backup diário às 02:30"
install -m 644 "$APP/deploy/backup-diesel.service" /etc/systemd/system/backup-diesel.service
install -m 644 "$APP/deploy/backup-diesel.timer" /etc/systemd/system/backup-diesel.timer
[[ -f "$CONF/backup.env" ]] || install -m 600 "$APP/deploy/backup.env.exemplo" "$CONF/backup.env"
# Chave da criptografia do backup que sai do VPS (gerada uma vez; nunca é trocada sozinha)
NOVA_CHAVE=0
if [[ ! -f "$CONF/backup-chave.txt" ]]; then
  (umask 077 && age-keygen -o "$CONF/backup-chave.txt" 2>/dev/null)
  NOVA_CHAVE=1
fi
chmod 600 "$CONF/backup-chave.txt"
systemctl daemon-reload
systemctl enable --now backup-diesel.timer
/usr/local/sbin/backup-diesel   # primeiro backup agora, para conferir que funciona

echo
echo "============================================================================"
echo " Instalado. Falta só definir a senha do administrador:"
echo "   cd $APP/server && sudo bash -c 'set -a; . $CONF/app.env; . $CONF/migra.env; set +a; npm run trocar-senha -- admin'"
echo " Depois abra https://$DOMINIO e entre com o login admin."
echo " Backups ficam em $BACKUP (ver: ls -lh $BACKUP)."
echo "============================================================================"
if [[ "$NOVA_CHAVE" == 1 ]]; then
  echo
  echo " IMPORTANTE: CHAVE DO BACKUP CRIPTOGRAFADO. Guarde uma cópia FORA do VPS"
  echo " (gerenciador de senhas, pendrive guardado). Sem ela, a cópia do backup"
  echo " na nuvem NÃO pode ser aberta por ninguém, nem por você. Para ver de novo:"
  echo "   sudo cat $CONF/backup-chave.txt"
  echo
  cat "$CONF/backup-chave.txt"
  echo "============================================================================"
fi
