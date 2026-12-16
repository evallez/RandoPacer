# RandoPacer vers Edge : met le code du plan dans l'app, la compile et la copie sur l'Edge.
# Lancé par un double-clic sur RandoPacer-vers-Edge.cmd, à la racine du dossier RandoPacer.
# Écrit pour Windows PowerShell 5.1, présent sur tout Windows 10 et 11.
#
# Usage : sur la page du planificateur, « Copier le code », puis double-clic. Au premier lancement, l'outil
# demande la clé de développeur, le guidage (cardio ou puissance) et la FTP, et les garde dans
# %APPDATA%\RandoPacer\vers-edge.json (jamais dans le dossier du projet).

param([string]$Code)

$ErrorActionPreference = 'Stop'

$Device = 'edgeexplore2'
$AppFile = 'RandoPacer.prg'
$KeepOld = 10
$GarminDir = Split-Path -Parent $PSScriptRoot
$Root = Split-Path -Parent $GarminDir
$Launcher = [IO.Path]::Combine($Root, 'RandoPacer-vers-Edge.cmd')
$Jungle = [IO.Path]::Combine($GarminDir, 'monkey.jungle')
$PropsFile = [IO.Path]::Combine($GarminDir, 'resources', 'settings', 'properties.xml')
$IconFile = [IO.Path]::Combine($PSScriptRoot, 'randopacer.ico')
$ConfigDir = [IO.Path]::Combine($env:APPDATA, 'RandoPacer')
$ConfigFile = [IO.Path]::Combine($ConfigDir, 'vers-edge.json')
$LastPlanFile = [IO.Path]::Combine($ConfigDir, 'dernier-plan.txt')

# ---------- petits outils ----------------------------------------------------

function Say([string]$Text, [string]$Color = 'Gray') { Write-Host $Text -ForegroundColor $Color }
function Step([string]$Text) { Write-Host ''; Write-Host $Text -ForegroundColor Cyan }
# Un arrêt prévu (message clair pour l'utilisateur), à distinguer d'une erreur inattendue.
function Stop-Tool([string]$Text) { throw (New-Object System.OperationCanceledException $Text) }

function Read-Answer([string]$Question, [string]$Default = '') {
  $a = Read-Host $Question
  if ($null -eq $a) { $a = '' }
  $a = $a.Trim()
  if ($a -eq '') { return $Default }
  return $a
}

function Write-Utf8([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $false))
}

function Get-Setting($Config, [string]$Name) {
  if ($Config.PSObject.Properties[$Name]) { return $Config.$Name }
  return $null
}

function Set-Setting($Config, [string]$Name, $Value) {
  $Config | Add-Member -NotePropertyName $Name -NotePropertyValue $Value -Force
}

function Read-Config {
  if (Test-Path -LiteralPath $ConfigFile) {
    try { return ([IO.File]::ReadAllText($ConfigFile) | ConvertFrom-Json) } catch { Say "Réglages illisibles, je les redemande." 'Yellow' }
  }
  return New-Object PSObject
}

function Save-Config($Config) {
  if (-not (Test-Path -LiteralPath $ConfigDir)) { New-Item -ItemType Directory -Path $ConfigDir | Out-Null }
  Write-Utf8 $ConfigFile ($Config | ConvertTo-Json)
}

# ---------- code du plan -----------------------------------------------------

# Le code fait par le planificateur : base64 de 'R' 'P' version, longueur totale (varint), …, somme de contrôle.
function Read-PlanCode([string]$Text) {
  if (-not $Text) { return $null }
  $c = $Text -replace '\s', ''
  if ($c.Length -lt 8 -or $c -notmatch '^[A-Za-z0-9+/]+={0,2}$') { return $null }
  try { $bytes = [Convert]::FromBase64String($c) } catch { return $null }
  if ($bytes.Length -lt 6 -or $bytes[0] -ne 0x52 -or $bytes[1] -ne 0x50) { return $null }
  $version = [int]$bytes[2]
  if ($version -lt 1 -or $version -gt 3) { return $null }
  $sum = 0
  for ($i = 0; $i -lt $bytes.Length - 1; $i++) { $sum = ($sum + $bytes[$i]) % 256 }
  if ($sum -ne $bytes[$bytes.Length - 1]) { return $null }
  $dist = 0.0; $shift = 0; $i = 3
  do {
    $b = [int]$bytes[$i]
    $dist += ($b -band 0x7F) * [math]::Pow(2, $shift)
    $shift += 7; $i++
  } while (($b -band 0x80) -ne 0 -and $i -lt $bytes.Length)
  return [pscustomobject]@{ Code = $c; Version = $version; Km = [int][math]::Round($dist / 1000); Cutoffs = ($version -ge 3) }
}

