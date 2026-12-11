# Fase 2 — API

Base: `http://localhost:3000/api/v1`. JSON em português. Datas e horas no formato `AAAA-MM-DD HH:MM`,
no horário local da obra. Litros com até 2 casas decimais.

## Como usar

```http
POST /api/v1/auth/login
{ "login": "almox", "senha": "...", "dispositivo": "PC almoxarifado" }
→ { "token_acesso": "...", "expira_em_seg": 900, "refresh_token": "..." }
```

- Envie o token em `Authorization: Bearer <token_acesso>`. Ele vale 15 minutos.
- Renove com `POST /auth/refresh { refresh_token }`. Cada refresh token só serve uma vez e é trocado por outro; a sessão dura 30 dias.
- `POST /auth/logout { refresh_token }` encerra a sessão naquele aparelho.
- Login: no máximo 10 tentativas por minuto por IP.

**Erros** têm sempre o formato `{ "erro": { "codigo", "mensagem", "detalhes?" } }`:

| HTTP | Quando | Exemplos de código |
|---|---|---|
| 400 | campo inválido | `VALIDACAO` (com a lista de campos em `detalhes`) |
| 401 | sem login ou sessão expirada | `NAO_AUTENTICADO` |
| 403 | perfil sem permissão | `PROIBIDO` |
| 404 | não existe | `NAO_ENCONTRADO` |
| 409 | conflito com o estado atual | `DIA_FECHADO`, `JA_ESTORNADO`, `SALDO_INICIAL_EXISTENTE`, `CORRECOES_PENDENTES`, `DUPLICADO` |
| 422 | regra de negócio | `SALDO_INSUFICIENTE`, `CAPACIDADE_EXCEDIDA`, `SALDO_NEGATIVO_POSTERIOR`, `LEITURA_INVALIDA`, `DATA_FUTURA`, `ANTES_DO_SALDO_INICIAL`, `TIPO_DE_RESERVATORIO`, `MEDICAO_OBRIGATORIA` |

As respostas de lançamento trazem `alertas`, que **avisam sem bloquear**:

| Código | Quando aparece |
|---|---|
| `CONSUMO_FORA_DO_PADRAO` | consumo do equipamento ±20% fora do padrão |
| `DIFERENCA_DE_MEDICAO` | medido × calculado acima da tolerância |
| `RECEBIMENTO_DIVERGENTE` | régua × litros da nota fiscal acima da tolerância |
| `AGUARDANDO_APROVACAO` | correção acima do limite, ainda sem efeito no saldo |
| `LEITURA_ACEITA_COM_JUSTIFICATIVA` | horímetro/odômetro fora da ordem, aceito porque veio justificativa |
| `FOTO_PENDENTE` | obra exige foto; os anexos chegam na fase 4 |

## Lançamentos

| Rota | Perfis | Corpo (principais campos) |
|---|---|---|
| `POST /obras/:obraId/saldo-inicial` | gestor | `reservatorio_id, data_hora, volume_medido_l, regua_cm?` (uma vez por reservatório; pode ser 0 L) |
| `POST /obras/:obraId/movimentos/entrada` | gestor, almox. | `reservatorio_id` (tanque), `data_hora, litros, fornecedor_id`, `nota_fiscal_id` **ou** `nota_fiscal{numero, serie?, data_emissao, litros_nf, valor_total, chave_acesso?}`, `regua_antes{data_hora, volume_medido_l}` + `regua_depois{...}` opcionais |
| `POST /obras/:obraId/movimentos/transferencia` | gestor, almox., operador | `origem_id` (tanque), `destino_id` (comboio), `data_hora, litros` |
| `POST /obras/:obraId/movimentos/abastecimento` | gestor, almox., operador | `origem_id, equipamento_id, data_hora, litros, leitura_medidor` (obrigatória se o equipamento tem horímetro/odômetro, exceto medidor quebrado: marcado no cadastro (`medidor_quebrado`) ou com `justificativa`; ignorada se é "sem medidor"; salto impossível pede `justificativa`; litros acima de `capacidade_tanque_l` do equipamento, ou 2º abastecimento que não caberia, recusa com `LITROS_ACIMA_DO_TANQUE` sem `justificativa`)`, operador_id?, centro_custo_id?, justificativa?` |
| `POST /obras/:obraId/movimentos/correcao` | gestor, almox. | `reservatorio_id, data_hora, litros_ajuste` (+ soma / − tira), `motivo_correcao_id, justificativa, medicao_id?` |
| `POST /movimentos/:id/estorno` | gestor, almox. | `justificativa`. Saldo inicial: só o administrador e só se o reservatório não tiver outro lançamento nem medição (`SALDO_INICIAL_EM_USO`); o reservatório volta a aceitar saldo inicial |
| `POST /movimentos/:id/aprovar` · `/rejeitar` | gestor (≠ quem lançou) | `observacao` (obrigatória para rejeitar) |
| `GET /obras/:obraId/aprovacoes` | gestor | correções pendentes |
| `GET /obras/:obraId/movimentos` | todos (operador vê só os próprios) | filtros: `de, ate, tipo, status, reservatorio_id, equipamento_id, pagina, por_pagina`; com `reservatorio_id` cada linha traz `saldo_apos_l` |
| `GET /movimentos/:id` | todos | lançamento + nomes (reservatórios, equipamento, motivo, quem lançou e decidiu, NF) + estorno + histórico de auditoria |

