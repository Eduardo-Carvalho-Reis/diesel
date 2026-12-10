# Fase 1 — Telas e rotas

## Perfis

| Perfil | Quem | Onde usa |
|---|---|---|
| **ADMIN** (global) | TI ou responsável pelo sistema | PC |
| **GESTOR** (por obra) | Engenheiro ou gestor da obra | PC e celular |
| **ALMOXARIFE** (por obra) | Almoxarifado | PC |
| **OPERADOR** (por obra) | Operador do comboio ou frentista do tanque | Celular (PWA, funciona sem sinal) |

## Telas — web (almoxarifado e gestor)

| # | Tela | Conteúdo | Perfis |
|---|---|---|---|
| W1 | Login | login e senha | todos |
| W2 | Escolher obra | obras vinculadas ao usuário | todos |
| W3 | **Painel** | saldos e ocupação, última medição e diferença, alertas pendentes, litros por equipamento, origem e período, consumo médio, gráficos | gestor, almox. |
| W4 | **Lançamentos** | lista com filtros (data, tipo, reservatório, equipamento, situação) + saldo após cada linha | gestor, almox. |
| W5 | Novo lançamento | formulário por tipo: Entrada (NF), Transferência, Abastecimento, Correção; mostra saldo e espaço livre antes de salvar | gestor, almox. |
| W6 | Detalhe do lançamento | dados, fotos, histórico de auditoria, botão **Estornar** (com motivo) | gestor, almox. |
| W7 | **Recebimento de NF** | NF (número, litros, valor) + régua antes/depois + diferença | gestor, almox. |
| W8 | **Medições** | lista + nova medição; medido × calculado, tolerância, situação | gestor, almox. |
| W9 | Saldo inicial | medição de régua inicial de cada reservatório (uma vez) | gestor |
| W10 | **Fechamento diário** | um dia por linha e por reservatório; botão **Fechar dia** e **Reabrir** (com motivo) | gestor (fechar), admin (reabrir) |
| W11 | **Aprovações** | correções pendentes acima do limite: aprovar ou rejeitar | gestor |
| W12 | Relatórios | consumo por equipamento, diesel de terceiros no mês, custo por centro de custo, diferenças de medição, conferência de NF; exporta Excel e PDF | gestor, almox. |
| W13 | Cadastros | reservatórios, equipamentos (com etiqueta QR para imprimir), fornecedores, terceiros, operadores, centros de custo, motivos | gestor, almox. (admin: obras) |
| W14 | Usuários | usuários e perfis por obra | admin |
| W15 | Auditoria | quem fez o quê, com filtros | gestor, admin |
| W16 | Importar planilha | importa o Cadastro de `Controle_Diesel_Obra.xlsx` | admin |

## Telas — celular (operador, PWA)

| # | Tela | Conteúdo |
|---|---|---|
| M1 | Login | fica logado no aparelho (refresh token por dispositivo) |
| M2 | Início | reservatório em uso (ex.: CL-03), saldo atual, lançamentos do dia, **pendentes de sincronizar** |
| M3 | **Abastecer** | ler QR do equipamento (ou buscar) → horímetro/odômetro (mostra a leitura anterior) → litros → foto → salvar. Poucos toques |
| M4 | Receber transferência | litros recebidos do tanque (tanque → comboio) |
| M5 | Medir régua | régua (cm) e volume (L) + foto |
| M6 | Sincronização | fila offline, situação de cada item, erros recusados pelo servidor com o motivo |

## API REST — `/api/v1`

Autenticação por token; toda rota com `:obraId` confere se o usuário tem acesso àquela obra.

### Autenticação
| Método | Rota | Descrição |
|---|---|---|
| POST | `/auth/login` | devolve access token + refresh token |
| POST | `/auth/refresh` | renova o access token |
| POST | `/auth/logout` | revoga o refresh token do aparelho |
| GET | `/auth/me` | usuário, obras e perfis |

### Cadastros
| Método | Rota | Descrição |
|---|---|---|
| GET/POST | `/obras` · PATCH `/obras/:id` | obras e parâmetros (admin) |
| GET/POST | `/obras/:obraId/reservatorios` · PATCH `/reservatorios/:id` | tanques e comboios |
| GET/POST | `/equipamentos` · PATCH `/equipamentos/:id` | equipamentos |
| GET | `/equipamentos/qr/:token` | equipamento pelo QR (celular) |
| GET | `/equipamentos/:id/etiqueta` | PDF da etiqueta QR |
| GET/POST/PATCH | `/obras/:obraId/fornecedores`, `/terceiros`, `/operadores`, `/equipamentos` (cadastros de cada obra); `/motivos-correcao` (empresa, só admin altera) | listas |
| POST | `/obras/:obraId/importacao/analisar`, `/confirmar` | importação da planilha antiga |
| GET/POST/PATCH | `/obras/:obraId/centros-custo` | centros de custo |
| GET/POST/PATCH | `/usuarios` · PUT `/usuarios/:id/obras` | usuários e perfis (admin) |

