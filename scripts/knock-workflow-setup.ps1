# Knock workflow wizard: walks a human through creating the
# `cadence-prototype-notification` workflow in Knock's Development environment,
# checks it is live, then sends the sample Notifications for the Notification
# Feed prototype (issue #14). PROTOTYPE-ONLY: delete once the prototype is done.
#
# Run from anywhere:
#   pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/knock-workflow-setup.ps1
#
# Needs the Knock keys already in .env (scripts/knock-setup.ps1).
# Helper library below is copied verbatim from scripts/knock-setup.ps1.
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

$TotalStages = 6
$RepoRoot = Split-Path $PSScriptRoot -Parent
$WorkflowKey = 'cadence-prototype-notification'

function Confirm-Yes([string]$Question) {
  $a = Read-Host "  $Question [y/N]"
  return $a -match '^(y|yes)$'
}

$secretKey = Get-ExistingValue 'KNOCK_SECRET_API_KEY'
$feedChannelId = Get-ExistingValue 'KNOCK_FEED_CHANNEL_ID'
$dashboardUrl = Get-ExistingValue 'KNOCK_DASHBOARD_URL'
if (-not $secretKey -or -not $feedChannelId -or -not $dashboardUrl) {
  Warn "KNOCK_SECRET_API_KEY, KNOCK_FEED_CHANNEL_ID and KNOCK_DASHBOARD_URL must be in $EnvFile."
  Warn 'Run scripts/knock-setup.ps1 first.'
  exit 1
}
$KnockHeaders = @{ Authorization = "Bearer $secretKey" }

# Returns 'ok', 'missing', or an error string. Triggers the workflow for a
# throwaway recipient (never a Cadence user): Knock rejects an empty recipient
# list before it checks whether the workflow exists.
function Test-Workflow {
  $body = @{ recipients = @('wizard-probe'); data = @{ kind = 'wizard_probe'; url = '/' } } | ConvertTo-Json -Depth 5
  try {
    Invoke-RestMethod -Method Post -Uri "https://api.knock.app/v1/workflows/$WorkflowKey/trigger" `
      -Headers $KnockHeaders -ContentType 'application/json' -Body $body | Out-Null
    return 'ok'
  } catch {
    $detail = "$($_.ErrorDetails.Message)"
    if ($detail -match 'workflow_missing') { return 'missing' }
    return "$($_.Exception.Message) $detail"
  }
}

Show-Banner 'Knock workflow: cadence-prototype-notification (Development)'

Start-Stage 'Open Workflows in the Development environment'
Say 'Workflows are per environment. Create this one in Development, where the dev keys live.'
Open-Url ($dashboardUrl -replace '/overview/?$', '/workflows')
Step 'Check the environment switcher (top left) says Development.'
Step "If the link didn't land on Workflows, click Workflows in the left sidebar."
Wait-Enter "Press Enter once you're looking at the Workflows list in Development"

Start-Stage 'Create the workflow'
Step 'Click "Create workflow" (top right).'
Step 'Name:  Cadence prototype notification'
Step "Key:   $WorkflowKey"
Warn 'The key is what Cadence triggers. It must match exactly, so check the Key field after typing the name.'
Note 'Leave categories and description empty.'
Step 'Click Create. The workflow editor (a canvas with a trigger step) opens.'
Wait-Enter 'Press Enter once the empty workflow is open'

Start-Stage 'Add an In-app feed step'
Step 'Click the + under the trigger step to add a step.'
Step 'Under channel steps, pick "In-app feed".'
Step 'In the step settings, set its channel to the in-app feed channel with this ID:'
Write-Host "      $feedChannelId" -ForegroundColor Yellow
Note 'If there is only one in-app channel, it is already selected. That is the one.'
Wait-Enter 'Press Enter once the In-app feed step is on the canvas'

Start-Stage 'Write the step template'
Say 'Cadence draws each Notification from the trigger data, so the template only needs to be valid.'
Step 'On the In-app feed step, click "Edit template" (or open its Template tab).'
Step 'Markdown body (replace whatever is there):'
Write-Host '      {{ data.kind }}' -ForegroundColor Yellow
Step 'Action URL:'
Write-Host '      {{ data.url }}' -ForegroundColor Yellow
Step 'Save the template, then go back to the workflow.'
Wait-Enter 'Press Enter once the template is saved'

Start-Stage 'Commit the workflow to Development'
Say 'Knock only runs committed workflows. Saved but uncommitted, a trigger gets "workflow_missing".'
Step 'Click "Commit" (top right of the workflow editor, or on the Commits page).'
Step 'Add a message, e.g. "Add Cadence prototype notification workflow", and commit to Development.'
Wait-Enter 'Press Enter once it is committed'
while ($true) {
  Say 'Checking with Knock...'
  $result = Test-Workflow
  if ($result -eq 'ok') { Write-Host '  + Knock accepted a trigger: the workflow is live.' -ForegroundColor Green; break }
  if ($result -eq 'missing') { Warn 'Knock still says workflow_missing. Check the key matches exactly and that you committed.' }
  else { Warn "Knock answered: $result" }
  if (-not (Confirm-Yes 'Fix it and check again?')) {
    $script:Skipped.Add("Workflow $WorkflowKey not confirmed live in Development")
    Show-Finish
    exit 1
  }
}
Wait-Enter

Start-Stage 'Send the sample Notifications'
Say 'Sends the 11 sample catalogue Notifications through the workflow, to real seed users.'
Note 'Running it again sends them again, so feeds get duplicates. Fine for a prototype.'
if (Confirm-Yes 'Send them now?') {
  Push-Location $RepoRoot
  try {
    & node node_modules/tsx/dist/cli.mjs scripts/prototype-notifications-seed.ts
    if ($LASTEXITCODE -ne 0) { throw "seed script exited with $LASTEXITCODE" }
  } finally { Pop-Location }
  Say 'Waiting for Knock to run the workflows...'
  Start-Sleep -Seconds 5
  foreach ($u in @(@{ id = 1; name = 'Alex Rivera (Platform Admin)' }, @{ id = 2; name = 'Sarah Chen (Instructor)' },
                   @{ id = 5; name = 'Emma Wilson (Student)' }, @{ id = 10; name = 'Bossy McBossface (Team Admin)' })) {
    $feed = Invoke-RestMethod -Uri "https://api.knock.app/v1/users/$($u.id)/feeds/$feedChannelId" -Headers $KnockHeaders
    Write-Host ("  {0,-32} {1} in feed, {2} unread" -f $u.name, $feed.meta.total_count, $feed.meta.unread_count)
  }
} else {
  $script:Skipped.Add('Send the samples: npx tsx scripts/prototype-notifications-seed.ts')
}

Show-Finish
Say 'Next: npm run dev, switch users in the DevUI, and flip variants with the bar at the bottom (or arrow keys).'
