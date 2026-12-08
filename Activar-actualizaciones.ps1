$ErrorActionPreference = 'Stop'
$dataFolder = Join-Path $env:APPDATA 'DirectorioParroquial'
New-Item -ItemType Directory -Path $dataFolder -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'update-source.json') -Destination (Join-Path $dataFolder 'update-source.json') -Force
Write-Host 'GitHub conectado. Cierra y vuelve a abrir Directorio Parroquial.'
