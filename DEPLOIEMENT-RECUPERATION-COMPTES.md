# Déploiement — récupération des comptes JDN ADMAX

Cette mise à jour ajoute une récupération par code à usage unique. Le mot de passe existant n'est jamais lisible dans l'administration et n'est jamais stocké dans une table du site.

## 1. Exécuter les migrations SQL

Dans Supabase > SQL Editor, exécuter intégralement, une par une :

1. `supabase-recovery-codes.sql`
2. `supabase-admin-user-search.sql`

La table `account_recovery_codes` ne contient que le hash du code. Le code en clair n'est montré qu'une fois à l'administrateur.

## 2. Déployer les Edge Functions

Dans Supabase > Edge Functions, créer et déployer les fonctions à partir des fichiers du dépôt :

- `supabase/functions/admin-create-recovery-code/index.ts`
- `supabase/functions/redeem-recovery-code/index.ts`
- `supabase/functions/admin-delete-user/index.ts`

Réglage de sécurité :
- `admin-create-recovery-code` : vérification JWT activée.
- `admin-delete-user` : vérification JWT activée.
- `redeem-recovery-code` : désactiver la vérification JWT de la passerelle, car le titulaire n'est pas connecté lorsqu'il saisit son code. La fonction vérifie elle-même le code à usage unique.

Les fonctions utilisent les variables Supabase côté serveur `SUPABASE_URL`, `SUPABASE_ANON_KEY` et `SUPABASE_SERVICE_ROLE_KEY`. Ne jamais copier la clé service_role dans `config.js`, dans le site ou dans Netlify.

## 3. Utilisation

1. L'utilisateur contacte l'assistance WhatsApp.
2. L'administrateur recherche son nom, son téléphone ou son e-mail.
3. Après vérification de son identité, cliquer sur « Générer un code ».
4. Envoyer le code affiché une seule fois à l'utilisateur. Il expire après 30 minutes.
5. L'utilisateur ouvre Connexion > « Récupérer mon compte avec un code WhatsApp », saisit le code et choisit un mot de passe d'au moins 10 caractères.
6. Le code est consommé atomiquement et le mot de passe est remplacé. L'adresse e-mail du compte est également marquée comme confirmée après cette vérification assistée.

Chaque nouveau code est distinct et peut être généré même si d'autres codes sont encore en attente. Un code déjà utilisé, expiré ou révoqué ne peut plus servir.

## 4. Suppression de compte

La suppression définitive est exécutée côté serveur après vérification du rôle administrateur. Les comptes administrateurs sont protégés. La suppression peut échouer si une relation SQL externe empêche la suppression de l'utilisateur ; dans ce cas, ne pas contourner les contraintes sans examiner les données liées.

## 5. Mise à jour du site

Après déploiement des fonctions et exécution des deux migrations SQL, télécharger le ZIP du dépôt GitHub et le téléverser manuellement dans Netlify. Le site Netlify n'étant pas relié automatiquement à GitHub, les commits seuls ne mettent pas le site en ligne.
