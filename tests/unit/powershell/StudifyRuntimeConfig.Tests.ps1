Describe 'Set-StudifyRuntimeConfig' {
    BeforeEach {
        $profileRoot = Join-Path $TestDrive 'profile'
        $cacheRoot = Join-Path $profileRoot 'studify-download-cache'
        New-Item -ItemType Directory -Path $cacheRoot -Force | Out-Null
        $script:fixturePath = Join-Path $profileRoot 'offline-fixture.json'
        $script:cachePath = Join-Path $cacheRoot 'studify-cache.json'
        $script:scriptPath = Join-Path $PSScriptRoot '..\..\..\scripts\Set-StudifyRuntimeConfig.ps1'
    }

    It 'embeds only a canonical schema-v3 cache and advertises native capabilities' {
        @{
            schemaVersion = 3
            updatedAt = '2026-07-20T00:00:00Z'
            playlists = @{
                'spotify:playlist:test' = @{
                    uri = 'spotify:playlist:test'
                    name = 'Fixture playlist'
                    tracks = @(@{ uri = 'spotify:track:test'; position = 1 })
                }
            }
            songs = @{
                'spotify:track:test' = @{
                    uri = 'spotify:track:test'
                    title = 'Fixture track'
                    music = @{ status = 'audio'; local = 'track.mp3' }
                }
            }
        } | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $cachePath -Encoding UTF8

        & $scriptPath -FixturePath $fixturePath -Mode offline -ProbeEnabled $true

        $fixture = Get-Content -LiteralPath $fixturePath -Raw -Encoding UTF8 | ConvertFrom-Json
        $fixture.library.schemaVersion | Should Be 3
        $fixture.studifyRuntimeConfig.schemaVersion | Should Be 3
        $fixture.studifyRuntimeConfig.capabilities.nativeSpotifySurfaces | Should Be $true
        $fixture.studifyRuntimeConfig.capabilities.offlineSignal | Should Be $true
        $fixture.studifyRuntimeConfig.capabilities.nativeConnectivitySimulation | Should Be $true
        $fixture.studifyRuntimeConfig.capabilities.nativeLocalFilesPlayback | Should Be $true
        $fixture.studifyRuntimeConfig.capabilities.nativePlaylistRowEnhancement | Should Be $true
        $fixture.studifyRuntimeConfig.downloadAudioRoot | Should Be (Join-Path $cacheRoot 'audio')
        $fixture.studifyRuntimeConfig.soulseekBootstrapMode | Should Be 'prepared'
        $fixture.studifyRuntimeConfig.offlineCatalogSync | Should Be $false
        $fixture.studifyRuntimeConfig.offlineCatalogIncludeLikedSongs | Should Be $true
        $fixture.studifyRuntimeConfig.offlineCatalogSyncIntervalMs | Should Be 900000
        $fixture.studifyRuntimeConfig.capabilities.studifyOfflineSurfaces | Should Be $false
        $fixture.studifyRuntimeConfig.capabilities.offlineShell | Should Be $false
        $fixture.studifyRuntimeConfig.capabilities.playbackCoordinator | Should Be $false
        ($fixture.PSObject.Properties.Name -contains 'renderSeededPlaylistFallback') | Should Be $false
        ($fixture.studifyRuntimeConfig.capabilities.PSObject.Properties.Name -contains 'seededUi') | Should Be $false
        ($fixture.studifyRuntimeConfig.capabilities.PSObject.Properties.Name -contains 'seededPlayback') | Should Be $false
    }

    It 'uses an explicit persistent profile cache outside the recreatable workspace' {
        $persistentRoot = Join-Path $TestDrive 'state\default\studify-download-cache'
        $desktopMediaRoot = Join-Path $TestDrive 'Desktop Spotify'
        New-Item -ItemType Directory -Path $persistentRoot -Force | Out-Null
        New-Item -ItemType Directory -Path $desktopMediaRoot -Force | Out-Null
        @{
            schemaVersion = 3
            playlists = @{}
            songs = @{}
        } | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $persistentRoot 'studify-cache.json') -Encoding UTF8

        & $scriptPath -FixturePath $fixturePath -Mode online -DownloadCacheRoot $persistentRoot -LocalMediaRoot $desktopMediaRoot -SoulseekBootstrapMode managed -DownloadLimit 1

        $fixture = Get-Content -LiteralPath $fixturePath -Raw -Encoding UTF8 | ConvertFrom-Json
        $fixture.studifyRuntimeConfig.downloadCacheRoot | Should Be ([System.IO.Path]::GetFullPath($persistentRoot))
        $fixture.studifyRuntimeConfig.downloadAudioRoot | Should Be (Join-Path ([System.IO.Path]::GetFullPath($persistentRoot)) 'audio')
        $fixture.studifyRuntimeConfig.localMediaRoot | Should Be ([System.IO.Path]::GetFullPath($desktopMediaRoot))
        $fixture.studifyRuntimeConfig.downloadLimit | Should Be 1
        $fixture.studifyRuntimeConfig.soulseekBootstrapMode | Should Be 'managed'
        (@($fixture.studifyRuntimeConfig.localFilesRoots) -contains ([System.IO.Path]::GetFullPath($desktopMediaRoot))) | Should Be $true
        (@($fixture.studifyRuntimeConfig.localFilesRoots) -contains (Join-Path ([System.IO.Path]::GetFullPath($persistentRoot)) 'audio')) | Should Be $true
        $fixture.library.schemaVersion | Should Be 3
    }

    It 'rejects legacy caches with a rebuild-required error' {
        @{ schemaVersion = 2; playlists = @{}; songs = @{} } |
            ConvertTo-Json -Depth 10 |
            Set-Content -LiteralPath $cachePath -Encoding UTF8

        $message = ''
        try {
            & $scriptPath -FixturePath $fixturePath -Mode offline
        }
        catch {
            $message = $_.Exception.Message
        }
        ($message -like '*studify-cache-rebuild-required*') | Should Be $true
    }

    It 'rejects schema-v3 songs without canonical URIs' {
        @{
            schemaVersion = 3
            playlists = @{ test = @{ uri = 'playlist:test'; tracks = @(@{ uri = 'track:test' }) } }
            songs = @{ test = @{ uri = $null; music = @{ status = 'audio'; local = 'track.mp3' } } }
        } | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $cachePath -Encoding UTF8

        $message = ''
        try {
            & $scriptPath -FixturePath $fixturePath -Mode offline
        }
        catch {
            $message = $_.Exception.Message
        }
        ($message -like '*studify-cache-rebuild-required*invalid song record*') | Should Be $true
    }
}
