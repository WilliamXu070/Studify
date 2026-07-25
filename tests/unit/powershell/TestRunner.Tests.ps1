$runnerPath = Join-Path $PSScriptRoot '..\..\run.ps1'
$runnerSource = Get-Content -LiteralPath $runnerPath -Raw
$nativeInputPath = Join-Path $PSScriptRoot '..\..\platform\runner\lib\NativeInput.ps1'
. $nativeInputPath
$elementInputSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\..\platform\runner\lib\ElementInput.ps1') -Raw
$stepExecutionSource = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\..\platform\runner\lib\StepExecution.ps1') -Raw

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

Describe 'Windows media assertion normalization' {
    It 'treats comma and semicolon multi-artist separators as equivalent' {
        ConvertTo-NormalizedMediaArtist 'Frédéric Chopin; Mikhail Pletnev' |
            Should Be (ConvertTo-NormalizedMediaArtist 'Frédéric Chopin, Mikhail Pletnev')
    }
}

Describe 'Native progress drag targeting' {
    It 'supports a bounded target ratio while preserving legacy delta dragging' {
        $elementInputSource | Should Match '\[double\]\$TargetRatio\s*=\s*-1'
        $elementInputSource | Should Match '\$TargetRatio\s*-ge\s*0\s*-and\s*\$TargetRatio\s*-le\s*1'
        $elementInputSource | Should Match 'targetRatio\s*=\s*\$TargetRatio'
        $stepExecutionSource | Should Match "Properties\.Name -contains 'targetRatio'"
        $stepExecutionSource | Should Match '-TargetRatio\s+\$targetRatio'
    }
}
