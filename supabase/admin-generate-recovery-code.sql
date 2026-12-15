-- JDN ADMAX : génération sécurisée des codes de récupération sans Edge Function.
-- À exécuter une seule fois dans Supabase > SQL Editor.
create or replace function public.admin_generate_recovery_code(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_admin_id uuid := auth.uid();
  v_role text;
  v_target_name text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_random bytea;
  v_code text := '';
  v_hash text;
  v_expires_at timestamptz := now() + interval '30 minutes';
  i integer;
begin
  if v_admin_id is null then
    raise exception 'Connexion administrateur requise.';
  end if;

  select role into v_role from public.profiles where id = v_admin_id;
  if v_role is distinct from 'admin' then
    raise exception 'Accès réservé à l’administration.';
  end if;

  if p_user_id is null or p_user_id = v_admin_id then
    raise exception 'Compte cible invalide.';
  end if;

  select full_name, role into v_target_name, v_role
  from public.profiles where id = p_user_id;

  if not found then
    raise exception 'Utilisateur introuvable.';
  end if;
  if v_role = 'admin' then
    raise exception 'La récupération des comptes administrateurs nécessite une procédure distincte.';
  end if;

  v_random := gen_random_bytes(12);
  for i in 0..11 loop
    v_code := v_code || substr(v_alphabet, (get_byte(v_random, i) % length(v_alphabet)) + 1, 1);
  end loop;

  v_hash := encode(digest(convert_to(v_code, 'UTF8'), 'sha256'), 'hex');

  insert into public.account_recovery_codes(user_id, code_hash, expires_at, created_by)
  values (p_user_id, v_hash, v_expires_at, v_admin_id);

  return jsonb_build_object(
    'code', v_code,
    'expires_at', v_expires_at,
    'user', coalesce(v_target_name, 'Utilisateur')
  );
end;
$$;

revoke all on function public.admin_generate_recovery_code(uuid) from public;
grant execute on function public.admin_generate_recovery_code(uuid) to authenticated;
