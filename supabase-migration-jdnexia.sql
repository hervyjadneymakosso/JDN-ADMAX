-- JDNEXIA — migration additive et non destructive
-- Sauvegarder Supabase avant exécution. Les comptes et campagnes existants sont conservés.
-- Tout le script est atomique : en cas d'erreur, PostgreSQL annule les changements.
begin;

create extension if not exists pgcrypto;

-- 1) Modèle financier : 60 % diffuseurs / 40 % JDNEXIA.
-- État vérifié sur la base actuelle :
-- budget reste bigint; publisher_envelope est déjà une colonne générée à 60 %.
-- Les soldes et montants wallet/ledger/withdrawals sont déjà numeric.
-- On conserve donc les colonnes et types existants : aucun ALTER TYPE ni DROP COLUMN.
DO $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.campaigns'::regclass
      and conname = 'campaigns_publisher_spent_envelope_check'
  ) then
    alter table public.campaigns
      add constraint campaigns_publisher_spent_envelope_check
      check (publisher_spent >= 0 and publisher_spent <= publisher_envelope);
  end if;
END $$;

-- Ne pas supprimer/recréer ici wallet_referral_threshold :
-- le déclencheur existe déjà et ses colonnes sont déjà au type numeric.

alter table public.proofs add column if not exists clicks_claimed bigint not null default 0;
alter table public.proofs add column if not exists clicks_approved bigint not null default 0;
alter table public.proofs add column if not exists reward_amount numeric(14,2) not null default 0;

-- 2) Ciblage, profils et liens de suivi individuels.
alter table public.profiles add column if not exists city text;
alter table public.profiles add column if not exists interests text[] not null default '{}';
alter table public.profiles add column if not exists referral_code text;
alter table public.profiles add column if not exists referred_by uuid references public.profiles(id);
update public.profiles
set referral_code=upper(substr(replace(gen_random_uuid()::text,'-',''),1,8))
where referral_code is null;
alter table public.profiles alter column referral_code
  set default upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
create unique index if not exists profiles_referral_code_uidx on public.profiles(referral_code);

alter table public.campaigns add column if not exists target_interests text[] not null default '{}';
alter table public.campaigns add column if not exists target_city text;
alter table public.campaigns add column if not exists max_age integer;
alter table public.campaigns add column if not exists min_age integer;
alter table public.campaigns add column if not exists max_per_publisher numeric(14,2);
alter table public.missions add column if not exists tracking_token uuid default gen_random_uuid();
update public.missions set tracking_token=gen_random_uuid() where tracking_token is null;
alter table public.missions alter column tracking_token set not null;
create unique index if not exists missions_tracking_token_uidx on public.missions(tracking_token);

create table if not exists public.tracking_clicks (
 id uuid primary key default gen_random_uuid(),
 mission_id uuid not null references public.missions(id) on delete cascade,
 visitor_hash text not null,
 clicked_at timestamptz not null default now(),
 clicked_on date generated always as ((clicked_at at time zone 'UTC')::date) stored,
 rewarded_at timestamptz,
 created_at timestamptz not null default now(),
 unique(mission_id, visitor_hash, clicked_on)
);
alter table public.tracking_clicks add column if not exists campaign_id uuid references public.campaigns(id);
update public.tracking_clicks t set campaign_id=m.campaign_id from public.missions m
where t.mission_id=m.id and t.campaign_id is null;
alter table public.tracking_clicks alter column campaign_id set not null;
alter table public.tracking_clicks drop constraint if exists tracking_clicks_mission_id_visitor_hash_clicked_on_key;
create unique index if not exists tracking_clicks_campaign_visitor_day_uidx
 on public.tracking_clicks(campaign_id,visitor_hash,clicked_on);
create index if not exists tracking_clicks_mission_idx on public.tracking_clicks(mission_id,clicked_at desc);

