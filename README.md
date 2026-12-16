# RandoPacer

Pacing vélo pour Garmin Edge : finir à l'heure sur un parcours, pauses comprises.
*Cycling pacing for Garmin Edge: finish on time, stops included.*

- **Planificateur web** (`docs/`) : importe un GPX, calcule la vitesse et la puissance cibles portion par portion
  à partir d'un modèle physique, en tenant compte des pauses (ravitos, sommeil), de la nuit et de la fatigue.
  Génère un code de plan à coller dans les réglages de l'app Garmin.
- **Champ de données Connect IQ** (`garmin/`, en test) : affiche pendant la sortie l'avance ou le retard sur le plan,
  la vitesse moyenne requise, l'heure d'arrivée estimée et la prochaine pause. Voir [garmin/README.md](garmin/README.md).
- **RandoPacer-vers-Edge** (Windows, pour les essais) : un double-clic met le code de plan copié dans l'app,
  la fabrique et la copie sur l'Edge branché en USB. Voir [garmin/README.md](garmin/README.md#installer-sur-ledge-explore-2-essais).

Le planificateur est en ligne : https://evallez.github.io/RandoPacer/

Le cahier des charges est dans [CAHIER_DES_CHARGES.md](CAHIER_DES_CHARGES.md).

## Utiliser le planificateur en local

Le planificateur est une page statique, sans dépendance :

```bash
cd docs && python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

## Tests

```bash
npm test   # Node 18+
```

Après toute modification de `docs/style.css` ou `docs/js/`, lancer `npm run stamp` : la page
référence alors ses fichiers avec un tampon (`?v=…`), et un navigateur ne mélange plus une page
neuve avec d'anciens fichiers gardés en cache. Un test échoue tant que le tampon n'est pas à jour.
