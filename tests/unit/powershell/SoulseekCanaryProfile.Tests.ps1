Describe 'Soulseek first-run canary profile' {
    BeforeAll {
        $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
        $script:setterPath = Join-Path $script:repoRoot 'scripts\Set-StudifySoulseekCanaryPlaylist.ps1'
        $script:templatePath = Join-Path $script:repoRoot 'labs\spotx-lab\profiles\soulseek-first-run.json'
    }

    It 'targets only the explicitly authorized Test playlist alias' {
        $profile = Get-Content -LiteralPath $script:templatePath -Raw -Encoding UTF8 | ConvertFrom-Json
        $profile.name | Should Be 'soulseek-first-run'
        @($profile.testAliases.PSObject.Properties).Count | Should Be 1
        $profile.testAliases.authorizedCanaryPlaylist.uri | Should Be 'spotify:playlist:0SyuhUlfpZqeSQHFreDBYX'
        $profile.testAliases.authorizedCanaryPlaylist.name | Should Be 'Test'
        $profile.testAliases.authorizedCanaryPlaylist.expectedTrackCount | Should Be 4
        $profile.liveGate.requiredAlias | Should Be 'authorizedCanaryPlaylist'
        $profile.liveGate.blockedUntilConfigured | Should Be $false
    }

    It 'atomically configures one canonical authorized playlist alias' {
        $profilePath = Join-Path $TestDrive 'soulseek-first-run.json'
        Copy-Item -LiteralPath $script:templatePath -Destination $profilePath

        & $script:setterPath `
            -Profile soulseek-first-run `
            -ProfilePath $profilePath `
            -PlaylistUri 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA' `
            -PlaylistName 'Authorized Canary' `
            -ExpectedTrackCount 4 | Out-Null

        $profile = Get-Content -LiteralPath $profilePath -Raw -Encoding UTF8 | ConvertFrom-Json
        $alias = $profile.testAliases.authorizedCanaryPlaylist
        $alias.uri | Should Be 'spotify:playlist:AAAAAAAAAAAAAAAAAAAAAA'
        $alias.cacheKey | Should Be $alias.uri
        $alias.name | Should Be 'Authorized Canary'
        $alias.minPlayableRows | Should Be 4
        $alias.expectedTrackCount | Should Be 4
        $profile.liveGate.blockedUntilConfigured | Should Be $false
        @(Get-ChildItem -LiteralPath $TestDrive -File | Where-Object Name -Match '\.(tmp|backup)$').Count | Should Be 0
    }

    It 'provides a recoverable clean-state reset for only the isolated canary' {
        $resetPath = Join-Path $script:repoRoot 'scripts\Reset-StudifySoulseekCanaryState.ps1'
        $source = Get-Content -LiteralPath $resetPath -Raw
        $source | Should Match "soulseek-first-run"
        $source | Should Match "Desktop\\Studify-Soulseek-Canary"
        $source | Should Match "Downloads\\Studify-Quarantine"
        $source | Should Match "Get-NetTCPConnection"
        $source | Should Match "Move-Item"
        $source | Should Not Match "Remove-Item"
        $source | Should Match 'identityPreserved = \$true'
        $source | Should Match 'legacyQuarantinePreserved = \$true'
    }

    It 'defaults only the canary profile to the isolated media root' {
        $bootstrapPath = Join-Path $script:repoRoot 'scripts\lib\SpotXLab.Bootstrap.ps1'
        $source = Get-Content -LiteralPath $bootstrapPath -Raw
        $source | Should Match "\`$Profile -eq 'soulseek-first-run'"
        $source | Should Match "Studify-Soulseek-Canary"
        $source | Should Match "Join-Path \(\[Environment\]::GetFolderPath\('Desktop'\)\) 'Spotify'"
    }
}