Todos os lançamentos aceitam `observacao`, e também `client_uuid` (UUID gerado no celular) e `origem_registro` (`WEB`/`APP`).
Reenviar o mesmo `client_uuid` devolve o lançamento já gravado com `"repetido": true` e não grava de novo.

### O que é validado em todo lançamento (numa transação)

1. Os reservatórios envolvidos são **travados** (`SELECT … FOR UPDATE`), sempre em ordem de id. Lançamentos simultâneos no mesmo reservatório entram um de cada vez. As transações usam `READ COMMITTED`, para enxergar o que o lançamento anterior acabou de gravar.
2. O reservatório tem saldo inicial, e a data não é anterior a ele, não está no futuro (tolerância de 5 min) e não cai num dia fechado.
3. O saldo é verificado **no instante do lançamento** e **em todos os instantes posteriores**. Um lançamento com hora antiga, como os do celular offline, não pode:
   - deixar saldo negativo;
   - passar da capacidade, inclusive os 5.500 L do comboio;
   - ser uma transferência maior que o saldo do tanque ou que o espaço livre do comboio;
   - ser um abastecimento maior que o saldo da origem;
   - ser uma entrada maior que o espaço livre do tanque.
4. Abastecimento: a leitura precisa ficar entre a anterior e a posterior do mesmo equipamento. Se não ficar, só passa com `justificativa`, por exemplo troca do horímetro.
5. Correção acima do limite da obra (padrão 50 L) fica `PENDENTE` e só altera o saldo quando outro gestor aprova. A aprovação valida o saldo de novo.
6. O estorno entra **no mesmo instante** do original, em sentido inverso, e anula exatamente o efeito. Se ele deixar algum saldo inválido depois, é recusado.
7. Tudo é registrado na auditoria, dentro da mesma transação.

## Medições, notas fiscais e saldos

| Rota | Perfis | Observação |
|---|---|---|
| `POST /obras/:obraId/medicoes` | todos | `reservatorio_id, data_hora, volume_medido_l, regua_cm?`; resposta traz saldo calculado no instante, diferença, tolerância (máx(100 L; 1%)) e situação `OK`/`ALERTA` |
| `GET /obras/:obraId/medicoes` | todos | filtros `de, ate, reservatorio_id, situacao` |
| `GET/POST /obras/:obraId/notas-fiscais` | gestor, almox. | NF avulsa; preço unitário calculado pelo banco |
| `GET /obras/:obraId/saldos` | todos | saldo, espaço livre e ocupação de cada reservatório |
| `GET /obras/:obraId/reservatorios/:id/extrato` | gestor, almox. | extrato com saldo após cada movimento (`de, ate`) |

## Fechamento diário

| Rota | Perfis | Observação |
|---|---|---|
| `GET /obras/:obraId/fechamentos?de=&ate=` | gestor, almox. | até 92 dias; por reservatório e dia: saldo inicial, entradas, saídas, correções/estornos, saldo final, última régua do dia, diferença e situação. Dias abertos são calculados na hora; dias fechados devolvem o que foi gravado |
| `POST /obras/:obraId/fechamentos/:data/fechar` | gestor | recusa se houver correção pendente no dia; depois de fechado, nenhum lançamento entra naquele dia |
| `POST /obras/:obraId/fechamentos/:data/reabrir` | admin | `motivo` obrigatório |

