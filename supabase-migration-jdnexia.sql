-- JDNEXIA — Migration financière non destructive
-- Sauvegarder le projet Supabase avant exécution.
-- Cette migration modifie les structures existantes sans supprimer les comptes/campagnes.

do $
declare c record;
begin
 for c in
  select conname from pg_constraint
  where conrelid='public.campaigns'::regclass
   and pg_get_constraintdef(oid) ilike '%publisher_spent%publisher_envelope%'
 loop
  execute format('alter table public.campaigns drop constraint %I',c.conname);
 end loop;
end $;

alter table public.campaigns drop column if exists publisher_envelope;
alter table public.campaigns add column publisher_envelope numeric(14,2)
 generated always as (floor(budget::numeric*0.60*100)/100) stored;\nalter table public.campaigns add constraint campaigns_publisher_spent_envelope_check check(publisher_spent<=publisher_envelope);
alter table public.campaigns alter column publisher_spent type numeric(14,2) using publisher_spent::numeric;
alter table public.campaigns alter column budget_reserved type numeric(14,2) using budget_reserved::numeric;

alter table public.wallets alter column available_balance type numeric(14,2) using available_balance::numeric;
alter table public.wallets alter column pending_balance type numeric(14,2) using pending_balance::numeric;
alter table public.ledger_entries alter column amount type numeric(14,2) using amount::numeric;
alter table public.withdrawals alter column amount type numeric(14,2) using amount::numeric;

alter table public.proofs add column if not exists clicks_claimed bigint not null default 0 check(clicks_claimed>=0);
alter table public.proofs add column if not exists clicks_approved bigint not null default 0 check(clicks_approved>=0);
alter table public.proofs add column if not exists reward_amount numeric(14,2) not null default 0 check(reward_amount>=0);

-- Remplace l'ancienne fonction de validation à 1 FCFA/vue.
drop function if exists public.admin_review_proof(uuid,boolean,text);
create function public.admin_review_proof(p_proof_id uuid,p_approved boolean,p_note text)
returns numeric(14,2) language plpgsql security definer set search_path=public
as $$
declare
 pr public.proofs%rowtype;
 mi public.missions%rowtype;
 ca public.campaigns%rowtype;
 remaining numeric(14,2);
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
  update public.proofs set status='rejected',clicks_approved=0,reward_amount=0,review_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() where id=pr.id;
  update public.missions set status='rejected' where id=mi.id;
  return 0;
 end if;

 remaining := greatest(0,ca.publisher_envelope-ca.publisher_spent);
 -- 1 FCFA par vue sans clic ; le clic ajoute 0,50 FCFA.
 -- Un clic ne peut jamais dépasser les vues approuvées.
 paid_views := least(pr.views_claimed,floor(remaining)::bigint);
 paid_clicks := least(least(pr.clicks_claimed,paid_views),floor(greatest(0,remaining-paid_views)*2)::bigint);
 reward := paid_views + (paid_clicks*0.50);

 update public.proofs set status='validated',views_approved=paid_views,clicks_approved=paid_clicks,reward_amount=reward,
  review_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() where id=pr.id;
 update public.missions set status='validated' where id=mi.id;
 update public.campaigns set publisher_spent=publisher_spent+reward,updated_at=now() where id=ca.id;

 insert into public.wallets(user_id,available_balance) values(pr.publisher_id,reward)
 on conflict(user_id) do update set available_balance=wallets.available_balance+excluded.available_balance,updated_at=now();

 insert into public.ledger_entries(user_id,campaign_id,entry_type,amount,status,description,reference_id)
 values(pr.publisher_id,ca.id,'view_click_commission',reward,'posted',
  paid_views||' vue(s) à 1 FCFA + '||paid_clicks||' bonus clic(s) à 0,50 FCFA',pr.id);
 return reward;
end; $$;

-- Retraits : le solde peut contenir des demi-francs, le montant demandé reste en FCFA décimaux.
drop function if exists public.request_withdrawal(bigint,text,text);
create function public.request_withdrawal(p_amount numeric,p_method text,p_phone text)
returns uuid language plpgsql security definer set search_path=public
as $$
declare wid uuid;
begin
 if auth.uid() is null then raise exception 'Connexion requise'; end if;
 if p_amount<100 then raise exception 'Le retrait minimum est de 100 FCFA'; end if;
 if p_amount<>round(p_amount,2) then raise exception 'Montant invalide'; end if;
 if p_method not in ('Airtel Money','MTN Mobile Money') then raise exception 'Moyen de retrait invalide'; end if;
 update public.wallets set available_balance=available_balance-p_amount,updated_at=now()
 where user_id=auth.uid() and available_balance>=p_amount;
 if not found then raise exception 'Solde disponible insuffisant'; end if;
 insert into public.withdrawals(user_id,amount,method,phone) values(auth.uid(),p_amount,p_method,p_phone) returning id into wid;
 insert into public.ledger_entries(user_id,entry_type,amount,status,description,reference_id)
 values(auth.uid(),'withdrawal_request',-p_amount,'pending','Demande de retrait',wid);
 return wid;
end; $$;

grant execute on function public.admin_review_proof(uuid,boolean,text) to authenticated;
grant execute on function public.request_withdrawal(numeric,text,text) to authenticated;
