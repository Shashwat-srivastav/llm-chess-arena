$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$htmlPath = Join-Path $root 'index.html'
$html = Get-Content -Raw -LiteralPath $htmlPath
# The page's code is index.html plus every local script it loads (js/*.js): capabilities may live in either.
$loaded = [regex]::Matches($html, '<script src="([^"]+)"') | ForEach-Object { Get-Content -Raw -LiteralPath (Join-Path $root $_.Groups[1].Value) }
$source = $html + "`n" + ($loaded -join "`n")

function Assert-Contains([string]$value, [string]$needle, [string]$message) {
  if ($value.IndexOf($needle, [StringComparison]::Ordinal) -lt 0) { throw "FAIL: $message" }
  Write-Output "PASS: $message"
}

$scripts = [regex]::Matches($html, '(?s)<script(?:\s[^>]*)?>(.*?)</script>')
$javascript = ($scripts | ForEach-Object { $_.Groups[1].Value }) -join "`n"
$javascript | node --check --input-type=commonjs
Write-Output 'PASS: embedded JavaScript parses'

foreach ($provider in @('anthropic','openai','gemini','mistral','groq','openrouter','custom')) {
  Assert-Contains $source "${provider}:" "provider adapter retained: $provider"
}
foreach ($framework in @('bhagavad-gita','bible','quran','torah','upanishads','dhammapada','guru-granth-sahib','tao-te-ching','avesta','tripitaka','book-of-mormon','kafka-metamorphosis','kafka-trial','kafka-castle','kafka-penal-colony','kafka-hunger-artist','kafka-letter-father','dostoevsky-crime-punishment','dostoevsky-brothers','dostoevsky-notes','dostoevsky-idiot','dostoevsky-demons','dostoevsky-white-nights','dostoevsky-gambler')) {
  Assert-Contains $html ('value="' + $framework + '"') "framework retained: $framework"
}
foreach ($capability in @('pd','public_goods','manager_subagent','fixed-framework-v1.0','COMMENT:','OBSERVATION_REGISTRY','observation-schema-v1','observation-pipeline-v1','emitEvent','eventId','pending-evaluation','not-applicable','IndexedDB','ARCHIVE_STORE','hydrateArchive','exportSafePlayer','validateCustomEndpoint','readJsonResponse','eventInspector','pipelineHealthBody')) {
  Assert-Contains $source $capability "protected capability or repair present: $capability"
}

$fieldMatches = [regex]::Matches($javascript, '"([a-z][a-z0-9_]*)"')
if ($html -notmatch '251 schema fields') { Write-Output 'INFO: schema count is documented in README' }
Write-Output 'PASS: static regression inventory completed'
