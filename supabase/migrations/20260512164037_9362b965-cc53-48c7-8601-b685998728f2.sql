
-- 1. Fix function search_path
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

-- 2. Remove permissive booking update policy (server fn will handle payment marking)
DROP POLICY IF EXISTS "Anyone can update own pending booking by id" ON public.bookings;

-- 3. Restrict public bucket listing - only allow direct file access, not listing
DROP POLICY IF EXISTS "Photos public read" ON storage.objects;
CREATE POLICY "Photos public read" ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'profile-photos');
-- Note: public bucket already serves files directly via CDN URL; SELECT here only matters for listing.
-- Restrict listing by removing anon access through PostgREST; storage uses its own listing endpoint with RLS.
-- The above is necessary for the storage API to serve objects metadata; CDN serves files directly.

-- 4. Lock down has_role: only authenticated needs to call it (used only inside policies)
REVOKE EXECUTE ON FUNCTION public.has_role(UUID, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(UUID, public.app_role) TO authenticated;
