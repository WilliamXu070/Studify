$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$executeFlowPath = Join-Path $repoRoot 'tests\platform\runner\Execute-Flow.ps1'
$stepExecutionPath = Join-Path $repoRoot 'tests\platform\runner\lib\StepExecution.ps1'
$flowRoot = Join-Path $repoRoot 'tests\platform\flows'

Describe 'Retired deterministic Local Files fixture' {
    It 'is not loaded by the platform runner' {
        $source = Get-Content -LiteralPath $executeFlowPath -Raw -Encoding UTF8
        $source.Contains('LocalFilesFixture.ps1') | Should Be $false
    }

    It 'is not an available platform host action' {
        $source = Get-Content -LiteralPath $stepExecutionPath -Raw -Encoding UTF8
        $source.Contains('prepareLocalFilesFixture') | Should Be $false
    }

    It 'is absent from all authored flows' {
        $matches = @(Get-ChildItem -LiteralPath $flowRoot -Filter '*.json' -File | Where-Object {
            (Get-Content -LiteralPath $_.FullName -Raw -Encoding UTF8).Contains('prepareLocalFilesFixture')
        })
        $matches.Count | Should Be 0
    }
}
