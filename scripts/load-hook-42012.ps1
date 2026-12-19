param([Parameter(Mandatory)][string]$Executable,[Parameter(Mandatory)][string]$BaseUrl,[switch]$PrepareOnly,[switch]$VoiceCandidate)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$Executable = [IO.Path]::GetFullPath($Executable)
$uri = [Uri]$BaseUrl
if ($uri.Scheme -ne 'http' -or $uri.Host -ne '127.0.0.1' -or $uri.Port -lt 1024 -or $uri.Port -gt 65535 -or $uri.UserInfo -or $uri.AbsolutePath -ne '/' -or $uri.Query -or $uri.Fragment) { throw 'Hook API must be an HTTP loopback base URL.' }
if ((Get-Item -LiteralPath $Executable).VersionInfo.FileVersion -ne '4.2.0.12') { throw 'Client version mismatch; current sender not loaded.' }
$signature = Get-AuthenticodeSignature -LiteralPath $Executable
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Tencent') { throw 'WeChat executable signature check failed.' }
if($VoiceCandidate){throw 'Development voice candidates are not selected by the production launcher.'}
$useVoiceBuild=$false
$native=Join-Path $root 'state\hook\native-4.2.0.12'
& node (Join-Path $PSScriptRoot 'hook-build-policy.mjs') $native '4.2.0.12'
if($LASTEXITCODE -ne 0){throw 'HOOK_RESOURCE_INVALID: Verified 4.2 Hook resources are required.'}
$core=Join-Path (Split-Path -Parent $Executable) '4.2.0.12\Weixin.dll'
$coreSignature=Get-AuthenticodeSignature -LiteralPath $core
if((Get-Item -LiteralPath $core).VersionInfo.FileVersion -ne '4.2.0.12' -or $coreSignature.Status -ne 'Valid' -or $coreSignature.SignerCertificate.Subject -notmatch 'Tencent'){throw 'WeChat core version/signature mismatch.'}
$build = Get-Content -LiteralPath (Join-Path $native 'build.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$dll = Join-Path $native 'wechatagent-text-4.2.0.12.dll'
$loader = Join-Path $native 'wechatagent-text-loader.exe'
if ($build.targetVersion -ne '4.2.0.12' -or $build.profile -ne '4.2.0.12-stickers-v2' -or
    (Get-FileHash -LiteralPath $dll -Algorithm SHA256).Hash.ToLowerInvariant() -ne $build.sha256 -or
    (Get-FileHash -LiteralPath $loader -Algorithm SHA256).Hash.ToLowerInvariant() -ne $build.loaderSha256) { throw 'Native text component hash/profile mismatch.' }
if ($useVoiceBuild -and ($build.nativeVoiceSend -ne $true -or $build.nativeVoiceProtocol -ne 'silk-receipt-v1')) { throw 'Voice candidate manifest mismatch.' }
$tokenFile = Join-Path $root 'state\hook\native-token.txt'
$token = (Get-Content -LiteralPath $tokenFile -Raw -Encoding UTF8).Trim()
if ($token -notmatch '^[a-f0-9]{64}$') { throw 'HOOK_TOKEN_MISSING' }
[IO.File]::WriteAllText((Join-Path $native 'wechatagent-hook.token'),$token,[Text.UTF8Encoding]::new($false))
$imageRoot = Join-Path $root 'state\hook\outgoing-images'
New-Item -ItemType Directory -Path $imageRoot -Force | Out-Null
$stickerRoot=Join-Path $root 'state\stickers\outgoing'
New-Item -ItemType Directory -Path $stickerRoot -Force | Out-Null
@{baseUrl=$BaseUrl.TrimEnd('/');expectedVersion='4.2.0.12';imageRoot=[IO.Path]::GetFullPath($imageRoot);stickerRoot=[IO.Path]::GetFullPath($stickerRoot);voiceTestOnly=[bool]$VoiceCandidate} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $native 'wechatagent-hook.json') -Encoding UTF8
if ($PrepareOnly) {
    Write-Output ('Prepared 4.2.0.12 Hook build: '+(Split-Path -Leaf $native))
    return
}
. (Join-Path $PSScriptRoot 'hook-client-health.ps1')
$processes = @(Get-HookCoreProcess $Executable $core)
if ($processes.Count -ne 1) { throw 'Open exactly one matching WeChat main process before loading its native text sender.' }
$targetPid = [int]$processes[0].Id
$listener = @(Get-NetTCPConnection -LocalPort $uri.Port -State Listen -ErrorAction SilentlyContinue)
if ($listener.Count -and @($listener | Where-Object OwningProcess -ne $targetPid).Count) { throw 'HOOK_PORT_OWNER_MISMATCH' }
# Explicit load only: no client-file replacement, window controls, restarts or
# credential extraction. The DLL independently checks the loaded core's profile.
if(-not $listener.Count){
    & $loader $targetPid
    if ($LASTEXITCODE -ne 0) { throw 'Native text loader failed; no automatic reload attempted.' }
}
. (Join-Path $PSScriptRoot 'hook-client-health.ps1')
Wait-HookClient $Executable $BaseUrl '4.2.0.12' $tokenFile
$health = Invoke-RestMethod -Uri ($BaseUrl.TrimEnd('/')+'/WeChatAgent/health') -Headers @{Authorization='Bearer '+$token} -TimeoutSec 2
if($health.profile -ne $build.profile -or $health.nativeImageSend -ne $true -or $health.nativeMentionSend -ne $true -or $health.nativeStickerSend -ne $true -or
    ($build.nativeVoiceSend -eq $true -and ($health.nativeVoiceProtocol -ne $build.nativeVoiceProtocol -or
        $health.nativeVoiceTestOnly -ne [bool]$VoiceCandidate))){
    throw 'HOOK_RESTART_REQUIRED: Exit WeChat from the notification area and reopen it to load the selected Hook build.'
}
if($build.nativeVoiceSend -eq $true -and $health.nativeVoiceSend -ne $true){
    throw 'HOOK_VOICE_NOT_READY: The loaded Hook did not enable voice. Check the 4.2.0.12 core fingerprint and the native backend events.'
}
Write-Output 'Current-version native message APIs ready; finish login and run hook:check.'
