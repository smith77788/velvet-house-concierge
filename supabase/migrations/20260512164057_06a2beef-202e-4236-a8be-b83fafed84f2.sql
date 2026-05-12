
-- has_role only needs to run inside RLS policies (which run as definer); revoke from authenticated too
REVOKE EXECUTE ON FUNCTION public.has_role(UUID, public.app_role) FROM authenticated;

-- Remove storage SELECT policy entirely — public bucket CDN URLs still work for direct file access,
-- but listing/searching files via the API is no longer allowed
DROP POLICY IF EXISTS "Photos public read" ON storage.objects;