Cadastros não são apagados: são desativados (`ativo = false`).

### Operação
| Método | Rota | Descrição |
|---|---|---|
| GET | `/obras/:obraId/saldos` | saldo, espaço livre e ocupação de cada reservatório |
| GET | `/obras/:obraId/movimentos` | lista com filtros e paginação, inclui saldo após |
| POST | `/obras/:obraId/movimentos/entrada` | fornecedor → tanque (+ NF e recebimento) |
| POST | `/obras/:obraId/movimentos/transferencia` | tanque → comboio |
| POST | `/obras/:obraId/movimentos/abastecimento` | tanque/comboio → equipamento |
| POST | `/obras/:obraId/movimentos/correcao` | ± litros com motivo; vira PENDENTE acima do limite |
| GET | `/movimentos/:id` | detalhe + anexos + auditoria |
| POST | `/movimentos/:id/estorno` | estorna (com motivo) |
| POST | `/movimentos/:id/aprovar` · `/rejeitar` | decisão do gestor sobre correção pendente |
| POST | `/obras/:obraId/saldo-inicial` | medição INICIAL + movimento SALDO_INICIAL, numa transação |
| GET/POST | `/obras/:obraId/medicoes` | medições de régua |
| GET/POST | `/obras/:obraId/notas-fiscais` | notas fiscais |
| POST | `/anexos` (multipart) · GET `/anexos/:id` | fotos |
| POST | `/sync` | lote do celular offline; cada item com `client_uuid`. Reenviar não duplica, e cada item volta como aceito ou recusado, com o motivo |

### Fechamento, painel e relatórios
| Método | Rota | Descrição |
|---|---|---|
| GET | `/obras/:obraId/fechamentos?de=&ate=` | fechamento calculado ao vivo (dias abertos) ou gravado (dias fechados) |
| POST | `/obras/:obraId/fechamentos/:data/fechar` | grava a fotografia e trava o dia |
| POST | `/obras/:obraId/fechamentos/:data/reabrir` | reabre, com motivo (admin) |
| GET | `/obras/:obraId/painel` | indicadores do painel |
| GET | `/obras/:obraId/relatorios/consumo` | por equipamento e período |
| GET | `/obras/:obraId/relatorios/terceiros?mes=` | diesel fornecido a terceiros |
| GET | `/obras/:obraId/relatorios/custos` | por centro de custo e equipamento |
| GET | `/obras/:obraId/relatorios/medicoes` | diferenças de medição |
| GET | `/obras/:obraId/relatorios/recebimentos` | NF × régua |
| GET | `.../relatorios/*?formato=xlsx|pdf` | exportação |
| GET | `/auditoria` | trilha de auditoria (filtros) |
| POST | `/importacao/planilha` | importa o Cadastro do .xlsx |

## Validações da API na gravação de um movimento (fase 2)

Tudo numa transação:

1. Bloquear os reservatórios envolvidos com `SELECT … FOR UPDATE`, sempre em ordem de id, para evitar travamento entre dois lançamentos.
2. Recusar data anterior ao saldo inicial do reservatório, data futura, ou dia já fechado.
3. Calcular o saldo **no instante do lançamento** e em todos os instantes posteriores, porque um lançamento offline pode chegar com hora antiga. Recusar se, em qualquer ponto:
   - o saldo ficar negativo;
   - o comboio passar da capacidade;
   - a transferência for maior que o saldo do tanque ou que o espaço livre do comboio;
   - o abastecimento for maior que o saldo da origem;
   - a entrada passar do espaço livre do tanque.
4. Leitura de horímetro/odômetro menor ou igual à anterior: recusar, a menos que venha uma justificativa (por exemplo, troca do horímetro).
5. Correção acima de `limite_correcao_sem_aprovacao_l`: gravar como `PENDENTE`, sem efeito no saldo até ser aprovada.
6. Registrar a auditoria e devolver os alertas não bloqueantes, como consumo ±20% fora do padrão.
