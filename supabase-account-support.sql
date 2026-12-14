-- JDN ADMAX — support des comptes et recherche administrative
-- Exécuter dans Supabase > SQL Editor.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS email text;

-- Synchroniser les e-mails déjà présents dans Auth avec les profils.
UPDATE public.profiles p
SET email = u.email
FROM auth.users u
WHERE u.id = p.id
  AND (p.email IS DISTINCT FROM u.email);

-- L'administrateur peut rechercher les profils. Chaque utilisateur ne voit
-- toujours que son propre profil ; les autres rôles n'obtiennent pas l'accès.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "profiles owner or admin read" ON public.profiles;
CREATE POLICY "profiles owner or admin read"
ON public.profiles FOR SELECT TO authenticated
USING (id = auth.uid() OR public.is_admin());

GRANT SELECT ON public.profiles TO authenticated;

-- Garder l'e-mail à jour lors des nouvelles inscriptions et changements d'e-mail.
CREATE OR REPLACE FUNCTION public.jdn_sync_profile_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.profiles
  SET email = NEW.email
  WHERE id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS jdn_sync_profile_email_trigger ON auth.users;
CREATE TRIGGER jdn_sync_profile_email_trigger
AFTER INSERT OR UPDATE OF email ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.jdn_sync_profile_email();

-- Synchronisation immédiate des comptes déjà créés.
UPDATE public.profiles p
SET email = u.email
FROM auth.users u
WHERE u.id = p.id
  AND p.email IS DISTINCT FROM u.email;
