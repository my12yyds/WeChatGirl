$ErrorActionPreference='Stop'
$OutputEncoding=[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false)
try {
  Add-Type -Path (Join-Path $PSScriptRoot 'foreground-sender.cs') -ReferencedAssemblies UIAutomationClient,UIAutomationTypes,System.Windows.Forms,System.Core,WindowsBase
  [Console]::WriteLine('{"ready":true}')
  while($null -ne ($line=[Console]::ReadLine())) {
    try {
      $body=$line | ConvertFrom-Json
      [WhaleForeground]::Attempted=$false
      if($body.backgroundHelper) {
        $state=[WhaleForeground]::BackgroundHelper($body.executable,$body.nonce,$body.backgroundHelper,$body.question,$body.answer)
        [Console]::WriteLine((@{state=$state;attempted=[WhaleForeground]::Attempted} | ConvertTo-Json -Compress))
        continue
      }
      if($body.probe) {
        $flags=[WhaleForeground]::Inspect($body.executable)
        $controls=@{search=$flags[0];sessions=$flags[1];messages=$flags[2];input=$flags[3];submit=$flags[4]}
        [Console]::WriteLine((@{accepted=($controls.input -and $controls.submit);attempted=$false;controls=$controls} | ConvertTo-Json -Compress))
        continue
      }
      elseif($body.helperTest) { $ok=[WhaleForeground]::HelperTest($body.executable) }
      elseif($body.openVideo){ $ok=[WhaleForeground]::OpenVideo($body.executable,$body.name,[int]$body.videoSeconds,[int[]]@($body.displaySeconds),[bool]$body.onlyVideo,[int]$body.previousClicks,[string[]]@($body.videoBefore),[string[]]@($body.videoAfter)) }
      elseif($body.favorite){ $ok=[WhaleForeground]::SendFavorite($body.executable,$body.name) }
      elseif($body.attachment){ $ok=[WhaleForeground]::SendAttachment($body.executable,$body.name,$body.attachment) }
      elseif($body.quote){ $ok=[WhaleForeground]::SendQuote($body.executable,$body.name,$body.text,$body.quote) }
      else { $ok=[WhaleForeground]::Send($body.executable,$body.name,$body.text) }
      [Console]::WriteLine((@{accepted=$ok;attempted=[WhaleForeground]::Attempted} | ConvertTo-Json -Compress))
    } catch {
      $code=if($_.Exception.ToString() -match 'FOREGROUND_[A-Z_]+'){$Matches[0]}else{'FOREGROUND_UI_UNAVAILABLE'}
      [Console]::WriteLine((@{accepted=$false;attempted=[WhaleForeground]::Attempted;code=$code}|ConvertTo-Json -Compress))
    }
  }
} catch { [Console]::WriteLine('{"ready":false}');exit 1 }
