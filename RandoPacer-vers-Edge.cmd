@echo off
rem Double-clic : envoie vers l'Edge le plan copie sur la page RandoPacer (bouton "Copier le code").
rem Le travail est fait par garmin\outils\vers-edge.ps1.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0garmin\outils\vers-edge.ps1"
