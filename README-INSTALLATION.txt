JDNEXIA — PACK DU PROJET
========================

DÉPÔT
https://github.com/hervyjadneymakosso/JDN-ADMAX
Site Netlify actuel : https://jdn-admax.netlify.app

FICHIERS
- index.html : accueil, inscription, connexion et espaces utilisateurs.
- app.js : espaces annonceur, diffuseur et administration.
- styles.css : interface responsive.
- config.js : URL Supabase et clé publique publishable.
- track.html : page intermédiaire de suivi des clics qualifiés.
- supabase-schema.sql : schéma initial du projet.
- supabase-migration-jdnexia.sql : migration additive pour le projet Supabase déjà existant.
- netlify.toml : configuration Netlify.
- logo-jdn-admax.png : logo existant du projet.

RÈGLES FINANCIÈRES JDNEXIA
- Budget minimum d'une campagne : 1 000 FCFA.
- Répartition cible : 60 % du budget pour les rémunérations des diffuseurs et 40 % de part brute JDNEXIA avant frais.
- Vue de statut WhatsApp validée sans clic : 1 FCFA.
- Vue validée associée à un clic qualifié : 1,50 FCFA au total (1 FCFA + bonus de 0,50 FCFA).
- Un clic n'ajoute donc que 0,50 FCFA à la rémunération de la vue correspondante.
- Le total versé aux diffuseurs ne peut pas dépasser l'enveloppe de 60 % de la campagne.
- Retrait minimum : 100 FCFA.
- Paiements annonceurs et retraits diffuseurs : vérification et traitement manuels Airtel Money / MTN Mobile Money.

FONCTIONNALITÉS AJOUTÉES
- Inscription annonceur/diffuseur avec numéro WhatsApp, ville et centres d'intérêt.
- Code de parrainage personnel ; bonus unique de 20 FCFA au parrain lorsque le filleul atteint 100 FCFA de gains disponibles.
- Ciblage initial des campagnes par ville et centres d'intérêt.
- Attribution automatique initiale des missions par l'administrateur aux profils correspondants.
- Lien de suivi unique par mission.
- Page track.html : après 5 secondes sur la page, le visiteur doit continuer vers la destination ; le clic qualifié est enregistré une fois par empreinte, mission et jour.
- Les empreintes de suivi sont hachées ; l'adresse IP brute n'est pas enregistrée dans la table de clics.
- Statistiques annonceur : vues de statut validées, clics suivis et nombre de diffuseurs affectés.
- Notifications internes en temps réel lorsque l'utilisateur est connecté : attribution de mission, décision sur une preuve, paiement confirmé, campagne approuvée, seuil de retrait atteint et retrait payé.
- Espace notifications avec marquage comme lu.
- Administration : suspension/réactivation de comptes.
- Dépôt privé des captures JPG/PNG/WEBP (5 Mo maximum) dans Supabase Storage, avec liens signés pour l'administration.
- Validation des preuves par l'administration et crédit du portefeuille avec plafond de campagne.
- Retraits avec seuil minimum de 100 FCFA et historique financier.

MIGRATION SUPABASE — À FAIRE AVANT LA MISE EN LIGNE
1. Ouvrir le projet Supabase existant.
2. Faire une sauvegarde de la base avant toute modification.
3. Ouvrir SQL Editor.
4. Copier le contenu complet de supabase-migration-jdnexia.sql et l'exécuter une seule fois.
5. Vérifier que l'exécution se termine sans erreur.
6. Ne pas réexécuter supabase-schema.sql sur le projet existant : il s'agit du schéma initial et les types/tables sont déjà créés.
7. Garder la clé publishable dans config.js. Ne jamais placer une clé secret ou service_role dans le navigateur.
8. Déployer les fichiers du dépôt sur Netlify.

INSCRIPTION
- Le numéro WhatsApp est collecté au moment de l'inscription.
- Le code SMS de vérification n'est pas encore connecté : la saisie du numéro ne signifie pas qu'il a été vérifié.
- Pour ouvrir directement l'espace après inscription, le réglage Supabase Authentication > Providers > Email > Confirm email doit être désactivé. Ce réglage doit être contrôlé dans le tableau de bord Supabase.

LIMITES TECHNIQUES À CONNAÎTRE
- WhatsApp ne fournit pas à ce site une liste fiable des personnes qui ont vu un statut. Les vues de statut restent des chiffres déclarés par le diffuseur et vérifiés manuellement à partir de la capture fournie.
- Le lien personnel mesure les clics qualifiés sur le lien JDNEXIA. Il ne permet pas d'identifier les personnes qui ont simplement regardé le statut sans cliquer.
- La déduplication par empreinte IP + navigateur réduit les répétitions, mais ne constitue pas une preuve parfaite d'identité : VPN, réseaux partagés et changements d'appareil peuvent affecter le résultat.
- Les notifications internes sont intégrées. Les notifications push hors site, SMS, WhatsApp Business API et Telegram nécessitent des comptes/services externes et leurs clés ; ils ne sont pas activés dans ce pack.
- Les paiements Airtel Money et MTN MoMo sont soumis à vérification manuelle. Aucun paiement automatique n'est connecté.
- La distribution automatique est déclenchée par l'administrateur après approbation de la campagne. Le renouvellement intelligent avancé selon les performances reste une évolution ultérieure.
- Aucune API officielle de publication Facebook, Instagram, TikTok ou WhatsApp n'est connectée. Le diffuseur publie lui-même les contenus autorisés.
- L'OCR des captures n'est pas intégré ; la vérification des preuves reste humaine.
- Les statistiques d'une plateforme externe ne doivent jamais être présentées comme des mesures certifiées si elles ne sont pas réellement fournies par une API officielle.

SÉCURITÉ ET EXPLOITATION
- Ne jamais partager la clé service_role.
- Protéger le compte administrateur avec un mot de passe fort et l'authentification multifacteur si disponible.
- Vérifier régulièrement les paiements reçus avant de créditer les campagnes.
- Ne confirmer un retrait qu'après avoir réellement effectué le transfert.
- Conserver des sauvegardes et examiner les alertes de fraude.
- Les 40 % de JDNEXIA sont une part brute avant frais d'hébergement, frais de paiement, taxes, remboursements, parrainage et coûts de fonctionnement ; ce n'est pas un bénéfice net garanti.

INSPIRATIONS FONCTIONNELLES
Le projet reprend des principes généraux observés sur les plateformes publicitaires et de diffusion : ciblage, missions, liens individualisés, statistiques, portefeuille, validation, parrainage, modération et suivi des opérations. Il ne reprend ni le code, ni la marque, ni les éléments propriétaires d'une autre plateforme.
