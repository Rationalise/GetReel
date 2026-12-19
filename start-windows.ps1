$ErrorActionPreference = 'Stop'

$wingetPackages = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
$ytDlp = Get-Command yt-dlp -ErrorAction SilentlyContinue
if ($ytDlp) {
  $env:YTDLP_PATH = $ytDlp.Source
} else {
  $package = Get-ChildItem $wingetPackages -Directory -Filter 'yt-dlp.yt-dlp_*' -ErrorAction SilentlyContinue | Select-Object -First 1
  $executable = if ($package) { Get-ChildItem $package.FullName -File -Filter 'yt-dlp.exe' -Recurse | Select-Object -First 1 }
  if (-not $executable) { throw 'yt-dlp was not found. Install it and retry.' }
  $env:YTDLP_PATH = $executable.FullName
}

# WinGet's command aliases are not always on PATH in an already-open terminal.
# Make the installed JavaScript runtime and ffmpeg available to yt-dlp as well.
$runtimeDirs = @()
foreach ($pattern in @('DenoLand.Deno_*', 'yt-dlp.FFmpeg_*')) {
  $runtimePackages = Get-ChildItem $wingetPackages -Directory -Filter $pattern -ErrorAction SilentlyContinue
  foreach ($runtimePackage in $runtimePackages) {
    $runtimeExecutables = Get-ChildItem $runtimePackage.FullName -File -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -in @('deno.exe', 'ffmpeg.exe', 'ffprobe.exe') }
    foreach ($runtimeExecutable in $runtimeExecutables) {
      if ($runtimeDirs -notcontains $runtimeExecutable.DirectoryName) { $runtimeDirs += $runtimeExecutable.DirectoryName }
    }
  }
}
if ($runtimeDirs.Count -gt 0) { $env:PATH = (@($runtimeDirs) + $env:PATH) -join ';' }

# Build a temporary PEM bundle from Windows' trusted roots so yt-dlp's bundled
# Python and curl_cffi can validate HTTPS connections using this machine's trust store.
$bundlePath = Join-Path $env:TEMP 'reelgrab-windows-roots.pem'
$certificates = @(Get-ChildItem Cert:\LocalMachine\Root, Cert:\CurrentUser\Root)
$pemLines = foreach ($certificate in $certificates) {
  '-----BEGIN CERTIFICATE-----'
  $base64 = [Convert]::ToBase64String($certificate.RawData)
  for ($offset = 0; $offset -lt $base64.Length; $offset += 64) {
    $length = [Math]::Min(64, $base64.Length - $offset)
    $base64.Substring($offset, $length)
  }
  '-----END CERTIFICATE-----'
}
[IO.File]::WriteAllLines($bundlePath, $pemLines, [Text.Encoding]::ASCII)
$env:CURL_CA_BUNDLE = $bundlePath
$env:SSL_CERT_FILE = $bundlePath

Set-Location $PSScriptRoot
npm start
