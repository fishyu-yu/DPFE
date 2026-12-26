[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$root = Join-Path $HOME '.android\dpfe'
$source = Join-Path $root 'dpfe-release.p12'
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
if ([IO.Path]::GetExtension($target) -ne '.p12' -or (Test-Path -LiteralPath $target)) { throw 'Choose a NEW .p12 file on an offline drive.' }
$tool = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin\keytool.exe' } else { (Get-Command keytool.exe).Source }
if (!(Test-Path -LiteralPath $tool)) { throw 'Set JAVA_HOME to a trusted JDK 17 or later.' }
$original = Get-Content -LiteralPath "$root\password.dpapi" | ConvertTo-SecureString
$first = Read-Host 'New backup password (at least 16 characters)' -AsSecureString
$second = Read-Host 'Confirm backup password' -AsSecureString
$temp = Join-Path $root (([guid]::NewGuid().ToString()) + '.p12')
try {
    $env:DPFE_BACKUP_PASS = [Net.NetworkCredential]::new('', $first).Password
    if ($first.Length -lt 16 -or $env:DPFE_BACKUP_PASS -cne [Net.NetworkCredential]::new('', $second).Password) { throw 'Password too short or mismatch.' }
    [IO.File]::Copy($source, $temp, $false)
    $env:DPFE_SOURCE_PASS = [Net.NetworkCredential]::new('', $original).Password
    & $tool -storepasswd -storetype PKCS12 -keystore $temp -storepass:env DPFE_SOURCE_PASS -new:env DPFE_BACKUP_PASS
    if ($LASTEXITCODE) { throw 'Cannot re-encrypt backup.' }
    $cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new($temp, $first, [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet)
    try {
        $hash = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)).Replace('-', '')
        if (!$cert.HasPrivateKey -or $hash -ne 'E7B6A0BB72DB40B05D5353290BF09906E978130402C38502BEF98B64A47DF6F6') { throw 'Wrong key.' }
    } finally { $cert.Dispose() }
    [IO.File]::Copy($temp, $target, $false)
    if ((Get-FileHash -LiteralPath $temp).Hash -ne (Get-FileHash -LiteralPath $target).Hash) { throw 'Copy verification failed.' }
    Write-Output 'Encrypted backup verified. Store the password separately.'
} finally {
    Remove-Item Env:\DPFE_SOURCE_PASS,Env:\DPFE_BACKUP_PASS -ErrorAction SilentlyContinue
    $original.Dispose(); $first.Dispose(); $second.Dispose()
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
}
