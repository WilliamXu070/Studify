$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$profilePath = Join-Path $repoRoot 'labs\spotx-lab\profiles\default.json'
$resolverPath = Join-Path $repoRoot 'tests\platform\runner\Resolve-FlowAliases.ps1'
$catalogActionsPath = Join-Path $repoRoot 'tests\platform\runner\lib\CatalogActions.ps1'
$stepExecutionPath = Join-Path $repoRoot 'tests\platform\runner\lib\StepExecution.ps1'

Describe 'Real-media offline playlist overlap preparation' {
    It 'declares the real Peak Humanity to Kale overlap case with a canonical shared track' {
        $profile = Get-Content -LiteralPath $profilePath -Raw -Encoding UTF8 | ConvertFrom-Json
        $profile.testAliases.overlapSourcePlaylist.uri | Should Be 'spotify:playlist:650W1JefkCez7aTnA0fhfy'
        $profile.testAliases.overlapTargetPlaylist.uri | Should Be 'spotify:playlist:2K60tFVQKm3MzVSHkWNGbN'
        $profile.offlineOverlapCase.sourcePlaylistAlias | Should Be 'overlapSourcePlaylist'
        $profile.offlineOverlapCase.targetPlaylistAlias | Should Be 'overlapTargetPlaylist'
        $profile.offlineOverlapCase.sharedTrackUri | Should Be 'spotify:track:0FFRAdBmkWoMRNS5R6f14l'
        $profile.offlineOverlapCase.requireSourceFullyDownloaded | Should Be $false
        $profile.offlineOverlapCase.requireTargetDownloadedPredecessor | Should Be $true
    }

    It 'resolves source and target playlist aliases into explicit host-action fields' {
        . $resolverPath
        $flowPath = Join-Path $TestDrive 'overlap-flow.json'
        $resolvedPath = Join-Path $TestDrive 'overlap-flow.resolved.json'
        @{
            id = 'overlap-resolution-contract'
            metadata = @{ runtimeMode = 'online' }
            actions = @(
                @{
                    type = 'hostAction'
                    action = 'prepareOfflinePlaylistOverlap'
                    sourcePlaylistAlias = 'overlapSourcePlaylist'
                    targetPlaylistAlias = 'overlapTargetPlaylist'
                    sharedTrackUri = 'spotify:track:0FFRAdBmkWoMRNS5R6f14l'
                }
            )
        } | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $flowPath -Encoding UTF8

        Resolve-StudifyFlowAliases -FlowPath $flowPath -ProfilePath $profilePath -OutputPath $resolvedPath | Out-Null
        $resolved = Get-Content -LiteralPath $resolvedPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $step = @($resolved.actions)[0]
        $step.sourcePlaylistUri | Should Be 'spotify:playlist:650W1JefkCez7aTnA0fhfy'
        $step.sourcePlaylistName | Should Be 'Peak Humanity'
        $step.targetPlaylistUri | Should Be 'spotify:playlist:2K60tFVQKm3MzVSHkWNGbN'
        $step.targetPlaylistName | Should Be 'Kale wll def like'
    }

    It 'uses production catalog, legacy import, downloader, Local Files indexing, and online-only prewarming' {
        $source = Get-Content -LiteralPath $catalogActionsPath -Raw -Encoding UTF8
        $source | Should Match 'syncOfflineCatalog'
        $source | Should Match '/cache/import-legacy'
        $source | Should Match 'startDownload'
        $source | Should Match 'adapter\.refresh'
        $source | Should Match 'PlaylistAPI'
        $source | Should Match 'getMetadata'
        $source | Should Match 'getContents'
        $source | Should Match 'source-playlist-is-not-fully-real-media'
        $source | Should Match 'target-playlist-downloaded-predecessor-unavailable'
        $source | Should Not Match '\bRemove-Item\b'
        $source | Should Not Match '\bMove-Item\b'
        $source | Should Not Match '\bCopy-Item\b'
        $source | Should Not Match 'prepareLocalFilesFixture|LocalFilesFixture\.ps1|New-WavFixture|Write-Wav'
    }

    It 'exposes only the explicit preparation host action to the flow runner' {
        $source = Get-Content -LiteralPath $stepExecutionPath -Raw -Encoding UTF8
        $source | Should Match "'prepareOfflinePlaylistOverlap'"
        $source | Should Match 'Invoke-PrepareOfflinePlaylistOverlap'
    }
}
