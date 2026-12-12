-- JDN ADMAX — Schéma Supabase (PostgreSQL)
-- À exécuter dans Supabase > SQL Editor avec un compte propriétaire.
create extension if not exists pgcrypto;

create type public.user_role as enum ('advertiser','publisher','admin');
create type public.campaign_status as enum ('pending_payment','payment_review','pending_review','active','paused','rejected','completed');
create type public.payment_status as enum ('submitted','confirmed','rejected');
create type public.mission_status as enum ('assigned','in_progress','submitted','validated','rejected','completed');
create type public.proof_status as enum ('submitted','reviewing','validated','rejected');
create type public.withdrawal_status as enum ('pending','processing','paid','rejected');

create table public.profiles(
 id uuid primary key references auth.users(id) on delete cascade,
 full_name text not null default '',
 role public.user_role not null default 'advertiser',
 phone text,
 created_at timestamptz not null default now()
);
create table public.campaigns(
 id uuid primary key default gen_random_uuid(),
 advertiser_id uuid not null references public.profiles(id),
 name text not null,
 description text not null,
 budget bigint not null check(budget>=1000),
 platforms text[] not null check(cardinality(platforms)>0),
 objective text not null default 'reach',
 duration_days int not null check(duration_days in (1,3,7,15,30)),
 region text not null default 'Congo',
 destination_url text not null,
 media_url text,
 status public.campaign_status not null default 'pending_payment',
 budget_reserved bigint not null default 0 check(budget_reserved>=0),
 publisher_envelope bigint generated always as (floor(budget::numeric*0.50)::bigint) stored,
 publisher_spent bigint not null default 0 check(publisher_spent>=0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check(publisher_spent<=publisher_envelope)
);
create table public.payments(
 id uuid primary key default gen_random_uuid(),
 campaign_id uuid not null references public.campaigns(id),
 advertiser_id uuid not null references public.profiles(id),
 amount bigint not null check(amount>=1000),
 method text not null check(method in ('Airtel Money','MTN Mobile Money')),
 transaction_reference text not null,
 proof_url text,
 verified_reference text,
 status public.payment_status not null default 'submitted',
 verified_by uuid references public.profiles(id),
 verified_at timestamptz,
 created_at timestamptz not null default now()
);
create table public.missions(
 id uuid primary key default gen_random_uuid(),
 campaign_id uuid not null references public.campaigns(id),
 publisher_id uuid not null references public.profiles(id),
 platform text not null,
 target_views bigint not null default 0 check(target_views>=0),
 status public.mission_status not null default 'assigned',
 created_at timestamptz not null default now(),
 unique(campaign_id,publisher_id,platform)
);
create table public.proofs(
 id uuid primary key default gen_random_uuid(),
 mission_id uuid not null references public.missions(id),
 publisher_id uuid not null references public.profiles(id),
 post_url text,
 proof_url text not null,
 views_claimed bigint not null default 0 check(views_claimed>=0),
 views_approved bigint not null default 0 check(views_approved>=0),
 view_type text not null check(view_type in ('declared','measured')),
 note text,
 review_note text,
 status public.proof_status not null default 'submitted',
 reviewed_by uuid references public.profiles(id),
 reviewed_at timestamptz,
 created_at timestamptz not null default now()
);
create table public.wallets(
 user_id uuid primary key references public.profiles(id) on delete cascade,
 available_balance bigint not null default 0 check(available_balance>=0),
 pending_balance bigint not null default 0 check(pending_balance>=0),
 updated_at timestamptz not null default now()
);
create table public.ledger_entries(
 id uuid primary key default gen_random_uuid(),
 user_id uuid references public.profiles(id),
 campaign_id uuid references public.campaigns(id),
 entry_type text not null,
 amount bigint not null,
 status text not null default 'posted',
 description text,
 reference_id uuid,
 created_at timestamptz not null default now()
);
create table public.withdrawals(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id),
 amount bigint not null check(amount>=100),
 method text not null check(method in ('Airtel Money','MTN Mobile Money')),
 phone text not null,
 status public.withdrawal_status not null default 'pending',
 transfer_reference text,
 processed_by uuid references public.profiles(id),
 processed_at timestamptz,
 created_at timestamptz not null default now()
);

