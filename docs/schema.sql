-- SQL gerado a partir das migrations Knex (MariaDB 10.6+ / MySQL 8.0.16+)

-- ===================== 20261209_001_identidade_e_obras.js =====================
create table `obras` (`id` int unsigned not null auto_increment primary key, `codigo` varchar(20) not null, `nome` varchar(120) not null, `cidade` varchar(80), `uf` varchar(2), `ativo` boolean not null default '1', `tolerancia_medicao_l` decimal(10, 2) not null default '100', `tolerancia_medicao_pct` decimal(6, 4) not null default '0.01', `tolerancia_consumo_pct` decimal(6, 4) not null default '0.2', `limite_correcao_sem_aprovacao_l` decimal(10, 2) not null default '50', `exige_foto_abastecimento` boolean not null default '0', `exige_foto_entrada` boolean not null default '1', `criado_em` timestamp not null default CURRENT_TIMESTAMP, `atualizado_em` timestamp null);
alter table `obras` add unique `obras_codigo_unique`(`codigo`);
create table `usuarios` (`id` int unsigned not null auto_increment primary key, `nome` varchar(120) not null, `login` varchar(40) not null, `email` varchar(160) null, `senha_hash` varchar(255) not null, `admin` boolean not null default '0', `ativo` boolean not null default '1', `ultimo_login_em` datetime null, `criado_em` timestamp not null default CURRENT_TIMESTAMP, `atualizado_em` timestamp null);
alter table `usuarios` add unique `usuarios_login_unique`(`login`);
alter table `usuarios` add unique `usuarios_email_unique`(`email`);
create table `usuario_obras` (`usuario_id` int unsigned not null, `obra_id` int unsigned not null, `perfil` enum('GESTOR', 'ALMOXARIFE', 'OPERADOR') not null, primary key (`usuario_id`, `obra_id`));
alter table `usuario_obras` add constraint `usuario_obras_usuario_id_foreign` foreign key (`usuario_id`) references `usuarios` (`id`);
alter table `usuario_obras` add constraint `usuario_obras_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
create table `refresh_tokens` (`id` bigint unsigned not null auto_increment primary key, `usuario_id` int unsigned not null, `token_hash` varchar(128) not null, `dispositivo` varchar(160), `expira_em` datetime not null, `revogado_em` datetime null, `criado_em` timestamp not null default CURRENT_TIMESTAMP);
alter table `refresh_tokens` add constraint `refresh_tokens_usuario_id_foreign` foreign key (`usuario_id`) references `usuarios` (`id`);
alter table `refresh_tokens` add unique `refresh_tokens_token_hash_unique`(`token_hash`);

-- ===================== 20261209_002_cadastros.js =====================
create table `reservatorios` (`id` int unsigned not null auto_increment primary key, `obra_id` int unsigned not null, `tipo` enum('TANQUE', 'COMBOIO') not null, `codigo` varchar(20) not null, `descricao` varchar(120), `capacidade_l` decimal(12, 2) not null, `ativo` boolean not null default '1', `criado_em` timestamp not null default CURRENT_TIMESTAMP);
alter table `reservatorios` add constraint `reservatorios_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `reservatorios` add unique `reservatorios_obra_id_codigo_unique`(`obra_id`, `codigo`);
ALTER TABLE reservatorios ADD CONSTRAINT chk_reservatorio_capacidade CHECK (capacidade_l > 0);
create table `terceiros` (`id` int unsigned not null auto_increment primary key, `nome` varchar(120) not null, `cnpj` varchar(18) null, `contato` varchar(120), `ativo` boolean not null default '1');
alter table `terceiros` add unique `terceiros_cnpj_unique`(`cnpj`);
create table `fornecedores` (`id` int unsigned not null auto_increment primary key, `nome` varchar(120) not null, `cnpj` varchar(18) null, `ativo` boolean not null default '1');
alter table `fornecedores` add unique `fornecedores_cnpj_unique`(`cnpj`);
create table `operadores` (`id` int unsigned not null auto_increment primary key, `nome` varchar(120) not null, `matricula` varchar(30) null, `terceiro_id` int unsigned null, `ativo` boolean not null default '1');
alter table `operadores` add unique `operadores_matricula_unique`(`matricula`);
alter table `operadores` add constraint `operadores_terceiro_id_foreign` foreign key (`terceiro_id`) references `terceiros` (`id`);
create table `centros_custo` (`id` int unsigned not null auto_increment primary key, `obra_id` int unsigned not null, `codigo` varchar(20) not null, `descricao` varchar(120) not null, `ativo` boolean not null default '1');
alter table `centros_custo` add constraint `centros_custo_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `centros_custo` add unique `centros_custo_obra_id_codigo_unique`(`obra_id`, `codigo`);
create table `motivos_correcao` (`id` int unsigned not null auto_increment primary key, `descricao` varchar(120) not null, `exige_medicao` boolean not null default '0', `ativo` boolean not null default '1');
alter table `motivos_correcao` add unique `motivos_correcao_descricao_unique`(`descricao`);
create table `equipamentos` (`id` int unsigned not null auto_increment primary key, `codigo` varchar(20) not null, `descricao` varchar(120) not null, `categoria` varchar(60), `placa` varchar(10) null, `medidor` enum('HORIMETRO', 'ODOMETRO') not null, `consumo_padrao` decimal(8, 2) not null, `propriedade` enum('PROPRIO', 'TERCEIRO') not null default 'PROPRIO', `terceiro_id` int unsigned null, `obra_atual_id` int unsigned null, `qr_token` varchar(32) not null, `ativo` boolean not null default '1', `criado_em` timestamp not null default CURRENT_TIMESTAMP);
alter table `equipamentos` add unique `equipamentos_codigo_unique`(`codigo`);
alter table `equipamentos` add constraint `equipamentos_terceiro_id_foreign` foreign key (`terceiro_id`) references `terceiros` (`id`);
alter table `equipamentos` add constraint `equipamentos_obra_atual_id_foreign` foreign key (`obra_atual_id`) references `obras` (`id`);
alter table `equipamentos` add unique `equipamentos_qr_token_unique`(`qr_token`);
ALTER TABLE equipamentos
         ADD CONSTRAINT chk_equipamento_consumo CHECK (consumo_padrao > 0),
         ADD CONSTRAINT chk_equipamento_terceiro CHECK (propriedade = 'PROPRIO' OR terceiro_id IS NOT NULL);

-- ===================== 20261209_003_movimentos_e_medicoes.js =====================
create table `notas_fiscais` (`id` int unsigned not null auto_increment primary key, `obra_id` int unsigned not null, `fornecedor_id` int unsigned not null, `numero` varchar(20) not null, `serie` varchar(5) not null default '1', `data_emissao` date not null, `litros_nf` decimal(12, 2) not null, `valor_total` decimal(14, 2) not null, `chave_acesso` varchar(44) null, `criado_por_id` int unsigned not null, `criado_em` timestamp not null default CURRENT_TIMESTAMP);
alter table `notas_fiscais` add constraint `notas_fiscais_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `notas_fiscais` add constraint `notas_fiscais_fornecedor_id_foreign` foreign key (`fornecedor_id`) references `fornecedores` (`id`);
alter table `notas_fiscais` add unique `notas_fiscais_chave_acesso_unique`(`chave_acesso`);
alter table `notas_fiscais` add constraint `notas_fiscais_criado_por_id_foreign` foreign key (`criado_por_id`) references `usuarios` (`id`);
alter table `notas_fiscais` add unique `notas_fiscais_fornecedor_id_numero_serie_unique`(`fornecedor_id`, `numero`, `serie`);
ALTER TABLE notas_fiscais
         ADD COLUMN preco_unitario DECIMAL(12,4) AS (valor_total / litros_nf) STORED,
         ADD CONSTRAINT chk_nf_valores CHECK (litros_nf > 0 AND valor_total >= 0);
