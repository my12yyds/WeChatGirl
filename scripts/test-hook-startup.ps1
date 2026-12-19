param([Parameter(Mandatory)][string]$HelperFile)
$ErrorActionPreference='Stop'
. $HelperFile
$script:fixtureExecutable=Join-Path $env:TEMP 'wechat-launch-fixture/Weixin.exe'
$script:fixtureVersion='4.2.0.12'
$script:fixtureCore='4.2.0.12'
$script:fixtureRunning=$true
$script:fixtureLaunches=0
function Get-Item { param($LiteralPath) [pscustomobject]@{VersionInfo=[pscustomobject]@{FileVersion=$script:fixtureVersion}} }
function Get-CimInstance {
    param($ClassName,$Filter)
    if($script:fixtureRunning){
        [pscustomobject]@{ExecutablePath=$script:fixtureExecutable;ProcessId=101;CommandLine='fixture-launcher'}
        [pscustomobject]@{ExecutablePath=$script:fixtureExecutable;ProcessId=102;CommandLine='fixture-core'}
        [pscustomobject]@{ExecutablePath=$script:fixtureExecutable;ProcessId=103;CommandLine='--type=renderer'}
    }
}
function Get-Process {
    [CmdletBinding()]param([int]$Id)
    $modules=if($Id -eq 102){@([pscustomobject]@{FileName=(Join-Path (Split-Path -Parent $script:fixtureExecutable) ($script:fixtureCore+'/Weixin.dll'))})}else{@()}
    [pscustomobject]@{Id=$Id;HasExited=$false;Path=$script:fixtureExecutable;Modules=$modules}
}
function Get-NetTCPConnection { param($LocalPort,$State,$ErrorAction) @() }
function Test-HookClientUpdate { param($Executable) }
function Start-Process {
    [CmdletBinding()]param($FilePath,$WorkingDirectory,$WindowStyle,[switch]$PassThru)
    if($FilePath -ne $script:fixtureExecutable -or $WindowStyle -ne 'Normal'){throw 'Unexpected startup request'}
    $script:fixtureLaunches++;$script:fixtureRunning=$true
    [pscustomobject]@{Id=101}
}
Open-HookClient $script:fixtureExecutable 'http://127.0.0.1:30001' -TimeoutSeconds 0 -ExpectedVersion '4.2.0.12'
if($script:fixtureLaunches -ne 0){throw 'Already running client was relaunched'}
$script:fixtureRunning=$false
Open-HookClient $script:fixtureExecutable 'http://127.0.0.1:30001' -TimeoutSeconds 0 -ExpectedVersion '4.2.0.12'
if($script:fixtureLaunches -ne 1){throw 'Cold launch was not requested exactly once'}
$script:fixtureVersion='4.1.15.13';$script:fixtureCore='4.1.15.13'
Open-HookClient $script:fixtureExecutable 'http://127.0.0.1:30001' -TimeoutSeconds 0
$script:fixtureVersion='4.2.0.12';$script:fixtureCore='4.1.15.13'
$caught=$false
try{Open-HookClient $script:fixtureExecutable 'http://127.0.0.1:30001' -TimeoutSeconds 0 -ExpectedVersion '4.2.0.12'}catch{if($_.Exception.Message -match 'WECHAT_STARTUP_TIMEOUT'){$caught=$true}else{throw}}
if(!$caught){throw 'An old core was accepted for 4.2'}
$caught=$false
try{Open-HookClient $script:fixtureExecutable 'http://127.0.0.1:30001' -TimeoutSeconds 0 -ExpectedVersion '4.1.15.13'}catch{if($_.Exception.Message -eq 'HOOK_VERSION_MISMATCH'){$caught=$true}else{throw}}
if(!$caught){throw 'Configured version mismatch was accepted'}
Write-Output 'STARTUP_FIXTURES_PASSED: cold launch, running core handoff, legacy version and mismatch boundaries'
