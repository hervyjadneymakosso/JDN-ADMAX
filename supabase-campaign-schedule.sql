-- JDN ADMAX — programmation et date de fin des campagnes
-- À exécuter une seule fois dans Supabase > SQL Editor.

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS duration_hours integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS starts_at timestamptz,
  ADD COLUMN IF NOT EXISTS ends_at timestamptz;

ALTER TABLE public.campaigns
  DROP CONSTRAINT IF EXISTS campaigns_duration_hours_check;

ALTER TABLE public.campaigns
  ADD CONSTRAINT campaigns_duration_hours_check
  CHECK (duration_hours >= 0 AND duration_hours <= 23);

-- Donner aussi une date de fin aux campagnes déjà actives.
UPDATE public.campaigns
SET starts_at = COALESCE(starts_at, created_at, now()),
    ends_at = COALESCE(
      ends_at,
      COALESCE(starts_at, created_at, now()) +
      make_interval(
        days => GREATEST(COALESCE(duration_days, 0), 0),
        hours => GREATEST(COALESCE(duration_hours, 0), 0)
      )
    )
WHERE status = 'active' AND ends_at IS NULL;

CREATE OR REPLACE FUNCTION public.jdn_set_campaign_schedule()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Le compte à rebours commence uniquement lorsque l'administration
  -- active la campagne après vérification du paiement.
  IF NEW.status = 'active' AND NEW.starts_at IS NULL THEN
    NEW.starts_at := now();
    NEW.ends_at := now() + make_interval(
      days => GREATEST(COALESCE(NEW.duration_days, 0), 0),
      hours => GREATEST(COALESCE(NEW.duration_hours, 0), 0)
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS jdn_campaign_schedule_trigger ON public.campaigns;

CREATE TRIGGER jdn_campaign_schedule_trigger
BEFORE INSERT OR UPDATE OF status
ON public.campaigns
FOR EACH ROW
EXECUTE FUNCTION public.jdn_set_campaign_schedule();
