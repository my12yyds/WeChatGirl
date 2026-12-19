function Get-MatchingWeChatExecutable {
    param([string]$Root, [string]$Executable, [string]$ExpectedVersion)

    $file = if ([IO.Path]::IsPathRooted($Executable)) {
        [IO.Path]::GetFullPath($Executable)
    } else {
        [IO.Path]::GetFullPath((Join-Path $Root $Executable))
    }
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw 'Matching WeChat client missing. Follow docs/WECHAT_HOOK.md to download and extract it.'
    }
    $actualVersion = (Get-Item -LiteralPath $file).VersionInfo.FileVersion
    if ($actualVersion -ne $ExpectedVersion) {
        throw "Client version mismatch; detected $actualVersion, expected $ExpectedVersion."
    }
    return $file
}

function Assert-RunningWeChatVersion {
    param([string]$Executable, [string]$ExpectedVersion)

    $sessionId = (Get-Process -Id $PID).SessionId
    $runningClients = @(Get-Process Weixin,WeChat -ErrorAction SilentlyContinue |
        Where-Object { $_.SessionId -eq $sessionId -and $_.Path })
    if ($runningClients.Path -contains $Executable) { return }

    $versions = @($runningClients | ForEach-Object { $_.FileVersion } |
        Where-Object { $_ -match '^\d+(?:\.\d+){3}$' -and $_ -ne $ExpectedVersion } |
        Sort-Object -Unique)
    if ($versions.Count) {
        throw "WECHAT_RUNNING_VERSION_MISMATCH: detected $($versions -join ', '), expected $ExpectedVersion."
    }
}
