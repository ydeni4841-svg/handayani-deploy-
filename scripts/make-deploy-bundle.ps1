<#
  Membuat arsip deploy (.tar.gz) berisi HANYA file yang boleh di-upload ke VPS.
  Pemakaian:  npm run deploy:bundle            (cek production-runtime dulu)
              npm run deploy:bundle -- -SkipChecks
  Hasil: ..\handayani-deploy\handayani-YYYYMMDD-HHMM.tar.gz (di LUAR folder proyek).
  Tidak pernah ikut: .env, data/, node_modules/, dist/, private_storage/, public_uploads/, tests/,
  .vscode/, *.key/*.pem, model wajah & aset MediaPipe (diunduh ulang oleh `npm ci` di server).
  File ini sengaja ASCII saja (Windows PowerShell 5.1 membaca skrip tanpa BOM sebagai ANSI).
#>
param([switch]$SkipChecks)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path $tar)) { throw 'tar.exe bawaan Windows tidak ditemukan (butuh Windows 10 1803 atau lebih baru).' }

$include = @(
  'server.ts', 'server', 'src', 'public', 'scripts', 'deploy',
  'index.html', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json',
  'firebase-applet-config.json'
)
$exclude = @(
  'server/face/models', 'public/vendor/mediapipe', 'node_modules',
  '.env', '.env.*', '*.key', '*.pem', '*.log', '*.test.ts', '.DS_Store', 'Thumbs.db'
)
foreach ($item in $include) {
  if (-not (Test-Path $item)) { throw "File/folder wajib tidak ada: $item" }
}

# Skrip & konfigurasi Linux wajib berakhir-baris LF; CRLF (mis. setelah diedit di Notepad) membuat bash gagal.
$lfFiles = Get-ChildItem deploy -File | Where-Object { $_.Extension -in '.sh', '.service', '.example' -or $_.Name -eq 'Caddyfile' }
foreach ($file in $lfFiles) {
  $bytes = [System.IO.File]::ReadAllBytes($file.FullName)
  if ($bytes -contains 13) {
    $text = [System.Text.Encoding]::UTF8.GetString($bytes) -replace "`r`n", "`n"
    [System.IO.File]::WriteAllText($file.FullName, $text, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "CRLF -> LF: deploy/$($file.Name)"
  }
}

if (-not $SkipChecks) {
  Write-Host '==> Cek kode server bisa dijalankan Node di production (tests/production-runtime.test.ts)'
  & npx tsx --test tests/production-runtime.test.ts
  if ($LASTEXITCODE -ne 0) { throw 'Test production-runtime GAGAL. Perbaiki dulu sebelum deploy.' }
}

$outDir = Join-Path (Split-Path -Parent $root) 'handayani-deploy'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$name = "handayani-$stamp.tar.gz"
$out = Join-Path $outDir $name

$tarArgs = @('-czf', $out) + ($exclude | ForEach-Object { "--exclude=$_" }) + $include
& $tar @tarArgs
if ($LASTEXITCODE -ne 0) { throw 'Pembuatan arsip (tar) gagal.' }

# Verifikasi: arsip TIDAK boleh memuat rahasia/data lokal, dan WAJIB memuat file inti.
$entries = @(& $tar -tzf $out)
$forbidden = $entries | Where-Object {
  $_ -match '(^|/)\.env($|\.)' -or
  $_ -match '^(\./)?(data|private_storage|public_uploads|node_modules|dist|tests|\.vscode)/' -or
  $_ -match '\.(key|pem)$' -or
  $_ -match '^server/face/models/.+'
}
if ($forbidden) {
  Remove-Item $out -Force
  throw ("Arsip memuat file terlarang, dibatalkan:`n" + ($forbidden -join "`n"))
}
$required = @('package.json', 'package-lock.json', 'server.ts', 'server/start-production.ts', 'index.html',
  'firebase-applet-config.json', 'scripts/download-face-models.mjs', 'deploy/deploy-release.sh', 'deploy/setup-server.sh')
$missing = $required | Where-Object { $entries -notcontains $_ }
if ($missing) {
  Remove-Item $out -Force
  throw ("Arsip tidak lengkap, dibatalkan: " + ($missing -join ', '))
}

$sizeMb = [math]::Round((Get-Item $out).Length / 1MB, 2)
$fileCount = @($entries | Where-Object { $_ -notmatch '/$' }).Count
Write-Host ''
Write-Host "Arsip siap: $out"
Write-Host "Isi: $fileCount file, $sizeMb MB (tanpa .env, data/, node_modules/, dist/)"
Write-Host ''
Write-Host 'Upload & deploy (ganti IP_VPS):'
Write-Host "  scp `"$out`" root@IP_VPS:/opt/handayani/incoming/"
Write-Host "  ssh root@IP_VPS handayani-deploy /opt/handayani/incoming/$name"