-- 3) Notifications internes et parrainage.
create table if not exists public.notifications (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 title text not null,
 body text not null,
 kind text not null default 'info',
 read_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications(user_id,created_at desc);

create table if not exists public.referral_rewards (
 id uuid primary key default gen_random_uuid(),
 referrer_id uuid not null references public.profiles(id),
 referee_id uuid not null unique references public.profiles(id),
 amount numeric(14,2) not null default 20 check(amount=20),
 created_at timestamptz not null default now()
);

-- 4) RLS : données visibles uniquement par leur propriétaire ou l'administration.
alter table public.notifications enable row level security;
alter table public.tracking_clicks enable row level security;
alter table public.referral_rewards enable row level security;

drop policy if exists "notifications owner read" on public.notifications;
create policy "notifications owner read" on public.notifications for select
 using(user_id=auth.uid() or public.is_admin());
drop policy if exists "notifications owner update" on public.notifications;
create policy "notifications owner update" on public.notifications for update
 using(user_id=auth.uid() or public.is_admin()) with check(user_id=auth.uid() or public.is_admin());

drop policy if exists "tracking owner or admin read" on public.tracking_clicks;
create policy "tracking owner or admin read" on public.tracking_clicks for select
 using(public.is_admin()
   or exists(select 1 from public.missions m where m.id=mission_id and m.publisher_id=auth.uid())
   or exists(select 1 from public.missions m join public.campaigns c on c.id=m.campaign_id
             where m.id=mission_id and c.advertiser_id=auth.uid()));

drop policy if exists "referral owner read" on public.referral_rewards;
create policy "referral owner read" on public.referral_rewards for select
 using(referrer_id=auth.uid() or referee_id=auth.uid() or public.is_admin());

grant select,update on public.notifications to authenticated;
grant select on public.tracking_clicks,public.referral_rewards to authenticated;

-- 5) Inscription : conserve le rôle demandé (jamais admin), téléphone, ville et code parrain.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path=public
as $$
declare
 requested text;
 referrer uuid;
begin
 requested := coalesce(new.raw_user_meta_data->>'requested_role','advertiser');
 if requested not in ('advertiser','publisher') then requested := 'advertiser'; end if;
 if nullif(new.raw_user_meta_data->>'referral_code','') is not null then
   select id into referrer from public.profiles
   where referral_code=upper(trim(new.raw_user_meta_data->>'referral_code')) limit 1;
 end if;
 insert into public.profiles(id,full_name,role,phone,city,interests,referred_by)
 values(new.id,
   coalesce(new.raw_user_meta_data->>'full_name',''),
   requested::public.user_role,
   nullif(new.raw_user_meta_data->>'phone',''),
   nullif(new.raw_user_meta_data->>'city',''),
   coalesce(array(select jsonb_array_elements_text(coalesce(new.raw_user_meta_data->'interests','[]'::jsonb))), '{}'),
   referrer)
 on conflict(id) do nothing;
 insert into public.wallets(user_id) values(new.id) on conflict(user_id) do nothing;
 return new;
end;
$$;

-- 6) Lien de suivi : une seule conversion qualifiée par mission / empreinte / jour.
-- Le site attend 5 secondes avant d'appeler cette fonction. L'IP brute n'est pas stockée.
drop function if exists public.register_tracking_click(uuid);
create or replace function public.register_tracking_click(p_token uuid,p_visitor_key text default null)
returns jsonb language plpgsql security definer set search_path=public
as $$
declare
 mi public.missions%rowtype;
 ca public.campaigns%rowtype;
 headers jsonb;
 ip text;
 ua text;
 fingerprint text;
 inserted_id uuid;
begin
 select * into mi from public.missions where tracking_token=p_token;
 if not found then raise exception 'Lien de campagne inconnu'; end if;
 if mi.status not in ('assigned','in_progress') then raise exception 'Cette mission est terminée ou suspendue'; end if;
 select * into ca from public.campaigns where id=mi.campaign_id;
 if ca.status <> 'active' then raise exception 'Cette campagne n’est plus active'; end if;
 headers := coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
 ip := split_part(coalesce(headers->>'cf-connecting-ip',headers->>'x-real-ip',headers->>'x-forwarded-for','unknown'),',',1);
 ua := coalesce(headers->>'user-agent','unknown');
 fingerprint := encode(digest(ip||'|'||ua||'|'||coalesce(nullif(p_visitor_key,''),'no-browser-key'),'sha256'),'hex');
 insert into public.tracking_clicks(mission_id,campaign_id,visitor_hash)
 values(mi.id,ca.id,fingerprint)
 on conflict(campaign_id,visitor_hash,clicked_on) do nothing
 returning id into inserted_id;
 return jsonb_build_object(
   'accepted', inserted_id is not null,
   'destination_url', ca.destination_url,
   'campaign_name', ca.name
 );
