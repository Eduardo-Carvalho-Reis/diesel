# Fase 1 — Modelo de dados

Banco: **MariaDB 10.6+** (também roda em MySQL 8.0.16+). Migrations em `server/db/migrations`,
SQL completo gerado em [`schema.sql`](schema.sql) (`npm run db:sql`).

## Ideia central: um livro-razão de litros

A planilha tinha colunas "Tanque entrada / Tanque saída / Comboio entrada / Comboio saída".
No sistema isso vira **uma única tabela `movimentos`**, em que cada linha leva `litros` (sempre > 0)
de uma **origem** para um **destino**. `NULL` significa "fora do sistema" (fornecedor, equipamento ou ajuste).

| Tipo | Origem | Destino | Obrigatório |
|---|---|---|---|
| `SALDO_INICIAL` | — | tanque ou comboio | 1 por reservatório, ligado à medição de régua INICIAL |
| `ENTRADA` | — | **tanque** | fornecedor (+ nota fiscal) |
| `TRANSFERENCIA` | **tanque** | **comboio** | uma linha só = saída do tanque **e** entrada no comboio |
| `ABASTECIMENTO` | tanque ou comboio | — | equipamento, horímetro/odômetro |
| `CORRECAO` | um dos dois: origem = tira, destino = soma | | motivo; acima do limite fica `PENDENTE` até o gestor aprovar |
| `ESTORNO` | inverso do original | | 1 estorno por movimento |

**Saldo** = Σ litros em que o reservatório é destino − Σ litros em que é origem, contando só `EFETIVADO`.
O saldo **não existe como coluna**: ninguém digita nem "ajusta" saldo. Ele vem da view `v_saldo_reservatorio`.

## Diagrama

```mermaid
erDiagram
    OBRAS ||--o{ RESERVATORIOS : possui
    OBRAS ||--o{ USUARIO_OBRAS : "acesso"
    USUARIOS ||--o{ USUARIO_OBRAS : "perfil por obra"
    USUARIOS ||--o{ REFRESH_TOKENS : sessoes
    OBRAS ||--o{ CENTROS_CUSTO : tem
    TERCEIROS ||--o{ EQUIPAMENTOS : "dono (se terceiro)"
    TERCEIROS ||--o{ OPERADORES : emprega
    OBRAS ||--o{ EQUIPAMENTOS : "alocado em"
    FORNECEDORES ||--o{ NOTAS_FISCAIS : emite
    OBRAS ||--o{ NOTAS_FISCAIS : recebe

    OBRAS ||--o{ MOVIMENTOS : registra
    RESERVATORIOS ||--o{ MOVIMENTOS : "origem"
    RESERVATORIOS ||--o{ MOVIMENTOS : "destino"
    EQUIPAMENTOS ||--o{ MOVIMENTOS : abastecido
    OPERADORES ||--o{ MOVIMENTOS : opera
    CENTROS_CUSTO ||--o{ MOVIMENTOS : apropria
    FORNECEDORES ||--o{ MOVIMENTOS : "entrada de"
    NOTAS_FISCAIS ||--o{ MOVIMENTOS : comprova
    MOTIVOS_CORRECAO ||--o{ MOVIMENTOS : justifica
    MEDICOES ||--o{ MOVIMENTOS : "base do saldo inicial / correcao"
    MOVIMENTOS ||--o| MOVIMENTOS : "estorno de"

    RESERVATORIOS ||--o{ MEDICOES : medido
    MOVIMENTOS ||--o| RECEBIMENTOS : "conferencia da descarga"
    NOTAS_FISCAIS ||--o{ RECEBIMENTOS : confere
    MEDICOES ||--o{ RECEBIMENTOS : "regua antes / depois"

    RESERVATORIOS ||--o{ FECHAMENTOS_DIARIOS : "dia fechado"
    USUARIOS ||--o{ AUDITORIA : fez
    MOVIMENTOS ||--o{ ANEXOS : fotos
    MEDICOES ||--o{ ANEXOS : fotos

    MOVIMENTOS {
        bigint id PK
        enum tipo "SALDO_INICIAL ENTRADA TRANSFERENCIA ABASTECIMENTO CORRECAO ESTORNO"
        enum status "PENDENTE EFETIVADO REJEITADO"
        datetime data_hora
        int reservatorio_origem_id FK
        int reservatorio_destino_id FK
        decimal litros "sempre maior que 0"
        int equipamento_id FK
        decimal leitura_medidor "horimetro ou odometro"
        decimal custo_unitario "custo medio no momento"
        varchar client_uuid "idempotencia offline"
    }
    MEDICOES {
        bigint id PK
        enum tipo "INICIAL ROTINA RECEBIMENTO_ANTES RECEBIMENTO_DEPOIS"
        datetime data_hora
        decimal volume_medido_l
        decimal saldo_calculado_l "foto do momento"
        decimal diferenca_l "gerada"
        enum situacao "INICIAL OK ALERTA"
    }
    RESERVATORIOS {
        int id PK
        enum tipo "TANQUE COMBOIO"
        varchar codigo "TQ-01 CL-03"
        decimal capacidade_l
    }
    EQUIPAMENTOS {
        int id PK
        varchar codigo
        enum medidor "HORIMETRO ODOMETRO"
        decimal consumo_padrao "L/h ou km/L"
        enum propriedade "PROPRIO TERCEIRO"
        varchar qr_token
    }
    OBRAS {
        int id PK
        decimal tolerancia_medicao_l "100"
        decimal tolerancia_medicao_pct "0,01"
        decimal tolerancia_consumo_pct "0,20"
        decimal limite_correcao_sem_aprovacao_l "50"
    }
```

