-- JDN ADMAX — codes de récupération à usage unique
create table if not exists public.account_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists account_recovery_codes_user_created_idx
  on public.account_recovery_codes(user_id, created_at desc);
create index if not exists account_recovery_codes_expiry_idx
  on public.account_recovery_codes(expires_at);

alter table public.account_recovery_codes enable row level security;
revoke all on public.account_recovery_codes from anon, authenticated;
grant all on public.account_recovery_codes to service_role;

-- Consomme un seul code valide, de façon atomique : impossible de réutiliser le même code.
create or replace function public.consume_account_recovery_code(p_code_hash text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
begin
  update public.account_recovery_codes
     set used_at = now()
   where id = (
     select id
       from public.account_recovery_codes
      where code_hash = p_code_hash
        and used_at is null
        and revoked_at is null
        and expires_at > now()
      order by created_at desc
      limit 1
      for update skip locked
   )
  returning user_id into v_user_id;

  return v_user_id;
end;
$$;

revoke all on function public.consume_account_recovery_code(text) from public, anon, authenticated;
grant execute on function public.consume_account_recovery_code(text) to service_role;
