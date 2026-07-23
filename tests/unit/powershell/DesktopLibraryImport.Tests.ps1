Describe 'Explicit Desktop library import command' {
    BeforeAll {
        $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
        $script:importPath = Join-Path $script:repoRoot 'scripts\Import-StudifyDesktopLibrary.ps1'
        $script:source = Get-Content -LiteralPath $script:importPath -Raw -Encoding UTF8
    }

    It 'uses the explicit legacy-import endpoint and never mutates genuine media' {
        $script:source | Should Match '/cache/import-legacy'
        $script:source | Should Match 'rootPath'
        $script:source | Should Match 'force'
        $script:source | Should Not Match '\bRemove-Item\b'
        $script:source | Should Not Match '\bMove-Item\b'
        $script:source | Should Not Match '\bCopy-Item\b'
    }

    It 'requires the running service to match the selected persistent profile cache' {
        $script:source | Should Match 'labs\\spotx-lab\\state'
        $script:source | Should Match 'different profile cache'
        $script:source | Should Match 'Start-SpotXLab-Dev\.ps1'
    }
}
