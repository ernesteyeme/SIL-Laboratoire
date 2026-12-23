@echo off
rem ============================================================================
rem  SmartLIS : prepare un poste Windows (Chrome, Edge, Firefox) en un double-clic.
rem
rem  A regler UNE FOIS par l'administrateur, avant de distribuer ce fichier :
rem    SERVEUR    adresse IP ou nom du serveur (vide : demande a chaque lancement)
rem    EMPREINTE  empreinte SHA-256 de l'autorite locale (vide : confirmation a l'ecran)
rem               Ubuntu : sudo lims certificate show
rem               Docker : sudo bash /opt/lims-docker/lims-docker.sh certificate
rem ============================================================================
set "SERVEUR="
set "EMPREINTE="
set "PORT_HTTP=80"
set "PORT_HTTPS=443"

set "SMARTLIS_SCRIPT=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:SMARTLIS_SCRIPT,[Text.Encoding]::UTF8); & ([ScriptBlock]::Create($t.Substring($t.IndexOf('#==POWER'+'SHELL=='))))"
exit /b %ERRORLEVEL%

#==POWERSHELL==
# Autorité locale de SmartLIS -> magasin racine de l'ordinateur (utilisé par Chrome et Edge),
# puis stratégie Firefox « ImportEnterpriseRoots » pour que Firefox utilise aussi ce magasin.
# Compatible Windows PowerShell 2.0 (.NET 3.5, Windows 7) à 5.1 (Windows 10 et 11) : pas de méthode .NET 4
# (Stream.CopyTo, ConnectAsync, SslProtocols.Tls12…).
$ErrorActionPreference = 'Stop'

function Ok($m) { Write-Host "OK  $m" -ForegroundColor Green }
function Info($m) { Write-Host "    $m" }
function Warn($m) { Write-Host "ATTENTION  $m" -ForegroundColor Yellow }
function Confirm-Yes($question) { (Read-Host "$question [O/N]").Trim() -match '^(o|oui|y|yes)$' }

