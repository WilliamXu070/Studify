function Save-CdpScreenshot {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$FilePath
    )

    $params = @{format = 'png'; fromSurface = $true} | ConvertTo-Json -Depth 5 -Compress
    $result = Invoke-Cdp -Session $Session -Method 'Page.captureScreenshot' -ParamsJson $params -TimeoutMs 15000
    if ($result -and $result.data) {
        [System.IO.File]::WriteAllBytes($FilePath, [Convert]::FromBase64String($result.data))
    }
}

function Save-CdpElementScreenshot {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$Selector,
        [Parameter(Mandatory = $true)] [string]$FilePath,
        [int]$Padding = 2,
        [int]$Scale = 1
    )

    $selectorJson = $Selector | ConvertTo-Json -Depth 20 -Compress
    $rect = Invoke-CdpEvaluate -Session $Session -Expression @"
(() => {
  const selector = $selectorJson;
  const node = document.querySelector(selector);
  if (!node || !node.getBoundingClientRect || !node.isConnected) {
    return null;
  }

  const rect = node.getBoundingClientRect();
  if (!rect || rect.width < 2 || rect.height < 2) {
    return null;
  }

  const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1280;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 720;
  const pad = Number($Padding);
  const left = Math.max(0, Math.floor(rect.left) - pad);
  const top = Math.max(0, Math.floor(rect.top) - pad);
  const width = Math.max(2, Math.ceil(rect.width) + (pad * 2));
  const height = Math.max(2, Math.ceil(rect.height) + (pad * 2));
  return {
    left: left,
    top: top,
    width: Math.min(width, Math.max(2, Math.floor(viewportWidth - left))),
    height: Math.min(height, Math.max(2, Math.floor(viewportHeight - top)))
  };
})();
"@

    if (-not $rect -or ($null -eq $rect.left) -or ($null -eq $rect.top) -or ($null -eq $rect.width) -or ($null -eq $rect.height) -or $rect.width -le 0 -or $rect.height -le 0) {
        return $null
    }

    $left = [Math]::Max(0, [Math]::Floor([double]$rect.left))
    $top = [Math]::Max(0, [Math]::Floor([double]$rect.top))
    $width = [Math]::Max(2, [Math]::Ceiling([double]$rect.width))
    $height = [Math]::Max(2, [Math]::Ceiling([double]$rect.height))

    $params = @{
        format       = 'png'
        fromSurface  = $true
        clip         = @{
            x      = $left
            y      = $top
            width  = $width
            height = $height
            scale  = [Math]::Max(1, [int]$Scale)
        }
        captureBeyondViewport = $true
    } | ConvertTo-Json -Depth 20 -Compress
    $result = Invoke-Cdp -Session $Session -Method 'Page.captureScreenshot' -ParamsJson $params -TimeoutMs 15000
    if ($result -and $result.data) {
        [System.IO.File]::WriteAllBytes($FilePath, [Convert]::FromBase64String($result.data))
        return @{
            file     = $FilePath
            data     = [string]$result.data
            x        = $left
            y        = $top
            width    = $width
            height   = $height
            selector = $Selector
        }
    }

    return $null
}

function Convert-Base64ToBitmap {
    param(
        [Parameter(Mandatory = $true)] [string]$Base64
    )

    Add-Type -AssemblyName System.Drawing -ErrorAction Stop | Out-Null
    $bytes = [Convert]::FromBase64String($Base64)
    $stream = New-Object IO.MemoryStream
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Seek(0, 'Begin') | Out-Null
    $bitmap = New-Object System.Drawing.Bitmap $stream
    return @{ Bitmap = $bitmap; Stream = $stream }
}

function Read-Base64FromImageFile {
    param(
        [Parameter(Mandatory = $true)] [string]$FilePath
    )

    return [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($FilePath))
}