end;
$$;
grant execute on function public.register_tracking_click(uuid,text) to anon,authenticated;

-- 7) Distribution initiale ciblée : l'admin choisit une campagne active puis lance l'affectation.
create or replace function public.admin_distribute_campaign(p_campaign_id uuid)
returns integer language plpgsql security definer set search_path=public
as $$
declare
 ca public.campaigns%rowtype;
 pub record;
 chosen_platform text;
 assigned_count integer := 0;
begin
 if not public.is_admin() then raise exception 'Accès administrateur requis'; end if;
 select * into ca from public.campaigns where id=p_campaign_id for update;
 if not found or ca.status<>'active' then raise exception 'La campagne doit être active'; end if;
 foreach chosen_platform in array ca.platforms loop
   for pub in
     select p.id from public.profiles p
     where p.role='publisher'
       and (ca.target_city is null or lower(coalesce(p.city,'')) like '%'||lower(ca.target_city)||'%')
       and (cardinality(ca.target_interests)=0 or p.interests && ca.target_interests)
       and not exists(select 1 from public.missions m
                      where m.campaign_id=ca.id and m.publisher_id=p.id and m.platform=chosen_platform)
     order by p.created_at asc
   loop
     insert into public.missions(campaign_id,publisher_id,platform,target_views,status)
     values(ca.id,pub.id,chosen_platform,0,'assigned')
     on conflict(campaign_id,publisher_id,platform) do nothing;
     if found then assigned_count := assigned_count+1; end if;
   end loop;
 end loop;
 return assigned_count;
end;
$$;
grant execute on function public.admin_distribute_campaign(uuid) to authenticated;

-- 8) Notifications à la création d'une mission et à la validation d'une preuve.
create or replace function public.notify_mission_assigned() returns trigger
language plpgsql security definer set search_path=public
as $$
declare campaign_name text;
begin
 select name into campaign_name from public.campaigns where id=new.campaign_id;
 insert into public.notifications(user_id,title,body,kind)
 values(new.publisher_id,'Nouvelle campagne disponible',
        'Une mission « '||coalesce(campaign_name,'Campagne')||' » t’a été attribuée. Ouvre ton espace pour consulter le lien.', 'mission');
 return new;
end;
$$;
drop trigger if exists mission_assigned_notification on public.missions;
create trigger mission_assigned_notification after insert on public.missions
for each row execute function public.notify_mission_assigned();

create or replace function public.notify_proof_decision() returns trigger
language plpgsql security definer set search_path=public
as $$
begin
 if old.status is distinct from new.status and new.status in ('validated','rejected') then
   insert into public.notifications(user_id,title,body,kind)
   values(new.publisher_id,
     case when new.status='validated' then 'Preuve validée' else 'Preuve refusée' end,
     case when new.status='validated' then 'Ta preuve a été validée. Ton portefeuille a été crédité de '||coalesce(new.reward_amount,0)||' FCFA.'
          else 'Ta preuve a été refusée. Consulte le motif dans ton espace.' end,
     'proof');
 end if;
 return new;
end;
$$;
drop trigger if exists proof_decision_notification on public.proofs;
create trigger proof_decision_notification after update on public.proofs
for each row execute function public.notify_proof_decision();