## Cadastros e administração

| Rota | Perfis |
|---|---|
| `GET/POST /obras/:obraId/fornecedores`, `/terceiros`, `/operadores`, `/equipamentos`; `PATCH /fornecedores/:id` etc. | cadastros **da obra**: leitura: todos da obra; escrita: gestor ou almox. da obra. Uma obra não vê nem altera os da outra |
| `GET /equipamentos/qr/:token` | só acha equipamento de obra a que o usuário tem acesso; o QR é gerado na criação |
| `GET/POST/PATCH /motivos-correcao` | lista da empresa; leitura: todos; escrita: só admin |
| `GET/POST /obras`, `PATCH /obras/:obraId` | criar: admin; parâmetros (tolerâncias, limite, fotos): gestor |
| `GET/POST /obras/:obraId/reservatorios`, `PATCH /reservatorios/:id` | gestor; a capacidade não pode ficar menor que o maior saldo já registrado, e só se desativa com saldo zero |
| `GET/POST /obras/:obraId/centros-custo`, `PATCH /centros-custo/:id` | gestor, almox. |
| `GET/POST/PATCH /usuarios`, `PUT /usuarios/:id/obras` | admin; trocar a senha ou desativar encerra as sessões |
| `GET /auditoria?obra_id=` | gestor da obra ou admin |

Cadastros não são apagados: são desativados com `ativo: false`.

## Fotos (anexos)

A foto é enviada **antes** do lançamento e depois citada nele (o celular tira a foto sem internet e manda tudo depois).

| Rota | Quem | Observações |
|---|---|---|
| `POST /obras/:obraId/anexos?categoria=&client_uuid=` | gestor, almox., operador | Corpo = bytes da imagem (`Content-Type: image/jpeg`, `image/png` ou `image/webp`), até 8 MB. O tipo é conferido pelo conteúdo, não pelo nome. Categorias: `HORIMETRO`, `BOMBA`, `NOTA_FISCAL`, `REGUA`, `OUTRO`. Responde 201 `{anexo}`; repetir o mesmo `client_uuid` devolve 200 com o mesmo anexo. |
| `GET /anexos/:id` | quem tem acesso à obra | Devolve a imagem. Foto ainda não vinculada só é vista por quem enviou. |
| `POST /movimentos/:id/anexos`, `POST /medicoes/:id/anexos` | gestor, almox.; operador só nos próprios | `{anexos:[ids]}`: anexar foto depois. |

Nos lançamentos (entrada, transferência, abastecimento, medição), o campo `anexos: [ids]` (até 5) vincula as fotos na mesma transação. Uma foto vinculada não pode ser trocada, revinculada nem apagada (garantido por trigger no banco).

Se a obra exige foto (`exige_foto_entrada`, `exige_foto_abastecimento`), o lançamento sem foto é recusado com **422 `FOTO_OBRIGATORIA`**. Outros erros: `TIPO_DE_ARQUIVO` (415), `ARQUIVO_GRANDE` (413), `ANEXO_INVALIDO` (foto de outra obra ou de outro usuário), `ANEXO_JA_VINCULADO` (409).

## Celular: dados e sincronização

| Rota | Observações |
|---|---|
| `GET /obras/:obraId/app-dados` | Tudo o que o celular guarda para trabalhar offline: parâmetros da obra, perfil, reservatórios com saldo, equipamentos (com `qr_token` e última leitura), operadores, centros de custo. |
| `POST /obras/:obraId/sync` | `{itens:[{tipo, dados}]}`, de 1 a 200 itens. `tipo`: `ABASTECIMENTO`, `TRANSFERENCIA` ou `MEDICAO`; `dados` é o mesmo corpo da rota individual, com `client_uuid` obrigatório. |

Como o `/sync` processa:

- Os itens são gravados **em ordem de `data_hora`** (não na ordem de envio), cada um na sua própria transação: um recusado não impede os outros.
- A resposta vem **na ordem enviada**: `{servidor_agora, resultados:[{client_uuid, situacao, id?, alertas?, consumo?, medicao?, erro?}]}`.
- `situacao`: `ACEITO`; `JA_RECEBIDO` (mesmo `client_uuid` já gravado: reenviar é seguro); `RECUSADO` (regra de negócio, com `erro.codigo` e `erro.mensagem`, ex.: `SALDO_INSUFICIENTE`); `FALHOU` (erro inesperado, pode tentar de novo).
- Os lançamentos vindos daqui ficam com `origem_registro = 'APP'`.

