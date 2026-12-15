# RandoPacer — Cahier des charges

*Version 0.1 du 14/12/2026, à valider.*

## 1. But

Aider un cycliste sur route à **tenir un temps total fixé** sur un parcours donné, de 3 heures à plusieurs jours.
L'app calcule une vitesse et un effort cibles pour chaque portion du parcours selon le relief, en comptant les pauses prévues (ravitos, sommeil).
Pendant la course, elle indique en permanence l'avance ou le retard sur le plan.

- Pour **tout le monde** : pas de réglage propre à un seul cycliste.
- Langues : **français et anglais**. Unités : celles réglées sur le compteur (km ou miles).
- Objectif : publication sur le **Connect IQ Store**.

## 2. Architecture

| Élément | Rôle | Technologie |
|---|---|---|
| **Planificateur** | Importer le GPX, saisir les réglages, calculer le plan, générer le code du plan | Page web statique (hébergée gratuitement sur GitHub Pages), utilisable sur PC et téléphone |
| **Champ de données** | Afficher pendant la sortie l'écart au plan, les cibles et les pauses | Connect IQ (Monkey C), sur une page entière du compteur |

**Envoi du plan au compteur :** le planificateur génère un **code compact**. On le colle dans les réglages de l'app, depuis l'app Garmin Connect sur le téléphone.

## 3. Planificateur

### 3.1 Ce qu'on saisit
- **Parcours** : fichier GPX avec altitude. L'altitude est lissée pour retirer le bruit du GPS.
- **Date et heure de départ** : servent à calculer les heures de nuit.
- **Temps total visé**, pauses comprises.
- **Pauses** : une liste de pauses, chacune avec un point kilométrique, une durée et un nom (ravito, sommeil…).
- **Barrières horaires** (facultatives), voir § 3.4.
- **Cycliste** : poids. La FTP est facultative ; elle sert seulement à vérifier si l'objectif est réaliste.
- **Correction du capteur de puissance (%)** : par défaut 0. Pour un capteur qui ne mesure qu'une jambe et lit trop bas, on indique de combien (par exemple +10 %).
  Le modèle physique reste en watts réels. Les puissances cibles sont affichées dans les unités du capteur, comme la FTP du cycliste. La correction est transmise au compteur dans le code du plan.
- **Vélo** : poids du vélo avec les bagages.
- **Position**, à choisir dans une liste. Les valeurs ci-dessous sont indicatives :
  - mains en haut du cintre : 0,40
  - mains sur les cocottes : 0,34
  - mains en bas du cintre : 0,30
  - prolongateurs : 0,26
  - bagages : +0,03

  Ces nombres mesurent la résistance de l'air (CdA, en m²). Un mode avancé permettra de saisir sa propre valeur.
- **Stratégie d'effort** : on pousse un peu plus en montée, avec une limite réglable (par défaut +15 % maximum). On réduit l'effort en descente. La vitesse en descente est plafonnée (par défaut 60 km/h).
- **Fatigue** : réglable et désactivable. L'effort baisse peu à peu au fil de la course (par défaut −10 % par 24 h).
- **Nuit** : réglable et désactivable. On roule moins fort la nuit (par défaut −10 %) et le plafond en descente est plus bas. Le lever et le coucher du soleil sont calculés d'après la position et la date.

### 3.2 Calcul
1. **Découpage** du parcours en portions de pente à peu près régulière, d'environ 200 m à 1 km.
2. **Modèle physique** : `P = [m·g·(Crr·cos θ + sin θ)·v + ½·ρ·CdA·v³] / η`
   - `P` : puissance (W) ; `v` : vitesse (m/s) ; `m` : masse du cycliste et du vélo (kg) ; `g` : 9,81 m/s² ; `θ` : angle de la pente
   - `Crr` : résistance au roulement, fixée à 0,0045 (route uniquement)
   - `ρ` : densité de l'air, calculée selon l'altitude ; `CdA` : résistance de l'air (voir la position)
   - `η` : rendement de la transmission, fixé à 0,975
3. **Puissance de chaque portion** = puissance de base × facteur de pente × facteur de fatigue × facteur de nuit.
4. On ajuste la **puissance de base** par essais successifs (recherche par dichotomie) jusqu'à ce que le temps de roulage soit égal au temps total visé moins les pauses.
   Les facteurs de fatigue et de nuit dépendent de l'heure de passage, donc ce calcul est répété jusqu'à ce que le résultat ne bouge plus.

### 3.3 Ce que le planificateur affiche
- **Résumé** : puissance moyenne, % de FTP (si elle est renseignée), indication que l'objectif est réaliste ou non, et heure d'arrivée.
- **Profil** du parcours avec les vitesses cibles et les pauses.
- **Tableau des passages** : pour chaque point kilométrique, l'heure prévue, la vitesse cible et la puissance cible.
- **Code du plan**, à copier.
- Plus tard : une feuille de route à imprimer.

