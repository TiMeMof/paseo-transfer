#Requires -Version 5.1
[CmdletBinding()]
param([string]$PaseoCli)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding

function Find-PaseoCli {
    $paths = @()
    if ($env:OS -eq 'Windows_NT') {
        $apps = Get-Process -Name 'Paseo' -ErrorAction SilentlyContinue
        foreach ($app in $apps) {
            if ($app.Path) {
                $paths += Join-Path (Split-Path -Parent $app.Path) 'resources\bin\paseo.cmd'
            }
        }
        $paths += "$env:ProgramFiles\Paseo\resources\bin\paseo.cmd"
        $paths += "$env:LOCALAPPDATA\Programs\Paseo\resources\bin\paseo.cmd"
    }
    foreach ($file in $paths) {
        if (Test-Path -LiteralPath $file -PathType Leaf) { return $file }
    }
    $found = Get-Command -Name paseo.cmd,paseo.exe,paseo -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$found) { throw '找不到 Paseo CLI。请先启动 Windows 上的 Paseo，或用 -PaseoCli 指定 paseo.cmd。' }
    return $found.Source
}

function Invoke-PaseoCli {
    param([string[]]$Arguments)
    $raw = & $PaseoCli @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Paseo 命令失败 ($LASTEXITCODE)  $($Arguments -join ' ') $($raw -join ' ')" }
    return $raw
}
function Read-PaseoJson {
    param([string[]]$Arguments)
    $raw = Invoke-PaseoCli ($Arguments + '--json')
    ($raw -join [Environment]::NewLine) | ConvertFrom-Json
}
function Test-Payload {
    param([string]$File,[string]$Checksum)
    if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ne $Checksum) {
        throw "安装文件校验失败，请重新传输。$File"
    }
}

if ($env:PASEO_HOST) { throw '检测到 PASEO_HOST。请在 Windows 本机默认的 PowerShell 中安装，以免选中远端服务。' }
if (!$PaseoCli) { $PaseoCli = Find-PaseoCli }
Write-Host "Paseo CLI  $PaseoCli"
$state = Read-PaseoJson @('daemon','status')
if ($state.localDaemon -ne 'running') { throw '本机 Paseo 服务未运行。请打开 Windows 的 Paseo 后重试。' }
Write-Host "本机服务  $($state.hostname)   $($state.daemonVersion)   $($state.home)"
$payload = Join-Path $PSScriptRoot 'paseo-transfer.zip'
Test-Payload $payload '__PAYLOAD_SHA256__'
$id = 'paseo-transfer'
$plugin = Read-PaseoJson @('plugin', 'ls', $id)
if ($plugin.id -ne $id -or !$plugin.enabled -or $plugin.installation.identity.kind -ne 'directory') {
    throw '需要先在本机安装并启用目录版 paseo-transfer。'
}
$target = $plugin.path
$manifest = Get-Content -LiteralPath (Join-Path $target 'paseo-plugin.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.id -ne $id) { throw '本地目录与 Transfer 插件 ID 不符。' }
$work = Join-Path $env:LOCALAPPDATA ('PaseoPlugins/TransferUpdates/' + [guid]::NewGuid().ToString('N'))
$backup = Join-Path $work 'previous'
$stage = Join-Path $work 'new'
[IO.Directory]::CreateDirectory($backup) | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($payload, $stage)
$source = Join-Path $stage $id
$changes = @()
foreach ($f in Get-ChildItem -LiteralPath $source -Recurse -File) {
    $rel = $f.FullName.Substring($source.Length + 1)
    $dst = Join-Path $target $rel
    $prior = Join-Path $backup $rel
    $exists = [IO.File]::Exists($dst)
    if ($exists) {
        if ((Get-FileHash -LiteralPath $dst).Hash -eq (Get-FileHash -LiteralPath $f.FullName).Hash) { continue }
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($prior)) | Out-Null
        [IO.File]::Copy($dst, $prior)
    }
    $changes += [pscustomobject]@{ File = $f.FullName; Target = $dst; Backup = $prior; Exists = $exists }
}
Write-Host "插件目录  $target"
Write-Host "备份位置  $backup"
$applied = @()
try {
    foreach ($item in $changes) {
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.Target)) | Out-Null
        [IO.File]::Copy($item.File, $item.Target, $item.Exists)
        $applied += $item
    }
    Invoke-PaseoCli @('plugin', 'reload', $id) | Out-Null
    $current = Read-PaseoJson @('plugin', 'ls', $id)
    if ($current.status -ne 'running') { throw "插件未运行。$($current.error)" }
} catch {
    $failure = $_
    foreach ($item in $applied) {
        if ($item.Exists) { [IO.File]::Copy($item.Backup, $item.Target, $true) }
        else { [IO.File]::Delete($item.Target) }
    }
    Invoke-PaseoCli @('plugin', 'reload', $id) | Out-Null
    throw $failure
}
Write-Host "Transfer 已更新，状态为 running。更新了 $($applied.Count) 个文件。"
Write-Host '在「文件传输 → 设备管理」点「填入主目录」，确认范围后再点「授权目录」。'
