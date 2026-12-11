#!/usr/bin/env bash
# =============================================================================
# Restaura um backup do Controle de Diesel (banco + fotos).
#
#   Backup do próprio VPS:
#     sudo restaurar-backup-diesel /var/backups/controle-diesel/banco-2026-12-20_0230.sql.gz
#   Backup criptografado (arquivo .age):
#     sudo restaurar-backup-diesel /caminho/banco-2026-12-20_0230.sql.gz.age
#   Cópia fora do VPS (ex.: VPS perdido, sistema reinstalado num VPS novo):
#     sudo restaurar-backup-diesel remoto
#     -> antes, coloque a SUA cópia da chave em /etc/controle-diesel/backup-chave.txt
#        e configure o rclone e o DESTINO_REMOTO como no VPS antigo.
#
# ATENÇÃO: substitui TODO o banco atual pelo do backup. Antes, faz um backup de segurança do estado atual.
# =============================================================================
set -euo pipefail
umask 077
CONF=/etc/controle-diesel
BACKUP=/var/backups/controle-diesel
CHAVE="$CONF/backup-chave.txt"
ARQ="${1:-}"
[[ $EUID -eq 0 ]] || { echo "Rode como root (sudo)."; exit 1; }

precisaChave() { [[ -s "$CHAVE" ]] || { echo "Falta a chave em $CHAVE (cole a sua cópia guardada)."; exit 1; }; }
TEMP="$(mktemp -d)"; trap 'rm -rf "$TEMP"' EXIT

if [[ "$ARQ" == "remoto" ]]; then
  precisaChave
  DESTINO_REMOTO=""; [[ -f "$CONF/backup.env" ]] && . "$CONF/backup.env"
  [[ -n "$DESTINO_REMOTO" ]] || { echo "Configure DESTINO_REMOTO em $CONF/backup.env."; exit 1; }
  ULTIMO="$(rclone lsf "$DESTINO_REMOTO/banco/" --include 'banco-*.sql.gz.age' | sort | tail -n 1)"
  [[ -n "$ULTIMO" ]] || { echo "Nenhum backup encontrado em $DESTINO_REMOTO/banco/"; exit 1; }
  echo "Baixando $ULTIMO e as fotos..."
  rclone copy "$DESTINO_REMOTO/banco/$ULTIMO" "$TEMP/"
  rclone copy "$DESTINO_REMOTO/fotos" "$BACKUP/cifrado/fotos/"
  echo "Abrindo as fotos criptografadas..."
  mkdir -p "$BACKUP/fotos"
  while IFS= read -r -d '' f; do
    rel="${f#"$BACKUP/cifrado/fotos/"}"; alvo="$BACKUP/fotos/${rel%.age}"
    [[ -f "$alvo" ]] && continue
    mkdir -p "$(dirname "$alvo")"; age -d -i "$CHAVE" -o "$alvo" "$f"
  done < <(find "$BACKUP/cifrado/fotos" -type f -name '*.age' -print0)
  ARQ="$TEMP/$ULTIMO"
fi

[[ -f "$ARQ" ]] || { echo "Uso: sudo restaurar-backup-diesel <arquivo banco-....sql.gz[.age]> | remoto"; ls -1t "$BACKUP"/banco-*.sql.gz 2>/dev/null | head -5; exit 1; }
if [[ "$ARQ" == *.age ]]; then
  precisaChave
  echo "Abrindo o backup criptografado..."
  age -d -i "$CHAVE" -o "$TEMP/banco.sql.gz" "$ARQ"
  ARQ="$TEMP/banco.sql.gz"
fi
gzip -t "$ARQ"

echo "Isto vai SUBSTITUIR o banco atual pelo backup."
read -r -p "Digite RESTAURAR para continuar: " ok
[[ "$ok" == "RESTAURAR" ]] || { echo "Cancelado. Nada foi alterado."; exit 1; }

echo "Backup de segurança do estado atual..."
SEM_REMOTO=1 /usr/local/sbin/backup-diesel || echo "(aviso: o backup de segurança falhou; seguindo com a restauração)"

systemctl stop controle-diesel
trap 'rm -rf "$TEMP"; systemctl start controle-diesel' EXIT
echo "Restaurando banco..."
mysql -e "DROP DATABASE IF EXISTS controle_diesel"
zcat "$ARQ" | mysql
echo "Restaurando fotos..."
rsync -a "$BACKUP/fotos/" /var/lib/controle-diesel/uploads/
chown -R diesel:diesel /var/lib/controle-diesel/uploads
echo "Restaurado. Sistema voltando no ar."