-- 9) Parrainage : 20 FCFA une seule fois lorsque le filleul atteint 100 FCFA de solde disponible.
create or replace function public.reward_referrer_on_threshold() returns trigger
language plpgsql security definer set search_path=public
as $$
declare ref uuid; reward_id uuid;
begin
 if new.available_balance >= 100
    and (tg_op='INSERT' or old.available_balance < 100) then
   insert into public.notifications(user_id,title,body,kind)
   values(new.user_id,'Seuil de retrait atteint','Tu as atteint 100 FCFA ou plus. Tu peux demander un retrait depuis ton portefeuille.','wallet');
   select referred_by into ref from public.profiles where id=new.user_id;
   if ref is not null then
     insert into public.referral_rewards(referrer_id,referee_id,amount)
     values(ref,new.user_id,20)
     on conflict(referee_id) do nothing
     returning id into reward_id;
     if reward_id is not null then
       update public.wallets set available_balance=available_balance+20,updated_at=now()
       where user_id=ref;
       insert into public.ledger_entries(user_id,entry_type,amount,status,description,reference_id)
       values(ref,'referral_bonus',20,'posted','Bonus de parrainage : filleul arrivé à 100 FCFA',reward_id);
       insert into public.notifications(user_id,title,body,kind)
       values(ref,'Bonus de parrainage reçu','Ton filleul a atteint 100 FCFA. Tu reçois 20 FCFA.','referral');
     end if;
   end if;
 end if;
 return new;
end;
$$;
-- Le déclencheur wallet_referral_threshold existe déjà dans cette base.
-- On conserve le déclencheur en place; CREATE OR REPLACE FUNCTION ci-dessus
-- met à jour son comportement sans le supprimer ni le recréer.

-- 10) Crédit des preuves : 1 FCFA par vue validée + 0,50 FCFA par clic unique qualifié.
-- Le clic doit provenir du lien de suivi et être validé par la base, pas seulement déclaré.
drop function if exists public.admin_review_proof(uuid,boolean,text);
create function public.admin_review_proof(p_proof_id uuid,p_approved boolean,p_note text)
returns numeric(14,2) language plpgsql security definer set search_path=public
as $$
declare
 pr public.proofs%rowtype;
 mi public.missions%rowtype;
 ca public.campaigns%rowtype;
 remaining numeric(14,2);
 actual_clicks bigint;
 paid_views bigint;
 paid_clicks bigint;
 reward numeric(14,2);
begin
 if not public.is_admin() then raise exception 'Accès administrateur requis'; end if;
 select * into pr from public.proofs where id=p_proof_id for update;
 if not found or pr.status not in ('submitted','reviewing') then raise exception 'Preuve introuvable ou déjà traitée'; end if;
 select * into mi from public.missions where id=pr.mission_id for update;
 select * into ca from public.campaigns where id=mi.campaign_id for update;
 if not p_approved then
   update public.proofs set status='rejected',views_approved=0,clicks_approved=0,reward_amount=0,
     review_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() where id=pr.id;
   update public.missions set status='rejected' where id=mi.id;
   return 0;
 end if;
 remaining := greatest(0,ca.publisher_envelope-ca.publisher_spent);
 paid_views := least(pr.views_claimed,floor(remaining)::bigint);
 select count(*) into actual_clicks from public.tracking_clicks
 where mission_id=mi.id and rewarded_at is null;
 paid_clicks := least(actual_clicks,paid_views,floor(greatest(0,remaining-paid_views)*2)::bigint);
 reward := paid_views + paid_clicks*0.50;
 update public.proofs set status='validated',views_approved=paid_views,clicks_approved=paid_clicks,
   reward_amount=reward,review_note=p_note,reviewed_by=auth.uid(),reviewed_at=now()
 where id=pr.id;
 update public.missions set status='validated' where id=mi.id;
 if paid_clicks>0 then
   update public.tracking_clicks set rewarded_at=now()
   where id in (select id from public.tracking_clicks
     where mission_id=mi.id and rewarded_at is null order by clicked_at asc limit paid_clicks);
 end if;
 update public.campaigns set publisher_spent=publisher_spent+reward,updated_at=now() where id=ca.id;
 insert into public.wallets(user_id,available_balance) values(pr.publisher_id,reward)
 on conflict(user_id) do update set available_balance=wallets.available_balance+excluded.available_balance,updated_at=now();
 insert into public.ledger_entries(user_id,campaign_id,entry_type,amount,status,description,reference_id)
 values(pr.publisher_id,ca.id,'view_click_commission',reward,'posted',
   paid_views||' vue(s) validée(s) à 1 FCFA + '||paid_clicks||' clic(s) qualifié(s) à 0,50 FCFA',pr.id);
 return reward;
