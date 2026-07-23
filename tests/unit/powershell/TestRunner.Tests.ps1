$runnerPath = Join-Path $PSScriptRoot '..\..\run.ps1'
$runnerSource = Get-Content -LiteralPath $runnerPath -Raw

Describe 'Studify aggregate test runner' {
    It 'propagates JavaScript test failures' {
        $runnerSource | Should Match '\$nodeExit\s*=\s*\$LASTEXITCODE'
        $runnerSource | Should Match 'if\s*\(\$nodeExit\s*-ne\s*0\)'
    }

    It 'selects the installed Pester path parameter and uses PassThru results' {
        $runnerSource | Should Match "Parameters\.ContainsKey\('Path'\)"
        $runnerSource | Should Match "Parameters\.ContainsKey\('Output'\)"
        $runnerSource | Should Match 'PassThru\s*=\s*\$true'
        $runnerSource | Should Match 'FailedCount'
        $runnerSource | Should Not Match 'Invoke-Pester\s+-Output\s+Detailed'
    }
}
