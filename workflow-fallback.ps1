[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('hourly-news.yml', 'live-ticker.yml')]
  [string]$WorkflowFile,

  [ValidateRange(10, 240)]
  [int]$StaleAfterMinutes = 75,

  [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'
$Repository = 'kumaranuj758-lang/news-yatra-runner'
$ApiRoot = "https://api.github.com/repos/$Repository"
$LogPath = Join-Path $env:LOCALAPPDATA 'NewsYatra\workflow-fallback.log'

function Write-FallbackLog([string]$Message) {
  $parent = Split-Path -Parent $LogPath
  if (-not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
  }
  Add-Content -LiteralPath $LogPath -Value "$(Get-Date -Format o) $Message"
}

$token = $null
$credential = @{}
$oldGcmInteractive = $env:GCM_INTERACTIVE
$oldTerminalPrompt = $env:GIT_TERMINAL_PROMPT
try {
  $env:GCM_INTERACTIVE = 'Never'
  $env:GIT_TERMINAL_PROMPT = '0'
  $credentialLines = "protocol=https`nhost=github.com`n`n" | git -c credential.interactive=never credential fill 2>$null
  if ($LASTEXITCODE -ne 0) {
    Write-FallbackLog "auth-unavailable workflow=$WorkflowFile"
    exit 1
  }
  foreach ($line in $credentialLines) {
    if ($line -match '^([^=]+)=(.*)$') { $credential[$matches[1]] = $matches[2] }
  }
  $token = $credential['password']
  if ([string]::IsNullOrWhiteSpace($token)) {
    Write-FallbackLog "auth-unavailable workflow=$WorkflowFile"
    exit 1
  }

  $headers = @{
    Authorization = "Bearer $token"
    Accept = 'application/vnd.github+json'
    'X-GitHub-Api-Version' = '2022-11-28'
    'User-Agent' = 'NewsYatra-Workflow-Fallback'
  }
  $runs = Invoke-RestMethod -Uri "$ApiRoot/actions/workflows/$WorkflowFile/runs?per_page=20" -Headers $headers
  $cutoff = [DateTimeOffset]::UtcNow.AddMinutes(-$StaleAfterMinutes)
  $recent = @($runs.workflow_runs | Where-Object {
    $_.head_branch -eq 'main' -and ([DateTimeOffset]$_.created_at).ToUniversalTime() -ge $cutoff
  } | Select-Object -First 1)

  if ($recent.Count -gt 0) {
    $run = $recent[0]
    Write-FallbackLog "skip-recent-run workflow=$WorkflowFile event=$($run.event) status=$($run.status) conclusion=$($run.conclusion) run=$($run.id)"
    exit 0
  }

  if ($WhatIf) {
    Write-FallbackLog "would-dispatch workflow=$WorkflowFile staleAfterMinutes=$StaleAfterMinutes"
    Write-Output "Would dispatch $WorkflowFile on main (no recent main-branch run)."
    exit 0
  }

  $body = @{ ref = 'main' } | ConvertTo-Json -Compress
  $response = Invoke-WebRequest -Method Post -Uri "$ApiRoot/actions/workflows/$WorkflowFile/dispatches" -Headers $headers -ContentType 'application/json' -Body $body -UseBasicParsing
  Write-FallbackLog "dispatched workflow=$WorkflowFile http=$([int]$response.StatusCode)"
} catch {
  $status = 'network-or-auth-error'
  if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
  Write-FallbackLog "error workflow=$WorkflowFile status=$status type=$($_.Exception.GetType().Name)"
  exit 1
} finally {
  $token = $null
  $credential = $null
  $credentialLines = $null
  $headers = $null
  $env:GCM_INTERACTIVE = $oldGcmInteractive
  $env:GIT_TERMINAL_PROMPT = $oldTerminalPrompt
}