### 3.4 Barrières horaires
- **Deux façons de les saisir**, au choix :
  - **Brevet ACP** : on choisit la distance (200, 300, 400, 600, 1000 ou 1200 km) et on ajoute les contrôles par leur
    point kilométrique. Les heures d'ouverture et de fermeture sont calculées selon le règlement ACP : vitesses
    d'ouverture de 34 à 26 km/h et de fermeture de 15 à 13,3 km/h selon la tranche de distance, règle française
    « km/20 + 1 h » pour les contrôles à moins de 60 km, arrivée fermée au délai du brevet (13 h 30, 20 h, 27 h,
    40 h, 75 h, 90 h). Le contrôle d'arrivée est ajouté automatiquement.
  - **Barrières de l'organisateur** : point kilométrique, nom, heure de fermeture et heure d'ouverture facultative,
    en heure de la journée ou en temps depuis le départ (au choix).
- **Marge visée** : un curseur par barrière. Sans marge, la barrière sert seulement d'avertissement. Avec une marge,
  le plan prévoit d'y passer au plus tard à « fermeture − marge » : l'effort est avancé avant la barrière et réduit
  après, sans changer le temps total. Si c'est impossible, un message l'indique.
- **Affichage** : marge prévue à chaque barrière (verte à partir de 30 min, orange en dessous, rouge en cas de
  retard), avertissement si l'on arrive avant l'ouverture, lignes verticales sur les graphiques, lignes dans le
  tableau des passages, et la plus petite marge du parcours dans le résumé.
- **Code du plan** : format v3 seulement s'il y a des barrières (heure de départ prévue, puis pour chaque barrière
  sa position et ses heures d'ouverture et de fermeture en minutes depuis le départ). Sans barrière, le code reste
  au format v2, lu aussi par les anciennes versions de l'app.

### 3.5 Mes planifs (sauvegarde)
- **Rangement** : par course (le parcours GPX) puis par version (tous les réglages : objectif, pauses, barrières,
  cycliste, stratégie). Une barre en haut de la page indique la planif ouverte et si elle a été modifiée depuis son
  enregistrement.
- **Actions** : Enregistrer (met à jour la version ouverte), Nouvelle version, et dans « Mes planifs » : ouvrir,
  renommer, dupliquer, exporter, supprimer une version ; renommer, exporter, supprimer une course.
- **Parcours gardé** : le tracé est enregistré avec la course (points arrondis à 0,1 m près, en écarts successifs),
  et la page rouvre le dernier parcours à la visite suivante. Recharger le même GPX retrouve la course déjà
  enregistrée.
- **Nouveau parcours** : en chargeant un GPX inconnu, la page garde le cycliste (poids, FTP, correction du capteur)
  et remet le reste à zéro : départ, objectif, pauses, barrières. Vélo + bagages, position, sacoches, stratégie,
  fatigue et nuit repartent des **réglages de départ** du cycliste (bouton « Utiliser les réglages actuels comme
  réglages de départ »), sinon des valeurs par défaut de la page. Un GPX déjà enregistré rouvre sa dernière version,
  avec un message qui le signale. Si la planif à l'écran n'est pas enregistrée, la page demande avant de la remplacer.
- **Où** : dans le navigateur (IndexedDB), sur l'appareil. La synchronisation de Chrome ne transporte pas ces données.
  Pour passer d'un appareil à l'autre ou garder une copie : **exporter** un fichier (une version, une course ou
  tout), par exemple dans Google Drive, puis **importer** ce fichier. L'import n'écrase rien : une version déjà là
  est ignorée, une version modifiée depuis est ajoutée à côté avec « (importée) ».
- **Comparer** 2 ou 3 versions d'une même course : départ, temps visé, arrivée, roulage, pauses, vitesse et
  puissance moyennes, intensité, plus petite marge, réglages qui diffèrent, heures aux pauses et aux barrières.
- Plus tard, peut-être : enregistrement dans Google Drive avec un compte Google, pour une synchronisation automatique.

## 4. Champ de données (Edge)

### 4.1 Réglages de l'app
- Code du plan
- Mode de guidage : **puissance** ou **zones cardiaques**
- FTP : lue dans le profil Garmin si le compteur le permet, sinon saisie dans les réglages (voir § 6)

### 4.2 Où l'on en est sur le parcours
- Position = longueur totale du parcours − **distance restante donnée par la navigation Garmin**. Cela corrige les écarts en cas de détour.
- Si aucune navigation n'est en cours, on utilise la distance parcourue.
- Le temps se compte à l'horloge réelle depuis le départ, parce que l'objectif est un temps total, pauses comprises.

### 4.3 Écran (une seule page)
Chaque ligne donne d'abord le plan, puis la réalité.

