Describe "SpotXLab offline probe (smoke)" {
  It "script exists" {
    $path = Join-Path $PSScriptRoot "..\..\scripts\Get-SpotXLabOfflineProbe.ps1"
    Test-Path $path | Should -BeTrue
  }
}

