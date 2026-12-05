# 0002 — La commune est résolue par le nom de domaine

- **Statut** : proposé ; complété par 0015 (commune reconnue aussi par le chemin)
- **Contexte** : chaque commune veut son application installable (nom, icône), et l’installation des seniors passe par un QR code.
- **Décision** : une origine par commune (`beaugency.avecvous.fr` ou `app.beaugency.fr`). Le serveur lit `Host`, cherche la table `domaine` et pose le contexte. Manifest et service worker sont donc propres à chaque commune sans configuration côté client.
- **Conséquences** : certificats TLS à la demande (Caddy, autorisés par la base) ; changer d’adresse fait perdre installations et abonnements (choix définitif, BT-10) ; le sélecteur BF-35 reste dans l’origine de la commune d’installation.