create index campaigns_advertiser_idx on public.campaigns(advertiser_id,created_at desc);
create index missions_publisher_idx on public.missions(publisher_id,created_at desc);
create index proofs_publisher_idx on public.proofs(publisher_id,created_at desc);
create index payments_status_idx on public.payments(status,created_at);
create index withdrawals_status_idx on public.withdrawals(status,created_at);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.profiles where id=auth.uid() and role='admin'); $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path=public
as $$
declare requested text;
begin
 requested := coalesce(new.raw_user_meta_data->>'requested_role','advertiser');
 if requested not in ('advertiser','publisher') then requested := 'advertiser'; end if;
 insert into public.profiles(id,full_name,role)
 values(new.id,coalesce(new.raw_user_meta_data->>'full_name',''),requested::public.user_role)
 on conflict(id) do nothing;
 insert into public.wallets(user_id) values(new.id) on conflict(user_id) do nothing;
 return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- RPC : demande de retrait, débit du solde disponible dans une transaction.
create or replace function public.request_withdrawal(p_amount bigint,p_method text,p_phone text)
returns uuid language plpgsql security definer set search_path=public
as $$
declare wid uuid;
begin
 if auth.uid() is null then raise exception 'Connexion requise'; end if;
 if p_amount<100 then raise exception 'Le retrait minimum est de 100 FCFA'; end if;
 if p_method not in ('Airtel Money','MTN Mobile Money') then raise exception 'Moyen de retrait invalide'; end if;
 update public.wallets set available_balance=available_balance-p_amount,updated_at=now()
 where user_id=auth.uid() and available_balance>=p_amount;
 if not found then raise exception 'Solde disponible insuffisant'; end if;
 insert into public.withdrawals(user_id,amount,method,phone) values(auth.uid(),p_amount,p_method,p_phone) returning id into wid;
 insert into public.ledger_entries(user_id,entry_type,amount,status,description,reference_id)
 values(auth.uid(),'withdrawal_request',-p_amount,'pending','Demande de retrait',wid);
 return wid;
end; $$;

-- RPC : confirmation de paiement uniquement par administrateur.
create or replace function public.admin_confirm_payment(p_payment_id uuid,p_verified_reference text)
returns void language plpgsql security definer set search_path=public
as $$
declare p public.payments%rowtype;
begin
 if not public.is_admin() then raise exception 'Accès administrateur requis'; end if;
 select * into p from public.payments where id=p_payment_id for update;
 if not found or p.status<>'submitted' then raise exception 'Paiement introuvable ou déjà traité'; end if;
 update public.payments set status='confirmed',verified_reference=p_verified_reference,verified_by=auth.uid(),verified_at=now() where id=p.id;
 update public.campaigns set status='pending_review',budget_reserved=budget,updated_at=now() where id=p.campaign_id and status='pending_payment';
 insert into public.ledger_entries(user_id,campaign_id,entry_type,amount,status,description,reference_id)
 values(p.advertiser_id,p.campaign_id,'advertiser_payment',p.amount,'posted','Paiement annonceur confirmé',p.id);
end; $$;

-- RPC : validation ou refus d'une preuve. Rémunération à 1 FCFA/vue approuvée,
-- limitée au budget restant de l'enveloppe de 50 %.
create or replace function public.admin_review_proof(p_proof_id uuid,p_approved boolean,p_note text)
returns bigint language plpgsql security definer set search_path=public
as $$
declare pr public.proofs%rowtype; mi public.missions%rowtype; ca public.campaigns%rowtype; payable bigint; approved bigint;
begin
 if not public.is_admin() then raise exception 'Accès administrateur requis'; end if;
 select * into pr from public.proofs where id=p_proof_id for update;
 if not found or pr.status not in ('submitted','reviewing') then raise exception 'Preuve introuvable ou déjà traitée'; end if;
 select * into mi from public.missions where id=pr.mission_id for update;
 select * into ca from public.campaigns where id=mi.campaign_id for update;
 if not p_approved then
  update public.proofs set status='rejected',review_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() where id=pr.id;
  update public.missions set status='rejected' where id=mi.id;
  return 0;
 end if;
 payable := greatest(0,ca.publisher_envelope-ca.publisher_spent);
 approved := least(pr.views_claimed,payable);
 update public.proofs set status='validated',views_approved=approved,review_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() where id=pr.id;
 update public.missions set status='validated' where id=mi.id;
 update public.campaigns set publisher_spent=publisher_spent+approved,updated_at=now() where id=ca.id;
 insert into public.wallets(user_id,available_balance) values(pr.publisher_id,approved)
 on conflict(user_id) do update set available_balance=wallets.available_balance+excluded.available_balance,updated_at=now();
 insert into public.ledger_entries(user_id,campaign_id,entry_type,amount,status,description,reference_id)
 values(pr.publisher_id,ca.id,'view_commission',approved,'pending',approved||' vue(s) admissible(s) validée(s) à 1 FCFA',pr.id);
 return approved;
