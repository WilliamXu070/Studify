$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$runPlatformPath = Join-Path $repoRoot 'tests\run-platform.ps1'
$goldenSuitePath = Join-Path $repoRoot 'tests\run-golden-suite.ps1'
$executeFlowPath = Join-Path $repoRoot 'tests\platform\runner\Execute-Flow.ps1'
$attachSessionPath = Join-Path $repoRoot 'tests\platform\orchestrator\Attach-TestSession.ps1'

Describe 'Platform Connect options and suite propagation' {
    It 'declares validated platform options with safe defaults' {
        $source = Get-Content -LiteralPath $runPlatformPath -Raw -Encoding UTF8
        $source | Should Match "ValidateSet\('PreserveRemote', 'RequireLocal', 'TransferLocal', 'NativeIsolation'\)"
        $source | Should Match "\[string\]\`$ConnectPolicy = 'PreserveRemote'"
        $source | Should Match "ValidateSet\('None', 'Virtual'\)"
        $source | Should Match "\[string\]\`$ConnectHarness = 'None'"
        $source | Should Match '\$runnerSessionId\s*=\s*\[guid\]::NewGuid'
        $source | Should Match '\$connectNonce\s*=\s*\[guid\]::NewGuid'
        $source | Should Match 'connectPolicy\s*=\s*\[string\]\$ConnectPolicy'
        $source | Should Match 'connectHarness\s*=\s*\[string\]\$ConnectHarness'
        $source | Should Match 'runnerSessionId\s*=\s*\[string\]\$runnerSessionId'
        $source | Should Not Match 'connectNonce\s*=\s*\[string\]\$connectNonce'
        $source | Should Match '-RunnerSessionId \$runnerSessionId'
        $source | Should Match '-ConnectNonce \$connectNonce'
    }

    It 'supports global suite values and per-flow overrides with flow precedence' {
        $source = Get-Content -LiteralPath $goldenSuitePath -Raw -Encoding UTF8
        $source | Should Match "\[string\]\`$ConnectPolicy = 'PreserveRemote'"
        $source | Should Match "\[string\]\`$ConnectHarness = 'None'"
        $source | Should Match "Test-JsonProp \`$flow 'connectPolicy'"
        $source | Should Match "Get-JsonProp \`$flow 'connectPolicy'"
        $source | Should Match "Test-JsonProp \`$flow 'connectHarness'"
        $source | Should Match "Get-JsonProp \`$flow 'connectHarness'"
        $source | Should Match 'ConnectPolicy\s*=\s*\$flowConnectPolicy'
        $source | Should Match 'ConnectHarness\s*=\s*\$flowConnectHarness'
        $source | Should Match '\$requiredSuccessfulRuns\s*=\s*if \(\$expectedSuccess -and \$Attach -and \$flowConnectHarness -eq ''Virtual''\) \{ 2 \}'
        $source | Should Match '\$successfulRuns -lt \$requiredSuccessfulRuns'
    }

    It 'passes resolved values into Execute-Flow and records Connect reports' {
        $platformSource = Get-Content -LiteralPath $runPlatformPath -Raw -Encoding UTF8
        $executeSource = Get-Content -LiteralPath $executeFlowPath -Raw -Encoding UTF8
        $platformSource | Should Match '-ConnectPolicy \$ConnectPolicy'
        $platformSource | Should Match '-ConnectHarness \$ConnectHarness'
        $executeSource | Should Match 'connectPolicy = \[string\]\$ConnectPolicy'
        $executeSource | Should Match 'connectHarness = \[string\]\$ConnectHarness'
        $executeSource | Should Match 'runnerSessionId = \[string\]\$RunnerSessionId'
        $executeSource | Should Not Match 'connectNonce = \[string\]\$ConnectNonce'
    }

    It 'never transfers ownership from generic runner bootstrap' {
        $platformSource = Get-Content -LiteralPath $runPlatformPath -Raw -Encoding UTF8
        $suiteSource = Get-Content -LiteralPath $goldenSuitePath -Raw -Encoding UTF8
        $platformSource | Should Not Match 'ensureLocalOwner|pullToLocalDevice'
        $suiteSource | Should Not Match 'ensureLocalOwner|pullToLocalDevice'
    }

    It 'clears stale virtual state before attached renderer reuse' {
        $source = Get-Content -LiteralPath $attachSessionPath -Raw -Encoding UTF8
        $source | Should Match 'clearVirtualProvider|stopVirtualConnectSession'
        $source | Should Match '__studifyVirtualConnectProvider'
        $source | Should Match '__studifyConnectRunnerAuthorization'
    }
}
