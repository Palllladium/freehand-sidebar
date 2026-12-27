# Maintainer only. Run locally after reviewing the candidate and the actual Freehand release.
param([switch]$Initialize, [switch]$Approve)
$ErrorActionPreference = 'Stop'
$name = 'FreehandSidebar-Release-v1'
if ($Initialize) {
    if ([Security.Cryptography.CngKey]::Exists($name)) { throw 'Signing key already exists' }
    $settings = [Security.Cryptography.CngKeyCreationParameters]::new()
    $settings.KeyUsage = [Security.Cryptography.CngKeyUsages]::Signing
    $settings.ExportPolicy = [Security.Cryptography.CngExportPolicies]::None
    $settings.Parameters.Add([Security.Cryptography.CngProperty]::new('Length',[BitConverter]::GetBytes(3072),[Security.Cryptography.CngPropertyOptions]::None))
    $key = [Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::Rsa,$name,$settings)
} else {
    $key = [Security.Cryptography.CngKey]::Open($name)
}
$rsa = [Security.Cryptography.RSACng]::new($key)
try {
    if ($Initialize) {
        $public = $rsa.ExportParameters($false)
        $n = [Convert]::ToBase64String($public.Modulus).TrimEnd('=').Replace('+','-').Replace('/','_')
        Write-Output $n
        return
    }
    $docs = Join-Path $PSScriptRoot '../docs'
    $candidate = Get-Content -Raw (Join-Path $docs 'runtime-candidate.json') | ConvertFrom-Json
    $payload = $candidate | ConvertTo-Json -Compress
    Write-Output $payload
    if (!$Approve) { throw 'Review the full payload, then re-run with -Approve' }
    $bytes = [Text.Encoding]::UTF8.GetBytes("freehand-sidebar/v1:$payload")
    $sig = $rsa.SignData($bytes,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $feed = [ordered]@{payload=$payload; signature=[Convert]::ToBase64String($sig)} | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $docs 'runtime.json'),($feed.Replace("`r",'')+"`n"),[Text.UTF8Encoding]::new($false))
} finally { $rsa.Dispose(); $key.Dispose() }
