# Controle de Diesel — sistema

Sistema web de controle de abastecimento de diesel para obras (Node.js + MariaDB),
construído a partir das regras da planilha `Controle_Diesel_Obra.xlsx`.

## Situação

| Fase | Conteúdo | Status |
|---|---|---|
| 1 | Modelo de dados, migrations, telas e rotas | **concluída** (testada no MySQL 8) |
| 2 | API com todas as regras de negócio + testes | **concluída** (26 grupos de teste passando) |
| 3 | Telas do almoxarifado | **concluída** (testada no navegador) |
| 4 | Celular do comboio (PWA offline, fotos, QR code) | **concluída** (testada no navegador, inclusive sem servidor) |
| 5 | Painel, relatórios, exportação Excel/PDF, custos, agregados e terceiros | **concluída** (testada no navegador e no Excel) |
| 6 | Obras isoladas (cadastros por obra) e importação da planilha antiga | **concluída** (20 grupos de teste; testada no navegador) |

## Documentação
- [docs/01-modelo-de-dados.md](docs/01-modelo-de-dados.md): tabelas, diagrama, garantias do banco
- [docs/02-telas-e-rotas.md](docs/02-telas-e-rotas.md): perfis, telas, API
- [docs/03-decisoes.md](docs/03-decisoes.md): premissas adotadas e pontos a confirmar
- [docs/04-api.md](docs/04-api.md): rotas da API, regras validadas, erros e alertas
- [docs/schema.sql](docs/schema.sql): SQL completo gerado das migrations

## Rodando o banco (desenvolvimento)

Requisitos: Node.js 20+ e MariaDB 10.6+ (ou Docker).

1. Crie o arquivo de ambiente: copie `server/.env.example` para `server/.env` e troque as senhas.
2. Suba o banco, de uma destas formas:
   - com Docker: `docker compose --env-file server/.env up -d`;
   - com MariaDB instalado, rodando como root:
     ```sql
     CREATE DATABASE controle_diesel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
     CREATE USER 'diesel_app'@'localhost' IDENTIFIED BY '<senha do .env>';
     GRANT ALL PRIVILEGES ON controle_diesel.* TO 'diesel_app'@'localhost';
     ```
     Os gatilhos exigem `log_bin_trust_function_creators=1` se o log binário estiver ligado.
3. Crie as tabelas e os dados de exemplo:
   ```
   cd server
   npm install
   npm run db:migrate
   npm run db:seed
   ```
4. Para ver o SQL sem banco: `npm run db:sql`.
5. Para testar as garantias do banco: `npm run db:test`. Ele recria o banco de teste `controle_diesel_test` e tenta burlar cada regra; hoje passa nos 59 testes no MySQL 8.0.46.

## Rodando o sistema

Desenvolvimento (duas janelas de terminal):

```
cd server
npm run dev      # API em http://localhost:3000/api/v1
```
```
cd web
npm install
npm run dev      # telas em http://localhost:5173 (repassa /api para a porta 3000)
```

Produção (um servidor só): gere as telas com `cd web && npm run build`. Depois `cd server && npm start` serve as telas e a API em `http://localhost:3000`.

### Telas (fase 3)

| Tela | Quem vê |
|---|---|
| Início: saldos, ocupação, últimos lançamentos, medições em alerta, avisos de pendências | todos |
| Lançamentos: filtros, saldo após cada lançamento, paginação; detalhe com histórico, estorno e aprovação | todos (operador vê só os próprios) |
| Novo lançamento: abastecimento, transferência, entrada com NF e régua, correção | abastecimento e transferência: todos; entrada e correção: gestor e almoxarife |
| Medições de régua: medido × calculado com tolerância, histórico | todos |
| Fechamento diário: por dia e reservatório, fechar, reabrir, imprimir | gestor e almoxarife veem; gestor fecha; administrador reabre |
| Aprovações de correções | gestor |
| Saldo inicial (com confirmação, porque não pode ser desfeito) | gestor |
| Painel: estoque em litros e R$, custo médio do litro, consumo por dia (gráfico), litros por equipamento, reservatórios, pendências | gestor e almoxarife |
| Relatórios: consumo por equipamento, custos (por centro de custo ou equipamento), diesel de terceiros, recebimentos NF × régua, diferenças de medição; **Baixar Excel** e **Imprimir / PDF** | gestor e almoxarife |
| Cadastros: equipamentos, reservatórios, fornecedores, operadores, terceiros, motivos, centros de custo, parâmetros da obra | gestor e almoxarife |
| Usuários e perfis por obra | administrador |
| Auditoria | gestor e administrador |

### App do comboio (fase 4): `/celular/`

Feito para o operador do caminhão comboio, no celular, **funcionando sem internet**:

