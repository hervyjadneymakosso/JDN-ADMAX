-- JDN ADMAX — recherche sécurisée des comptes depuis l'espace administrateur
create or replace function public.admin_list_users_support()
returns table (
  id uuid,
  full_name text,
  email text,
  phone text,
  city text,
  interests text[],
  role text,
  referral_code text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  is_suspended boolean,
  suspension_reason text
)
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role::text = 'admin'
  ) then
    raise exception 'Accès réservé à l’administration.';
  end if;

  return query
  select
    p.id,
    coalesce(p.full_name, u.raw_user_meta_data->>'full_name'),
    u.email::text,
    p.phone::text,
    p.city::text,
    p.interests,
    p.role::text,
    p.referral_code::text,
    u.created_at,
    u.last_sign_in_at,
    coalesce(p.is_suspended, false),
    p.suspension_reason::text
  from public.profiles p
  join auth.users u on u.id = p.id
  order by u.created_at desc;
end;
$$;

revoke all on function public.admin_list_users_support() from public, anon;
grant execute on function public.admin_list_users_support() to authenticated;
