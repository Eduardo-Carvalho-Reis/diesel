# Fase 1 — Decisões e pontos a confirmar

## Premissas adotadas

Todas podem ser mudadas antes da fase 2.

| # | Decisão | Por quê |
|---|---|---|
| D1 | **Várias obras** desde o início, com perfil por obra | Custa pouco agora e muito para adaptar depois |
| D2 | Movimentos como **livro-razão** (origem → destino), sem coluna de saldo | Garante "cada litro uma vez" e impede saldo digitado |
| D3 | Nada se apaga: **estorno** e **correção** são novos lançamentos ligados ao original; gatilhos no banco bloqueiam DELETE e UPDATE | Trilha de auditoria confiável, mesmo para quem acessar o banco por fora |
| D4 | Correção acima de **50 L** precisa de aprovação do gestor (configurável por obra) | Valor padrão sugerido; ajuste na obra |
| D5 | Tolerâncias por obra: medição **máx(100 L; 1%)**, consumo **±20%** | Mesmas regras da planilha |
| D6 | Medição guarda o **saldo calculado no momento**; relatórios também recalculam ao vivo | Mostra o que o almoxarife viu e corrige se um lançamento offline chegar depois |
| D7 | Lançamentos offline podem chegar com hora antiga; a API valida o saldo em **todos os instantes posteriores** | Evita que uma sincronização atrasada deixe o saldo negativo no passado |
| D8 | Datas no **horário local da obra** (America/Sao_Paulo, sem horário de verão) | Simples e igual ao que o usuário digita |
| D9 | Litros, preços e leituras em **DECIMAL** no banco; a API soma e compara sempre em centilitros inteiros | Sem erro de arredondamento de float |
| D10 | Custo do litro = **custo médio ponderado por obra**, atualizado a cada entrada com NF | Padrão contábil de estoque |
| D11 | Foto: **obrigatória na entrada** (NF), opcional no abastecimento (configurável por obra) | Equilíbrio entre controle e agilidade no campo |
| D12 | Fotos guardadas em disco (pasta `uploads/`, fora do banco), com hash SHA-256 | Banco leve, backup simples; troca para nuvem depois se precisar |
| D13 | Manutenção preventiva por horímetro **fora do escopo** por enquanto | Não estava no pedido; os dados (horímetro) já ficam prontos para isso |

## Decisões da fase 2

| # | Decisão | Por quê |
|---|---|---|
| D14 | Transações de lançamento em **READ COMMITTED** + trava do reservatório | Garante que dois lançamentos simultâneos não furem o saldo (testado) |
| D15 | **Estorno no mesmo instante do original**, em sentido inverso | Anula exatamente o efeito, sem distorcer as medições feitas entre o erro e a correção |
| D16 | Quem lança uma correção **não pode aprová-la nem rejeitá-la** | Separação de funções; a obra precisa de 2 gestores, ou do admin + 1 gestor |
| D17 | Fechar o dia exige **nenhuma correção pendente** naquele dia; só o **admin reabre** | Dia fechado é fotografia definitiva para relatório |
| D18 | No fechamento, a medição INICIAL não conta como "medição do dia" | Ela é o ponto de partida, com diferença zero por definição; igual à planilha |
| D19 | Saldo inicial pode ser **0 L** (reservatório vazio) | Migration 006 |
| D20 | Leitura de horímetro/odômetro fora da ordem só passa **com justificativa** | Troca de medidor acontece; fica registrado o motivo |
| D21 | Operador vê só os **próprios** lançamentos na lista | Privacidade e foco no celular; gestor e almoxarife veem todos |

## Decisões da fase 4

| # | Decisão | Por quê |
|---|---|---|
| D22 | **Foto enviada antes**, lançamento cita a foto depois | O celular tira a foto sem sinal; quando volta, manda a foto e depois o lançamento. Uma foto vinculada não muda mais (trigger) |
| D23 | Foto comprimida **no aparelho** (lado maior 1600 px, JPEG) | 3–5 MB viram cerca de 300 KB: envia rápido no 3G/4G do canteiro e não enche o servidor |
| D24 | `/sync` grava **na ordem do horário** do lançamento, um por um | O recebimento do tanque lançado às 7h tem que entrar antes do abastecimento das 8h, mesmo que tenha sido digitado depois |
| D25 | O servidor **recusa** em vez de "ajustar" um lançamento offline que não fecha | Ninguém altera um número sem o operador saber; o celular mostra o motivo e ele corrige ou descarta |
| D26 | Lançamentos guardados são enviados **só com o login de quem lançou** | Celular compartilhado entre turnos não mistura autoria |
| D27 | QR code leva a `…/celular/#eq=TOKEN` (token aleatório, não o código da máquina) | A câmera comum do celular também abre o link; o token não dá para adivinhar a partir do código da máquina |

