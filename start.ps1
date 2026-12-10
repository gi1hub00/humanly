$ErrorActionPreference = 'Stop'

try {
    $humanlyNode = Get-Command node -ErrorAction SilentlyContinue
    $humanlyNodePath = if ($humanlyNode) { $humanlyNode.Source } else { $null }

    if (-not $humanlyNodePath) {
        $humanlyRuntime = Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue |
            Sort-Object Version -Descending | Select-Object -First 1
        if ($humanlyRuntime) {
            $humanlyCandidate = Join-Path $humanlyRuntime.InstallLocation 'dependencies\node\bin\node.exe'
            if (Test-Path -LiteralPath $humanlyCandidate) { $humanlyNodePath = $humanlyCandidate }
        }
    }

    if (-not $humanlyNodePath) {
        throw 'Node.js 22.16 or newer is required. Install Node.js, then run this launcher again.'
    }

    Push-Location -LiteralPath $PSScriptRoot
    try {
        & $humanlyNodePath (Join-Path $PSScriptRoot 'server.mjs')
        exit $LASTEXITCODE
    }
    finally { Pop-Location }
}
catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
