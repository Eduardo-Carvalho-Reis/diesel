# Publicar o Controle de Diesel no VPS

Um comando instala tudo: sistema, banco, HTTPS, permissões e backup diário.
O sistema começa **zerado**: só o usuário `admin`, sem obra nem dados de exemplo.

## Antes de começar
- VPS com **Ubuntu 22.04 ou 24.04**, pelo menos **2 GB de memória** e 20 GB de disco.
- No painel do seu domínio, crie um registro **A** apontando o endereço do sistema
  (ex.: `diesel.seudominio.com.br`) para o **IP do VPS**. Pode levar algumas horas para valer.
- Acesso ao VPS por SSH com um usuário que tenha `sudo`.

## Passo a passo
1. **Gere o pacote** no seu computador (PowerShell, na pasta do projeto). Ele sai sem as senhas locais,
   sem dependências e sem fotos de teste:
   ```
   powershell -ExecutionPolicy Bypass -File deploy\empacotar.ps1
   ```
2. **Envie o pacote e instale** (troque usuário, IP e endereço pelos seus):
   ```
   scp controle-diesel.tar.gz usuario@IP-DO-VPS:~
   ssh usuario@IP-DO-VPS
   mkdir -p ~/controle-diesel && tar -xzf ~/controle-diesel.tar.gz -C ~/controle-diesel
   cd ~/controle-diesel
   sudo bash deploy/instalar.sh diesel.seudominio.com.br
   ```
3. **Defina a senha do administrador** (a senha é digitada escondida, aparecem asteriscos):
   ```
   cd /opt/controle-diesel/server && sudo bash -c 'set -a; . /etc/controle-diesel/app.env; . /etc/controle-diesel/migra.env; set +a; npm run trocar-senha -- admin'
   ```
4. Abra `https://diesel.seudominio.com.br`, entre com `admin` e cadastre a obra (menu **Obras**),
   os reservatórios, os equipamentos (com consumo padrão e capacidade do tanque) e um login para cada pessoa.

## Permissões (o que a instalação deixa configurado)
| Item | Como fica |
|---|---|
| Firewall | Só portas 22 (SSH), 80 e 443 abertas. Banco (3306) e API (3000) não aparecem na internet |
| HTTPS | Certificado automático e renovado sozinho (Caddy + Let's Encrypt) |
| Sistema | Roda como usuário `diesel`, sem login, sem poder alterar o próprio código; só grava na pasta de fotos |
| Banco – usuário do sistema | `diesel_app`: só lê e grava dados. Não cria, altera nem apaga tabelas, gatilhos ou visões |
| Banco – estrutura e backup | `diesel_migra`: usado só na instalação, nas atualizações e no backup |
| Senhas | Geradas na hora, em `/etc/controle-diesel` (só o root lê; o sistema lê apenas a sua) |
| Lançamentos | Continuam protegidos no banco: não podem ser apagados nem alterados, só estornados |
| Acesso de cada pessoa | Feito dentro do sistema: Usuários → obras e perfis (Gestor, Almoxarife, Operador) |

## Backup diário
- Roda **todo dia às 02:30**: banco completo (sem parar o sistema) + espelho das fotos.
- Fica em `/var/backups/controle-diesel`, guardando **30 dias** do banco.
- Cada backup é conferido; se falhar, aparece em `systemctl status backup-diesel`.

Comandos úteis no VPS:
```
ls -lh /var/backups/controle-diesel          # ver os backups
sudo backup-diesel                          # fazer um backup agora
systemctl list-timers backup-diesel.timer   # ver quando roda o próximo
sudo restaurar-backup-diesel /var/backups/controle-diesel/banco-AAAA-MM-DD_0230.sql.gz
```

**Criptografia da cópia fora do VPS.** Tudo que vai para a nuvem (banco e fotos) sai **criptografado**:
o provedor (Google, Microsoft etc.) só vê arquivos ilegíveis. A instalação gera uma **chave** e mostra na tela.
**Guarde uma cópia da chave fora do VPS** (gerenciador de senhas ou pendrive guardado): se o VPS for perdido,
sem essa chave ninguém consegue abrir o backup da nuvem, nem você. Para ver a chave de novo:
`sudo cat /etc/controle-diesel/backup-chave.txt`

Para recuperar tudo num VPS novo: instale o sistema, cole a sua chave em `/etc/controle-diesel/backup-chave.txt`,
configure o rclone e o `DESTINO_REMOTO` como antes e rode `sudo restaurar-backup-diesel remoto`.

**Importante: cópia fora do VPS.** O backup local não protege se o VPS for perdido. Escolha uma:
- ligue os **snapshots/backup automático do provedor** do VPS (geralmente uma opção no painel); e/ou
- envie para a nuvem com o rclone: `sudo apt install rclone`, `sudo rclone config` (crie um destino,
  ex.: Google Drive com o nome `nuvem`) e descomente `DESTINO_REMOTO` em `/etc/controle-diesel/backup.env`.

## Atualizar para uma versão nova
Gere o pacote novo, envie e extraia numa pasta nova no VPS e, de dentro dela: `sudo atualizar-diesel`
(faz backup antes, troca o código, atualiza o banco e reinicia).

## Se algo der errado
```
systemctl status controle-diesel            # o sistema está no ar?
journalctl -u controle-diesel -n 50         # últimas mensagens do sistema
journalctl -u backup-diesel -n 30           # últimas mensagens do backup
```
