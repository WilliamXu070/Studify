$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$connectActionsPath = Join-Path $repoRoot 'tests\platform\runner\lib\ConnectActions.ps1'
$stepExecutionPath = Join-Path $repoRoot 'tests\platform\runner\lib\StepExecution.ps1'
$executeFlowPath = Join-Path $repoRoot 'tests\platform\runner\Execute-Flow.ps1'
$cdpTransportPath = Join-Path $repoRoot 'tests\platform\runner\lib\CdpTransport.ps1'

Describe 'Connect runner actions' {
    BeforeEach {
        . $connectActionsPath
    }

    It 'installs an explicit session-scoped renderer authorization' {
        $script:expressions = @()
        function Invoke-CdpEvaluate {
            param($Session, [string]$Expression, [int]$TimeoutMs)
            $script:expressions += $Expression
            if ($Expression -match 'adapterCleared') {
                return '{"ok":true,"adapterCleared":true,"providerCleared":true,"failureReason":""}'
            }
            return '{"ok":true,"adapterAvailable":true,"configured":true,"authorization":{"connectPolicy":"NativeIsolation","connectHarness":"Virtual","sessionId":"session-123","nonce":"nonce-123"}}'
        }

        $result = Install-StudifyConnectRunnerAuthorization -Session @{} -ConnectPolicy NativeIsolation -ConnectHarness Virtual -RunnerSessionId 'session-123' -ConnectNonce 'nonce-123'

        $result.adapterAvailable | Should Be $true
        $installExpression = $script:expressions[-1]
        $installExpression | Should Match 'Object\.freeze'
        $installExpression | Should Match '"runnerGenerated":true'
        $installExpression | Should Match '"connectPolicy":"NativeIsolation"'
        $installExpression | Should Match '"connectHarness":"Virtual"'
        $installExpression | Should Match '"sessionId":"session-123"'
        $installExpression | Should Match '"nonce":"nonce-123"'
        $installExpression | Should Match 'window\.__studifyConnectRunnerAuthorization = authorization'
        $installExpression | Should Match 'configureTestSession\(authorization\)'
    }

    It 'fails precisely when a virtual run has no Connect adapter' {
        function Invoke-CdpEvaluate {
            param($Session, [string]$Expression, [int]$TimeoutMs)
            if ($Expression -match 'adapterCleared') {
                return '{"ok":true,"adapterCleared":false,"providerCleared":false,"failureReason":""}'
            }
            return '{"ok":true,"adapterAvailable":false,"configured":false,"authorization":{}}'
        }

        { Install-StudifyConnectRunnerAuthorization -Session @{} -ConnectPolicy PreserveRemote -ConnectHarness Virtual -RunnerSessionId 'session-456' -ConnectNonce 'nonce-456' } |
            Should Throw 'connect-adapter-unavailable-for-virtual-harness'
    }

    It 'does not invoke adapter teardown without a virtual runner authorization' {
        $script:cleanupExpression = ''
        function Invoke-CdpEvaluate {
            param($Session, [string]$Expression, [int]$TimeoutMs)
            $script:cleanupExpression = $Expression
            return '{"ok":true,"adapterCleared":false,"providerCleared":false,"failureReason":""}'
        }

        $result = Clear-StudifyVirtualConnectSession -Session @{} -Reason 'non-virtual-cleanup'

        $result.ok | Should Be $true
        $script:cleanupExpression | Should Match 'virtualAuthorized'
        $script:cleanupExpression | Should Match 'connectHarness === "Virtual"'
        $script:cleanupExpression | Should Match 'authorization\.sessionId === payload\.sessionId'
        $script:cleanupExpression | Should Match 'cleanupAuthorized'
        $script:cleanupExpression | Should Match 'delete window.__studifyConnectRunnerAuthorization'
    }

    It 'calls ensureLocalOwner with transfer true only for the explicit host action' {
        $script:lastExpression = ''
        function Invoke-CdpEvaluate {
            param($Session, [string]$Expression, [int]$TimeoutMs)
            $script:lastExpression = $Expression
            return '{"ok":true,"result":{"owner":"local"},"state":{"activeOwner":"local"}}'
        }
        $artifacts = Join-Path $TestDrive 'artifacts'
        New-Item -ItemType Directory -Path $artifacts | Out-Null
        $step = [pscustomobject]@{ strategy = 'transfer-local' }

        $result = Invoke-EnsureLocalConnectOwner -Session @{} -Step $step -ArtifactsDir $artifacts

        $result.ok | Should Be $true
        $script:lastExpression | Should Match 'ensureLocalOwner\(\{ transfer: true \}\)'
        $script:lastExpression | Should Match 'connect-owner-transfer-requires-online'
        Test-Path -LiteralPath (Join-Path $artifacts 'ensure-local-connect-owner.json') | Should Be $true
    }

    It 'dispatches ensureLocalConnectOwner through the host-action switch' {
        $source = Get-Content -LiteralPath $stepExecutionPath -Raw -Encoding UTF8
        $source | Should Match "'ensureLocalConnectOwner'"
        $source | Should Match 'Invoke-EnsureLocalConnectOwner'
    }

    It 'installs authorization before flow actions and clears virtual state in finally' {
        $source = Get-Content -LiteralPath $executeFlowPath -Raw -Encoding UTF8
        $installIndex = $source.IndexOf('Install-StudifyConnectRunnerAuthorization')
        $actionIndex = $source.IndexOf('foreach ($step in @($flow.actions))')
        $installIndex | Should BeGreaterThan -1
        $actionIndex | Should BeGreaterThan $installIndex
        $source | Should Match 'Clear-StudifyVirtualConnectSession'
        $source | Should Match 'connectivity-report\.json'
        $source | Should Match 'connect-report\.json'
    }

    It 'keeps the authorization nonce out of persisted Connect state' {
        $source = Get-Content -LiteralPath $connectActionsPath -Raw -Encoding UTF8
        $transportSource = Get-Content -LiteralPath $cdpTransportPath -Raw -Encoding UTF8
        $source | Should Match 'safeAuthorization'
        $source | Should Match 'authorization:\s*safeAuthorization'
        $source | Should Not Match 'authorization:\s*authorization,\s*state'
        $transportSource | Should Match 'REDACTED_CONNECT_RUNNER_AUTHORIZATION'
        $transportSource | Should Match 'containsConnectAuthorizationSecret'
    }
}
