param(
    [string]$WorkspacePath = (Join-Path (Get-Location) 'labs\spotx-lab\workspace'),
    [int]$ProcessId
)

$ErrorActionPreference = 'Stop'

function Stop-SpotXLabProcesses {
    param(
        [string]$WorkspacePath,
        [int]$ProcessId = 0
    )

    if ($ProcessId -gt 0) {
        Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" | ForEach-Object {
            Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
        }
    }

    if (-not (Test-Path -LiteralPath $WorkspacePath -PathType Container)) {
        return
    }

    $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspacePath).Path).TrimEnd('\')
    $processes = Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" | Where-Object {
        $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
    }

    foreach ($process in @($processes)) {
        Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }

    $deadline = (Get-Date).AddSeconds(5)
    do {
        $remaining = @(Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" | Where-Object {
            $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
        })
        if ($remaining.Count -eq 0) { break }
        Start-Sleep -Milliseconds 200
    } while ((Get-Date) -lt $deadline)
}

$workspaceForMatch = if ($WorkspacePath -and (Test-Path -LiteralPath $WorkspacePath -PathType Container)) {
    $WorkspacePath
} else {
    (Get-Location).Path
}

Stop-SpotXLabProcesses -WorkspacePath $workspaceForMatch -ProcessId $ProcessId