function Get-PlanText($Plan) {
  $t = "$($Plan.Km) km"
  if ($Plan.Cutoffs) { $t += ', avec barrières horaires' } else { $t += ', sans barrière horaire' }
  return $t
}

function Get-Clip {
  try { return (Get-Clipboard -Raw) } catch { return '' }
}

# ---------- outils Garmin ----------------------------------------------------

function Find-Java {
  $cmd = Get-Command java -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd) { return $cmd.Path }
  if ($env:JAVA_HOME) {
    $j = [IO.Path]::Combine($env:JAVA_HOME, 'bin', 'java.exe')
    if (Test-Path -LiteralPath $j) { return $j }
  }
  return $null
}

function Find-Sdk {
  $base = [IO.Path]::Combine($env:APPDATA, 'Garmin', 'ConnectIQ')
  $current = [IO.Path]::Combine($base, 'current-sdk.cfg')
  if (Test-Path -LiteralPath $current) {
    $dir = ([IO.File]::ReadAllText($current)).Trim()
    if ($dir) {
      $jar = [IO.Path]::Combine($dir, 'bin', 'monkeybrains.jar')
      if (Test-Path -LiteralPath $jar) { return $jar }
    }
  }
  $sdks = [IO.Path]::Combine($base, 'Sdks')
  if (Test-Path -LiteralPath $sdks) {
    $found = Get-ChildItem -LiteralPath $sdks -Directory | Sort-Object LastWriteTime -Descending |
      ForEach-Object { [IO.Path]::Combine($_.FullName, 'bin', 'monkeybrains.jar') } |
      Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if ($found) { return $found }
  }
  return $null
}

function Select-File([string]$Title) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    $owner = New-Object System.Windows.Forms.Form
    $owner.TopMost = $true
    $dlg = New-Object System.Windows.Forms.OpenFileDialog
    $dlg.Title = $Title
    $dlg.Filter = 'Tous les fichiers (*.*)|*.*'
    $ok = $dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK
    $owner.Dispose()
    if ($ok) { return $dlg.FileName }
    return $null
  } catch {
    return (Read-Answer 'Chemin complet du fichier').Trim('"')
  }
}

# ---------- réglages de l'app (properties.xml) -------------------------------

function Get-PropertyValue([string]$Xml, [string]$Id) {
  $m = [regex]::Match($Xml, '<property id="' + $Id + '"[^>]*>([^<]*)</property>')
  if (-not $m.Success) { return $null }
  return $m.Groups[1].Value.Trim()
}

# Les valeurs écrites ici n'ont jamais de « $ » : un code base64 ou un nombre.
function Set-PropertyValue([string]$Xml, [string]$Id, [string]$Value) {
  $re = '(<property id="' + $Id + '"[^>]*>)[^<]*(</property>)'
  if ($Xml -notmatch $re) { Stop-Tool "Le fichier properties.xml n'a pas de réglage « $Id »." }
  return ($Xml -replace $re, ('${1}' + $Value + '${2}'))
}

