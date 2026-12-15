-- JDN ADMAX: répartition du budget campagne
-- 60% pour la réserve des diffuseurs; le solde de 40% revient à JDN ADMAX avant frais.
alter table public.campaigns drop constraint if exists campaigns_publisher_spent_envelope_check;
alter table public.campaigns drop column publisher_envelope;
alter table public.campaigns add column publisher_envelope numeric
  generated always as (floor((budget::numeric * 0.60) * 100) / 100) stored;
alter table public.campaigns add constraint campaigns_publisher_spent_envelope_check
  check (publisher_spent >= 0 and publisher_spent <= publisher_envelope);

-- Les fonctions de distribution et de validation utilisent la réserve calculée ci-dessus.
-- Les rémunérations de clics WhatsApp (0,50 FCFA/clic) restent inchangées.
do $$
declare r record; v_def text;
begin
  for r in
    select p.oid, p.proname
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public'
      and p.proname in ('admin_distribute_campaign','admin_review_proof')
  loop
    v_def := pg_get_functiondef(r.oid);
    v_def := replace(v_def, 'budget*0.50', 'budget*0.60');
    v_def := replace(v_def, 'budget * 0.50', 'budget * 0.60');
    v_def := replace(v_def, 'round(ca.budget*0.50,2)', 'round(ca.budget*0.60,2)');
    execute v_def;
  end loop;
end $$;
