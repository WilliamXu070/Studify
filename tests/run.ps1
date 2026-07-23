param(
  [switch]$Force,
  [switch]$SkipPrereqSmoke
)

Write-Host "== Studify test runner ==" -ForegroundColor Cyan

# Run the Studify tools prereq smoke test first (fast-path: skips if binaries
# are not vendored yet). A non-zero exit fails the whole run because every
# spotdl download path depends on ffmpeg + deno.
if (-not $SkipPrereqSmoke) {
  $prereqScript = Join-Path $PSScriptRoot "unit\python\run-prereq-smoke.ps1"
  if (Test-Path -LiteralPath $prereqScript) {
    Write-Host "Running Studify tools prereq smoke test..." -ForegroundColor Yellow
    & powershell -NoProfile -ExecutionPolicy Bypass -File $prereqScript
    $prereqExit = $LASTEXITCODE
    if ($prereqExit -eq 5) {
      Write-Warning "Studify tools prereq smoke test SKIPPED (tools not vendored)."
      Write-Warning "  Run scripts\Install-StudifyTools.ps1 to download ffmpeg + deno,"
      Write-Warning "  or pass -SkipPrereqSmoke to silence this warning."
    } elseif ($prereqExit -ne 0) {
      Write-Error "Studify tools prereq smoke test FAILED (exit $prereqExit)."
      exit $prereqExit
    }
  } else {
    Write-Warning "Prereq smoke wrapper not found at $prereqScript; skipping."
  }
}

# Run Node.js tests if available
if (Get-Command node -ErrorAction SilentlyContinue) {
  Write-Host "Running JS tests..." -ForegroundColor Yellow
  node --test tests/unit/js/*.test.js
  $nodeExit = $LASTEXITCODE
  if ($nodeExit -ne 0) {
    Write-Error "JavaScript tests FAILED (exit $nodeExit)."
    exit $nodeExit
  }
} else {
  Write-Warning "Node.js not found. Skipping JS tests."
}

# Run PowerShell tests if Pester is installed
if ($pesterCommand = Get-Command Invoke-Pester -ErrorAction SilentlyContinue) {
  Write-Host "Running PowerShell tests..." -ForegroundColor Yellow
  $pesterArguments = @{ PassThru = $true }
  if ($pesterCommand.Parameters.ContainsKey('Path')) {
    $pesterArguments.Path = 'tests/unit/powershell'
  } else {
    $pesterArguments.Script = 'tests/unit/powershell'
  }
  if ($pesterCommand.Parameters.ContainsKey('Output')) {
    $pesterArguments.Output = 'Detailed'
  }

  try {
    $pesterResult = Invoke-Pester @pesterArguments
  } catch {
    Write-Error "PowerShell tests FAILED to run: $($_.Exception.Message)"
    exit 1
  }
  if (-not $pesterResult -or [int]$pesterResult.FailedCount -gt 0) {
    $failedCount = if ($pesterResult) { [int]$pesterResult.FailedCount } else { -1 }
    Write-Error "PowerShell tests FAILED (failed count $failedCount)."
    exit 1
  }
} else {
  if ($Force) {
    Write-Warning "Pester module not found. Install-Module Pester -Force to run PowerShell tests."
  } else {
    Write-Host "Pester not found. Skipping PowerShell tests. Use -Force to see strict warning message."
  }
}

exit 0
