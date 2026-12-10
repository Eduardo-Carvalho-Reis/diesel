#!/usr/bin/env bash
# =============================================================================
# Instala uma versão nova do sistema sem perder dados.
#   Uso: copie a pasta nova do projeto para o VPS e rode, de dentro dela:
#     sudo atualizar-diesel
# Faz backup antes, troca o código, atualiza a estrutura do banco e reinicia.
# =============================================================================
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Rode como root (sudo)."; exit 1; }
ORIGEM="$(pwd)"
[[ -f "$ORIGEM/server/package.json" && -f "$ORIGEM/web/package.json" ]] || { echo "Rode de dentro da pasta nova do projeto."; exit 1; }
APP=/opt/controle-diesel; CONF=/etc/controle-diesel

echo "==> Backup antes de atualizar"; /usr/local/sbin/backup-diesel
echo "==> Código novo"
rsync -a --delete --exclude node_modules --exclude '.env' --exclude 'uploads*' --exclude '.git' --exclude '.claude' \
  --exclude '*.xlsx' --exclude 'server/db/setup-mysql-local.sql' "$ORIGEM/" "$APP/"
(cd "$APP/server" && npm ci --omit=dev --no-audit --no-fund)
(cd "$APP/web" && npm ci --no-audit --no-fund && npm run build && rm -rf node_modules)
chown -R root:diesel "$APP"; find "$APP" -type d -exec chmod 750 {} +; find "$APP" -type f -exec chmod 640 {} +; chmod 755 "$APP"
install -m 750 "$APP/deploy/backup-diesel.sh" /usr/local/sbin/backup-diesel
install -m 750 "$APP/deploy/restaurar-backup.sh" /usr/local/sbin/restaurar-backup-diesel
install -m 750 "$APP/deploy/atualizar.sh" /usr/local/sbin/atualizar-diesel
echo "==> Estrutura do banco"
(cd "$APP/server" && set -a && . "$CONF/app.env" && . "$CONF/migra.env" && set +a && node node_modules/knex/bin/cli.js migrate:latest --env production)
systemctl restart controle-diesel
sleep 2; systemctl is-active --quiet controle-diesel && echo "Atualizado e no ar." || { echo "ERRO: veja journalctl -u controle-diesel -n 50"; exit 1; }
