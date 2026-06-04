Describe "SpotXLab UI state probe (smoke)" {
  It "script exists" {
    $path = Join-Path $PSScriptRoot "..\..\scripts\Get-SpotXLabUiStateProbe.ps1"
    Test-Path $path | Should -BeTrue
  }
}

