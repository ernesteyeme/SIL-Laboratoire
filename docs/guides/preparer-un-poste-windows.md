# Préparer un poste Windows (Chrome, Edge, Firefox)

Le script `scripts/windows/configurer-poste-smartlis.cmd` supprime l'alerte de sécurité du navigateur. Il s'utilise une fois par poste, sous Windows 7 SP1, 10 ou 11, quand SmartLIS utilise son autorité locale.

## 1. Régler le script (une seule fois)

1. Sur le serveur, affichez l'empreinte de l'autorité :

    ```bash
    sudo lims certificate show                                  # Ubuntu
    sudo bash /opt/lims-docker/lims-docker.sh certificate       # Docker, à partir de la version 1.47.0
    ```

2. Ouvrez le script avec le Bloc-notes et complétez ces deux lignes :

    ```bat
    set "SERVEUR=192.168.1.10"
    set "EMPREINTE=AA:BB:…"
    ```

Si elles restent vides, le script demande l'adresse du serveur, puis de confirmer l'empreinte. Si les ports ne sont pas 80 et 443, changez aussi `PORT_HTTP` et `PORT_HTTPS`.

## 2. Lancer le script sur chaque poste

1. Copiez le fichier **sur le disque du poste** (Bureau, par exemple), pas sur un lecteur réseau.
2. Double-cliquez dessus et acceptez la demande d'autorisation administrateur. Si Windows affiche « Windows a protégé votre ordinateur », choisissez **Informations complémentaires**, puis **Exécuter quand même**.
3. Enregistrez votre travail, puis acceptez la fermeture des navigateurs.
4. Rouvrez SmartLIS.

## Ce que fait le script

- Il télécharge `http://<serveur>/lims-ca.crt` et vérifie que c'est bien l'autorité locale de SmartLIS, avec la bonne empreinte.
- Il l'installe dans les **Autorités de certification racines de confiance** de l'ordinateur, utilisées par Chrome et Edge.
- Il active la stratégie Firefox `ImportEnterpriseRoots`. Firefox indique alors qu'il est géré par votre organisation : c'est normal.
- Il ouvre une connexion HTTPS pour vérifier le certificat du serveur.

| Message | Que faire |
| --- | --- |
| L'empreinte ne correspond pas | Ne pas continuer. Vérifier l'adresse et l'empreinte sur le serveur. |
| L'adresse n'est pas inscrite dans le certificat | Sur le serveur : `sudo bash /opt/lims-docker/lims-docker.sh certificate` (Docker) ou `sudo lims certificate renew` (Ubuntu). |
| Cette version de Windows ne permet pas au script de contrôler… | Courant sous Windows 7. Le certificat est installé : ouvrir l'adresse dans le navigateur, elle doit s'afficher sans alerte. |
| Méthode `CopyTo` introuvable (Windows 7) | Script d'une version antérieure à 1.48.1 : prendre le nouveau. |
| Le certificat n'est pas reconnu | Il a expiré ou vient d'une autre autorité : le renouveler sur le serveur. |

## Revenir en arrière

Dans PowerShell administrateur (Windows 7 compris). La seconde ligne retire le réglage de Firefox :

```powershell
certutil -delstore Root "Autorite locale LIMS"
Remove-ItemProperty 'HKLM:\SOFTWARE\Policies\Mozilla\Firefox\Certificates' ImportEnterpriseRoots
```