## Tabelas

| Grupo | Tabela | Para quê |
|---|---|---|
| Acesso | `obras` | Obra e seus parâmetros (tolerâncias de medição e consumo, limite de correção sem aprovação, exigência de foto) |
| | `usuarios`, `usuario_obras` | Login; o perfil (GESTOR, ALMOXARIFE, OPERADOR) é **por obra**; `admin` é global |
| | `refresh_tokens` | Sessões revogáveis por dispositivo (celular do comboio) |
| Cadastros | `reservatorios` | Tanques e comboios, cada um com capacidade máxima própria |
| | `equipamentos` | Código, medidor, consumo padrão, próprio/terceiro, QR code |
| | `terceiros`, `operadores` | Locadoras e subempreiteiros; operadores e motoristas |
| | `fornecedores`, `notas_fiscais` | NF com litros e valor; preço unitário calculado pelo banco |
| | `centros_custo`, `motivos_correcao` | Apropriação de custo; lista de motivos |
| Operação | `movimentos` | O livro-razão (ver acima) |
| | `medicoes` | Régua: inicial, rotina e antes/depois de descarga; guarda o saldo calculado e a diferença no momento |
| | `recebimentos` | Liga a entrada à NF e às medições antes/depois, para conferir a descarga |
| Controle | `fechamentos_diarios` | Fotografia do dia fechado pelo gestor; dia fechado trava novos lançamentos |
| | `anexos` | Fotos (horímetro, bomba, NF, régua) com hash SHA-256 |
| | `auditoria` | Quem fez o quê, quando, com valores antes/depois |

## Garantias no próprio banco

Valem mesmo para quem acessar o MariaDB por fora da API.

- **CHECK** de formato do movimento: litros > 0 e cada tipo com os campos obrigatórios certos.
  Exemplos: transferência com origem e destino diferentes, correção com motivo e só um lado preenchido.
  Só correção pode ficar `PENDENTE`.
- **Um só saldo inicial por reservatório** e **um só estorno por movimento**, com índices únicos em colunas geradas.
- **Gatilhos**:
  - Movimento **não pode ser apagado** nem ter litros, data, origem ou destino alterados. Só aceita a decisão PENDENTE → EFETIVADO/REJEITADO.
  - Entrada só vai para tanque, transferência só de tanque para comboio, e o reservatório precisa ser da mesma obra.
  - Nenhum lançamento entra em dia fechado.
  - Medição não pode ser apagada nem ter o volume alterado.
  - A auditoria só recebe inserções.

## Views de cálculo (substituem as fórmulas da planilha)

| View | Equivale na planilha a |
|---|---|
| `v_movimentos_reservatorio` | colunas Tanque/Comboio entrada e saída |
| `v_extrato_reservatorio` | saldo antes/após de cada linha (soma acumulada) |
| `v_saldo_reservatorio` | saldos, espaço livre e ocupação do Painel |
| `v_consumo_abastecimentos` | leitura anterior, horas/km rodados, consumo (L/h ou km/L) e desvio do padrão; abastecimentos estornados ficam de fora |
| `v_recebimentos` | (novo) litros da NF × litros medidos na régua |

O que **não** fica no banco, e sim na API (fase 2):
- bloqueio de saldo negativo e de capacidade, com `SELECT … FOR UPDATE` no reservatório para lançamentos simultâneos;
- tolerância de medição máx(100 L; 1%) e alerta de consumo ±20%;
- custo médio;
- fechamento do dia.
