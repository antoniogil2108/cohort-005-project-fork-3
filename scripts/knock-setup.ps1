# Knock setup wizard: walks a human through getting the Development keys for
# Cadence Notifications and saves them to the repo's .env file.
#
# Native PowerShell port of the bash wizard, so it runs on Windows without WSL
# or Git Bash. Works in PowerShell 7 and Windows PowerShell 5.1.
#
# Run from anywhere:
#   npm run knock-setup
# or
#   pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/knock-setup.ps1
#
# Re-runnable: values already in .env are offered as defaults (Enter keeps them).
# Kept ASCII-only so Windows PowerShell 5.1 reads it correctly without a BOM.

$ErrorActionPreference = 'Stop'

$EnvFile = if ($env:ENV_FILE) { $env:ENV_FILE } else { Join-Path (Split-Path $PSScriptRoot -Parent) '.env' }
$TotalStages = 5
$script:StageIndex = 0
$script:WrittenEnv = New-Object System.Collections.Generic.List[string]
$script:Skipped = New-Object System.Collections.Generic.List[string]
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# --- wizard helpers ---------------------------------------------------------

function Show-Banner([string]$Title) {
  Clear-Host
  Write-Host ''
  Write-Host "  $Title" -ForegroundColor Cyan
  Write-Host "  $TotalStages stages" -ForegroundColor DarkGray
  Write-Host ''
  Write-Host '  You drive the browser; this wizard tells you exactly what to do and' -ForegroundColor DarkGray
  Write-Host '  captures the values you copy back. Stop any time with Ctrl-C and re-run' -ForegroundColor DarkGray
  Write-Host '  later, since it remembers values already saved.' -ForegroundColor DarkGray
  Write-Host "  Values are saved to: $EnvFile" -ForegroundColor DarkGray
  Write-Host ''
  Wait-Enter 'Ready to start? Press Enter'
}

function Start-Stage([string]$Name) {
  Clear-Host
  $script:StageIndex++
  Write-Host ''
  Write-Host "> Stage $($script:StageIndex)/$TotalStages - $Name" -ForegroundColor Cyan
}

function Say([string]$Text)  { Write-Host "  $Text" }
function Step([string]$Text) { Write-Host '  * ' -ForegroundColor Cyan -NoNewline; Write-Host $Text }
function Note([string]$Text) { Write-Host "  $Text" -ForegroundColor DarkGray }
function Warn([string]$Text) { Write-Host "  ! $Text" -ForegroundColor Yellow }

function Open-Url([string]$Url) {
  Write-Host "  -> opening $Url" -ForegroundColor Green
  try { Start-Process $Url } catch { Warn "couldn't open a browser, so visit it manually: $Url" }
}

function Wait-Enter([string]$Message = 'Press Enter to continue') {
  [void](Read-Host "  $Message")
}

# Current value of KEY in the .env file, with surrounding quotes removed.
function Get-ExistingValue([string]$Key) {
  if (-not (Test-Path -LiteralPath $EnvFile)) { return '' }
  $line = Get-Content -LiteralPath $EnvFile -Encoding UTF8 |
    Where-Object { $_ -like "$Key=*" } | Select-Object -Last 1
  if (-not $line) { return '' }
  $value = $line.Substring($Key.Length + 1)
  if ($value.Length -ge 2 -and $value.StartsWith("'") -and $value.EndsWith("'")) {
    $value = $value.Substring(1, $value.Length - 2).Replace("'\''", "'")
  } elseif ($value.Length -ge 2 -and $value.StartsWith('"') -and $value.EndsWith('"')) {
    $value = $value.Substring(1, $value.Length - 2)
  }
  return $value
}

# Visible prompt; Enter keeps the existing .env value if there is one.
function Read-Value([string]$Key, [string]$Prompt) {
  $current = Get-ExistingValue $Key
  $suffix = if ($current) { ' [Enter keeps current]' } else { '' }
  $answer = Read-Host "  $Prompt$suffix"
  if (-not $answer -and $current) { return $current }
  return $answer.Trim()
}

# Hidden prompt (paste with Ctrl+V or right-click); Enter keeps the existing value.
function Read-Secret([string]$Key, [string]$Prompt) {
  $current = Get-ExistingValue $Key
  $suffix = if ($current) { ' [Enter keeps current]' } else { '' }
  $secure = Read-Host "  $Prompt$suffix" -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  if (-not $plain -and $current) { return $current }
  return $plain.Trim()
}

