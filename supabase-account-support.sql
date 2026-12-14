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

-- Compléter le déclencheur d'inscription existant pour enregistrer l'e-mail
-- dès la création du profil, sans exposer le mot de passe.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  requested text;
  referrer uuid;
BEGIN
  requested := coalesce(NEW.raw_user_meta_data->>'requested_role','advertiser');
  IF requested NOT IN ('advertiser','publisher') THEN
    requested := 'advertiser';
  END IF;

  IF nullif(NEW.raw_user_meta_data->>'referral_code','') IS NOT NULL THEN
    SELECT id INTO referrer
    FROM public.profiles
    WHERE referral_code = upper(trim(NEW.raw_user_meta_data->>'referral_code'))
    LIMIT 1;
  END IF;

  INSERT INTO public.profiles(id,email,full_name,role,phone,city,interests,referred_by)
  VALUES(
    NEW.id,
    NEW.email,
    coalesce(NEW.raw_user_meta_data->>'full_name',''),
    requested::public.user_role,
    nullif(NEW.raw_user_meta_data->>'phone',''),
    nullif(NEW.raw_user_meta_data->>'city',''),
    coalesce(array(
      SELECT jsonb_array_elements_text(
        coalesce(NEW.raw_user_meta_data->'interests','[]'::jsonb)
      )
    ), '{}'),
    referrer
  )
  ON CONFLICT(id) DO UPDATE SET email = EXCLUDED.email;

  INSERT INTO public.wallets(user_id)
  VALUES(NEW.id)
  ON CONFLICT(user_id) DO NOTHING;

  RETURN NEW;
END;
$$;
