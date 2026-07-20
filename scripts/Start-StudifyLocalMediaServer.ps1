param(
    [string]$RootPath = $env:STUDIFY_LOCAL_MEDIA_ROOT,
    [int]$Port = 43879,
    [string]$CacheRootPath = '',
    [string]$RepoRootPath = ''
)

$ErrorActionPreference = 'Stop'

if (-not $RootPath) {
    $RootPath = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Spotify'
}

function Write-HttpResponse {
    param(
        [System.Net.Sockets.NetworkStream]$Stream,
        [int]$StatusCode,
        [string]$StatusText,
        [hashtable]$Headers,
        [byte[]]$Body = @()
    )

    $lines = @("HTTP/1.1 $StatusCode $StatusText")
    foreach ($key in $Headers.Keys) {
        $lines += "$key`: $($Headers[$key])"
    }
    $lines += "Connection: close"
    $lines += ""
    $lines += ""
    $headerBytes = [Text.Encoding]::ASCII.GetBytes(($lines -join "`r`n"))
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($Body -and $Body.Length -gt 0) {
        $Stream.Write($Body, 0, $Body.Length)
    }
}

function Get-MediaContentType {
    param([string]$Path)

    switch ([IO.Path]::GetExtension($Path).ToLowerInvariant()) {
        '.mp3' { return 'audio/mpeg' }
        '.m4a' { return 'audio/mp4' }
        '.aac' { return 'audio/aac' }
        '.flac' { return 'audio/flac' }
        '.opus' { return 'audio/ogg' }
        '.ogg' { return 'audio/ogg' }
        '.oga' { return 'audio/ogg' }
        '.wav' { return 'audio/wav' }
        default { return 'application/octet-stream' }
    }
}

function Send-Text {
    param(
        [System.Net.Sockets.NetworkStream]$Stream,
        [int]$StatusCode,
        [string]$StatusText,
        [string]$Text
    )

    $body = [Text.Encoding]::UTF8.GetBytes($Text)
    Write-HttpResponse -Stream $Stream -StatusCode $StatusCode -StatusText $StatusText -Headers @{
        'Content-Type' = 'text/plain; charset=utf-8'
        'Content-Length' = $body.Length
        'Access-Control-Allow-Origin' = '*'
    } -Body $body
}

function Send-File {
    param(
        [System.Net.Sockets.NetworkStream]$Stream,
        [string]$Path,
        [hashtable]$RequestHeaders
    )

    $file = Get-Item -LiteralPath $Path
    $length = [int64]$file.Length
    $start = [int64]0
    $end = $length - 1
    $partial = $false

    $range = $RequestHeaders['range']
    if ($range -and $range -match '^bytes=(\d*)-(\d*)$') {
        $partial = $true
        if ($Matches[1]) { $start = [int64]$Matches[1] }
        if ($Matches[2]) { $end = [int64]$Matches[2] }
        if (-not $Matches[1] -and $Matches[2]) {
            $suffixLength = [int64]$Matches[2]
            $start = [Math]::Max(0, $length - $suffixLength)
            $end = $length - 1
        }
        $start = [Math]::Max(0, [Math]::Min($start, $length - 1))
        $end = [Math]::Max($start, [Math]::Min($end, $length - 1))
    }

    $contentLength = $end - $start + 1
    $headers = @{
        'Content-Type' = Get-MediaContentType -Path $Path
        'Content-Length' = $contentLength
        'Accept-Ranges' = 'bytes'
        'Access-Control-Allow-Origin' = '*'
        'Cache-Control' = 'no-store'
    }
    if ($partial) {
        $headers['Content-Range'] = "bytes $start-$end/$length"
    }

    $statusCode = if ($partial) { 206 } else { 200 }
    $statusText = if ($partial) { 'Partial Content' } else { 'OK' }
    $headerLines = @("HTTP/1.1 $statusCode $statusText")
    foreach ($key in $headers.Keys) {
        $headerLines += "$key`: $($headers[$key])"
    }
    $headerLines += 'Connection: close'
    $headerLines += ''
    $headerLines += ''
    $headerBytes = [Text.Encoding]::ASCII.GetBytes(($headerLines -join "`r`n"))
    $Stream.Write($headerBytes, 0, $headerBytes.Length)

    $buffer = New-Object byte[] 65536
    $remaining = $contentLength
    $fileStream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    try {
        $fileStream.Seek($start, [IO.SeekOrigin]::Begin) | Out-Null
        while ($remaining -gt 0) {
            $toRead = [int][Math]::Min($buffer.Length, $remaining)
            $read = $fileStream.Read($buffer, 0, $toRead)
            if ($read -le 0) { break }
            $Stream.Write($buffer, 0, $read)
            $remaining -= $read
        }
    }
    finally {
        $fileStream.Dispose()
    }
}

