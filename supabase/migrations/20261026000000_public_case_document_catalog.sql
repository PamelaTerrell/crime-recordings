-- REVIEW DRAFT ONLY. Requires PostgreSQL 15+, trusted postgres installation,
-- verified base schema and editorial review before any hosted application.
BEGIN;

DO $owner$ BEGIN
 IF current_user <> 'postgres' THEN
  RAISE EXCEPTION 'Install document catalog only as the reviewed postgres migration owner';
 END IF;
END; $owner$;

-- Deliberately owner-executed, matching the existing recording catalog model.
-- No underlying document-table policy or grant is changed. Explicit predicates
-- and allowlisted columns form the anonymous disclosure boundary.
CREATE VIEW public.public_case_document_catalog
WITH (security_barrier=true, security_invoker=false) AS
SELECT d.id, d.case_id,
 CASE WHEN d.is_sensitive IS NOT FALSE THEN 'Sensitive document' ELSE d.title END AS title,
 CASE WHEN d.is_sensitive IS NOT FALSE THEN NULL ELSE d.description END AS description,
 CASE WHEN d.is_sensitive IS NOT FALSE THEN NULL ELSE d.source_name END AS source_name,
 CASE WHEN d.is_sensitive IS NOT FALSE THEN NULL ELSE d.source_reference END AS source_reference,
 d.document_date, d.mime_type, d.file_size_bytes,
 COALESCE(d.is_sensitive,true) AS is_sensitive,
 d.sort_order, d.created_at,
 CASE WHEN c.recording_access_strategy='fully_free' THEN 'public' ELSE 'member' END AS access_level
FROM public.case_documents d JOIN public.cases c ON c.id=d.case_id
WHERE d.is_published IS TRUE AND c.case_status='published'
 AND c.published_at IS NOT NULL AND pg_catalog.isfinite(c.published_at)
 AND c.published_at<=pg_catalog.now();

ALTER VIEW public.public_case_document_catalog OWNER TO postgres;
REVOKE ALL ON public.public_case_document_catalog FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.public_case_document_catalog TO anon,authenticated;

-- Fail instead of inheriting unexpected custom default grants.
DO $acl$ BEGIN
 IF EXISTS (
  SELECT 1 FROM pg_catalog.pg_class c
  CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
  WHERE c.oid='public.public_case_document_catalog'::regclass AND (
   a.grantee NOT IN (c.relowner,(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='anon'),
                               (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated'))
   OR (a.grantee<>c.relowner AND (a.privilege_type<>'SELECT' OR a.is_grantable))
  )
 ) THEN RAISE EXCEPTION 'Unexpected document catalog grants; review default privileges'; END IF;
END; $acl$;

COMMIT;