create table `medicoes` (`id` bigint unsigned not null auto_increment primary key, `obra_id` int unsigned not null, `reservatorio_id` int unsigned not null, `tipo` enum('INICIAL', 'ROTINA', 'RECEBIMENTO_ANTES', 'RECEBIMENTO_DEPOIS') not null default 'ROTINA', `data_hora` datetime not null, `regua_cm` decimal(7, 1) null, `volume_medido_l` decimal(12, 2) not null, `saldo_calculado_l` decimal(12, 2) null, `tolerancia_l` decimal(10, 2) null, `situacao` enum('INICIAL', 'OK', 'ALERTA') not null, `observacao` varchar(500), `criado_por_id` int unsigned not null, `criado_em` timestamp not null default CURRENT_TIMESTAMP, `client_uuid` varchar(36) null);
alter table `medicoes` add constraint `medicoes_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `medicoes` add constraint `medicoes_reservatorio_id_foreign` foreign key (`reservatorio_id`) references `reservatorios` (`id`);
alter table `medicoes` add constraint `medicoes_criado_por_id_foreign` foreign key (`criado_por_id`) references `usuarios` (`id`);
alter table `medicoes` add unique `medicoes_client_uuid_unique`(`client_uuid`);
alter table `medicoes` add unique `medicoes_reservatorio_id_data_hora_unique`(`reservatorio_id`, `data_hora`);
alter table `medicoes` add index `medicoes_obra_id_data_hora_index`(`obra_id`, `data_hora`);
ALTER TABLE medicoes
         ADD COLUMN diferenca_l DECIMAL(12,2) AS (volume_medido_l - saldo_calculado_l) STORED,
         ADD COLUMN inicial_de_reservatorio INT UNSIGNED AS (IF(tipo = 'INICIAL', reservatorio_id, NULL)) STORED,
         ADD UNIQUE KEY uq_medicao_inicial (inicial_de_reservatorio),
         ADD CONSTRAINT chk_medicao_volume CHECK (volume_medido_l >= 0);
create table `movimentos` (`id` bigint unsigned not null auto_increment primary key, `obra_id` int unsigned not null, `tipo` enum('SALDO_INICIAL', 'ENTRADA', 'TRANSFERENCIA', 'ABASTECIMENTO', 'CORRECAO', 'ESTORNO') not null, `status` enum('PENDENTE', 'EFETIVADO', 'REJEITADO') not null default 'EFETIVADO', `data_hora` datetime not null, `reservatorio_origem_id` int unsigned null, `reservatorio_destino_id` int unsigned null, `litros` decimal(12, 2) not null, `equipamento_id` int unsigned null, `leitura_medidor` decimal(12, 1) null, `operador_id` int unsigned null, `centro_custo_id` int unsigned null, `fornecedor_id` int unsigned null, `nota_fiscal_id` int unsigned null, `motivo_correcao_id` int unsigned null, `medicao_id` bigint unsigned null, `movimento_original_id` bigint unsigned null, `custo_unitario` decimal(12, 4) null, `justificativa` varchar(500), `observacao` varchar(500), `decidido_por_id` int unsigned null, `decidido_em` datetime null, `decisao_obs` varchar(500), `origem_registro` enum('WEB', 'APP', 'IMPORTACAO') not null default 'WEB', `client_uuid` varchar(36) null, `criado_por_id` int unsigned not null, `criado_em` timestamp not null default CURRENT_TIMESTAMP);
alter table `movimentos` add constraint `movimentos_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `movimentos` add constraint `movimentos_reservatorio_origem_id_foreign` foreign key (`reservatorio_origem_id`) references `reservatorios` (`id`);
alter table `movimentos` add constraint `movimentos_reservatorio_destino_id_foreign` foreign key (`reservatorio_destino_id`) references `reservatorios` (`id`);
alter table `movimentos` add constraint `movimentos_equipamento_id_foreign` foreign key (`equipamento_id`) references `equipamentos` (`id`);
alter table `movimentos` add constraint `movimentos_operador_id_foreign` foreign key (`operador_id`) references `operadores` (`id`);
alter table `movimentos` add constraint `movimentos_centro_custo_id_foreign` foreign key (`centro_custo_id`) references `centros_custo` (`id`);
alter table `movimentos` add constraint `movimentos_fornecedor_id_foreign` foreign key (`fornecedor_id`) references `fornecedores` (`id`);
alter table `movimentos` add constraint `movimentos_nota_fiscal_id_foreign` foreign key (`nota_fiscal_id`) references `notas_fiscais` (`id`);
alter table `movimentos` add constraint `movimentos_motivo_correcao_id_foreign` foreign key (`motivo_correcao_id`) references `motivos_correcao` (`id`);
alter table `movimentos` add constraint `movimentos_medicao_id_foreign` foreign key (`medicao_id`) references `medicoes` (`id`);
alter table `movimentos` add constraint `movimentos_movimento_original_id_foreign` foreign key (`movimento_original_id`) references `movimentos` (`id`);
alter table `movimentos` add constraint `movimentos_decidido_por_id_foreign` foreign key (`decidido_por_id`) references `usuarios` (`id`);
alter table `movimentos` add unique `movimentos_client_uuid_unique`(`client_uuid`);
alter table `movimentos` add constraint `movimentos_criado_por_id_foreign` foreign key (`criado_por_id`) references `usuarios` (`id`);
alter table `movimentos` add index `movimentos_obra_id_data_hora_index`(`obra_id`, `data_hora`);
alter table `movimentos` add index `movimentos_reservatorio_origem_id_status_data_hora_index`(`reservatorio_origem_id`, `status`, `data_hora`);
alter table `movimentos` add index `movimentos_reservatorio_destino_id_status_data_hora_index`(`reservatorio_destino_id`, `status`, `data_hora`);
alter table `movimentos` add index `movimentos_equipamento_id_data_hora_index`(`equipamento_id`, `data_hora`);
alter table `movimentos` add index `movimentos_status_index`(`status`);
ALTER TABLE movimentos
         ADD COLUMN saldo_inicial_de INT UNSIGNED AS (IF(tipo = 'SALDO_INICIAL', reservatorio_destino_id, NULL)) STORED,
         ADD COLUMN estorno_de BIGINT UNSIGNED AS (IF(tipo = 'ESTORNO', movimento_original_id, NULL)) STORED,
         ADD UNIQUE KEY uq_movimento_saldo_inicial (saldo_inicial_de),
         ADD UNIQUE KEY uq_movimento_estorno (estorno_de),
         ADD CONSTRAINT chk_movimento_litros CHECK (litros > 0),
         ADD CONSTRAINT chk_movimento_forma CHECK (
              (tipo = 'SALDO_INICIAL' AND reservatorio_destino_id IS NOT NULL AND reservatorio_origem_id IS NULL)
           OR (tipo = 'ENTRADA'       AND reservatorio_destino_id IS NOT NULL AND reservatorio_origem_id IS NULL AND fornecedor_id IS NOT NULL)
           OR (tipo = 'TRANSFERENCIA' AND reservatorio_origem_id IS NOT NULL AND reservatorio_destino_id IS NOT NULL
                                      AND reservatorio_origem_id <> reservatorio_destino_id)
           OR (tipo = 'ABASTECIMENTO' AND reservatorio_origem_id IS NOT NULL AND reservatorio_destino_id IS NULL
                                      AND equipamento_id IS NOT NULL)
           OR (tipo = 'CORRECAO'      AND motivo_correcao_id IS NOT NULL
                                      AND ((reservatorio_origem_id IS NULL) <> (reservatorio_destino_id IS NULL)))
           OR (tipo = 'ESTORNO'       AND movimento_original_id IS NOT NULL)
         ),
         ADD CONSTRAINT chk_movimento_pendente CHECK (status <> 'PENDENTE' OR tipo = 'CORRECAO');