function Handle-Client {
    param(
        [System.Net.Sockets.TcpClient]$Client,
        [string]$ResolvedRoot
    )

    $stream = $Client.GetStream()
    try {
        $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::ASCII, $false, 4096, $true)
        $requestLine = $reader.ReadLine()
        if (-not $requestLine) { return }
        $parts = $requestLine -split ' '
        if ($parts.Count -lt 2) {
            Send-Text -Stream $stream -StatusCode 400 -StatusText 'Bad Request' -Text 'Bad request'
            return
        }

        $method = $parts[0].ToUpperInvariant()
        $rawPath = $parts[1]
        $headers = @{}
        while ($true) {
            $line = $reader.ReadLine()
            if ($null -eq $line -or $line -eq '') { break }
            $split = $line.IndexOf(':')
            if ($split -gt 0) {
                $headers[$line.Substring(0, $split).Trim().ToLowerInvariant()] = $line.Substring($split + 1).Trim()
            }
        }

        if ($method -eq 'OPTIONS') {
            Write-HttpResponse -Stream $stream -StatusCode 204 -StatusText 'No Content' -Headers @{
                'Access-Control-Allow-Origin' = '*'
                'Access-Control-Allow-Methods' = 'GET, HEAD, OPTIONS'
                'Access-Control-Allow-Headers' = 'Range'
                'Content-Length' = 0
            }
            return
        }
        if ($method -ne 'GET' -and $method -ne 'HEAD') {
            Send-Text -Stream $stream -StatusCode 405 -StatusText 'Method Not Allowed' -Text 'Method not allowed'
            return
        }

        if ($rawPath -eq '/health') {
            Send-Text -Stream $stream -StatusCode 200 -StatusText 'OK' -Text 'ok'
            return
        }
        if (-not $rawPath.StartsWith('/media/')) {
            Send-Text -Stream $stream -StatusCode 404 -StatusText 'Not Found' -Text 'Not found'
            return
        }

        $relative = [Uri]::UnescapeDataString(($rawPath.Substring('/media/'.Length) -split '\?')[0])
        $relative = $relative -replace '/', [IO.Path]::DirectorySeparatorChar
        if ($relative -match '(^|[\\/])\.\.([\\/]|$)') {
            Send-Text -Stream $stream -StatusCode 403 -StatusText 'Forbidden' -Text 'Forbidden'
            return
        }

        $candidate = Join-Path $ResolvedRoot $relative
        if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            Send-Text -Stream $stream -StatusCode 404 -StatusText 'Not Found' -Text 'Not found'
            return
        }

        $resolvedFile = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $candidate).Path)
        if (-not $resolvedFile.StartsWith($ResolvedRoot, [StringComparison]::OrdinalIgnoreCase)) {
            Send-Text -Stream $stream -StatusCode 403 -StatusText 'Forbidden' -Text 'Forbidden'
            return
        }

        if ($method -eq 'HEAD') {
            $file = Get-Item -LiteralPath $resolvedFile
            Write-HttpResponse -Stream $stream -StatusCode 200 -StatusText 'OK' -Headers @{
                'Content-Type' = Get-MediaContentType -Path $resolvedFile
                'Content-Length' = $file.Length
                'Accept-Ranges' = 'bytes'
                'Access-Control-Allow-Origin' = '*'
            }
            return
        }

        Send-File -Stream $stream -Path $resolvedFile -RequestHeaders $headers
    }
    catch {
        try {
            Send-Text -Stream $stream -StatusCode 500 -StatusText 'Internal Server Error' -Text $_.Exception.Message
        }
        catch {}
    }
    finally {
        try { $stream.Dispose() } catch {}
        try { $Client.Close() } catch {}
    }
}

if (-not (Test-Path -LiteralPath $RootPath -PathType Container)) {
    throw "Media root not found: $RootPath"
}

if (-not $RepoRootPath) {
    $RepoRootPath = Split-Path -Parent $PSScriptRoot
}
if (-not $CacheRootPath) {
    $CacheRootPath = Join-Path $RepoRootPath 'labs\spotx-lab\workspace\default\studify-download-cache'
}
if (-not (Test-Path -LiteralPath $CacheRootPath -PathType Container)) {
    New-Item -ItemType Directory -Path $CacheRootPath -Force | Out-Null
}

$pythonServer = Join-Path $PSScriptRoot 'StudifyLocalMediaServer.py'
if (Test-Path -LiteralPath $pythonServer -PathType Leaf) {
    & python $pythonServer --root $RootPath --port $Port --cache-root $CacheRootPath --repo-root $RepoRootPath
    exit $LASTEXITCODE
}

$resolvedRoot = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $RootPath).Path).TrimEnd('\') + '\'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Parse('127.0.0.1'), $Port)
$listener.Start()
Write-Host "Studify local media server listening at http://127.0.0.1:$Port/ for $resolvedRoot"

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        Handle-Client -Client $client -ResolvedRoot $resolvedRoot
    }
}
finally {
    $listener.Stop()
}