## Decisões da fase 5

| # | Decisão | Por quê |
|---|---|---|
| D28 | Custo médio **calculado a partir do histórico** em cada consulta, não gravado no lançamento | Lançamento retroativo, estorno ou item atrasado do celular mudam o custo do que vem depois; recalcular garante que relatório nenhum fica com número velho. A coluna `movimentos.custo_unitario` fica sem uso |
| D29 | Saldo inicial vale o **preço da primeira nota fiscal** da obra | Ele não tem nota; é a estimativa mais próxima do que foi pago. Se preferir outro valor, dá para criar um campo "custo do saldo inicial" na obra |
| D30 | Estorno devolve ao **mesmo custo unitário** do lançamento original | Anula exatamente o efeito, também em reais |
| D31 | Excel gerado **sem biblioteca externa** | A biblioteca mais usada (exceljs) traz dependências com falhas de segurança conhecidas e sem correção; o gerador próprio só escreve, tem cerca de 170 linhas e foi conferido abrindo os arquivos no Excel |
| D32 | **PDF = imprimir a tela** do relatório (formato paisagem) | Mesma aparência da tela, sem gerar PDF no servidor |
| D33 | Diesel para agregados e terceiros valorizado pelo **custo médio de compra da obra**, sem margem | O diesel é comprado para consumo próprio, não para revenda: o agregado ressarce o que a obra pagou. A média ponderada das notas é o preço de compra de cada litro em estoque; o relatório diz "ressarcimento pelo custo, não é venda" |
| D34 | **Cada obra tem os próprios cadastros** (equipamentos, operadores, fornecedores, agregados/terceiros) | Uma obra não vê nem altera o que é da outra; o código ESC-01 pode existir em várias obras; o horímetro de uma obra não interfere no da outra. Máquina que muda de obra é cadastrada na obra nova. Motivos de correção continuam da empresa, só o administrador altera |
| D35 | **Importação da planilha antiga** só numa obra sem lançamentos, conferida linha a linha antes de gravar, e gravada tudo-ou-nada | Cada linha passa pelas mesmas regras de um lançamento (saldo, capacidade, datas); qualquer problema aparece com aba e linha e nada é gravado. Na planilha antiga não havia trava de horímetro nem aprovação: leituras fora de ordem entram com justificativa automática (e o alerta aparece) e correções antigas entram já efetivadas. O valor de cada NF é digitado na conferência; NF sem valor entra pelo custo médio do momento |
| D37 | **Litros calculados pela altura da régua** conforme o formato de cada reservatório (retangular, retangular com fundo curvo, cilindro deitado, cilindro em pé ou tabela de arqueamento) | O operador digita só os centímetros. A conta é um arquivo só (`web/src/arqueamento.js`), usado no servidor, nas telas e no celular offline. Litros digitados continuam valendo por cima da conta. Reservatório sem formato: litros digitados, como antes |
| D38 | **Saldo inicial digitado errado: só o administrador desfaz, e só enquanto o reservatório não tiver nenhum outro lançamento nem medição** | Cobre o erro de digitação logo no começo sem abrir brecha: depois que há lançamentos, mudar o ponto de partida mudaria todos os saldos, diferenças e custos sem deixar sinal; aí a diferença se ajusta com correção (motivo e aprovação). O saldo desfeito não é apagado: fica no histórico como estornado, com justificativa e nome de quem desfez, e o reservatório pode receber o saldo certo |
| D39 | **Leitura com salto impossível pede justificativa**: o horímetro não pode andar mais horas que o relógio (+1 h de folga) e o odômetro não pode passar de 120 km por hora de relógio (+50 km), contando do abastecimento anterior e até o seguinte | Na planilha antiga um dígito a mais (CA-88: 52.528 km em um abastecimento) passava sem aviso e estragava o consumo de todo o período. Troca de medidor continua possível, com justificativa e alerta |
| D40 | **Equipamento sem medidor** (alugados, terceiros, máquinas sem horímetro) | O diesel entregue a ele é controlado normalmente (saldo, custo, relatórios), mas sem leitura e sem cálculo de consumo, e sem consumo padrão. Evita o "horímetro" falso de 1, 2, 3… da planilha antiga, que gerava médias sem sentido. Leitura enviada para ele é ignorada; ao passar a ter medidor, o consumo padrão e a leitura voltam a ser obrigatórios |
| D41 | **Horímetro/odômetro quebrado**: o operador marca "quebrado" e justifica no próprio abastecimento, ou o gestor marca no cadastro do equipamento (aí a justificativa é automática) até o conserto | Os litros continuam controlados (saldo, custo, total da máquina). O trecho sem leitura e o primeiro trecho depois do conserto ficam fora do cálculo de consumo: um horímetro quebrado normalmente para de contar, e incluir esse trecho daria consumo falso. Sem leitura e sem justificativa continua recusado |
| D42 | **Alertas de parâmetros errados**: capacidade do tanque no cadastro do equipamento; abastecimento acima do tanque, ou 2º abastecimento em menos de 24 h que não caberia (horas de relógio × 3 × consumo padrão + 20 L), só entra com justificativa e gera alerta. O cadastro devolve avisos (padrão fora da faixa, medidor trocado sem ajustar o padrão, tanque sem capacidade) e o Painel mostra um quadro de alertas calculado na hora (inclui padrão 50% longe do consumo real e régua sem medir há 7 dias) | Na planilha, diesel lançado numa máquina que não cabia nela (MN-18) e padrão em unidade errada passavam despercebidos. Alerta calculado na hora some sozinho quando o cadastro é corrigido; nada é gravado à parte |
| D43 | **Publicação no VPS** (deploy/instalar.sh): Ubuntu + MySQL 8 + Caddy (HTTPS); firewall só 22/80/443; sistema como usuário `diesel` sem login, código só leitura, grava só nas fotos; banco com usuário do sistema só SELECT/INSERT/UPDATE/DELETE e outro usuário para estrutura e backup; backup diário 02:30 (banco conferido + espelho das fotos, 30 dias) com cópia opcional fora do VPS | MySQL 8 porque é onde tudo foi testado e já vem com TLS. Mesmo que alguém invada a aplicação, não consegue apagar tabelas, mudar gatilhos de proteção nem alterar o programa |
| D44 | **Backup fora do VPS criptografado** com `age` (chave gerada na instalação, em `/etc/controle-diesel/backup-chave.txt`, só root lê): banco e fotos são cifrados antes de sair; cada envio é conferido abrindo de novo; fotos cifradas uma vez só (nunca mudam). Restauração aceita arquivo `.age` e o modo `remoto` (VPS novo). Banco e fotos no disco do próprio VPS continuam sem criptografia | O risco real está na cópia guardada em outra empresa. Criptografar o disco do VPS daria pouca proteção extra: quem invade o VPS como administrador lê os dados de qualquer jeito |
| D45 | **Importa também a planilha "MÉDIA DE ABASTECIMENTOS"** (abas Controle, Equipamentos e uma ficha por máquina), reconhecida sozinha. Medidor deduzido da ficha (leituras de 1 em 1 a partir de 0 = sem medidor; avanço típico > 60 = odômetro; senão horímetro) e consumo padrão estimado pela mediana da própria ficha. Sem hora: cada dia entra numa ordem que respeita capacidade e saldo. Litros do Controle sem ficha vão para o equipamento `SEM-FICHA`; o que for fisicamente impossível (passar da capacidade, saldo negativo) entra como **correção** com motivo | Aproveita o histórico de obras que usavam outra planilha sem esconder as diferenças: elas ficam registradas e aparecem nos relatórios |
| D36 | Produção em **servidor na nuvem (VPS) com HTTPS** | Os comboios têm Starlink: com internet, o celular sincroniza na hora; sem sinal, continua offline e envia depois |

## Pontos a confirmar

1. ~~Banco para testar~~: resolvido, usando o MySQL 8 local.
2. **Limite de correção sem aprovação:** 50 L está bom?
3. **Fotos:** hoje obrigatória na entrada e opcional no abastecimento (cada obra muda em Cadastros → Parâmetros). Está bom?
4. ~~Onde vai rodar em produção~~: VPS próprio com domínio próprio (kit em deploy/, D43).
5. ~~Importar a planilha~~: feito (tela Importar planilha, uma por obra).
6. ~~Preço do diesel para agregados~~: pelo custo de compra (custo médio das notas da obra), sem margem.
