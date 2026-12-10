/**
 * 005 — Proteções no próprio banco (valem mesmo se alguém acessar o MariaDB por fora da API)
 * e views de cálculo.
 *
 * Gatilhos:
 *  - movimentos: proibido DELETE; UPDATE só muda status PENDENTE -> EFETIVADO/REJEITADO
 *    (e os campos da decisão); INSERT recusado em dia fechado, com reservatório de outra
 *    obra ou com tipo de reservatório errado (entrada só em tanque, transferência tanque->comboio).
 *  - medicoes: proibido DELETE e alterar volume/data/reservatório.
 *  - auditoria: somente inserção.
 *
 * Views:
 *  - v_movimentos_reservatorio : cada movimento EFETIVADO vira 1 ou 2 linhas (+ destino / − origem)
 *  - v_extrato_reservatorio    : extrato com saldo acumulado (saldo após cada movimento)
 *  - v_saldo_reservatorio      : saldo atual, espaço livre e ocupação
 *  - v_consumo_abastecimentos  : leitura anterior, horas/km rodados, consumo e desvio do padrão
 *  - v_recebimentos            : litros da NF x litros medidos na régua (depois − antes)
 */
const ERRO = (msg) => `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${msg}'`;

exports.up = (knex) =>
  knex.schema
    // ---------------- movimentos ----------------
    .raw(`
CREATE TRIGGER trg_movimentos_bi BEFORE INSERT ON movimentos FOR EACH ROW
BEGIN
  DECLARE v_tipo_origem VARCHAR(10);
  DECLARE v_tipo_destino VARCHAR(10);
  DECLARE v_obra_origem INT UNSIGNED;
  DECLARE v_obra_destino INT UNSIGNED;

  IF NEW.reservatorio_origem_id IS NOT NULL THEN
    SELECT tipo, obra_id INTO v_tipo_origem, v_obra_origem FROM reservatorios WHERE id = NEW.reservatorio_origem_id;
    IF v_obra_origem <> NEW.obra_id THEN ${ERRO('Reservatorio de origem pertence a outra obra')}; END IF;
  END IF;
  IF NEW.reservatorio_destino_id IS NOT NULL THEN
    SELECT tipo, obra_id INTO v_tipo_destino, v_obra_destino FROM reservatorios WHERE id = NEW.reservatorio_destino_id;
    IF v_obra_destino <> NEW.obra_id THEN ${ERRO('Reservatorio de destino pertence a outra obra')}; END IF;
  END IF;

  IF NEW.tipo = 'ENTRADA' AND v_tipo_destino <> 'TANQUE' THEN
    ${ERRO('Entrada de fornecedor so pode ir para tanque')};
  END IF;
  IF NEW.tipo = 'TRANSFERENCIA' AND (v_tipo_origem <> 'TANQUE' OR v_tipo_destino <> 'COMBOIO') THEN
    ${ERRO('Transferencia deve ser de tanque para comboio')};
  END IF;

  IF EXISTS (SELECT 1 FROM fechamentos_diarios f
              WHERE f.status = 'FECHADO'
                AND f.data = DATE(NEW.data_hora)
                AND f.reservatorio_id IN (NEW.reservatorio_origem_id, NEW.reservatorio_destino_id)) THEN
    ${ERRO('Dia fechado para este reservatorio: peca ao gestor para reabrir')};
  END IF;
END`)
    .raw(`
CREATE TRIGGER trg_movimentos_bu BEFORE UPDATE ON movimentos FOR EACH ROW
BEGIN
  IF NOT (NEW.obra_id <=> OLD.obra_id AND NEW.tipo <=> OLD.tipo AND NEW.data_hora <=> OLD.data_hora
      AND NEW.reservatorio_origem_id <=> OLD.reservatorio_origem_id
      AND NEW.reservatorio_destino_id <=> OLD.reservatorio_destino_id
      AND NEW.litros <=> OLD.litros AND NEW.equipamento_id <=> OLD.equipamento_id
      AND NEW.leitura_medidor <=> OLD.leitura_medidor AND NEW.motivo_correcao_id <=> OLD.motivo_correcao_id
      AND NEW.movimento_original_id <=> OLD.movimento_original_id
      AND NEW.criado_por_id <=> OLD.criado_por_id AND NEW.criado_em <=> OLD.criado_em) THEN
    ${ERRO('Movimento nao pode ser alterado: lance um estorno ou uma correcao')};
  END IF;
  IF NEW.status <> OLD.status AND NOT (OLD.status = 'PENDENTE' AND NEW.status IN ('EFETIVADO', 'REJEITADO')) THEN
    ${ERRO('Transicao de status invalida')};
  END IF;
END`)
    .raw(`
CREATE TRIGGER trg_movimentos_bd BEFORE DELETE ON movimentos FOR EACH ROW
BEGIN
  ${ERRO('Movimentos nao podem ser apagados: use estorno')};
END`)
    // ---------------- medicoes ----------------
    .raw(`
CREATE TRIGGER trg_medicoes_bu BEFORE UPDATE ON medicoes FOR EACH ROW
BEGIN
  IF NOT (NEW.reservatorio_id <=> OLD.reservatorio_id AND NEW.data_hora <=> OLD.data_hora
      AND NEW.volume_medido_l <=> OLD.volume_medido_l AND NEW.tipo <=> OLD.tipo) THEN
    ${ERRO('Medicao nao pode ser alterada: registre uma nova medicao')};
  END IF;
END`)
    .raw(`
CREATE TRIGGER trg_medicoes_bd BEFORE DELETE ON medicoes FOR EACH ROW
BEGIN
  ${ERRO('Medicoes nao podem ser apagadas')};
END`)
    // ---------------- auditoria ----------------
    .raw(`
CREATE TRIGGER trg_auditoria_bu BEFORE UPDATE ON auditoria FOR EACH ROW
BEGIN
  ${ERRO('Auditoria e somente leitura')};
END`)
    .raw(`
CREATE TRIGGER trg_auditoria_bd BEFORE DELETE ON auditoria FOR EACH ROW
BEGIN
  ${ERRO('Auditoria e somente leitura')};
END`)
    // ---------------- views ----------------
    .raw(`
CREATE VIEW v_movimentos_reservatorio AS
SELECT m.reservatorio_destino_id AS reservatorio_id, m.obra_id, m.id AS movimento_id, m.tipo, m.data_hora,
       m.litros AS entrada_l, CAST(0 AS DECIMAL(12,2)) AS saida_l, m.litros AS delta_l
  FROM movimentos m
 WHERE m.status = 'EFETIVADO' AND m.reservatorio_destino_id IS NOT NULL
UNION ALL
SELECT m.reservatorio_origem_id, m.obra_id, m.id, m.tipo, m.data_hora,
       CAST(0 AS DECIMAL(12,2)), m.litros, -m.litros
  FROM movimentos m
 WHERE m.status = 'EFETIVADO' AND m.reservatorio_origem_id IS NOT NULL`)
    .raw(`
CREATE VIEW v_extrato_reservatorio AS
SELECT x.*,
       SUM(x.delta_l) OVER (PARTITION BY x.reservatorio_id ORDER BY x.data_hora, x.movimento_id
                            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS saldo_apos_l
  FROM v_movimentos_reservatorio x`)
    .raw(`
CREATE VIEW v_saldo_reservatorio AS
SELECT r.id AS reservatorio_id, r.obra_id, r.tipo, r.codigo, r.capacidade_l,
       COALESCE(s.saldo_l, 0) AS saldo_l,
       r.capacidade_l - COALESCE(s.saldo_l, 0) AS espaco_livre_l,
       COALESCE(s.saldo_l, 0) / r.capacidade_l AS ocupacao
  FROM reservatorios r
  LEFT JOIN (SELECT reservatorio_id, SUM(delta_l) AS saldo_l
               FROM v_movimentos_reservatorio GROUP BY reservatorio_id) s
         ON s.reservatorio_id = r.id`)
    .raw(`
CREATE VIEW v_consumo_abastecimentos AS
SELECT b.*,
       b.leitura_medidor - b.leitura_anterior AS rodado,
       CASE
         WHEN b.leitura_anterior IS NULL OR b.leitura_medidor - b.leitura_anterior <= 0 THEN NULL
         WHEN b.medidor = 'HORIMETRO' THEN b.litros / (b.leitura_medidor - b.leitura_anterior)
         ELSE (b.leitura_medidor - b.leitura_anterior) / b.litros
       END AS consumo,
       CASE
         WHEN b.leitura_anterior IS NULL OR b.leitura_medidor - b.leitura_anterior <= 0 THEN NULL
         WHEN b.medidor = 'HORIMETRO' THEN (b.litros / (b.leitura_medidor - b.leitura_anterior)) / b.consumo_padrao - 1
         ELSE ((b.leitura_medidor - b.leitura_anterior) / b.litros) / b.consumo_padrao - 1
       END AS desvio
  FROM (SELECT m.id AS movimento_id, m.obra_id, m.equipamento_id, e.codigo AS equipamento_codigo,
               e.medidor, e.consumo_padrao, e.propriedade, m.reservatorio_origem_id, m.centro_custo_id,
               m.data_hora, m.litros, m.leitura_medidor,
               LAG(m.leitura_medidor) OVER (PARTITION BY m.equipamento_id ORDER BY m.data_hora, m.id) AS leitura_anterior
          FROM movimentos m
          JOIN equipamentos e ON e.id = m.equipamento_id
         WHERE m.tipo = 'ABASTECIMENTO' AND m.status = 'EFETIVADO'
           AND NOT EXISTS (SELECT 1 FROM movimentos s WHERE s.estorno_de = m.id)) b`)
    .raw(`
CREATE VIEW v_recebimentos AS
SELECT rc.id AS recebimento_id, m.id AS movimento_id, m.obra_id, m.data_hora, nf.numero AS nf_numero,
       nf.fornecedor_id, nf.litros_nf, m.litros AS litros_lancados,
       ma.volume_medido_l AS regua_antes_l, md.volume_medido_l AS regua_depois_l,
       md.volume_medido_l - ma.volume_medido_l AS litros_medidos,
       (md.volume_medido_l - ma.volume_medido_l) - nf.litros_nf AS diferenca_l
  FROM recebimentos rc
  JOIN movimentos m ON m.id = rc.movimento_id
  JOIN notas_fiscais nf ON nf.id = rc.nota_fiscal_id
  LEFT JOIN medicoes ma ON ma.id = rc.medicao_antes_id
  LEFT JOIN medicoes md ON md.id = rc.medicao_depois_id`);

exports.down = (knex) =>
  knex.schema
    .raw('DROP VIEW IF EXISTS v_recebimentos')
    .raw('DROP VIEW IF EXISTS v_consumo_abastecimentos')
    .raw('DROP VIEW IF EXISTS v_saldo_reservatorio')
    .raw('DROP VIEW IF EXISTS v_extrato_reservatorio')
    .raw('DROP VIEW IF EXISTS v_movimentos_reservatorio')
    .raw('DROP TRIGGER IF EXISTS trg_auditoria_bd')
    .raw('DROP TRIGGER IF EXISTS trg_auditoria_bu')
    .raw('DROP TRIGGER IF EXISTS trg_medicoes_bd')
    .raw('DROP TRIGGER IF EXISTS trg_medicoes_bu')
    .raw('DROP TRIGGER IF EXISTS trg_movimentos_bd')
    .raw('DROP TRIGGER IF EXISTS trg_movimentos_bu')
    .raw('DROP TRIGGER IF EXISTS trg_movimentos_bi');
