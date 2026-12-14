JDNEXIA — PACK COMPLET DU PROJET (SOURCE)
================================================

CONTENU
- index.html : site public + application à espaces selon le rôle.
- styles.css : interface responsive et animations.
- app.js : authentification, espace annonceur, diffuseur et administration.
- config.js : configuration publique Supabase à compléter.
- logo-jdn-admax.png : logo fourni par le propriétaire du projet.
- supabase-schema.sql : tables, rôles, sécurité RLS, opérations financières et fonctions SQL.
- netlify.toml : configuration d'hébergement Netlify.
- README-INSTALLATION.txt : ce guide.

INSTALLATION
1. Créer un projet Supabase.
2. Ouvrir SQL Editor dans Supabase.
3. Copier et exécuter tout le contenu de supabase-schema.sql.
4. Dans Authentication > URL Configuration, renseigner l'URL de ton site Netlify et les URL de redirection autorisées.
5. Ouvrir Project Settings > API et copier Project URL + clé anon/publishable.
6. Remplacer les deux valeurs dans config.js. Ne jamais mettre la clé service_role dans le navigateur.
7. Déposer les fichiers du ZIP à la racine d'un nouveau site Netlify.
8. Créer ton compte avec l'adresse e-mail propriétaire.
9. Dans Supabase SQL Editor, exécuter :
   update public.profiles set role='admin' where id='UUID_DU_COMPTE';
   Remplacer UUID_DU_COMPTE par l'identifiant réel du compte.
10. Se déconnecter puis se reconnecter. L'espace Administration sera disponible.

FONCTIONS INCLUSES DANS LE CODE
- Authentification Supabase e-mail/mot de passe.
- Création de comptes annonceur et diffuseur.
- Espaces annonceur, diffuseur et administration selon rôle.
- Création de campagnes avec budget minimum de 1 000 FCFA.
- Paiement annonceur soumis puis confirmé manuellement par admin.
- Attribution manuelle de missions par l'administration.
- Soumission de preuves et validation/refus par admin.
- Rémunération par vue : 1 FCFA sans clic, 1,50 FCFA au total si la personne clique, limitée à l'enveloppe de 60 % du budget.
- Portefeuille et demandes de retrait dès 100 FCFA.
- Confirmation manuelle d'un retrait après transfert réel.
- Journal financier.

LIMITES À CONNAÎTRE AVANT MISE EN PRODUCTION
Ce pack constitue une base applicative complète à configurer et à auditer, mais il ne rend pas automatiquement actifs les services externes :
- Aucun numéro de réception Airtel Money / MTN Mobile Money n'est intégré.
- Aucun paiement mobile automatique n'est connecté : l'administration vérifie les transferts réels manuellement.
- Aucune API Facebook, Instagram, TikTok, WhatsApp ou Telegram n'est connectée. Les autorisations et accès officiels dépendent de chaque plateforme.
- L'OCR et la détection anti-fraude ne sont pas connectés. Les preuves sont soumises et examinées par l'administration.
- La distribution intelligente automatique n'est pas activée dans cette version : l'administration attribue les missions depuis son espace.
- Les vues des statuts WhatsApp personnels ne sont pas certifiables automatiquement par une API publique. Ne pas présenter une capture comme mesure indépendante.
- Les rapports PDF avancés, remboursements et barème détaillé annonceur restent à finaliser.
- La configuration, le test de sécurité, les politiques de confidentialité et la validation juridique sont nécessaires avant lancement réel.

SÉCURITÉ
- La clé service_role Supabase ne doit jamais être intégrée dans les fichiers frontend.
- Protéger les comptes administrateurs avec un mot de passe fort et MFA si disponible.
- Vérifier les politiques RLS avant toute mise en ligne.
- Effectuer des sauvegardes et auditer les opérations financières.
- Le rôle admin ne peut pas être choisi à l'inscription : il est attribué par le propriétaire via SQL.

RÈGLES FINANCIÈRES ACTUELLEMENT PARAMÉTRÉES
- Budget minimum campagne : 1 000 FCFA.
- 60 % du budget : enveloppe diffuseurs.
- 40 % restants : part brute JDNEXIA avant frais.
- 1 vue validée sans clic : 1 FCFA. Une vue validée avec clic : 1,50 FCFA au total (soit 1 FCFA + 0,50 FCFA de bonus clic).
- Aucun plafond individuel fixe ; l'enveloppe campagne reste la limite absolue.
- Retrait minimum : 100 FCFA.
- Paiements et retraits manuels, après vérification réelle.


MISE À JOUR JDNEXIA — MIGRATION FINANCIÈRE
Exécuter le fichier supabase-migration-jdnexia.sql dans Supabase SQL Editor après sauvegarde. Cette migration conserve les données existantes, passe l'enveloppe diffuseurs à 60 %, la part brute JDNEXIA à 40 %, autorise les montants à 0,50 FCFA et ajoute le nombre de clics validés aux preuves.