function Read-RiderSettings($Config, [string]$Xml) {
  $g = Get-PropertyValue $Xml 'guidance'
  $f = Get-PropertyValue $Xml 'ftp'
  $saved = Get-Setting $Config 'guidance'
  if ($null -ne $saved) { $g = "$saved" }
  $savedFtp = Get-Setting $Config 'ftp'
  if ($null -ne $savedFtp) { $f = "$savedFtp" }
  if ($g -eq '1') { $defG = 'C' } else { $defG = 'P' }
  do {
    $a = (Read-Answer "Sur l'Edge, guider l'effort par le cardio (C) ou par la puissance (P) ? [Entrée = $defG]" $defG).ToUpper()
  } while ($a -ne 'C' -and $a -ne 'P')
  if ($a -eq 'C') { Set-Setting $Config 'guidance' 1 } else { Set-Setting $Config 'guidance' 0 }
  if ($f -and $f -ne '0') { $q = "Ta FTP en watts [Entrée = $f]" } else { $q = 'Ta FTP en watts (Entrée si tu ne la connais pas)' }
  do {
    $ftp = Read-Answer $q $f
    if (-not $ftp) { $ftp = '0' }
  } while ($ftp -notmatch '^\d{1,3}$')
  Set-Setting $Config 'ftp' ([int]$ftp)
}

function Get-RiderText($Config) {
  if ((Get-Setting $Config 'guidance') -eq 1) { $t = 'guidage au cardio' } else { $t = 'guidage à la puissance' }
  $ftp = Get-Setting $Config 'ftp'
  if ($ftp -gt 0) { $t += ", FTP $ftp W" } else { $t += ', FTP non renseignée' }
  return $t
}

# ---------- trouver l'Edge branché -------------------------------------------

