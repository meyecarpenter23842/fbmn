# Windows: read-only Neon backup, encrypted R2 archive + optional Turso preflight. Never import or deploy.
param(
  [string]$BackupDirectory = (Join-Path $env:USERPROFILE "FBMN-Secure-Backups"),
  [switch]$CheckTurso
)
$ErrorActionPreference = "Stop"
$names = @("FBMN_NEON_API_KEY","FBMN_NEON_EXPORT_URL","FBMN_EXPORT_PASSPHRASE","FBMN_EXPORT_PATH","TURSO_DATABASE_URL","TURSO_AUTH_TOKEN","CLOUDFLARE_ACCOUNT_ID")
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name,"Process") }
function Get-HiddenValue([string]$name,[string]$prompt) {
  $value = [Environment]::GetEnvironmentVariable($name,"Process")
  if (-not [string]::IsNullOrWhiteSpace($value)) { return $value }
  $secure = Read-Host -Prompt $prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $secure.Dispose() }
}
function Run-Checked([string]$program,[string[]]$arguments) {
  & $program @arguments
  if ($LASTEXITCODE -ne 0) { throw "$program failed; no production change made." }
}
$entered = $false
try {
  $root = (& git -C $PSScriptRoot rev-parse --show-toplevel)
  if ($LASTEXITCODE -ne 0) { throw "Cannot verify checkout." }
  $root = [IO.Path]::GetFullPath($root).TrimEnd('\','/')
  $folder = [IO.Path]::GetFullPath($BackupDirectory).TrimEnd('\','/')
  if ($folder.Equals($root,[StringComparison]::OrdinalIgnoreCase) -or $folder.StartsWith($root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw "Backup path must be outside the repo." }
  if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder | Out-Null }
  $env:FBMN_EXPORT_PATH = Join-Path $folder ("fbmn-neon-"+[DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss")+"-"+[Guid]::NewGuid().ToString("N")+".enc.json")
  Push-Location $PSScriptRoot
  $entered = $true
  # Install dependencies before prompting for any secrets.
  Run-Checked "npm.cmd" @("install","--include=dev","--ignore-scripts","--no-package-lock","--no-audit","--no-fund")
  $env:FBMN_NEON_API_KEY = Get-HiddenValue "FBMN_NEON_API_KEY" "Neon API key with permission to read FBMN project metadata (hidden)"
  $env:FBMN_NEON_EXPORT_URL = Get-HiddenValue "FBMN_NEON_EXPORT_URL" "Neon production direct connection URL (hidden)"
  $env:FBMN_EXPORT_PASSPHRASE = Get-HiddenValue "FBMN_EXPORT_PASSPHRASE" "Backup passphrase (store separately in password manager; hidden)"
  if ($env:FBMN_EXPORT_PASSPHRASE.Length -lt 16) { throw "Passphrase must contain at least 16 characters." }
  Run-Checked "node" @("export-neon.mjs")
  Run-Checked "node" @("verify-snapshot.mjs",$env:FBMN_EXPORT_PATH)
  Write-Host ("Verified local encrypted backup: "+$env:FBMN_EXPORT_PATH)
  # Only ciphertext leaves the trusted machine. Do not pass database credentials
  # or the decryption passphrase to the R2 CLI process.
  foreach ($name in @("FBMN_NEON_API_KEY","FBMN_NEON_EXPORT_URL","FBMN_EXPORT_PASSPHRASE","TURSO_DATABASE_URL","TURSO_AUTH_TOKEN")) {
    [Environment]::SetEnvironmentVariable($name,$null,"Process")
  }
  $env:CLOUDFLARE_ACCOUNT_ID = "b6ea0f0aebc80950df1b4768c430c8df"
  $wrangler = Join-Path $PSScriptRoot "node_modules\.bin\wrangler.cmd"
  $backupFile = $env:FBMN_EXPORT_PATH
  $object = "fbmn-db-backup/neon/"+[DateTime]::UtcNow.ToString("yyyy/MM/dd")+"/"+[IO.Path]::GetFileName($backupFile)
  $readback = Join-Path $folder ("r2-readback-"+[Guid]::NewGuid().ToString("N")+".enc.json")
  $expected = (Get-FileHash -LiteralPath $backupFile -Algorithm SHA256).Hash
  try {
    Run-Checked $wrangler @("r2","object","put",$object,"--remote","--file",$backupFile,"--content-type","application/octet-stream")
    Run-Checked $wrangler @("r2","object","get",$object,"--remote","--file",$readback)
    $actual = (Get-FileHash -LiteralPath $readback -Algorithm SHA256).Hash
    if ($actual -ne $expected) { throw "R2 ciphertext checksum mismatch; backup not verified." }
    Write-Host ("Verified R2 backup: "+$object)
    Write-Host ("Ciphertext SHA256: "+$expected)
  } finally {
    if (Test-Path -LiteralPath $readback) { Remove-Item -LiteralPath $readback -Force }
  }
  # The local encrypted original remains as an independent recovery copy.
  if ($CheckTurso) {
    foreach ($name in @("TURSO_DATABASE_URL","TURSO_AUTH_TOKEN")) {
      [Environment]::SetEnvironmentVariable($name,$previous[$name],"Process")
    }
    $env:TURSO_DATABASE_URL = Get-HiddenValue "TURSO_DATABASE_URL" "Turso fbmn-production URL (hidden)"
    $env:TURSO_AUTH_TOKEN = Get-HiddenValue "TURSO_AUTH_TOKEN" "Turso database token (hidden)"
    Run-Checked "node" @("preflight-turso.mjs")
  }
} finally {
  if ($entered) { Pop-Location }
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name,$previous[$name],"Process") }
}
