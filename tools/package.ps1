$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    & node tools/check.cjs
    if ($LASTEXITCODE) { throw 'Extension validation failed' }
    $version = (Get-Content manifest.json -Raw | ConvertFrom-Json).version
    $output = Join-Path $root 'dist'
    New-Item -ItemType Directory -Path $output -Force | Out-Null
    $archive = Join-Path $output "ekran-goruntusu-araci-$version.zip"
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $files = Get-Item -LiteralPath 'LICENSE','THIRD_PARTY_NOTICES.md','manifest.json','PERMISSIONS.md'
    $files += Get-ChildItem -LiteralPath '_locales','fonts','icons','lib','content','utils','offscreen','popup','background','editor' -File -Recurse |
        Where-Object { $_.Name -notmatch '\.test\.js$|^test-helpers\.js$' -and $_.Extension -in '.js','.json','.html','.css','.png','.ttf','.txt' }
    $temp = Join-Path $output ([guid]::NewGuid().ToString('N')+'.zip')
    $zip = [IO.Compression.ZipFile]::Open($temp, 'Create')
    try {
        foreach ($file in $files) {
            $entry = $file.FullName.Substring($root.Length+1).Replace('\','/')
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file.FullName,$entry)
        }
    } finally { $zip.Dispose() }
    Move-Item -LiteralPath $temp -Destination $archive -Force
    Write-Output $archive
} finally { Pop-Location }