# L'Edge vu comme un disque (lettre E:, F:…) : Garmin\GarminDevice.xml dit quel appareil c'est.
function Find-EdgeDrive([string[]]$Roots) {
  if (-not $Roots) {
    $Roots = [IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Removable' -or $_.DriveType -eq 'Fixed' } |
      ForEach-Object { $_.RootDirectory.FullName }
  }
  foreach ($r in $Roots) {
    try {
      $apps = [IO.Path]::Combine($r, 'Garmin', 'Apps')
      $xml = [IO.Path]::Combine($r, 'Garmin', 'GarminDevice.xml')
      if (-not (Test-Path -LiteralPath $apps) -or -not (Test-Path -LiteralPath $xml)) { continue }
      $m = [regex]::Match([IO.File]::ReadAllText($xml), '<Description>([^<]*Edge[^<]*)</Description>')
      if ($m.Success) { return [pscustomobject]@{ Kind = 'drive'; Name = "$($m.Groups[1].Value) ($r)"; Apps = $apps } }
    } catch { }
  }
  return $null
}

function Find-Child($Item, [string]$Name) {
  $f = $Item.GetFolder
  if (-not $f) { return $null }
  foreach ($c in $f.Items()) { if ($c.IsFolder -and $c.Name -ieq $Name) { return $c } }
  return $null
}

# L'Edge vu comme un appareil (sous « Ce PC », sans lettre) : Windows le montre par son nom.
function Find-EdgeDevice {
  try { $shell = New-Object -ComObject Shell.Application } catch { return $null }
  $pc = $shell.NameSpace(17)
  if (-not $pc) { return $null }
  foreach ($dev in $pc.Items()) {
    try {
      if ($dev.IsFileSystem -or $dev.Name -notmatch 'Edge') { continue }
      foreach ($storage in $dev.GetFolder.Items()) {
        $garmin = Find-Child $storage 'Garmin'
        if (-not $garmin) { continue }
        $apps = Find-Child $garmin 'Apps'
        if ($apps) { return [pscustomobject]@{ Kind = 'device'; Name = $dev.Name; Folder = $apps.GetFolder; Shell = $shell } }
      }
    } catch { }
  }
  return $null
}

function Find-Edge {
  $e = Find-EdgeDrive
  if ($e) { return $e }
  return Find-EdgeDevice
}

function Find-AppItem($Folder) {
  foreach ($c in $Folder.Items()) {
    if ($c.Name -ieq $AppFile -or $c.Name -ieq [IO.Path]::GetFileNameWithoutExtension($AppFile)) { return $c }
  }
  return $null
}

# L'Edge garde les réglages de l'app (dont le code du plan) dans Garmin\Apps\Settings\RandoPacer.SET, et les
# préfère aux valeurs de la nouvelle app. On met ce fichier de côté sur le PC (Backup) : l'Edge le refait
# ensuite à partir de la nouvelle app, donc avec le nouveau plan.
function Test-SettingsName([string]$Name) {
  $base = [IO.Path]::GetFileNameWithoutExtension($AppFile)
  return ($Name -ieq "$base.set" -or $Name -ieq $base)
}

function Find-SettingsItem($Folder) {
  foreach ($c in $Folder.Items()) { if (-not $c.IsFolder -and (Test-SettingsName $c.Name)) { return $c } }
  return $null
}

function Clear-Backup([string]$Backup) {
  New-Item -ItemType Directory -Path $Backup -Force | Out-Null
  Get-ChildItem -LiteralPath $Backup -File | Remove-Item -Force
}

function Remove-EdgeSettings($Edge, [string]$Backup) {
  if ($Edge.Kind -eq 'drive') {
    $dir = Get-ChildItem -LiteralPath $Edge.Apps -Directory | Where-Object { $_.Name -ieq 'Settings' } | Select-Object -First 1
    if (-not $dir) { return $true }
    $files = @(Get-ChildItem -LiteralPath $dir.FullName -File | Where-Object { Test-SettingsName $_.Name })
    if ($files.Count -gt 0) { Clear-Backup $Backup }
    foreach ($f in $files) { Move-Item -LiteralPath $f.FullName -Destination ([IO.Path]::Combine($Backup, $f.Name)) -Force }
    return $true
  }
  $settings = $null
  foreach ($c in $Edge.Folder.Items()) { if ($c.IsFolder -and $c.Name -ieq 'Settings') { $settings = $c } }
  if (-not $settings) { return $true }
  $item = Find-SettingsItem $settings.GetFolder
  if (-not $item) { return $true }
  Clear-Backup $Backup
  $Edge.Shell.NameSpace($Backup).MoveHere($item, 16)
  for ($s = 0; $s -lt 60; $s++) {
    Start-Sleep -Seconds 1
    if (-not (Find-SettingsItem $settings.GetFolder)) { return $true }
  }
  return $false
}

function Copy-ToEdge($Edge, [string]$Prg) {
  if ($Edge.Kind -eq 'drive') {
    Copy-Item -LiteralPath $Prg -Destination ([IO.Path]::Combine($Edge.Apps, $AppFile)) -Force
    return $true
  }
  # Appareil sans lettre : Windows copie en arrière-plan, on attend que le fichier ait changé.
  $old = Find-AppItem $Edge.Folder
  $oldDate = $null
  if ($old) { try { $oldDate = $old.ModifyDate } catch { } }
  Say "S'il te demande quoi faire du fichier qui porte le même nom, choisis « Remplacer le fichier dans la destination »." 'Yellow'
  $Edge.Folder.CopyHere($Prg, 16)
  for ($s = 0; $s -lt 300; $s++) {
    Start-Sleep -Seconds 1
    $now = Find-AppItem $Edge.Folder
    if (-not $now) { continue }
    if (-not $old) { Start-Sleep -Seconds 2; return $true }
    try { if ($now.ModifyDate -ne $oldDate) { Start-Sleep -Seconds 2; return $true } } catch { }
  }
  return $false
}

# ---------- icône sur le bureau ----------------------------------------------

function Set-Shortcut {
  try {
    $desktop = [Environment]::GetFolderPath('Desktop')
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut([IO.Path]::Combine($desktop, 'RandoPacer vers Edge.lnk'))
    $lnk.TargetPath = $Launcher
    $lnk.WorkingDirectory = $Root
    $lnk.Description = "Envoie vers l'Edge le plan copié sur la page RandoPacer"
    if (Test-Path -LiteralPath $IconFile) { $lnk.IconLocation = "$IconFile,0" }
    $lnk.Save()
    return $true
  } catch {
    return $false
  }
}

# ---------- déroulé ----------------------------------------------------------

function Invoke-Main {
  Write-Host ''
  Write-Host '  RandoPacer vers Edge' -ForegroundColor White
  Write-Host '  --------------------' -ForegroundColor DarkGray

  if (-not (Test-Path -LiteralPath $Jungle) -or -not (Test-Path -LiteralPath $PropsFile)) {
    Stop-Tool "Je ne trouve pas le dossier garmin à côté de cet outil. Décompresse tout le fichier zip, puis relance RandoPacer-vers-Edge depuis le dossier décompressé."
  }
  $config = Read-Config
  $firstRun = -not (Test-Path -LiteralPath $ConfigFile)

  # 1. Le plan
  Step '1. Le plan'
  $plan = $null
  if ($Code) { $plan = Read-PlanCode $Code } else { $plan = Read-PlanCode (Get-Clip) }
  if ($plan) {
    Say "Code copié : plan de $(Get-PlanText $plan)." 'Green'
  } else {
    $last = $null
    if (Test-Path -LiteralPath $LastPlanFile) { $last = Read-PlanCode ([IO.File]::ReadAllText($LastPlanFile)) }
    Say "Je ne trouve pas de code RandoPacer dans ce que tu as copié." 'Yellow'
    Say "Sur la page du planificateur, clique sur « Copier le code » (tout en bas), puis relance cet outil."
    if (-not $last) { Stop-Tool 'Aucun code de plan.' }
    $a = (Read-Answer "Ou tape O pour renvoyer le dernier plan envoyé ($(Get-PlanText $last)) [Entrée = arrêter]" 'N').ToUpper()
    if ($a -ne 'O') { Stop-Tool 'Rien n''a été envoyé.' }
    $plan = $last
  }

  # 2. Les outils Garmin
  Step '2. Les outils Garmin sur ce PC'
  $java = Find-Java
  if (-not $java) { Stop-Tool "Java est introuvable. Installe Java (par exemple « Eclipse Temurin », version 17 ou plus récente), puis relance." }
  $jar = Get-Setting $config 'sdkJar'
  if (-not $jar -or -not (Test-Path -LiteralPath $jar)) { $jar = Find-Sdk }
  if (-not $jar) { Stop-Tool "Le kit Connect IQ (SDK) est introuvable. Ouvre le « Connect IQ SDK Manager » et installe le dernier SDK, puis relance." }
  $key = Get-Setting $config 'keyPath'
  if (-not $key -or -not (Test-Path -LiteralPath $key)) {
    Say "Choisis ta clé de développeur Garmin (le fichier developer_key) dans la fenêtre qui s'ouvre." 'Yellow'
    $key = Select-File 'Clé de développeur Garmin (developer_key)'
    if (-not $key -or -not (Test-Path -LiteralPath $key)) { Stop-Tool 'Sans la clé de développeur, je ne peux pas fabriquer l''app.' }
    Set-Setting $config 'keyPath' $key
  }
  $outDir = Get-Setting $config 'outDir'
  if (-not $outDir) { $outDir = 'C:\RandoPacerBuild'; Set-Setting $config 'outDir' $outDir }
  Say "Java, SDK Connect IQ et clé : trouvés." 'Green'

  # 3. Réglages de l'app, demandés une seule fois
  $xml = [IO.File]::ReadAllText($PropsFile)
  if ($null -eq (Get-Setting $config 'guidance') -or $null -eq (Get-Setting $config 'ftp')) {
    Step '3. Tes réglages (demandés une seule fois)'
    Read-RiderSettings $config $xml
  } else {
    Step '3. Tes réglages'
  }
  while ($true) {
    Say "Plan de $(Get-PlanText $plan), $(Get-RiderText $config)."
    $a = (Read-Answer "Entrée pour envoyer vers l'Edge, R pour changer le guidage ou la FTP, N pour arrêter" 'OK').ToUpper()
    if ($a -eq 'N') { Stop-Tool 'Rien n''a été envoyé.' }
    if ($a -eq 'R') { Read-RiderSettings $config $xml; continue }
    break
  }
  if ($firstRun) {
    $a = (Read-Answer 'Mettre une icône « RandoPacer vers Edge » sur ton bureau ? (O/N) [Entrée = O]' 'O').ToUpper()
    Set-Setting $config 'shortcut' ($a -ne 'N')
  }
  Save-Config $config

  # 4. Fabriquer l'app
  Step "4. Fabrication de l'app (environ 30 secondes)"
  $xml = Set-PropertyValue $xml 'planCode' $plan.Code
  $xml = Set-PropertyValue $xml 'guidance' ([string](Get-Setting $config 'guidance'))
  $xml = Set-PropertyValue $xml 'ftp' ([string](Get-Setting $config 'ftp'))
  Write-Utf8 $PropsFile $xml
  $work = [IO.Path]::Combine($outDir, 'fabrication')
  if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
  New-Item -ItemType Directory -Path $work -Force | Out-Null
  $newPrg = [IO.Path]::Combine($work, $AppFile)
  & $java -Xms1g -jar $jar -o $newPrg -f $Jungle -y $key -d $Device -w
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $newPrg)) {
    Stop-Tool "La fabrication de l'app a échoué. Fais une capture de cette fenêtre et envoie-la à Claude."
  }
  $prg = [IO.Path]::Combine($outDir, $AppFile)
  if (Test-Path -LiteralPath $prg) {
    $oldDir = [IO.Path]::Combine($outDir, 'anciennes')
    New-Item -ItemType Directory -Path $oldDir -Force | Out-Null
    $stamp = (Get-Item -LiteralPath $prg).LastWriteTime.ToString('yyyy-MM-dd_HH-mm')
    Move-Item -LiteralPath $prg -Destination ([IO.Path]::Combine($oldDir, "RandoPacer_$stamp.prg")) -Force
    Get-ChildItem -LiteralPath $oldDir -Filter '*.prg' | Sort-Object LastWriteTime -Descending |
      Select-Object -Skip $KeepOld | Remove-Item -Force
  }
  Copy-Item -LiteralPath $newPrg -Destination $prg -Force
  Write-Utf8 $LastPlanFile $plan.Code
  Say "App prête : $prg" 'Green'
  if ((Get-Setting $config 'shortcut') -and (Set-Shortcut)) {
    if ($firstRun) { Say "Icône « RandoPacer vers Edge » ajoutée sur ton bureau." 'Green' }
  }

  # 5. Copier sur l'Edge
  Step "5. Copie sur l'Edge"
  while ($true) {
    $edge = Find-Edge
    if ($edge) { break }
    Say "Je ne trouve pas l'Edge. Branche-le en USB et attends qu'il affiche qu'il est connecté." 'Yellow'
    $a = (Read-Answer "Puis appuie sur Entrée (ou tape N pour t'arrêter là : l'app reste dans $outDir)" 'OK').ToUpper()
    if ($a -eq 'N') {
      Say "D'accord. Pour l'installer plus tard, copie $prg dans le dossier Garmin\Apps de l'Edge."
      return
    }
  }
  Say "Edge trouvé : $($edge.Name)."
  Say "Retrait des anciens réglages de l'app sur l'Edge (sinon il garderait l'ancien plan)…"
  if (-not (Remove-EdgeSettings $edge ([IO.Path]::Combine($outDir, 'anciennes', 'reglages-Edge')))) {
    Say "Je n'ai pas pu les retirer. Sur l'Edge, supprime à la main le fichier Garmin\Apps\Settings\RandoPacer.SET." 'Yellow'
  }
  Say 'Copie de la nouvelle app…'
  if (Copy-ToEdge $edge $prg) {
    Say "C'est fait ! Débranche l'Edge : au redémarrage, RandoPacer a le nouveau plan." 'Green'
  } else {
    Say "Je n'ai pas pu vérifier la fin de la copie. Attends que la fenêtre de copie de Windows se ferme, puis débranche l'Edge." 'Yellow'
  }
}

# Lancé directement (et non chargé par un test) : on déroule, et la fenêtre reste ouverte à la fin.
if ($MyInvocation.InvocationName -ne '.') {
  try {
    Invoke-Main
  } catch [System.OperationCanceledException] {
    Say $_.Exception.Message 'Red'
  } catch {
    Say "Erreur inattendue : $($_.Exception.Message)" 'Red'
    Say 'Fais une capture de cette fenêtre et envoie-la à Claude.' 'Red'
  }
  Write-Host ''
  Read-Host 'Appuie sur Entrée pour fermer cette fenêtre' | Out-Null
}
