# RandoPacer : champ de données Garmin (Connect IQ)

Le champ occupe une page entière du compteur. Il affiche, toujours dans l'ordre « plan / réalité » :
- l'avance ou le retard sur le plan, sur une ligne (en vert ou en rouge) ;
- la vitesse cible de la portion en cours / ta vitesse actuelle ;
- l'effort cible / ton effort actuel : zone et plage cardiaque / ton cardio, ou zone et watts / ta puissance sur 3 s ;
- l'heure d'arrivée visée / l'heure estimée ;
- la prochaine pause (ravito, sommeil ou pause), sa durée et la distance jusqu'à elle ;
- la distance et le dénivelé restants ;
- en bas, le **profil des 50 prochains km** : partie déjà roulée en bleu, pauses en pointillés avec leur initiale,
  ta position en point rouge. Il faut un code de plan fait avec le planificateur à partir du 15/12/2026
  (les codes plus anciens restent acceptés, mais sans profil).

À l'arrêt pendant une pause, il indique l'heure à laquelle repartir pour rester dans le plan.
Si on le met dans une petite case, il n'affiche que l'écart et la vitesse cible / actuelle.

Appareil visé pour l'instant : **Edge Explore 2** (`edgeexplore2`). D'autres Edge suivront.

## Prérequis (Windows)
Visual Studio Code, l'extension **Monkey C** (Garmin), le **Connect IQ SDK Manager** avec le kit installé et l'appareil
« Edge Explore 2 » téléchargé, et une clé de développeur (`Monkey C: Generate a Developer Key`).

## Ouvrir le projet
Dans VS Code : **File → Open Folder…** et choisis le dossier `garmin` du dépôt.

## Lancer les tests
`Ctrl+Maj+P` puis **Monkey C: Run Tests**, appareil **Edge Explore 2**. Les cinq tests (lecture du code du plan, codes de
l'ancien format, codes abîmés, calculs, barrières horaires) doivent passer.

## Essayer dans le simulateur
1. Ouvre un fichier `.mc` du dossier `source`, puis **Run → Run Without Debugging** (`Ctrl+F5`), appareil
   **Edge Explore 2**. Le simulateur s'ouvre et affiche « No plan » (« Aucun plan » si le simulateur est réglé en
   français : **Settings → Language**).
2. Dans le simulateur : **File → Edit Persistent Storage → Edit Application.Properties data**, colle le code du plan
   (copié depuis le planificateur) dans `planCode`, renseigne `ftp`, puis valide.
3. Pour simuler une sortie : **Simulation → Activity Data**, puis le bouton lecture ▶ en bas à gauche de cette
   fenêtre (données inventées, ou un fichier `.fit`/`.gpx` d'une vraie sortie avec la source « FIT/GPX Playable File »),
   **puis seulement** **Data Fields → Timer → Start Activity**. Dans cet ordre, sinon la distance reste à zéro.

## Installer sur l'Edge Explore 2 (essais)

### En un double-clic (Windows)
Il faut Java, le SDK Connect IQ installé avec le **Connect IQ SDK Manager** (appareil « Edge Explore 2 » compris)
et ta clé de développeur. Pas besoin de VS Code.
1. Sur le planificateur, clique sur **Copier le code** (tout en bas de la page).
2. Double-clique sur **`RandoPacer-vers-Edge.cmd`**, à la racine du dossier RandoPacer (ou sur l'icône
   « RandoPacer vers Edge » du bureau, créée au premier lancement).
3. L'outil met le code dans `resources/settings/properties.xml`, fabrique l'app dans `C:\RandoPacerBuild`
   (l'ancienne version est gardée dans `C:\RandoPacerBuild\anciennes`), puis la copie dans `Garmin\Apps` de l'Edge
   branché en USB. Il ne copie jamais sur un autre appareil Garmin (une montre par exemple).
   Il retire aussi de l'Edge `Garmin\Apps\Settings\RandoPacer.SET` (mis de côté dans
   `C:\RandoPacerBuild\anciennes\reglages-Edge`) : l'Edge y garde les réglages de l'app, dont le code du plan, et
   les préfère aux valeurs d'une nouvelle app. Sans ça, il garderait l'ancien plan.
4. Débranche l'Edge : l'app démarre avec le nouveau plan.

Au premier lancement, l'outil demande la clé de développeur, le guidage (cardio ou puissance) et la FTP. Il les garde
dans `%APPDATA%\RandoPacer\vers-edge.json`, hors du dossier du projet. Pour changer le guidage ou la FTP, tape **R**
quand il résume le plan. Si rien n'est copié, il propose de renvoyer le dernier plan envoyé (utile après avoir
téléchargé une nouvelle version de l'app).

Le travail est fait par `outils/vers-edge.ps1` (Windows PowerShell 5.1, présent sur Windows 10 et 11).

### À la main
1. Colle le code du plan comme valeur par défaut de `planCode` dans `resources/settings/properties.xml`
   (entre `<property id="planCode" type="string">` et `</property>`), et ta FTP dans `ftp`.
   Une app installée à la main ne reçoit pas les réglages de Garmin Connect : cette étape ne sert que pour les essais.
   Si l'app était déjà sur l'Edge, supprime aussi `GARMIN\APPS\SETTINGS\RandoPacer.SET` sur le compteur : sinon il
   garde les anciens réglages, donc l'ancien plan.
2. `Ctrl+Maj+P` puis **Monkey C: Build for Device**, appareil **Edge Explore 2**. Le fichier `.prg` est créé dans `bin`.
3. Branche l'Edge en USB et copie le `.prg` dans le dossier `GARMIN\APPS` du compteur. Débranche-le.
4. Sur l'Edge : **Menu → Profils d'activité → (ton profil) → Écrans de données**. Ajoute un écran à **1 champ**,
   puis choisis **Connect IQ → RandoPacer**.
5. Charge aussi le parcours (le même GPX) dans l'Edge et suis-le : le champ se recale alors sur la distance restante
   du parcours.

Pendant une sortie longue, **ne termine pas l'activité pendant une pause ou une nuit : mets-la seulement en pause.**
Le champ compte le temps depuis le départ de l'activité.

## Utilisation normale
Une fois l'app publiée sur le Connect IQ Store (en bêta privée d'abord), le code du plan se colle dans les réglages
de l'app depuis **Garmin Connect** sur le téléphone : Appareils → Edge Explore 2 → Activités et applications →
RandoPacer → Réglages.
