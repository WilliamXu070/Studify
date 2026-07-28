Describe 'SpotX Lab development cycle' {
    BeforeAll {
        $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
        $script:devLauncherPath = Join-Path $script:repoRoot 'scripts\Start-SpotXLab-Dev.ps1'
        $script:oneClickLauncherPath = Join-Path $script:repoRoot 'scripts\Start-SpotXLab-OneClick.ps1'
        $script:prepareSoulseekPath = Join-Path $script:repoRoot 'scripts\Prepare-StudifySoulseekProfile.ps1'
        $script:helperInjectionPath = Join-Path $script:repoRoot 'scripts\lib\SpotXLab.HelperInjection.ps1'
        $script:bootstrapPath = Join-Path $script:repoRoot 'scripts\lib\SpotXLab.Bootstrap.ps1'
        $script:processPath = Join-Path $script:repoRoot 'scripts\lib\SpotXLab.Process.ps1'
        $script:workspacePath = Join-Path $script:repoRoot 'scripts\lib\SpotXLab.Workspace.ps1'
    }

    It 'requires an explicit one-time bootstrap when the selected workspace is missing' {
        $profile = 'pester-missing-workspace'
        $output = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $script:devLauncherPath -Profile $profile -RemoteDebugPort 19223 2>&1
        $LASTEXITCODE | Should Not Be 0
        ($output -join "`n") | Should Match 'Bootstrap the prepared workspace once with:'
        ($output -join "`n") | Should Match 'Start-SpotXLab-OneClick\.ps1'
        ($output -join "`n") | Should Match '-ForceRecreate -Online -StudifyHelper'
    }

    It 'never invokes the full SpotX patch adapter in the development launcher' {
        $source = Get-Content -LiteralPath $script:devLauncherPath -Raw -Encoding UTF8
        $source | Should Match 'Update-SpotXLabOfflineHelper'
        $source | Should Match 'Stop-LabSpotifyProcesses'
        $source | Should Not Match 'Invoke-SpotXLabPatchAdapter'
        $source | Should Not Match 'Initialize-SpotXLabWorkspace'
    }

    It 'defaults development to prepared mode and final one-click to managed mode' {
        $devSource = Get-Content -LiteralPath $script:devLauncherPath -Raw -Encoding UTF8
        $oneClickSource = Get-Content -LiteralPath $script:oneClickLauncherPath -Raw -Encoding UTF8
        $prepareSource = Get-Content -LiteralPath $script:prepareSoulseekPath -Raw -Encoding UTF8

        $devSource | Should Match "\[string\]\`$SoulseekBootstrapMode = 'prepared'"
        $oneClickSource | Should Match "\[string\]\`$SoulseekBootstrapMode = 'managed'"
        $devSource | Should Match '-SoulseekBootstrapMode \$SoulseekBootstrapMode'
        $oneClickSource | Should Match '-SoulseekBootstrapMode \$SoulseekBootstrapMode'
        $prepareSource | Should Match "soulseek-first-run"
        $prepareSource | Should Match '--status'
        $prepareSource | Should Not Match 'password'
        $prepareSource | Should Not Match 'STUDIFY_SOULSEEK_(USER|PASS)'
    }

    It 'keeps profile media outside workspace recreation and rejects services bound to another cache root' {
        $bootstrapSource = Get-Content -LiteralPath $script:bootstrapPath -Raw -Encoding UTF8
        $processSource = Get-Content -LiteralPath $script:processPath -Raw -Encoding UTF8
        $workspaceSource = Get-Content -LiteralPath $script:workspacePath -Raw -Encoding UTF8

        $bootstrapSource | Should Match "studifyProfileStateRoot\s*=\s*Join-Path.+state"
        $bootstrapSource | Should Match 'legacyStudifyDownloadCacheRoot'
        $bootstrapSource | Should Match 'studifySoulseekBootstrapMode'
        $bootstrapSource | Should Not Match 'Downloads\\sldl_win-x86_self-contained'
        $processSource | Should Match 'Test-StudifyServiceCacheRoot'
        $processSource | Should Match 'Stop-StudifyMismatchedService'
        $processSource | Should Not Match 'STUDIFY_SLDL_BIN'
        $processSource | Should Match 'STUDIFY_SOULSEEK_BOOTSTRAP_MODE'
        $processSource | Should Match 'ExpectedProfile'
        $processSource | Should Match 'ExpectedSoulseekBootstrapMode'
        $processSource | Should Match 'STUDIFY_LOCAL_MEDIA_ROOT'
        $processSource | Should Match 'STUDIFY_PROFILE'
        $workspaceSource | Should Not Match "labs\\spotx-lab\\state"
        $workspaceSource | Should Not Match 'studifyProfileStateRoot'
    }

    It 'writes only helper and index entries when changed and performs zero archive writes when unchanged' {
        $spotifyPath = Join-Path $TestDrive 'spotify'
        $appsPath = Join-Path $spotifyPath 'Apps'
        $workspaceProfile = Join-Path $TestDrive 'profile'
        $fixturePath = Join-Path $workspaceProfile 'offline-fixtures.json'
        New-Item -ItemType Directory -Path $appsPath, $workspaceProfile -Force | Out-Null
        [System.IO.File]::WriteAllText($fixturePath, '{"enabled":false,"runtimeMode":"online"}', [System.Text.UTF8Encoding]::new($false))

        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archivePath = Join-Path $appsPath 'xpui.spa'
        $archive = [System.IO.Compression.ZipFile]::Open($archivePath, 'Create')
        try {
            foreach ($entryData in @(
                @{ Name = 'index.html'; Text = '<html><head><script src="/app.js"></script></head><body></body></html>' },
                @{ Name = 'app.js'; Text = 'window.appLoaded=true;' }
            )) {
                $entry = $archive.CreateEntry($entryData.Name)
                $writer = [System.IO.StreamWriter]::new($entry.Open(), [System.Text.UTF8Encoding]::new($false))
                $writer.Write($entryData.Text)
                $writer.Dispose()
            }
        }
        finally {
            $archive.Dispose()
        }

        $script:offlineHelperFingerprintPath = Join-Path $workspaceProfile '.spotxlab.offline-helper.fingerprint'
        . $script:helperInjectionPath
        $first = Update-SpotXLabOfflineHelper -SpotifyPath $spotifyPath -FixturePath $fixturePath -LabRoot (Join-Path $script:repoRoot 'labs\spotx-lab') -WorkspaceProfilePath $workspaceProfile -SkipIfUnchanged:$true
        $first.Changed | Should Be $true
        $first.ArchiveWriteCount | Should Be 2
        $firstHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash

        $second = Update-SpotXLabOfflineHelper -SpotifyPath $spotifyPath -FixturePath $fixturePath -LabRoot (Join-Path $script:repoRoot 'labs\spotx-lab') -WorkspaceProfilePath $workspaceProfile -SkipIfUnchanged:$true
        $second.Changed | Should Be $false
        $second.ArchiveWriteCount | Should Be 0
        (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash | Should Be $firstHash

        $readArchive = [System.IO.Compression.ZipFile]::OpenRead($archivePath)
        try {
            (@($readArchive.Entries | ForEach-Object { $_.FullName }) -contains 'spotx-helper/offlineFixture.js') | Should Be $true
            $helperEntry = $readArchive.GetEntry('spotx-helper/offlineFixture.js')
            $reader = [System.IO.StreamReader]::new($helperEntry.Open())
            $helperSource = $reader.ReadToEnd()
            $reader.Dispose()
            $helperSource | Should Match '__studifyHelperFingerprint'
            $helperSource | Should Not Match 'installStudifyOfflineShell'
            $helperSource | Should Not Match 'installStudifyPlaybackCoordinator'
        }
        finally {
            $readArchive.Dispose()
        }
    }
}
