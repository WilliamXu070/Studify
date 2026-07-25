function Test-StudifyJsonProperty {
    param(
        [Parameter(Mandatory = $true)] $Object,
        [Parameter(Mandatory = $true)] [string]$Name
    )

    return $null -ne $Object -and $null -ne $Object.PSObject -and $Object.PSObject.Properties.Name -contains $Name
}

function Get-StudifyAliasMap {
    param([Parameter(Mandatory = $true)] $Profile)

    if (-not (Test-StudifyJsonProperty -Object $Profile -Name 'testAliases')) {
        throw "Profile '$($Profile.name)' does not define testAliases."
    }

    $aliases = @{}
    foreach ($property in $Profile.testAliases.PSObject.Properties) {
        $normalizedName = $property.Name.ToLowerInvariant()
        if ($aliases.ContainsKey($normalizedName)) {
            throw "Profile test alias '$($property.Name)' is ambiguous when compared case-insensitively."
        }

        $definition = $property.Value
        foreach ($requiredField in @('uri', 'name', 'cacheKey', 'minPlayableRows')) {
            if (-not (Test-StudifyJsonProperty -Object $definition -Name $requiredField)) {
                throw "Profile test alias '$($property.Name)' is missing required field '$requiredField'."
            }
        }
        if ([string]::IsNullOrWhiteSpace([string]$definition.name)) {
            throw "Profile test alias '$($property.Name)' has an empty name."
        }
        if ([string]::IsNullOrWhiteSpace([string]$definition.cacheKey)) {
            throw "Profile test alias '$($property.Name)' has an empty cacheKey."
        }
        if ([int]$definition.minPlayableRows -lt 0) {
            throw "Profile test alias '$($property.Name)' has an invalid minPlayableRows value."
        }

        $aliases[$normalizedName] = [pscustomobject]@{
            alias = $property.Name
            uri = [string]$definition.uri
            name = [string]$definition.name
            cacheKey = [string]$definition.cacheKey
            minPlayableRows = [int]$definition.minPlayableRows
        }
    }

    return $aliases
}

function Add-StudifyResolvedAliasFields {
    param(
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] $Alias
    )

    $Step | Add-Member -NotePropertyName playlist -NotePropertyValue $Alias.name -Force
    $Step | Add-Member -NotePropertyName playlistName -NotePropertyValue $Alias.name -Force
    $Step | Add-Member -NotePropertyName playlistUri -NotePropertyValue $Alias.uri -Force
    $Step | Add-Member -NotePropertyName uri -NotePropertyValue $Alias.uri -Force
    $Step | Add-Member -NotePropertyName cacheKey -NotePropertyValue $Alias.cacheKey -Force
    if (-not (Test-StudifyJsonProperty -Object $Step -Name 'minPlayableRows')) {
        $Step | Add-Member -NotePropertyName minPlayableRows -NotePropertyValue $Alias.minPlayableRows -Force
    }

    $playlistIdMatch = [regex]::Match($Alias.uri, '(?:spotify:playlist:|/playlist/)([A-Za-z0-9]{22})')
    if ($playlistIdMatch.Success) {
        $Step | Add-Member -NotePropertyName playlistId -NotePropertyValue $playlistIdMatch.Groups[1].Value -Force
    }
}

function Add-StudifyResolvedNamedAliasFields {
    param(
        [Parameter(Mandatory = $true)] $Step,
        [Parameter(Mandatory = $true)] [string]$Prefix,
        [Parameter(Mandatory = $true)] $Alias
    )

    $Step | Add-Member -NotePropertyName "${Prefix}Playlist" -NotePropertyValue $Alias.name -Force
    $Step | Add-Member -NotePropertyName "${Prefix}PlaylistName" -NotePropertyValue $Alias.name -Force
    $Step | Add-Member -NotePropertyName "${Prefix}PlaylistUri" -NotePropertyValue $Alias.uri -Force
    $Step | Add-Member -NotePropertyName "${Prefix}CacheKey" -NotePropertyValue $Alias.cacheKey -Force
    $Step | Add-Member -NotePropertyName "${Prefix}MinPlayableRows" -NotePropertyValue $Alias.minPlayableRows -Force
}

