-- PROPOSED ADDITIVE MIGRATION. Local review/testing only; not applied to hosted Supabase.
-- Independent of the paused purchase migration 32. Requires existing document catalog.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $preflight$
BEGIN
 IF current_user <> 'postgres' THEN RAISE EXCEPTION 'Install only as reviewed postgres owner'; END IF;
 IF pg_catalog.current_setting('server_version_num')::integer < 150000 THEN
  RAISE EXCEPTION 'PostgreSQL 15+ is required';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid='public.case_documents'::regclass AND relrowsecurity) THEN
  RAISE EXCEPTION 'Existing document RLS must remain enabled';
 END IF;
 IF pg_catalog.to_regclass('public.public_case_document_catalog') IS NULL THEN
  RAISE EXCEPTION 'Existing reviewed document catalog is required';
 END IF;
END;
$preflight$;

-- Existing records retain false; no content, file key, access or publication update.
ALTER TABLE public.case_documents
 ADD COLUMN is_photographic_exhibit boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT case_documents_photographic_exhibit_pdf_check
 CHECK (NOT is_photographic_exhibit OR mime_type = 'application/pdf');

-- Preserve the existing catalog and its masking/effective-access rules verbatim.
-- No object key, signing data or PDF page preview is added to either catalog.
CREATE VIEW public.public_case_photographic_exhibit_catalog
WITH (security_barrier=true, security_invoker=false) AS
SELECT c.id,c.case_id,c.title,c.description,c.source_name,c.source_reference,
 c.document_date,c.mime_type,c.file_size_bytes,c.is_sensitive,
 c.sort_order,c.created_at,c.access_level
FROM public.public_case_document_catalog c
JOIN public.case_documents d ON d.id=c.id AND d.case_id=c.case_id
WHERE d.is_photographic_exhibit IS TRUE AND d.is_published IS TRUE
 AND d.mime_type='application/pdf';
ALTER VIEW public.public_case_photographic_exhibit_catalog OWNER TO postgres;
REVOKE ALL ON public.public_case_photographic_exhibit_catalog FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.public_case_photographic_exhibit_catalog TO anon,authenticated;

-- Separate name avoids altering any existing RPC return type or dependency.
CREATE FUNCTION public.get_published_case_visual_counts()
RETURNS TABLE(case_id uuid,image_count bigint,photographic_exhibit_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
 SELECT c.id,
  (SELECT count(*) FROM public.case_images i WHERE i.case_id=c.id AND i.is_published IS TRUE),
  (SELECT count(*) FROM public.case_documents d WHERE d.case_id=c.id AND d.is_published IS TRUE
    AND d.is_photographic_exhibit IS TRUE AND d.mime_type='application/pdf')
 FROM public.cases c WHERE c.case_status='published' AND c.published_at IS NOT NULL
  AND pg_catalog.isfinite(c.published_at) AND c.published_at<=pg_catalog.now();
$function$;
ALTER FUNCTION public.get_published_case_visual_counts() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_published_case_visual_counts() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_published_case_visual_counts() TO anon,authenticated,service_role;
-- Reject inherited custom default grants instead of silently expanding access.
DO $acl$
BEGIN
 IF EXISTS (
  SELECT 1 FROM pg_catalog.pg_class c CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
  WHERE c.oid='public.public_case_photographic_exhibit_catalog'::regclass AND
   (a.grantee NOT IN (c.relowner,'anon'::regrole,'authenticated'::regrole)
    OR (a.grantee<>c.relowner AND (a.privilege_type<>'SELECT' OR a.is_grantable)))
 ) THEN RAISE EXCEPTION 'Unexpected photographic catalog grants'; END IF;
 IF EXISTS (
  SELECT 1 FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) a
  WHERE p.oid='public.get_published_case_visual_counts()'::regprocedure AND
   (a.grantee NOT IN (p.proowner,'anon'::regrole,'authenticated'::regrole,'service_role'::regrole)
    OR (a.grantee<>p.proowner AND (a.privilege_type<>'EXECUTE' OR a.is_grantable)))
 ) THEN RAISE EXCEPTION 'Unexpected visual-count function grants'; END IF;
END;
$acl$;
COMMIT;
