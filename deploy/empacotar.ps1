# Gera o pacote para enviar ao VPS, SEM senhas locais, dependências, fotos de teste nem planilhas.
# Uso (PowerShell, na pasta do projeto):  powershell -ExecutionPolicy Bypass -File deploy\empacotar.ps1
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$saida = Join-Path $raiz 'controle-diesel.tar.gz'
Push-Location $raiz
try {
  & "$env:SystemRoot\System32\tar.exe" -czf controle-diesel.tar.gz --exclude=node_modules --exclude=.env --exclude='uploads*' --exclude=.git --exclude=.claude `
    --exclude='*.xlsx' --exclude=setup-mysql-local.sql --exclude=dist --exclude=controle-diesel.tar.gz `
    deploy docs server web README.md
  if ($LASTEXITCODE -ne 0) { throw "tar falhou" }
  Write-Host "Pacote gerado: $saida"
} finally { Pop-Location }