function Resolve-StudifyFlowAliases {
    param(
        [Parameter(Mandatory = $true)] [string]$FlowPath,
        [Parameter(Mandatory = $true)] [string]$ProfilePath,
        [Parameter(Mandatory = $true)] [string]$OutputPath
    )

    if (-not (Test-Path -LiteralPath $FlowPath -PathType Leaf)) {
        throw "Flow file not found: $FlowPath"
    }
    if (-not (Test-Path -LiteralPath $ProfilePath -PathType Leaf)) {
        throw "Profile file not found: $ProfilePath"
    }

    $flow = Get-Content -LiteralPath $FlowPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $profile = Get-Content -LiteralPath $ProfilePath -Raw -Encoding UTF8 | ConvertFrom-Json
    $aliasMap = Get-StudifyAliasMap -Profile $profile
    $usedAliases = [ordered]@{}

    if (Test-StudifyJsonProperty -Object $profile -Name 'offlineOverlapCase') {
        $overlap = $profile.offlineOverlapCase
        foreach ($requiredField in @('sourcePlaylistAlias', 'targetPlaylistAlias', 'sharedTrackUri')) {
            if (-not (Test-StudifyJsonProperty -Object $overlap -Name $requiredField) -or
                [string]::IsNullOrWhiteSpace([string]$overlap.$requiredField)) {
                throw "Profile '$($profile.name)' offlineOverlapCase is missing required field '$requiredField'."
            }
        }
        if ([string]$overlap.sharedTrackUri -notmatch '^spotify:track:[A-Za-z0-9]{22}$') {
            throw "Profile '$($profile.name)' offlineOverlapCase sharedTrackUri is not canonical."
        }
    }

    foreach ($step in @($flow.actions)) {
        if (Test-StudifyJsonProperty -Object $step -Name 'playlistAlias') {
            $requestedAlias = [string]$step.playlistAlias
            $aliasKey = $requestedAlias.ToLowerInvariant()
            if (-not $aliasMap.ContainsKey($aliasKey)) {
                throw "Flow '$($flow.id)' references unknown playlistAlias '$requestedAlias'."
            }
            $alias = $aliasMap[$aliasKey]
            Add-StudifyResolvedAliasFields -Step $step -Alias $alias
            $usedAliases[$alias.alias] = $alias
        }

        if (Test-StudifyJsonProperty -Object $step -Name 'playlistAliases') {
            $resolvedList = @()
            foreach ($requestedAliasValue in @($step.playlistAliases)) {
                $requestedAlias = [string]$requestedAliasValue
                $aliasKey = $requestedAlias.ToLowerInvariant()
                if (-not $aliasMap.ContainsKey($aliasKey)) {
                    throw "Flow '$($flow.id)' references unknown playlistAlias '$requestedAlias'."
                }
                $alias = $aliasMap[$aliasKey]
                $resolvedList += $alias
                $usedAliases[$alias.alias] = $alias
            }
            $step | Add-Member -NotePropertyName playlists -NotePropertyValue @($resolvedList | ForEach-Object { $_.name }) -Force
            $step | Add-Member -NotePropertyName playlistUris -NotePropertyValue @($resolvedList | ForEach-Object { $_.uri }) -Force
            $step | Add-Member -NotePropertyName playlistCacheKeys -NotePropertyValue @($resolvedList | ForEach-Object { $_.cacheKey }) -Force
        }

        foreach ($namedAlias in @(
            @{ Field = 'sourcePlaylistAlias'; Prefix = 'source' },
            @{ Field = 'targetPlaylistAlias'; Prefix = 'target' }
        )) {
            if (-not (Test-StudifyJsonProperty -Object $step -Name $namedAlias.Field)) {
                continue
            }
            $requestedAlias = [string]$step.($namedAlias.Field)
            $aliasKey = $requestedAlias.ToLowerInvariant()
            if (-not $aliasMap.ContainsKey($aliasKey)) {
                throw "Flow '$($flow.id)' references unknown $($namedAlias.Field) '$requestedAlias'."
            }
            $alias = $aliasMap[$aliasKey]
            Add-StudifyResolvedNamedAliasFields -Step $step -Prefix $namedAlias.Prefix -Alias $alias
            $usedAliases[$alias.alias] = $alias
        }
    }

    $flow | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $OutputPath -Encoding UTF8
    return [pscustomobject]@{
        flowPath = $OutputPath
        aliases = $usedAliases
    }
}