function Test-Admin {
  $p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# « https://192.168.1.10/connexion » -> « 192.168.1.10 »
function Get-ServerName($text) {
  $name = ("$text".Trim() -replace '^[A-Za-z]+://', '') -replace '[/:?#].*$', ''
  if ($name -notmatch '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$') { throw "Adresse de serveur invalide : « $text »." }
  $name
}

function Get-AuthorityBytes($server, $port) {
  $request = [Net.WebRequest]::Create("http://${server}:$port/lims-ca.crt")
  $request.Proxy = $null
  $request.Timeout = 10000
  $request.ReadWriteTimeout = 10000
  $request.AllowAutoRedirect = $false
  try { $response = $request.GetResponse() }
  catch { throw "Certificat introuvable sur http://${server}:$port/lims-ca.crt. Vérifiez l'adresse, le réseau et que SmartLIS est démarré. ($($_.Exception.GetBaseException().Message))" }
  try {
    if ([int]$response.StatusCode -ne 200) { throw "Le serveur $server ne publie pas de certificat SmartLIS (réponse $([int]$response.StatusCode))." }
    $memory = New-Object IO.MemoryStream
    $stream = $response.GetResponseStream()
    $buffer = New-Object byte[] 8192
    while (($count = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) { $memory.Write($buffer, 0, $count) }
    , $memory.ToArray()
  } finally { $response.Close() }
}

# N'accepte que l'autorité locale créée par SmartLIS : jamais un autre certificat racine.
function Read-Authority([byte[]]$bytes) {
  try { $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2 (, $bytes) }
  catch { throw "Le fichier reçu n'est pas un certificat." }
  $basic = $cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.19' }
  if (-not $basic -or -not $basic.CertificateAuthority -or $cert.Subject -ne $cert.Issuer -or $cert.Subject -notmatch 'CN=Autorite locale LIMS') {
    throw "Le certificat reçu n'est pas l'autorité locale de SmartLIS ($($cert.Subject))."
  }
  if ($cert.NotAfter -lt (Get-Date)) { throw "L'autorité locale a expiré le $($cert.NotAfter.ToString('dd/MM/yyyy'))." }
  $cert
}

function Get-Fingerprint($cert) {
  $sha = [Security.Cryptography.SHA256]::Create()
  [BitConverter]::ToString($sha.ComputeHash($cert.RawData)).Replace('-', ':')
}

function Test-Fingerprint($expected, $actual) {
  ("$expected" -replace '[^0-9A-Fa-f]', '') -eq ($actual -replace ':', '')
}

function Install-Authority($cert) {
  $store = New-Object Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
  $store.Open('ReadWrite')
  try { $store.Add($cert) } finally { $store.Close() }
}

function Set-FirefoxPolicy {
  $key = 'HKLM:\SOFTWARE\Policies\Mozilla\Firefox\Certificates'
  if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
  New-ItemProperty -Path $key -Name 'ImportEnterpriseRoots' -Value 1 -PropertyType DWord -Force | Out-Null
}

# L'adresse IP doit figurer telle quelle dans le certificat (subjectAltName, type iPAddress).
function Test-IpInCertificate($cert, $ip) {
  $san = $cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' }
  if (-not $san) { return $false }
  $needle = '87-04-' + [BitConverter]::ToString(([Net.IPAddress]$ip).GetAddressBytes())
  [BitConverter]::ToString($san.RawData).Contains($needle)
}

# Ouvre une vraie connexion HTTPS. Résultat : OK, NAME (adresse absente du certificat), CHAIN (non reconnu)
# ou TLS (serveur joint, mais ce Windows ne sait pas ouvrir la connexion : Windows 7 sans mises à jour .NET).
function Test-Https($server, $port) {
  $state = @{ Errors = $null; Cert = $null }
  $callback = {
    param($source, $certificate, $chain, $errors)
    $state.Errors = [int]$errors
    $state.Cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2 $certificate
    $true
  }.GetNewClosure()
  $client = New-Object Net.Sockets.TcpClient
  try {
    $pending = $client.BeginConnect($server, [int]$port, $null, $null)
    if (-not $pending.AsyncWaitHandle.WaitOne(10000, $false)) { throw "Pas de réponse de ${server}:$port." }
    $client.EndConnect($pending)
    $client.ReceiveTimeout = 10000
    $client.SendTimeout = 10000
    $ssl = New-Object Net.Security.SslStream($client.GetStream(), $false, [Net.Security.RemoteCertificateValidationCallback]$callback)
    # 3072 = TLS 1.2 (nom absent de .NET 3.5)
    $tls12 = [Enum]::ToObject([Security.Authentication.SslProtocols], 3072)
    try { $ssl.AuthenticateAsClient($server, $null, $tls12, $false) }
    catch { if (-not $state.Cert) { return 'TLS' } }
    finally { $ssl.Close() }
  } finally { $client.Close() }
  # 2 = RemoteCertificateNameMismatch, 4 = RemoteCertificateChainErrors
  if ($state.Errors -band 4) { return 'CHAIN' }
  $parsed = $null
  if ([Net.IPAddress]::TryParse($server, [ref]$parsed)) {
    if (-not (Test-IpInCertificate $state.Cert $server)) { return 'NAME' }
  } elseif ($state.Errors -band 2) { return 'NAME' }
  'OK'
}

# Edge et Firefox ne relisent les autorités qu'au démarrage. Seule la session Windows en cours est concernée.
function Restart-Browsers {
  $session = (Get-Process -Id $PID).SessionId
  $running = @(Get-Process -Name chrome, msedge, firefox -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session })
  if ($running.Count -eq 0) { return }
  Write-Host ''
  Info 'Chrome, Edge et Firefox doivent être fermés complètement pour prendre en compte le certificat.'
  if (Confirm-Yes "Enregistrez votre travail. Fermer ces navigateurs maintenant ?") {
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    Ok 'Navigateurs fermés : vous pouvez les rouvrir.'
  } else {
    Warn 'Fermez-les vous-même, ou redémarrez le PC, avant de rouvrir SmartLIS.'
  }
}

#==PROGRAMME==
$code = 0
try {
  if (-not (Test-Admin)) {
    Write-Host 'Windows va demander une autorisation administrateur...'
    try { Start-Process -FilePath $env:SMARTLIS_SCRIPT -Verb RunAs }
    catch { throw "Autorisation administrateur refusée : rien n'a été modifié." }
    exit 0
  }

  Write-Host ''
  Write-Host 'SmartLIS : configuration de Chrome, Edge et Firefox sur ce poste' -ForegroundColor Cyan
  Write-Host ''
  $answer = $env:SERVEUR
  if (-not $answer) { $answer = Read-Host 'Adresse du serveur SmartLIS (ex. 192.168.1.10)' }
  $server = Get-ServerName $answer

  $cert = Read-Authority (Get-AuthorityBytes $server $env:PORT_HTTP)
  $fingerprint = Get-Fingerprint $cert
  Info "Autorité  : $($cert.Subject)"
  Info "Expire le : $($cert.NotAfter.ToString('dd/MM/yyyy'))"
  Info "Empreinte : $fingerprint"
  if ($env:EMPREINTE) {
    if (-not (Test-Fingerprint $env:EMPREINTE $fingerprint)) { throw "L'empreinte ne correspond pas à celle attendue : rien n'a été installé. Prévenez l'administrateur." }
    Ok 'Empreinte vérifiée.'
  } else {
    Info "Comparez cette empreinte à celle affichée sur le serveur."
    if (-not (Confirm-Yes "L'empreinte est-elle identique ?")) { throw "Annulé : rien n'a été installé." }
  }

  Install-Authority $cert
  Ok 'Autorité installée dans Windows (Chrome et Edge).'
  Set-FirefoxPolicy
  Ok 'Firefox utilisera les autorités de Windows.'

  $url = "https://$server" + $(if ("$env:PORT_HTTPS" -ne '443') { ":$env:PORT_HTTPS" }) + '/'
  try { $result = Test-Https $server $env:PORT_HTTPS } catch { $result = 'UNREACHABLE' }
  switch ($result) {
    'UNREACHABLE' {
      $code = 2
      Warn "L'autorité est installée, mais $url n'a pas répondu : vérification impossible."
    }
    'TLS' {
      Ok "Le serveur $server répond."
      Info "Cette version de Windows ne permet pas au script de contrôler $url."
      Info "Ouvrez cette adresse dans le navigateur : elle doit s'afficher sans alerte."
    }
    'OK' { Ok "Le certificat de $url est reconnu par Windows." }
    'NAME' {
      $code = 2
      Warn "L'autorité est installée, mais « $server » n'est pas inscrit dans le certificat du serveur."
      Info 'Sur le serveur : sudo bash /opt/lims-docker/lims-docker.sh certificate   (Docker)'
      Info '                 sudo lims certificate renew                            (Ubuntu)'
    }
    'CHAIN' {
      $code = 2
      Warn "Le certificat de $url n'est pas reconnu : il a expiré ou vient d'une autre autorité."
    }
  }
  Restart-Browsers
} catch {
  $code = 1
  Write-Host "ERREUR  $($_.Exception.Message)" -ForegroundColor Red
}
Write-Host ''
Read-Host 'Appuyez sur Entrée pour fermer' | Out-Null
exit $code