end;
$$;

-- 11) Retrait : conserve le seuil de 100 FCFA et autorise les soldes décimaux.
drop function if exists public.request_withdrawal(bigint,text,text);
create or replace function public.request_withdrawal(p_amount numeric,p_method text,p_phone text)
returns uuid language plpgsql security definer set search_path=public
as $$
declare wid uuid;
begin
 if auth.uid() is null then raise exception 'Connexion requise'; end if;
 if p_amount<100 then raise exception 'Le retrait minimum est de 100 FCFA'; end if;
 if p_amount<>trunc(p_amount) then raise exception 'Le retrait doit être un montant entier en FCFA'; end if;
 if p_method not in ('Airtel Money','MTN Mobile Money') then raise exception 'Moyen de retrait invalide'; end if;
 update public.wallets set available_balance=available_balance-p_amount,updated_at=now()
 where user_id=auth.uid() and available_balance>=p_amount;
 if not found then raise exception 'Solde disponible insuffisant'; end if;
 insert into public.withdrawals(user_id,amount,method,phone)
 values(auth.uid(),p_amount,p_method,p_phone) returning id into wid;
 insert into public.ledger_entries(user_id,entry_type,amount,status,description,reference_id)
 values(auth.uid(),'withdrawal_request',-p_amount,'pending','Demande de retrait',wid);
 return wid;
end;
$$;

grant execute on function public.admin_review_proof(uuid,boolean,text) to authenticated;
grant execute on function public.request_withdrawal(numeric,text,text) to authenticated;

-- Important : les clics sont des clics qualifiés sur le lien de suivi, pas des personnes identifiées
-- dans la liste des vues WhatsApp. Les vues de statut restent des preuves déclaratives à contrôler.


-- 12) Autoriser l'annonceur à consulter les statistiques de ses propres campagnes.
drop policy if exists "missions advertiser read" on public.missions;
create policy "missions advertiser read" on public.missions for select
 using(exists(select 1 from public.campaigns c where c.id=campaign_id and c.advertiser_id=auth.uid()));
drop policy if exists "proof advertiser read" on public.proofs;
create policy "proof advertiser read" on public.proofs for select
 using(exists(select 1 from public.missions m join public.campaigns c on c.id=m.campaign_id
              where m.id=mission_id and c.advertiser_id=auth.uid()));

-- 13) Alertes destinées à l'annonceur lorsqu'un paiement est confirmé ou qu'une campagne démarre.
create or replace function public.notify_advertiser_event() returns trigger
language plpgsql security definer set search_path=public
as $$
declare campaign_name text;
begin
 if tg_table_name='payments' and old.status is distinct from new.status and new.status='confirmed' then
   select name into campaign_name from public.campaigns where id=new.campaign_id;
   insert into public.notifications(user_id,title,body,kind)
   values(new.advertiser_id,'Paiement confirmé',
     'Le paiement de la campagne « '||coalesce(campaign_name,'Campagne')||' » a été vérifié.', 'payment');
 elsif tg_table_name='campaigns' and old.status is distinct from new.status and new.status='active' then
   insert into public.notifications(user_id,title,body,kind)
   values(new.advertiser_id,'Campagne approuvée',
     'Ta campagne « '||new.name||' » est approuvée. L’administration peut maintenant distribuer les missions.', 'campaign');
 end if;
 return new;
end;
$$;
drop trigger if exists advertiser_payment_notification on public.payments;
create trigger advertiser_payment_notification after update on public.payments
for each row execute function public.notify_advertiser_event();
drop trigger if exists advertiser_campaign_notification on public.campaigns;
create trigger advertiser_campaign_notification after update on public.campaigns
for each row execute function public.notify_advertiser_event();

-- 14) Suspension des comptes suspects par l'administration.
alter table public.profiles add column if not exists is_suspended boolean not null default false;
alter table public.profiles add column if not exists suspension_reason text;
drop policy if exists "profiles admin update" on public.profiles;
create policy "profiles admin update" on public.profiles for update
 using(public.is_admin()) with check(public.is_admin());