end; $$;

-- RPC : retrait payé après transfert réellement effectué.
create or replace function public.admin_complete_withdrawal(p_withdrawal_id uuid,p_transfer_reference text)
returns void language plpgsql security definer set search_path=public
as $$
declare w public.withdrawals%rowtype;
begin
 if not public.is_admin() then raise exception 'Accès administrateur requis'; end if;
 select * into w from public.withdrawals where id=p_withdrawal_id for update;
 if not found or w.status not in ('pending','processing') then raise exception 'Demande introuvable ou déjà traitée'; end if;
 update public.withdrawals set status='paid',transfer_reference=p_transfer_reference,processed_by=auth.uid(),processed_at=now() where id=w.id;
 insert into public.ledger_entries(user_id,entry_type,amount,status,description,reference_id)
 values(w.user_id,'withdrawal_paid',-w.amount,'posted','Retrait transféré : '||p_transfer_reference,w.id);
end; $$;

-- RLS
alter table public.profiles enable row level security;
alter table public.campaigns enable row level security;
alter table public.payments enable row level security;
alter table public.missions enable row level security;
alter table public.proofs enable row level security;
alter table public.wallets enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.withdrawals enable row level security;

create policy "profiles read own or admin" on public.profiles for select using(id=auth.uid() or public.is_admin());
create policy "campaign advertiser read" on public.campaigns for select using(
 advertiser_id=auth.uid() or public.is_admin() or
 exists(select 1 from public.missions m where m.campaign_id=campaigns.id and m.publisher_id=auth.uid())
);
create policy "campaign advertiser create" on public.campaigns for insert with check(advertiser_id=auth.uid() and exists(select 1 from public.profiles where id=auth.uid() and role='advertiser'));
create policy "campaign admin update" on public.campaigns for update using(public.is_admin()) with check(public.is_admin());
create policy "payments owner/admin read" on public.payments for select using(advertiser_id=auth.uid() or public.is_admin());
create policy "payments advertiser create" on public.payments for insert with check(advertiser_id=auth.uid() and exists(select 1 from public.campaigns c where c.id=campaign_id and c.advertiser_id=auth.uid()));
create policy "payments admin update" on public.payments for update using(public.is_admin()) with check(public.is_admin());
create policy "missions publisher/admin read" on public.missions for select using(publisher_id=auth.uid() or public.is_admin());
create policy "missions admin create" on public.missions for insert with check(public.is_admin());
create policy "missions admin update" on public.missions for update using(public.is_admin()) with check(public.is_admin());
create policy "proof publisher/admin read" on public.proofs for select using(publisher_id=auth.uid() or public.is_admin());
create policy "proof publisher create" on public.proofs for insert with check(publisher_id=auth.uid() and exists(select 1 from public.missions m where m.id=mission_id and m.publisher_id=auth.uid()));
create policy "proof admin update" on public.proofs for update using(public.is_admin()) with check(public.is_admin());
create policy "wallet own/admin read" on public.wallets for select using(user_id=auth.uid() or public.is_admin());
create policy "ledger own/admin read" on public.ledger_entries for select using(user_id=auth.uid() or public.is_admin());
create policy "withdrawals own/admin read" on public.withdrawals for select using(user_id=auth.uid() or public.is_admin());

grant usage on schema public to anon,authenticated;
grant select on public.profiles to authenticated;
grant select,insert,update on public.campaigns to authenticated;
grant select,insert,update on public.payments to authenticated;
grant select,insert,update on public.missions to authenticated;
grant select,insert,update on public.proofs to authenticated;
grant select on public.wallets,public.ledger_entries,public.withdrawals to authenticated;
grant execute on function public.request_withdrawal(bigint,text,text) to authenticated;
grant execute on function public.admin_confirm_payment(uuid,text) to authenticated;
grant execute on function public.admin_review_proof(uuid,boolean,text) to authenticated;
grant execute on function public.admin_complete_withdrawal(uuid,text) to authenticated;

-- Après inscription du propriétaire, attribuer le rôle admin depuis SQL Editor :
-- update public.profiles set role='admin' where id='UUID_DU_COMPTE';