| Ligne | Contenu |
|---|---|
| Écart (une ligne) | `EN AVANCE +12 min`, en vert ; en rouge en cas de retard |
| Vitesse cible / actuelle | vitesse du plan à cet endroit / vitesse du moment |
| Effort cible / actuel | zone et plage cardiaque / cardio, **ou** zone et watts / puissance moyenne sur 3 s |
| Arrivée objectif / estimée | heures d'arrivée |
| Prochaine pause | sur une ligne : type (ravito, sommeil, pause), durée et distance jusqu'à elle ; pendant la pause : heure à laquelle repartir |
| Barrière (si le plan en a) | sous la pause : distance jusqu'à la prochaine barrière et marge estimée (`+1h25`, verte, orange sous 30 min, rouge en retard), ou son heure d'ouverture si l'on arrive trop tôt ; pendant une pause : `Repartir : plan / limite`, la limite étant l'heure de départ au plus tard pour passer la barrière suivante |
| Reste | distance et dénivelé positif restants |
| Profil | les 50 prochains km (un peu de déjà roulé à gauche), pauses en pointillés, barrières en traits orange, position en point rouge |

La « moyenne requise jusqu'à l'arrivée » a été retirée après le premier essai au simulateur (15/12/2026) :
peu parlante en montagne, et l'écart avec le plan dit déjà l'essentiel.

### 4.4 Calculs pendant la course
- **Écart** = temps prévu par le plan à la position actuelle − temps réellement écoulé.
- **Arrivée estimée** = maintenant + temps prévu par le plan pour le reste du parcours.
- **Zone cardiaque cible** : obtenue en convertissant le % de FTP de la portion, avec les zones du profil Garmin. Par défaut : moins de 55 % → Z1, 56–75 % → Z2, 76–90 % → Z3, 91–105 % → Z4, plus de 105 % → Z5.
  *Ce n'est qu'une approximation, et le cardio dérive au fil des longues épreuves.*
- **Marge à une barrière** = heure de fermeture − (départ + temps prévu par le plan jusqu'à la barrière − écart).
  Les heures des barrières suivent le départ prévu dans le plan si l'on part à moins de 12 h de lui ; sinon (plan
  préparé pour un autre jour), elles suivent le départ réel.
- Les pauses ne sont pas ajustées automatiquement, et il n'y a pas d'alertes. C'est le cycliste qui décide.

## 5. Hors de la première version
Vent, type de revêtement ou gravel, alertes, ajustement automatique des pauses, téléchargement du plan par Internet.

## 6. Points techniques à vérifier
- **Lecture de la FTP** : la fonction `UserProfile.getFunctionalThresholdPower()` n'existe que depuis la version 5.2.2 de Connect IQ. L'Edge Explore 2 n'en est probablement pas là. Sur ce compteur, la FTP serait donc saisie dans les réglages, et lue automatiquement sur les Edge plus récents. **À confirmer dans le SDK.**
- **Taille des réglages** : environ 8 Ko au total. Garmin Express limiterait chaque texte à 256 caractères, d'où la saisie par Garmin Connect mobile. Le code du plan doit donc être compact ; si besoin, on le découpera en plusieurs champs.
- **Mémoire disponible** pour un champ de données sur l'Explore 2 : à vérifier dans le SDK. Elle fixe le nombre maximum de portions du plan.

## 7. Étapes
1. Planificateur web : calcul et affichage, testé avec de vrais GPX.
2. Champ de données dans le simulateur Garmin (SDK sur Windows).
3. Essais sur l'Edge Explore 2 : sortie courte, puis longue.
4. Publication sur le Connect IQ Store.

## 8. Calibrage du modèle (vérification du 14/12/2026)

Quatre sorties réelles enregistrées avec un capteur de puissance ont été passées dans le planificateur.
On lui donne l'objectif = le temps réel de roulage, puis on compare la puissance qu'il demande à la puissance mesurée.

| Sortie | Distance | D+ | Vitesse | Puissance mesurée | Puissance du planificateur | Écart sur le temps prévu |
|---|---|---|---|---|---|---|
| Vallonnée | 69 km | 705 m | 26,3 km/h | 161 W | 155 W | −2 % |
| Vallonnée | 68 km | 708 m | 22,7 km/h | 111 W | 120 W | +5 % |
| Vallonnée | 71 km | 629 m | 23,5 km/h | 121 W | 118 W | −1 % |
| Montagne | 168 km | 4935 m | 15,5 km/h | 122 W | 136 W | +10 % |

- **Parcours vallonnés** : écart de puissance de 4 à 7 %, et de 5 % au plus sur le temps. Le réglage « mains sur les cocottes » (CdA 0,34) convient : le CdA équivalent mesuré va de 0,27 à 0,37.
- **Montagne** : sur les montées seules, la puissance mesurée est 7 % *en dessous* du minimum physique nécessaire pour hisser la masse supposée.
  L'écart vient donc de la mesure (capteur sur une seule manivelle, masse du vélo estimée), pas du modèle.
- **Décision** : pas de facteur de correction général.
- **Ajouté** : un réglage « correction du capteur (%) » (§ 3.1). Sur cette sortie en montagne, avec un vélo de 10 kg plus environ 1,5 kg de bidons et d'outils, le capteur (une seule jambe) lirait environ 10 % trop bas.
