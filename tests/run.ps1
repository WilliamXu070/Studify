param(
  [switch]$Force
)

Write-Host "== Studify test runner ==" -ForegroundColor Cyan

# Run Node.js tests if available
if (Get-Command node -ErrorAction SilentlyContinue) {
  Write-Host "Running JS tests..." -ForegroundColor Yellow
  node --test tests/unit/js/*.test.js
} else {
  Write-Warning "Node.js not found. Skipping JS tests."
}

# Run PowerShell tests if Pester is installed
if (Get-Command Invoke-Pester -ErrorAction SilentlyContinue) {
  Write-Host "Running PowerShell tests..." -ForegroundColor Yellow
  Invoke-Pester -Output Detailed tests/unit/powershell -EnableExit
} else {
  if ($Force) {
    Write-Warning "Pester module not found. Install-Module Pester -Force to run PowerShell tests."
  } else {
    Write-Host "Pester not found. Skipping PowerShell tests. Use -Force to see strict warning message."
  }
}

