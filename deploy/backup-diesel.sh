#!/usr/bin/env bash
# =============================================================================
# Backup do Controle de Diesel (roda todo dia às 02:30 pelo backup-diesel.timer).
#   - banco: cópia completa e consistente (sem parar o sistema), compactada, uma por dia;
#   - fotos: espelho da pasta de fotos (as fotos nunca mudam nem são apagadas no sistema);
#   - confere se o arquivo do banco está íntegro; se falhar, o serviço fica "failed"
#     (ver com: systemctl status backup-diesel).
#   - opcional: envia para fora do VPS, CRIPTOGRAFADO (DESTINO_REMOTO em /etc/controle-diesel/backup.env).
# Rodar na mão a qualquer momento: sudo backup-diesel
# =============================================================================
set -euo pipefail
umask 077

CONF=/etc/controle-diesel
DESTINO=/var/backups/controle-diesel
FOTOS=/var/lib/controle-diesel/uploads
BANCO=controle_diesel
DIAS_GUARDAR=30
DESTINO_REMOTO=""
[[ -f "$CONF/backup.env" ]] && . "$CONF/backup.env"
# SEM_REMOTO=1: só backup local (usado pela restauração, para não enviar um banco vazio à nuvem)
[[ "${SEM_REMOTO:-0}" == 1 ]] && DESTINO_REMOTO=""

mkdir -p "$DESTINO/fotos"
QUANDO="$(date +%Y-%m-%d_%H%M)"
ARQ="$DESTINO/banco-$QUANDO.sql.gz"
TMP="$ARQ.parcial"

echo "Backup do banco -> $ARQ"
mysqldump --defaults-extra-file="$CONF/backup.cnf" --single-transaction --quick --routines --triggers --events \
  --no-tablespaces --set-gtid-purged=OFF --default-character-set=utf8mb4 --databases "$BANCO" | gzip -9 > "$TMP"

# Conferência: arquivo íntegro e terminado (o mysqldump escreve "Dump completed" no fim)
gzip -t "$TMP"
zcat "$TMP" | tail -n 1 | grep -q "Dump completed" || { echo "ERRO: backup do banco incompleto"; rm -f "$TMP"; exit 1; }
mv "$TMP" "$ARQ"
echo "Banco OK: $(du -h "$ARQ" | cut -f1)"

echo "Espelho das fotos -> $DESTINO/fotos"
rsync -a "$FOTOS/" "$DESTINO/fotos/"
echo "Fotos OK: $(find "$DESTINO/fotos" -type f | wc -l) arquivo(s)"

# Apaga backups do banco mais velhos que DIAS_GUARDAR (as fotos ficam todas)
find "$DESTINO" -maxdepth 1 -name 'banco-*.sql.gz' -mtime +"$DIAS_GUARDAR" -print -delete

if [[ -n "$DESTINO_REMOTO" ]]; then
  # Tudo que sai do VPS vai CRIPTOGRAFADO (age): o provedor da nuvem só vê arquivos ilegíveis.
  # Só quem tem a chave ($CONF/backup-chave.txt) consegue abrir.
  CHAVE="$CONF/backup-chave.txt"
  [[ -s "$CHAVE" ]] || { echo "ERRO: chave de criptografia $CHAVE não existe; nada foi enviado"; exit 1; }
  DEST_PUB="$(age-keygen -y "$CHAVE")"
  CIFRADOS="$DESTINO/cifrado"
  mkdir -p "$CIFRADOS/banco" "$CIFRADOS/fotos"

  echo "Criptografando o banco..."
  age -r "$DEST_PUB" -o "$CIFRADOS/banco/$(basename "$ARQ").age" "$ARQ"
  # Conferência: abre de novo com a chave e compara com o original
  cmp -s <(age -d -i "$CHAVE" "$CIFRADOS/banco/$(basename "$ARQ").age") "$ARQ" || { echo "ERRO: conferência da criptografia falhou"; exit 1; }

  echo "Criptografando fotos novas..."
  novas=0
  while IFS= read -r -d '' f; do
    rel="${f#"$DESTINO/fotos/"}"
    alvo="$CIFRADOS/fotos/$rel.age"
    [[ -f "$alvo" ]] && continue          # as fotos nunca mudam: cifra cada uma uma vez só
    mkdir -p "$(dirname "$alvo")"
    age -r "$DEST_PUB" -o "$alvo.parcial" "$f" && mv "$alvo.parcial" "$alvo"
    novas=$((novas + 1))
  done < <(find "$DESTINO/fotos" -type f -print0)
  echo "Fotos novas criptografadas: $novas"

  echo "Cópia fora do VPS -> $DESTINO_REMOTO"
  rclone copy "$CIFRADOS/banco" "$DESTINO_REMOTO/banco/"
  rclone copy "$CIFRADOS/fotos" "$DESTINO_REMOTO/fotos/"
  rclone delete "$DESTINO_REMOTO/banco/" --min-age "${DIAS_GUARDAR}d" || true
  find "$CIFRADOS/banco" -name '*.age' -mtime +"$DIAS_GUARDAR" -delete
fi
echo "Backup concluído em $(date '+%d/%m/%Y %H:%M')."