function Resolve-VisualIconReferencePath {
    param(
        [Parameter(Mandatory = $true)] $FlowState,
        [Parameter(Mandatory = $true)] [string]$Reference
    )

    $candidate = if ($FlowState.ContainsKey($Reference) -and $FlowState[$Reference]) {
        [string]$FlowState[$Reference]
    }
    else {
        $Reference
    }

    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        throw "Visual icon reference file not found: $candidate"
    }

    return $candidate
}

function Measure-ImageDistance {
    param(
        [Parameter(Mandatory = $true)] [string]$Base64A,
        [Parameter(Mandatory = $true)] [string]$Base64B
    )

    $first = Convert-Base64ToBitmap -Base64 $Base64A
    $second = Convert-Base64ToBitmap -Base64 $Base64B
    try {
        $bitmapA = $first.Bitmap
        $bitmapB = $second.Bitmap
        $width = [Math]::Min($bitmapA.Width, $bitmapB.Width)
        $height = [Math]::Min($bitmapA.Height, $bitmapB.Height)
        if ($width -le 0 -or $height -le 0) {
            return $null
        }

        $sum = 0.0
        for ($y = 0; $y -lt $height; $y += 1) {
            for ($x = 0; $x -lt $width; $x += 1) {
                $colorA = $bitmapA.GetPixel($x, $y)
                $colorB = $bitmapB.GetPixel($x, $y)
                $dr = $colorA.R - $colorB.R
                $dg = $colorA.G - $colorB.G
                $db = $colorA.B - $colorB.B
                $sum += ($dr * $dr) + ($dg * $dg) + ($db * $db)
            }
        }

        $pixels = $width * $height * 3
        if ($pixels -le 0) {
            return $null
        }

        # RMS of normalized RGB distance (0 = identical, 1 = maximal channel mismatch).
        $rms = [Math]::Sqrt($sum / ($pixels * 65025))
        return [Math]::Round([double]$rms, 6)
    }
    finally {
        $first.Bitmap.Dispose()
        $first.Stream.Dispose()
        $second.Bitmap.Dispose()
        $second.Stream.Dispose()
    }
}

function Save-CdpSnapshot {
    param(
        [Parameter(Mandatory = $true)] $Session,
        [Parameter(Mandatory = $true)] [string]$FilePath
    )

    $expression = @'
(() => {
  const bodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
  const playButtons = Array.from(document.querySelectorAll('button, [role="button"]'));
  const candidates = Array.from(document.querySelectorAll('[aria-label*="Play"], [data-testid*="play"], [data-testid*="playlist"]'));
  const active = document.activeElement ? {
    tag: document.activeElement.tagName,
    label: document.activeElement.getAttribute('aria-label'),
    testid: document.activeElement.getAttribute('data-testid')
  } : null;
  return {
    capturedAt: new Date().toISOString(),
    href: location.href,
    title: document.title,
    readyState: document.readyState,
    playerButtons: playButtons.length,
    playlistCandidates: candidates.length,
    activeElement: active,
    bodyTextPreview: String(bodyText).replace(/\s+/g, ' ').trim().slice(0, 2000)
  };
})();
'@

    $snapshot = Invoke-CdpEvaluate -Session $Session -Expression $expression
    $snapshot | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $FilePath -Encoding UTF8
}

function Get-RunMetadataFromArtifacts {
    param([Parameter(Mandatory = $true)] [string]$ArtifactsDir)

    $metadataPath = Join-Path $ArtifactsDir 'run-metadata.json'
    if (-not (Test-Path -LiteralPath $metadataPath -PathType Leaf)) {
        return $null
    }

    try {
        return Get-Content -LiteralPath $metadataPath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        return $null
    }
}

function Get-SessionMetadataFromArtifacts {
    param([Parameter(Mandatory = $true)] [string]$ArtifactsDir)

    $sessionPath = Join-Path $ArtifactsDir 'session.json'
    if (-not (Test-Path -LiteralPath $sessionPath -PathType Leaf)) {
        return $null
    }

    try {
        return Get-Content -LiteralPath $sessionPath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        return $null
    }
}