create table `recebimentos` (`id` int unsigned not null auto_increment primary key, `movimento_id` bigint unsigned not null, `nota_fiscal_id` int unsigned not null, `medicao_antes_id` bigint unsigned null, `medicao_depois_id` bigint unsigned null, `placa_caminhao` varchar(10), `motorista` varchar(120));
alter table `recebimentos` add unique `recebimentos_movimento_id_unique`(`movimento_id`);
alter table `recebimentos` add constraint `recebimentos_movimento_id_foreign` foreign key (`movimento_id`) references `movimentos` (`id`);
alter table `recebimentos` add constraint `recebimentos_nota_fiscal_id_foreign` foreign key (`nota_fiscal_id`) references `notas_fiscais` (`id`);
alter table `recebimentos` add constraint `recebimentos_medicao_antes_id_foreign` foreign key (`medicao_antes_id`) references `medicoes` (`id`);
alter table `recebimentos` add constraint `recebimentos_medicao_depois_id_foreign` foreign key (`medicao_depois_id`) references `medicoes` (`id`);

-- ===================== 20261209_004_fechamento_anexos_auditoria.js =====================
create table `fechamentos_diarios` (`id` int unsigned not null auto_increment primary key, `obra_id` int unsigned not null, `reservatorio_id` int unsigned not null, `data` date not null, `status` enum('FECHADO', 'REABERTO') not null default 'FECHADO', `saldo_inicial_l` decimal(12, 2) not null, `entradas_l` decimal(12, 2) not null, `saidas_l` decimal(12, 2) not null, `correcoes_l` decimal(12, 2) not null, `saldo_final_l` decimal(12, 2) not null, `medido_l` decimal(12, 2) null, `diferenca_medicao_l` decimal(12, 2) null, `situacao` enum('OK', 'ALERTA_MEDICAO', 'SEM_MEDICAO', 'SALDO_NEGATIVO', 'ACIMA_CAPACIDADE') not null, `fechado_por_id` int unsigned not null, `fechado_em` datetime not null, `reaberto_por_id` int unsigned null, `reaberto_em` datetime null, `motivo_reabertura` varchar(500));
alter table `fechamentos_diarios` add constraint `fechamentos_diarios_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `fechamentos_diarios` add constraint `fechamentos_diarios_reservatorio_id_foreign` foreign key (`reservatorio_id`) references `reservatorios` (`id`);
alter table `fechamentos_diarios` add constraint `fechamentos_diarios_fechado_por_id_foreign` foreign key (`fechado_por_id`) references `usuarios` (`id`);
alter table `fechamentos_diarios` add constraint `fechamentos_diarios_reaberto_por_id_foreign` foreign key (`reaberto_por_id`) references `usuarios` (`id`);
alter table `fechamentos_diarios` add unique `fechamentos_diarios_reservatorio_id_data_unique`(`reservatorio_id`, `data`);
alter table `fechamentos_diarios` add index `fechamentos_diarios_obra_id_data_index`(`obra_id`, `data`);
create table `anexos` (`id` bigint unsigned not null auto_increment primary key, `entidade` enum('MOVIMENTO', 'MEDICAO', 'NOTA_FISCAL') not null, `entidade_id` bigint unsigned not null, `categoria` enum('HORIMETRO', 'BOMBA', 'NOTA_FISCAL', 'REGUA', 'OUTRO') not null, `nome_arquivo` varchar(200) not null, `caminho` varchar(300) not null, `mime` varchar(80) not null, `tamanho_bytes` int unsigned not null, `sha256` varchar(64) not null, `criado_por_id` int unsigned not null, `criado_em` timestamp not null default CURRENT_TIMESTAMP);
alter table `anexos` add constraint `anexos_criado_por_id_foreign` foreign key (`criado_por_id`) references `usuarios` (`id`);
alter table `anexos` add index `anexos_entidade_entidade_id_index`(`entidade`, `entidade_id`);
create table `auditoria` (`id` bigint unsigned not null auto_increment primary key, `usuario_id` int unsigned null, `obra_id` int unsigned null, `acao` varchar(40) not null, `entidade` varchar(40) not null, `entidade_id` varchar(40) null, `dados_antes` json null, `dados_depois` json null, `ip` varchar(45), `user_agent` varchar(255), `criado_em` datetime(3) not null default CURRENT_TIMESTAMP(3));
alter table `auditoria` add constraint `auditoria_usuario_id_foreign` foreign key (`usuario_id`) references `usuarios` (`id`);
alter table `auditoria` add constraint `auditoria_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `auditoria` add index `auditoria_entidade_entidade_id_index`(`entidade`, `entidade_id`);
alter table `auditoria` add index `auditoria_obra_id_criado_em_index`(`obra_id`, `criado_em`);