# Upserts KEY='VALUE' into the .env file (same format the bash wizard wrote).
function Write-EnvValue([string]$Key, [string]$Value) {
  $lines = @()
  if (Test-Path -LiteralPath $EnvFile) {
    $lines = @(Get-Content -LiteralPath $EnvFile -Encoding UTF8 | Where-Object { $_ -notlike "$Key=*" })
  }
  $escaped = $Value.Replace("'", "'\''")
  $lines += "$Key='$escaped'"
  [IO.File]::WriteAllLines($EnvFile, [string[]]$lines, $Utf8NoBom)
  $script:WrittenEnv.Add($Key)
  Write-Host "  + wrote $Key -> $EnvFile" -ForegroundColor Green
}

function Show-Finish {
  Clear-Host
  Write-Host ''
  Write-Host '  Setup complete' -ForegroundColor Green
  if ($script:WrittenEnv.Count) {
    Note "wrote $($script:WrittenEnv.Count) value(s) to ${EnvFile}: $($script:WrittenEnv -join ' ')"
  }
  if ($script:Skipped.Count) {
    Write-Host ''
    Warn 'still to do by hand:'
    foreach ($s in $script:Skipped) { Note "  - $s" }
  }
  Write-Host ''
}

# --- stages -----------------------------------------------------------------

Show-Banner 'Knock setup: development keys for Cadence Notifications'

Start-Stage 'Sign up for Knock'
Say 'Create a Knock account on the free Developer plan (10K messages/month, no card).'
Open-Url 'https://dashboard.knock.app'
Step 'Choose Sign up and create the account and its organization.'
Step "If you're asked for a plan, pick Developer (free)."
Warn "Don't connect an email provider. The built-in 'Knock (testing only)' channel covers dev."
Warn "Don't set up Firebase / FCM. That waits on the channel decision."
Wait-Enter "Press Enter once you're in the Knock dashboard"

Start-Stage 'Switch to the Development environment'
Say 'Each Knock environment has its own keys. Cadence dev uses Development.'
Step 'Look for the environment switcher in the dashboard, top left.'
Step 'If Development is there, select it.'
Step 'If only one environment exists, open account settings -> Version control -> Environments,'
Step "  then click 'Enable environments' and confirm. Development will be created."
Note "Turning environments on can't be undone. That's fine: it's the normal setup."
$dashboardUrl = Read-Value 'KNOCK_DASHBOARD_URL' 'Paste the dashboard URL as it appears in the address bar now:'
Write-EnvValue 'KNOCK_DASHBOARD_URL' $dashboardUrl
Wait-Enter 'Press Enter once Development is selected'

Start-Stage 'Copy the API keys'
Say 'In Development, open Platform -> API keys in the left sidebar.'
Step 'Copy the public key (starts with pk_).'
$publicKey = Read-Value 'KNOCK_PUBLIC_API_KEY' 'Paste the public key:'
if (-not $publicKey.StartsWith('pk_')) { Warn "That doesn't start with pk_, so check you copied the public key." }
Step 'Reveal and copy the secret key (starts with sk_).'
$secretKey = Read-Secret 'KNOCK_SECRET_API_KEY' 'Paste the secret key (hidden):'
if (-not $secretKey.StartsWith('sk_')) { Warn "That doesn't start with sk_, so check you copied the secret key." }
Write-EnvValue 'KNOCK_PUBLIC_API_KEY' $publicKey
Write-EnvValue 'KNOCK_SECRET_API_KEY' $secretKey
Wait-Enter

Start-Stage 'Generate the RS256 signing key'
Say 'This key signs user tokens on the server, so each user only sees their own feed.'
Step "On the same Platform -> API keys page, go to 'Application Signing Keys' and generate a key."
Warn 'Knock shows the private key ONCE. Copy it before you close the dialog.'
Step "Copy the single-line Base-64 encoded PEM version, not the multi-line one under 'Advanced'."
Step 'Turn on Enhanced security mode for Development: Cadence requires signed user tokens on every feed call.'
$signingKey = Read-Secret 'KNOCK_SIGNING_KEY' 'Paste the Base-64 signing key (hidden):'
Write-EnvValue 'KNOCK_SIGNING_KEY' $signingKey
Wait-Enter

Start-Stage 'Find the in-app feed channel ID'
Say 'Knock creates a default in-app feed channel. The headless feed API needs its ID.'
Step "In account settings, open 'Channels and sources' (it may be called Integrations -> Channels)."
Step 'Open the in-app feed channel and copy its channel ID (a UUID).'
Note "If you can't find it, press Enter to skip. A later ticket can pick it up."
$feedChannelId = Read-Value 'KNOCK_FEED_CHANNEL_ID' 'Paste the feed channel ID (or leave blank):'
if ($feedChannelId) {
  Write-EnvValue 'KNOCK_FEED_CHANNEL_ID' $feedChannelId
} else {
  $script:Skipped.Add('KNOCK_FEED_CHANNEL_ID: find the in-app channel ID in the Knock dashboard')
}

Show-Finish
Say "Next: tell Claude it's done, and it'll record the variable names on the ticket."
