<#
.SYNOPSIS
    Stamp a per-rhythm `revision:` content id into every pathology pack.

.DESCRIPTION
    Runs `ContentPacker stamp-revisions` over each Pathologies*.pak in a directory. Every rhythm gets
    a short content hash written into its manifest line (`;revision:<value>`) and into its <id>.dat
    header (`revision:<value>`), so two builds can be compared rhythm by rhythm to see which waveforms
    actually changed.

    The value is the first 6 hex characters of SHA-256 over that rhythm's own unstamped bytes:
      * re-running changes nothing (idempotent);
      * editing a rhythm changes that rhythm's value and no other;
      * the same rhythm carries the same value in every pack built from the same master.
    Six characters are not unique across a whole dataset: a revision identifies a version of ONE
    rhythm and is always read together with the rhythm id, which never changes.

    DRY RUN BY DEFAULT: with neither -Write nor -Replace nothing is written but a per-rhythm TSV
    report per pack, so the values can be inspected first.

    ORDER MATTERS. The runtime parser does not know the `revision:` key yet (it ignores unknown keys,
    so the data stays loadable), which also means any step that re-serializes a rhythm drops it:
    `binarize`, `pack`, `apply-acronyms` and saving a rhythm in the app. Stamp LAST, and re-stamp
    after any rebuild.

.PARAMETER PackDir
    Directory holding the packs. Default: E:\VLN_Project\CardioSimulator\Data\CurrentPackages

.PARAMETER Filter
    Which packs to stamp. Default: Pathologies*.pak (Courses.pak has no rhythms).

.PARAMETER Length
    Hex characters of the content hash. Default: 6.

.PARAMETER Write
    Write a stamped copy next to each pack as <name>.revision.pak, leaving the original alone.

.PARAMETER Replace
    Implies -Write, then swaps the stamped copy into place, keeping the original as
    <name>.prerevision.bak (an existing backup of that name is overwritten).

.PARAMETER ReportDir
    Where the per-rhythm TSV reports go. Default: PackDir.

.EXAMPLE
    .\stamp-pack-revisions.ps1
    # dry run: report the revisions every pack would get, write nothing

.EXAMPLE
    .\stamp-pack-revisions.ps1 -Replace
    # stamp all packs in place, keeping *.prerevision.bak backups

.EXAMPLE
    .\stamp-pack-revisions.ps1 -Filter Pathologies-500.pak -Write
#>

param(
    [string]$PackDir = "E:\VLN_Project\CardioSimulator\Data\CurrentPackages",
    [string]$Filter = "Pathologies*.pak",
    [int]$Length = 6,
    [switch]$Write,
    [switch]$Replace,
    [string]$ReportDir
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PackerProject = Join-Path $PSScriptRoot "ContentPacker"
if ($Replace) { $Write = $true }
if (-not $ReportDir) { $ReportDir = $PackDir }

if (-not (Test-Path -PathType Container $PackDir)) {
    Write-Error "Pack directory not found: $PackDir"
    exit 1
}
if ($Length -lt 4 -or $Length -gt 64) {
    Write-Error "-Length must be between 4 and 64."
    exit 1
}
if (-not (Test-Path $ReportDir)) { New-Item -ItemType Directory -Path $ReportDir -Force | Out-Null }

# --- Resolve how to run ContentPacker (prebuilt exe preferred; else `dotnet run`) ---
$PackerExe = $null
foreach ($p in @(
    (Join-Path $RepoRoot "ContentPacker.exe"),
    (Join-Path $PackerProject "bin\Release\net8.0\ContentPacker.exe"),
    (Join-Path $PackerProject "bin\Debug\net8.0\ContentPacker.exe"))) {
    if (Test-Path $p) { $PackerExe = $p; break }
}
function Invoke-Packer {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$PackerArgs)
    if ($PackerExe) { & $PackerExe @PackerArgs }
    else { & dotnet run --project $PackerProject --no-launch-profile -- @PackerArgs }
    if ($LASTEXITCODE -ne 0) { throw "ContentPacker failed: $($PackerArgs -join ' ')" }
}

# Only real source packs: skip the stamped copies and backups this script itself produces.
$packs = @(Get-ChildItem -Path $PackDir -Filter $Filter -File |
    Where-Object { $_.Name -notlike "*.revision.pak" -and $_.Name -notlike "*.bak" } |
    Sort-Object Length)

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "      CardioSimulator Rhythm Revision Stamper     " -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "Pack dir   : $PackDir" -ForegroundColor Gray
Write-Host "Packs      : $($packs.Count) ($($packs.Name -join ', '))" -ForegroundColor Gray
Write-Host "Revision   : SHA-256 content hash, $Length hex chars" -ForegroundColor Gray
Write-Host "Mode       : $(if ($Replace) { 'REPLACE in place (backup *.prerevision.bak)' } elseif ($Write) { 'write *.revision.pak copies' } else { 'DRY RUN (reports only)' })" -ForegroundColor Gray
Write-Host "Reports    : $ReportDir" -ForegroundColor Gray
Write-Host "Packer     : $(if ($PackerExe) { $PackerExe } else { 'dotnet run (' + $PackerProject + ')' })" -ForegroundColor Gray
Write-Host ""

if ($packs.Count -eq 0) {
    Write-Host "No packs matched '$Filter' in $PackDir." -ForegroundColor Yellow
    exit 1
}

$results = @()
foreach ($pack in $packs) {
    Write-Host "--------------------------------------------------" -ForegroundColor Gray
    Write-Host "Stamping $($pack.Name) ($([Math]::Round($pack.Length / 1MB, 1)) MB)" -ForegroundColor Cyan

    $report = Join-Path $ReportDir "$($pack.BaseName).revisions.tsv"
    $stamped = Join-Path $PackDir "$($pack.BaseName).revision.pak"
    $backup = Join-Path $PackDir "$($pack.Name).prerevision.bak"

    try {
        if ($Write) {
            Invoke-Packer stamp-revisions $pack.FullName $stamped --length $Length --report $report
            if ($Replace) {
                if (Test-Path $backup) { Remove-Item $backup -Force }
                Move-Item -LiteralPath $pack.FullName -Destination $backup
                Move-Item -LiteralPath $stamped -Destination $pack.FullName
                Write-Host "Replaced $($pack.Name) (original kept as $(Split-Path -Leaf $backup))" -ForegroundColor Green
                $status = "Replaced"
            }
            else {
                Write-Host "Wrote $(Split-Path -Leaf $stamped)" -ForegroundColor Green
                $status = "Written"
            }
        }
        else {
            Invoke-Packer stamp-revisions $pack.FullName --length $Length --report $report --dry-run
            $status = "Reported"
        }
        $results += [PSCustomObject]@{ Pack = $pack.Name; Status = $status; Report = Split-Path -Leaf $report }
    }
    catch {
        Write-Host "FAILED: $($pack.Name) -- $($_.Exception.Message)" -ForegroundColor Red
        $results += [PSCustomObject]@{ Pack = $pack.Name; Status = "FAILED"; Report = "" }
    }
    Write-Host ""
}

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "                     Summary                      " -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
$results | Format-Table -AutoSize
$failed = @($results | Where-Object { $_.Status -eq "FAILED" }).Count
if ($failed -gt 0) { Write-Host "$failed pack(s) failed." -ForegroundColor Red; exit 1 }
if (-not $Write) { Write-Host "Dry run complete: nothing was modified. Re-run with -Replace to stamp in place." -ForegroundColor Yellow }
else { Write-Host "All packs stamped successfully." -ForegroundColor Green }
