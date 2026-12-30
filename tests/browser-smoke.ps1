$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$shot = Join-Path $root '.browser-smoke.png'
npx --yes playwright screenshot --device="Desktop Chrome" --wait-for-timeout=700 "file:///$($root.Replace('\','/'))/index.html" $shot | Out-Null
if (-not (Test-Path -LiteralPath $shot)) { throw 'FAIL: browser smoke screenshot was not produced' }
Remove-Item -LiteralPath $shot -Force
Write-Output 'PASS: browser loaded the static application and produced a screenshot'
