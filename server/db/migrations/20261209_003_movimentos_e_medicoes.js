/**
 * 003 — Coração do sistema: notas fiscais, medições de régua, movimentos e recebimentos.
 *
 * Modelo de movimento (livro-razão de litros):
 *   todo movimento leva `litros` (> 0) de uma ORIGEM para um DESTINO.
 *   NULL significa "fora do sistema" (fornecedor, equipamento ou ajuste).
 *
 *   tipo            origem        destino       observação
 *   SALDO_INICIAL   —             reservatório  1 por reservatório, ligado à medição INICIAL
 *   ENTRADA         —             tanque        fornecedor obrigatório (+ nota fiscal)
 *   TRANSFERENCIA   tanque        comboio       UMA linha só = saída do tanque + entrada no comboio
 *   ABASTECIMENTO   tanque/comboio —            equipamento obrigatório
 *   CORRECAO        um dos dois (origem = tira, destino = soma), motivo obrigatório
 *   ESTORNO         inverso do movimento original (1 estorno por movimento)
 *
 * Saldo de um reservatório = Σ litros onde é destino − Σ litros onde é origem,
 * considerando só status EFETIVADO (correção pendente de aprovação não conta).
 */
exports.up = (knex) =>
  knex.schema
    .createTable('notas_fiscais', (t) => {
      t.increments('id').unsigned().primary();
      t.integer('obra_id').unsigned().notNullable().references('obras.id');
      t.integer('fornecedor_id').unsigned().notNullable().references('fornecedores.id');
      t.string('numero', 20).notNullable();
      t.string('serie', 5).notNullable().defaultTo('1');
      t.date('data_emissao').notNullable();
      t.decimal('litros_nf', 12, 2).notNullable();
      t.decimal('valor_total', 14, 2).notNullable();
      t.string('chave_acesso', 44).nullable().unique();
      t.integer('criado_por_id').unsigned().notNullable().references('usuarios.id');
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
      t.unique(['fornecedor_id', 'numero', 'serie']);
    })
    .raw(
      `ALTER TABLE notas_fiscais
         ADD COLUMN preco_unitario DECIMAL(12,4) AS (valor_total / litros_nf) STORED,
         ADD CONSTRAINT chk_nf_valores CHECK (litros_nf > 0 AND valor_total >= 0)`
    )

    .createTable('medicoes', (t) => {
      t.bigIncrements('id').unsigned().primary();
      t.integer('obra_id').unsigned().notNullable().references('obras.id');
      t.integer('reservatorio_id').unsigned().notNullable().references('reservatorios.id');
      t.enu('tipo', ['INICIAL', 'ROTINA', 'RECEBIMENTO_ANTES', 'RECEBIMENTO_DEPOIS']).notNullable().defaultTo('ROTINA');
      t.datetime('data_hora').notNullable();
      t.decimal('regua_cm', 7, 1).nullable();
      t.decimal('volume_medido_l', 12, 2).notNullable();
      // Fotografia do momento do registro (o relatório também recalcula ao vivo):
      t.decimal('saldo_calculado_l', 12, 2).nullable(); // NULL na medição INICIAL
      t.decimal('tolerancia_l', 10, 2).nullable();
      t.enu('situacao', ['INICIAL', 'OK', 'ALERTA']).notNullable();
      t.string('observacao', 500);
      t.integer('criado_por_id').unsigned().notNullable().references('usuarios.id');
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
      t.string('client_uuid', 36).nullable().unique(); // idempotência da sincronização offline
      t.unique(['reservatorio_id', 'data_hora']);
      t.index(['obra_id', 'data_hora']);
    })
    .raw(
      `ALTER TABLE medicoes
         ADD COLUMN diferenca_l DECIMAL(12,2) AS (volume_medido_l - saldo_calculado_l) STORED,
         ADD COLUMN inicial_de_reservatorio INT UNSIGNED AS (IF(tipo = 'INICIAL', reservatorio_id, NULL)) STORED,
         ADD UNIQUE KEY uq_medicao_inicial (inicial_de_reservatorio),
         ADD CONSTRAINT chk_medicao_volume CHECK (volume_medido_l >= 0)`
    )

    .createTable('movimentos', (t) => {
      t.bigIncrements('id').unsigned().primary();
      t.integer('obra_id').unsigned().notNullable().references('obras.id');
      t.enu('tipo', ['SALDO_INICIAL', 'ENTRADA', 'TRANSFERENCIA', 'ABASTECIMENTO', 'CORRECAO', 'ESTORNO']).notNullable();
      t.enu('status', ['PENDENTE', 'EFETIVADO', 'REJEITADO']).notNullable().defaultTo('EFETIVADO');
      t.datetime('data_hora').notNullable();
      t.integer('reservatorio_origem_id').unsigned().nullable().references('reservatorios.id');
      t.integer('reservatorio_destino_id').unsigned().nullable().references('reservatorios.id');
      t.decimal('litros', 12, 2).notNullable();
      t.integer('equipamento_id').unsigned().nullable().references('equipamentos.id');
      t.decimal('leitura_medidor', 12, 1).nullable(); // horímetro (h) ou odômetro (km)
      t.integer('operador_id').unsigned().nullable().references('operadores.id');
      t.integer('centro_custo_id').unsigned().nullable().references('centros_custo.id');
      t.integer('fornecedor_id').unsigned().nullable().references('fornecedores.id');
      t.integer('nota_fiscal_id').unsigned().nullable().references('notas_fiscais.id');
      t.integer('motivo_correcao_id').unsigned().nullable().references('motivos_correcao.id');
      t.bigInteger('medicao_id').unsigned().nullable().references('medicoes.id');
      t.bigInteger('movimento_original_id').unsigned().nullable().references('movimentos.id');
      t.decimal('custo_unitario', 12, 4).nullable(); // custo médio do litro no momento
      t.string('justificativa', 500); // ex.: horímetro trocado, leitura menor aceita
      t.string('observacao', 500);
      t.integer('decidido_por_id').unsigned().nullable().references('usuarios.id'); // aprovação/rejeição
      t.datetime('decidido_em').nullable();
      t.string('decisao_obs', 500);
      t.enu('origem_registro', ['WEB', 'APP', 'IMPORTACAO']).notNullable().defaultTo('WEB');
      t.string('client_uuid', 36).nullable().unique();
      t.integer('criado_por_id').unsigned().notNullable().references('usuarios.id');
      t.timestamp('criado_em').notNullable().defaultTo(knex.fn.now());
      t.index(['obra_id', 'data_hora']);
      t.index(['reservatorio_origem_id', 'status', 'data_hora']);
      t.index(['reservatorio_destino_id', 'status', 'data_hora']);
      t.index(['equipamento_id', 'data_hora']);
      t.index(['status']);
    })
    .raw(
      `ALTER TABLE movimentos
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
         ADD CONSTRAINT chk_movimento_pendente CHECK (status <> 'PENDENTE' OR tipo = 'CORRECAO')`
    )

    .createTable('recebimentos', (t) => {
      // Conferência da descarga: régua antes/depois x litros da nota fiscal
      t.increments('id').unsigned().primary();
      t.bigInteger('movimento_id').unsigned().notNullable().unique().references('movimentos.id');
      t.integer('nota_fiscal_id').unsigned().notNullable().references('notas_fiscais.id');
      t.bigInteger('medicao_antes_id').unsigned().nullable().references('medicoes.id');
      t.bigInteger('medicao_depois_id').unsigned().nullable().references('medicoes.id');
      t.string('placa_caminhao', 10);
      t.string('motorista', 120);
    });

exports.down = (knex) =>
  knex.schema
    .dropTableIfExists('recebimentos')
    .dropTableIfExists('movimentos')
    .dropTableIfExists('medicoes')
    .dropTableIfExists('notas_fiscais');