## Painel e relatórios

Gestor e almoxarife da obra (e admin). Período em `?de=AAAA-MM-DD&ate=AAAA-MM-DD` (padrão: do dia 1º do mês até hoje; no painel, os últimos 30 dias), no máximo 400 dias.

| Rota | O que traz |
|---|---|
| `GET /obras/:obraId/painel` | `indicadores` (estoque em L e R$, custo médio, último preço de NF, entradas, consumo e custo do período, litros para terceiros, pendências, dias de estoque), `saldos` com a última régua, `dias` (consumo e entradas por dia), `equipamentos` (10 que mais consumiram) |
| `GET /obras/:obraId/relatorios/consumo` | por equipamento: abastecimentos, litros, leituras, horas/km, consumo médio × padrão, desvio, custo |
| `GET /obras/:obraId/relatorios/custos?agrupar=centro|equipamento` | custo por centro de custo ou equipamento + movimentação valorizada (estoque inicial, entradas, consumo, correções, estoque final) |
| `GET /obras/:obraId/relatorios/terceiros` | diesel de equipamentos de terceiros, por terceiro e equipamento, em L e R$ |
| `GET /obras/:obraId/relatorios/recebimentos` | cada entrada: litros da NF, lançado, régua antes/depois, diferença, situação, preço e valor |
| `GET /obras/:obraId/relatorios/medicoes` | medições com o saldo do sistema **recalculado hoje** (e a situação no momento do registro) |

Todo relatório devolve o mesmo formato: `{titulo, subtitulo, periodo, resumo[], colunas[{chave,titulo,tipo}], linhas[], total, detalhe?}`. Linhas fora da tolerância vêm com `_destaque: true`.

## Formato do reservatório (litros pela régua)

`POST /obras/:obraId/reservatorios` e `PATCH /reservatorios/:id` aceitam `formato` (`NENHUM`, `RETANGULAR`, `RETANGULAR_FUNDO_CURVO`, `CILINDRO_DEITADO`, `CILINDRO_EM_PE`, `TABELA`) e as medidas internas em cm: `comprimento_cm`, `largura_cm`, `altura_cm`, `curva_cm` (altura da parte curva do fundo), `diametro_cm`, ou `tabela_arqueamento` (texto, uma linha "cm;litros" por ponto). Medidas incompletas ou impossíveis são recusadas.

Em saldo inicial, medição e réguas de recebimento, `volume_medido_l` passa a ser opcional quando vem `regua_cm`: o servidor calcula pelo formato. Sem formato cadastrado: `SEM_FORMATO`; régua acima da altura do reservatório: `REGUA_INVALIDA`. Se vierem os dois, vale o volume digitado.

## Importação da planilha antiga

| Rota | O que faz |
|---|---|
| `POST /obras/:obraId/importacao/analisar` | corpo = o arquivo .xlsx (`Content-Type` do Excel): planilha padrão ou MÉDIA DE ABASTECIMENTOS (reconhecida sozinha; `parametros.formato` = `MEDIA`). Confere tudo simulando a gravação e desfaz. Devolve `token`, `periodo`, `linhas` por tipo, `criados` (reservatórios, equipamentos, fornecedores, motivos), `nfs` (fornecedor, número, litros), `problemas` e `alertas` com aba e linha |
| `POST /obras/:obraId/importacao/confirmar` | `{ token, valores_nf: { chave: valor_total } }`. Grava tudo numa transação; com qualquer problema nada é gravado (`gravado: false`) |

Só o gestor da obra (ou admin). A obra precisa estar sem lançamentos. Os lançamentos ficam com `origem_registro = IMPORTACAO` e a observação diz a linha da planilha.

**Excel:** acrescente `&formato=xlsx` a qualquer relatório. O arquivo traz o resumo, a tabela com total e, quando houver, a lista detalhada dos abastecimentos em outra aba. **PDF:** é a própria tela impressa (botão "Imprimir / PDF", em paisagem).

## Ainda não está nesta fase

| Item | Fase |
|---|---|
