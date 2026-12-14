-- JDN ADMAX — administration sécurisée des comptes
-- À exécuter dans Supabase > SQL Editor avec un compte propriétaire du projet.

CREATE OR REPLACE FUNCTION public.admin_list_users()
RETURNS TABLE (
  id uuid,
  email text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  full_name text,
  phone text,
  city text,
  interests text[],
  role text,
  referral_code text,
  is_suspended boolean,
  suspension_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.role::text = 'admin'
  ) THEN
    RAISE EXCEPTION 'Accès administrateur requis';
  END IF;

  RETURN QUERY
  SELECT
    u.id,
    u.email::text,
    u.created_at,
    u.last_sign_in_at,
    COALESCE(p.full_name, u.raw_user_meta_data->>'full_name'),
    p.phone,
    p.city,
    p.interests,
    p.role::text,
    p.referral_code,
    COALESCE(p.is_suspended, false),
    p.suspension_reason
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  ORDER BY u.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_users() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_list_users() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delete_user(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  target_role text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.role::text = 'admin'
  ) THEN
    RAISE EXCEPTION 'Accès administrateur requis';
  END IF;

  IF p_user_id IS NULL OR p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Suppression de ce compte interdite';
  END IF;

  SELECT p.role::text INTO target_role
  FROM public.profiles p
  WHERE p.id = p_user_id;

  IF target_role = 'admin' THEN
    RAISE EXCEPTION 'Un compte administrateur ne peut pas être supprimé ici';
  END IF;

  DELETE FROM auth.users WHERE id = p_user_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(uuid) TO authenticated;