grant update on public.profiles to authenticated;


-- 15) Notification de retrait réellement payé.
create or replace function public.notify_withdrawal_paid() returns trigger
language plpgsql security definer set search_path=public
as $$
begin
 if old.status is distinct from new.status and new.status='paid' then
   insert into public.notifications(user_id,title,body,kind)
   values(new.user_id,'Retrait payé',
     'Ton retrait de '||new.amount||' FCFA a été marqué comme payé. Référence : '||coalesce(new.transfer_reference,'non renseignée')||'.',
     'withdrawal');
 end if;
 return new;
end;
$$;
drop trigger if exists withdrawal_paid_notification on public.withdrawals;
create trigger withdrawal_paid_notification after update on public.withdrawals
for each row execute function public.notify_withdrawal_paid();


-- 16) Stockage privé des captures de preuve (images uniquement, 5 Mo maximum).
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('jdnexia-proofs','jdnexia-proofs',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=5242880,
 allowed_mime_types=array['image/jpeg','image/png','image/webp'];

drop policy if exists "JDNEXIA proof upload owner" on storage.objects;
create policy "JDNEXIA proof upload owner" on storage.objects for insert to authenticated
 with check(bucket_id='jdnexia-proofs' and (storage.foldername(name))[1]=auth.uid()::text);

drop policy if exists "JDNEXIA proof read authorized" on storage.objects;
create policy "JDNEXIA proof read authorized" on storage.objects for select to authenticated
 using(bucket_id='jdnexia-proofs' and (
   (storage.foldername(name))[1]=auth.uid()::text
   or public.is_admin()
   or exists(select 1 from public.proofs pr
     join public.missions mi on mi.id=pr.mission_id
     join public.campaigns ca on ca.id=mi.campaign_id
     where pr.proof_url=name and ca.advertiser_id=auth.uid())
 ));

drop policy if exists "JDNEXIA proof delete owner" on storage.objects;
create policy "JDNEXIA proof delete owner" on storage.objects for delete to authenticated
 using(bucket_id='jdnexia-proofs' and ((storage.foldername(name))[1]=auth.uid()::text or public.is_admin()));


-- 17) Publication Realtime pour recevoir les notifications sans recharger l'espace.
do $$
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime')
    and not exists(select 1 from pg_publication_tables
                   where pubname='supabase_realtime' and schemaname='public' and tablename='notifications') then
   execute 'alter publication supabase_realtime add table public.notifications';
 end if;
end;
$$;


-- 18) Une mission ne peut recevoir qu'une soumission de preuve à la fois.
create or replace function public.close_mission_after_proof() returns trigger
language plpgsql security definer set search_path=public
as $$
begin
 update public.missions set status='submitted'
 where id=new.mission_id and publisher_id=new.publisher_id
   and status in ('assigned','in_progress');
 return new;
end;
$$;
drop trigger if exists proof_submission_close_mission on public.proofs;
create trigger proof_submission_close_mission after insert on public.proofs
for each row execute function public.close_mission_after_proof();


-- 19) Publication Realtime des clics, preuves et portefeuilles pour les tableaux de bord.
do $$
declare t text;
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') then
   foreach t in array array['tracking_clicks','proofs','wallets'] loop
     if not exists(select 1 from pg_publication_tables
                   where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
       execute format('alter publication supabase_realtime add table public.%I',t);
     end if;
   end loop;
 end if;
end;
$$;

commit;

-- 20) Médias publicitaires image/vidéo : accès limité aux diffuseurs assignés.
update storage.buckets
set file_size_limit=52428800,
    allowed_mime_types=array['image/jpeg','image/png','image/webp','video/mp4','video/webm']
where id='jdnexia-proofs';

drop policy if exists "JDNEXIA assigned publisher read campaign media" on storage.objects;
create policy "JDNEXIA assigned publisher read campaign media"
on storage.objects for select to authenticated
using (
  bucket_id='jdnexia-proofs'
  and exists (
    select 1
    from public.campaigns c
    join public.missions m on m.campaign_id=c.id
    where m.publisher_id=auth.uid()
      and c.media_url=storage.objects.name
  )
);