- **Abastecer**: escolhe a máquina pelo **QR code** colado nela (ou pela lista), vê a última leitura, digita horímetro/odômetro e litros, tira foto se quiser (ou se a obra exigir).
- **Receber do tanque** (transferência tanque → comboio) e **Medir régua** (com foto).
- Tudo é gravado primeiro **no aparelho** e enviado sozinho quando houver sinal (fotos primeiro, depois os lançamentos em lote, em ordem de horário). Reenviar nunca duplica.
- O saldo mostrado é o último do servidor **menos o que o aparelho ainda não enviou**.
- Se o servidor recusar um lançamento (ex.: faltou diesel porque o recebimento do tanque não foi lançado), ele aparece em vermelho com o motivo: **Tentar de novo** ou **Descartar**.
- Depois do primeiro acesso com internet, o login vale 30 dias sem precisar de conexão.
- **Instalar**: no Chrome do Android, menu → "Adicionar à tela inicial".
- **Etiquetas QR**: Cadastros → Equipamentos → "Imprimir etiquetas QR". O QR abre o app já com a máquina escolhida; a câmera comum do celular também lê. Onde o navegador não lê QR (iPhone), use a câmera do aparelho ou a lista.

**Importante:** câmera, leitura de QR e funcionamento offline exigem **HTTPS** (ou `localhost`). Para usar no celular de verdade, o sistema precisa estar publicado com certificado (ver "Pontos a confirmar" em docs/03-decisoes.md).

Fotos são guardadas na pasta `server/uploads` (`UPLOAD_DIR` no `.env`), uma por conteúdo (sem duplicar), e entram no backup junto com o banco.

### Custos (fase 5)

O custo do litro é o **custo médio ponderado da obra**: cada entrada com nota fiscal entra pelo preço da nota e muda a média; abastecimentos, perdas e sobras saem pela média do momento. O cálculo é refeito a partir do histórico a cada consulta, então um lançamento retroativo, um estorno ou um item que chega atrasado do celular entram no lugar certo. O saldo inicial (que não tem nota) vale o preço da primeira nota da obra.

O relatório de custos fecha a conta: **estoque no início + entradas − consumo ± correções = estoque no fim**, em litros e em reais.

O diesel é comprado para consumo próprio. Quando a obra abastece um **agregado** (ou locadora, subempreiteiro), o relatório "Agregados e terceiros" mostra o valor a ressarcir **pelo mesmo preço de compra** (custo médio das notas fiscais), sem margem: é ressarcimento de custo, não venda.

### Litros pela altura da régua

Em Cadastros → Reservatórios, escolha o formato do tanque ou do comboio e informe as medidas internas (em cm). Para tanque retangular com fundo curvo: comprimento, largura, altura total e a altura da parte curva (do ponto mais baixo até onde a parede fica reta). Também dá para colar a tabela de arqueamento do fabricante. A tela mostra a capacidade calculada para conferir as medidas. Depois disso, nas medições basta digitar os centímetros da régua.

### Obras isoladas e importação da planilha antiga

Cada obra tem os próprios equipamentos, operadores, fornecedores e agregados: uma obra não vê nem altera os da outra, e o celular do comboio só recebe as máquinas da sua obra.

Para criar uma obra: menu **Obras** (administrador) → **+ Incluir**; depois "Entrar" na obra para cadastrar reservatórios, equipamentos e fornecedores, e dar acesso às pessoas em Usuários → Obras e perfis.

Para trazer o histórico: crie a obra, entre nela como gestor e use **Importar planilha** com o `Controle_Diesel_Obra.xlsx` daquela obra. O sistema confere linha por linha (nada é gravado), mostra os problemas com aba e linha, pede o valor de cada nota fiscal e só então grava tudo de uma vez.

Números seguem o padrão brasileiro: `20.000` = vinte mil, `1.250,5` = mil duzentos e cinquenta e meio.

## Rodando a API

```
cd server
npm start        # http://localhost:3000/api/v1 (npm run dev recarrega ao salvar)
npm test         # testes da API no banco de teste (recria o banco; leva cerca de 1 minuto)
```

O `.env` precisa de `JWT_SECRET` com pelo menos 32 caracteres. Os usuários de exemplo do seed são `admin`, `almox` e `operador`, com as senhas definidas no `.env`.

A conexão com o banco é sempre por TLS. Em `127.0.0.1`/`localhost` o sistema aceita o certificado autogerado do MySQL/MariaDB. Para um servidor remoto, defina `DB_SSL_CA` no `.env` com o certificado da autoridade do servidor.

## Publicar no VPS
Passo a passo em [deploy/LEIA-ME.md](deploy/LEIA-ME.md): um comando instala sistema, banco, HTTPS, permissões e backup diário (02:30, 30 dias).

## Backup
```
mariadb-dump --single-transaction --routines --triggers controle_diesel > backup.sql
```
