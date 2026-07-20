function Wait-SpotXLabWindow {
    param(
        [Parameter(Mandatory = $true)]
        [string]$WorkspacePath,
        [int]$MaxWaitSeconds = 45
    )

    try {
        $resolvedWorkspace = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $WorkspacePath).Path).TrimEnd('\')
    }
    catch {
        return $null
    }

    $deadline = (Get-Date).AddSeconds($MaxWaitSeconds)
    do {
        $candidate = Get-CimInstance Win32_Process -Filter "Name = 'Spotify.exe'" | Where-Object {
            $_.ExecutablePath -and $_.ExecutablePath.StartsWith($resolvedWorkspace, [System.StringComparison]::OrdinalIgnoreCase)
        } | Select-Object -First 1

        if ($candidate) {
            $process = Get-Process -Id $candidate.ProcessId -ErrorAction SilentlyContinue
            if ($process -and $process.MainWindowHandle -ne 0) {
                return $process
            }
        }

        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)

    return $null
}