-- ===================== 20261209_005_protecoes_e_views.js =====================
CREATE TRIGGER trg_movimentos_bi BEFORE INSERT ON movimentos FOR EACH ROW
BEGIN
  DECLARE v_tipo_origem VARCHAR(10);
  DECLARE v_tipo_destino VARCHAR(10);
  DECLARE v_obra_origem INT UNSIGNED;
  DECLARE v_obra_destino INT UNSIGNED;

  IF NEW.reservatorio_origem_id IS NOT NULL THEN
    SELECT tipo, obra_id INTO v_tipo_origem, v_obra_origem FROM reservatorios WHERE id = NEW.reservatorio_origem_id;
    IF v_obra_origem <> NEW.obra_id THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Reservatorio de origem pertence a outra obra'; END IF;
  END IF;
  IF NEW.reservatorio_destino_id IS NOT NULL THEN
    SELECT tipo, obra_id INTO v_tipo_destino, v_obra_destino FROM reservatorios WHERE id = NEW.reservatorio_destino_id;
    IF v_obra_destino <> NEW.obra_id THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Reservatorio de destino pertence a outra obra'; END IF;
  END IF;

  IF NEW.tipo = 'ENTRADA' AND v_tipo_destino <> 'TANQUE' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Entrada de fornecedor so pode ir para tanque';
  END IF;
  IF NEW.tipo = 'TRANSFERENCIA' AND (v_tipo_origem <> 'TANQUE' OR v_tipo_destino <> 'COMBOIO') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Transferencia deve ser de tanque para comboio';
  END IF;

  IF EXISTS (SELECT 1 FROM fechamentos_diarios f
              WHERE f.status = 'FECHADO'
                AND f.data = DATE(NEW.data_hora)
                AND f.reservatorio_id IN (NEW.reservatorio_origem_id, NEW.reservatorio_destino_id)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Dia fechado para este reservatorio: peca ao gestor para reabrir';
  END IF;
END;

CREATE TRIGGER trg_movimentos_bu BEFORE UPDATE ON movimentos FOR EACH ROW
BEGIN
  IF NOT (NEW.obra_id <=> OLD.obra_id AND NEW.tipo <=> OLD.tipo AND NEW.data_hora <=> OLD.data_hora
      AND NEW.reservatorio_origem_id <=> OLD.reservatorio_origem_id
      AND NEW.reservatorio_destino_id <=> OLD.reservatorio_destino_id
      AND NEW.litros <=> OLD.litros AND NEW.equipamento_id <=> OLD.equipamento_id
      AND NEW.leitura_medidor <=> OLD.leitura_medidor AND NEW.motivo_correcao_id <=> OLD.motivo_correcao_id
      AND NEW.movimento_original_id <=> OLD.movimento_original_id
      AND NEW.criado_por_id <=> OLD.criado_por_id AND NEW.criado_em <=> OLD.criado_em) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Movimento nao pode ser alterado: lance um estorno ou uma correcao';
  END IF;
  IF NEW.status <> OLD.status AND NOT (OLD.status = 'PENDENTE' AND NEW.status IN ('EFETIVADO', 'REJEITADO')) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Transicao de status invalida';
  END IF;
END;

CREATE TRIGGER trg_movimentos_bd BEFORE DELETE ON movimentos FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Movimentos nao podem ser apagados: use estorno';
END;

CREATE TRIGGER trg_medicoes_bu BEFORE UPDATE ON medicoes FOR EACH ROW
BEGIN
  IF NOT (NEW.reservatorio_id <=> OLD.reservatorio_id AND NEW.data_hora <=> OLD.data_hora
      AND NEW.volume_medido_l <=> OLD.volume_medido_l AND NEW.tipo <=> OLD.tipo) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Medicao nao pode ser alterada: registre uma nova medicao';
  END IF;
END;

CREATE TRIGGER trg_medicoes_bd BEFORE DELETE ON medicoes FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Medicoes nao podem ser apagadas';
END;

CREATE TRIGGER trg_auditoria_bu BEFORE UPDATE ON auditoria FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Auditoria e somente leitura';
END;

CREATE TRIGGER trg_auditoria_bd BEFORE DELETE ON auditoria FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Auditoria e somente leitura';
END;

CREATE VIEW v_movimentos_reservatorio AS
SELECT m.reservatorio_destino_id AS reservatorio_id, m.obra_id, m.id AS movimento_id, m.tipo, m.data_hora,
       m.litros AS entrada_l, CAST(0 AS DECIMAL(12,2)) AS saida_l, m.litros AS delta_l
  FROM movimentos m
 WHERE m.status = 'EFETIVADO' AND m.reservatorio_destino_id IS NOT NULL
UNION ALL
SELECT m.reservatorio_origem_id, m.obra_id, m.id, m.tipo, m.data_hora,
       CAST(0 AS DECIMAL(12,2)), m.litros, -m.litros
  FROM movimentos m
 WHERE m.status = 'EFETIVADO' AND m.reservatorio_origem_id IS NOT NULL;

CREATE VIEW v_extrato_reservatorio AS
SELECT x.*,
       SUM(x.delta_l) OVER (PARTITION BY x.reservatorio_id ORDER BY x.data_hora, x.movimento_id
                            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS saldo_apos_l
  FROM v_movimentos_reservatorio x;

CREATE VIEW v_saldo_reservatorio AS
SELECT r.id AS reservatorio_id, r.obra_id, r.tipo, r.codigo, r.capacidade_l,
       COALESCE(s.saldo_l, 0) AS saldo_l,
       r.capacidade_l - COALESCE(s.saldo_l, 0) AS espaco_livre_l,
       COALESCE(s.saldo_l, 0) / r.capacidade_l AS ocupacao
  FROM reservatorios r
  LEFT JOIN (SELECT reservatorio_id, SUM(delta_l) AS saldo_l
               FROM v_movimentos_reservatorio GROUP BY reservatorio_id) s
         ON s.reservatorio_id = r.id;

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
           AND NOT EXISTS (SELECT 1 FROM movimentos s WHERE s.estorno_de = m.id)) b;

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
  LEFT JOIN medicoes md ON md.id = rc.medicao_depois_id;

-- ===================== 20261209_006_saldo_inicial_zero.js =====================
ALTER TABLE movimentos
       DROP CONSTRAINT chk_movimento_litros,
       ADD CONSTRAINT chk_movimento_litros CHECK (litros > 0 OR (tipo = 'SALDO_INICIAL' AND litros = 0));

-- ===================== 20261209_007_anexos_antes_do_lancamento.js =====================
alter table `anexos` add `obra_id` int unsigned null after `id`, add `client_uuid` varchar(36) null;
alter table `anexos` add constraint `anexos_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `anexos` add unique `anexos_client_uuid_unique`(`client_uuid`);
ALTER TABLE anexos MODIFY entidade ENUM('MOVIMENTO','MEDICAO','NOTA_FISCAL') NULL, MODIFY entidade_id BIGINT UNSIGNED NULL;
ALTER TABLE anexos ADD CONSTRAINT chk_anexo_vinculo CHECK ((entidade IS NULL) = (entidade_id IS NULL));
CREATE TRIGGER trg_anexos_bu BEFORE UPDATE ON anexos FOR EACH ROW
    BEGIN
      IF OLD.entidade IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Anexo já vinculado não pode ser alterado.';
      END IF;
      IF NEW.caminho <> OLD.caminho OR NEW.sha256 <> OLD.sha256 OR NEW.tamanho_bytes <> OLD.tamanho_bytes THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'O arquivo de um anexo não pode ser trocado.';
      END IF;
    END;
CREATE TRIGGER trg_anexos_bd BEFORE DELETE ON anexos FOR EACH ROW
    BEGIN
      IF OLD.entidade IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Anexo vinculado não pode ser apagado.';
      END IF;
    END;

-- ===================== 20261210_008_cadastros_por_obra.js =====================
select min(`id`) as `id` from `obras` limit 1;
alter table `equipamentos` add `obra_id` int unsigned null after `id`;
select * from `equipamentos`;
alter table `fornecedores` add `obra_id` int unsigned null after `id`;
select * from `fornecedores`;
alter table `operadores` add `obra_id` int unsigned null after `id`;
select * from `operadores`;
alter table `terceiros` add `obra_id` int unsigned null after `id`;
select * from `terceiros`;
ALTER TABLE equipamentos DROP FOREIGN KEY equipamentos_obra_atual_id_foreign;
alter table `equipamentos` drop `obra_atual_id`;
alter table `equipamentos` drop index `equipamentos_codigo_unique`;
alter table `fornecedores` drop index `fornecedores_cnpj_unique`;
alter table `terceiros` drop index `terceiros_cnpj_unique`;
alter table `operadores` drop index `operadores_matricula_unique`;
ALTER TABLE equipamentos MODIFY obra_id INT UNSIGNED NOT NULL;
alter table `equipamentos` add constraint `equipamentos_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `equipamentos` add unique `equipamentos_obra_id_codigo_unique`(`obra_id`, `codigo`);
ALTER TABLE fornecedores MODIFY obra_id INT UNSIGNED NOT NULL;
alter table `fornecedores` add constraint `fornecedores_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `fornecedores` add unique `fornecedores_obra_id_cnpj_unique`(`obra_id`, `cnpj`);
ALTER TABLE terceiros MODIFY obra_id INT UNSIGNED NOT NULL;
alter table `terceiros` add constraint `terceiros_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `terceiros` add unique `terceiros_obra_id_cnpj_unique`(`obra_id`, `cnpj`);
ALTER TABLE operadores MODIFY obra_id INT UNSIGNED NOT NULL;
alter table `operadores` add constraint `operadores_obra_id_foreign` foreign key (`obra_id`) references `obras` (`id`);
alter table `operadores` add unique `operadores_obra_id_matricula_unique`(`obra_id`, `matricula`);

-- ===================== 20261211_009_arqueamento.js =====================
alter table `reservatorios` add `formato` enum('NENHUM', 'RETANGULAR', 'RETANGULAR_FUNDO_CURVO', 'CILINDRO_DEITADO', 'CILINDRO_EM_PE', 'TABELA') not null default 'NENHUM', add `comprimento_cm` decimal(8, 1), add `largura_cm` decimal(8, 1), add `altura_cm` decimal(8, 1), add `curva_cm` decimal(8, 1), add `diametro_cm` decimal(8, 1), add `tabela_arqueamento` text;

-- ===================== 20261212_010_desfazer_saldo_inicial.js =====================
ALTER TABLE movimentos
    DROP CONSTRAINT chk_movimento_litros,
    ADD CONSTRAINT chk_movimento_litros CHECK (litros > 0 OR (tipo IN ('SALDO_INICIAL', 'ESTORNO') AND litros = 0));
ALTER TABLE movimentos ADD COLUMN saldo_inicial_desfeito BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE movimentos DROP INDEX uq_movimento_saldo_inicial, DROP COLUMN saldo_inicial_de;
ALTER TABLE movimentos
    ADD COLUMN saldo_inicial_de INT UNSIGNED AS (IF(tipo = 'SALDO_INICIAL' AND NOT saldo_inicial_desfeito, reservatorio_destino_id, NULL)) STORED,
    ADD UNIQUE KEY uq_movimento_saldo_inicial (saldo_inicial_de);
ALTER TABLE medicoes ADD COLUMN desfeita BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE medicoes DROP INDEX uq_medicao_inicial, DROP COLUMN inicial_de_reservatorio;
ALTER TABLE medicoes
    ADD COLUMN inicial_de_reservatorio INT UNSIGNED AS (IF(tipo = 'INICIAL' AND NOT desfeita, reservatorio_id, NULL)) STORED,
    ADD UNIQUE KEY uq_medicao_inicial (inicial_de_reservatorio);
ALTER TABLE medicoes
    ADD COLUMN data_hora_valida DATETIME AS (IF(desfeita, NULL, data_hora)) STORED,
    ADD UNIQUE KEY uq_medicao_res_data (reservatorio_id, data_hora_valida);
ALTER TABLE medicoes DROP INDEX medicoes_reservatorio_id_data_hora_unique;

-- ===================== 20261213_011_equipamento_sem_medidor.js =====================
ALTER TABLE equipamentos DROP CONSTRAINT chk_equipamento_consumo;
ALTER TABLE equipamentos MODIFY medidor ENUM('HORIMETRO', 'ODOMETRO', 'NENHUM') NOT NULL, MODIFY consumo_padrao DECIMAL(8,2) NULL;
ALTER TABLE equipamentos ADD CONSTRAINT chk_equipamento_consumo
    CHECK ((medidor = 'NENHUM' AND consumo_padrao IS NULL) OR (medidor <> 'NENHUM' AND consumo_padrao > 0));

-- ===================== 20261214_012_medidor_quebrado.js =====================
alter table `equipamentos` add `medidor_quebrado` boolean not null default '0';

-- ===================== 20261215_013_capacidade_tanque_equipamento.js =====================
alter table `equipamentos` add `capacidade_tanque_l` decimal(10, 2) null;
ALTER TABLE equipamentos ADD CONSTRAINT chk_equip_capacidade_tanque CHECK (capacidade_tanque_l IS NULL OR capacidade_tanque_l > 0);
