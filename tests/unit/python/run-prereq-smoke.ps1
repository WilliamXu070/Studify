[CmdletBinding()]
param(
    [string]$RepoRoot = "",
    [int]$TimeoutSec = 30
)

if (-not $RepoRoot) {
    $RepoRoot = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
}

$ErrorActionPreference = "Stop"
$testScript = Join-Path $RepoRoot "tests\unit\python\test_spotdl_prereqs.py"

if (-not (Test-Path -LiteralPath $testScript)) {
    Write-Error "Smoke test not found at $testScript"
    exit 2
}

Write-Host "== Studify tools prereq smoke test ==" -ForegroundColor Cyan
Write-Host "Repo root: $RepoRoot"
Write-Host "Tools dir: $(Join-Path $RepoRoot 'scripts\tools')"
Write-Host "Test:      $testScript"
Write-Host "Timeout:   ${TimeoutSec}s"
Write-Host ""

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not $psi.FileName) {
    $psi.FileName = (Get-Command python3 -ErrorAction SilentlyContinue).Source
}
if (-not $psi.FileName) {
    Write-Error "python or python3 not found on PATH. Install Python 3 to run the smoke test."
    exit 2
}
$psi.Arguments = "`"$testScript`""
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError  = $true
$psi.UseShellExecute = $false
$psi.WorkingDirectory = $RepoRoot

$proc = [System.Diagnostics.Process]::Start($psi)
$stdoutTask = $proc.StandardOutput.ReadToEndAsync()
$stderrTask = $proc.StandardError.ReadToEndAsync()

$exited = $proc.WaitForExit($TimeoutSec * 1000)
if (-not $exited) {
    try { $proc.Kill($true) } catch {}
    Write-Host "Smoke test exceeded ${TimeoutSec}s; killed." -ForegroundColor Red
    Write-Host "--- captured stdout ---"
    Write-Host $stdoutTask.Result
    Write-Host "--- captured stderr ---"
    Write-Host $stderrTask.Result
    exit 124
}

$stdout = $stdoutTask.Result
$stderr = $stderrTask.Result
Write-Host $stdout
if ($stderr) { Write-Host $stderr -ForegroundColor DarkYellow }

$exitCode = $proc.ExitCode
Write-Host ""
if ($exitCode -eq 0) {
    Write-Host "Smoke test PASSED (exit 0)" -ForegroundColor Green
} elseif ($exitCode -eq 5) {
    Write-Host "Smoke test SKIPPED (exit 5): tools not vendored yet." -ForegroundColor Yellow
    Write-Host "Run scripts\Install-StudifyTools.ps1 to download ffmpeg and deno." -ForegroundColor Yellow
} else {
    Write-Host "Smoke test FAILED (exit $exitCode)" -ForegroundColor Red
}

exit $exitCode
