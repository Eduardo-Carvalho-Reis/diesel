#!/usr/bin/env bash
# =============================================================================
# Restaura um backup do Controle de Diesel (banco + fotos).
#   Uso: sudo restaurar-backup-diesel /var/backups/controle-diesel/banco-2026-12-20_0230.sql.gz
# ATENÇÃO: substitui TODO o banco atual pelo do backup. Antes, faz um backup de segurança do estado atual.
# =============================================================================
set -euo pipefail
ARQ="${1:-}"
[[ $EUID -eq 0 ]] || { echo "Rode como root (sudo)."; exit 1; }
[[ -f "$ARQ" ]] || { echo "Uso: sudo restaurar-backup-diesel <arquivo banco-....sql.gz>"; ls -1t /var/backups/controle-diesel/banco-*.sql.gz 2>/dev/null | head -5; exit 1; }
gzip -t "$ARQ"

echo "Isto vai SUBSTITUIR o banco atual pelo backup: $ARQ"
read -r -p "Digite RESTAURAR para continuar: " ok
[[ "$ok" == "RESTAURAR" ]] || { echo "Cancelado. Nada foi alterado."; exit 1; }

echo "Backup de segurança do estado atual..."
/usr/local/sbin/backup-diesel

systemctl stop controle-diesel
trap 'systemctl start controle-diesel' EXIT
echo "Restaurando banco..."
mysql -e "DROP DATABASE IF EXISTS controle_diesel"
zcat "$ARQ" | mysql
echo "Restaurando fotos..."
rsync -a /var/backups/controle-diesel/fotos/ /var/lib/controle-diesel/uploads/
chown -R diesel:diesel /var/lib/controle-diesel/uploads
echo "Restaurado. Sistema voltando no ar."
