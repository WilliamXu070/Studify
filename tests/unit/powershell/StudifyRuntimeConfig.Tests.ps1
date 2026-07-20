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
        $fixture.studifyRuntimeConfig.schemaVersion | Should Be 2
        $fixture.studifyRuntimeConfig.capabilities.nativeSpotifySurfaces | Should Be $true
        $fixture.studifyRuntimeConfig.capabilities.offlineSignal | Should Be $true
        $fixture.studifyRuntimeConfig.capabilities.offlineShell | Should Be $true
        ($fixture.PSObject.Properties.Name -contains 'renderSeededPlaylistFallback') | Should Be $false
        ($fixture.studifyRuntimeConfig.capabilities.PSObject.Properties.Name -contains 'seededUi') | Should Be $false
        ($fixture.studifyRuntimeConfig.capabilities.PSObject.Properties.Name -contains 'seededPlayback') | Should Be $false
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
