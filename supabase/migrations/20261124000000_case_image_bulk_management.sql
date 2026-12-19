BEGIN;
ALTER TABLE public.case_images
  ADD COLUMN upload_sha256 text,
  ADD COLUMN upload_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN upload_expires_at timestamptz,
  ADD COLUMN upload_cleanup_attempted_at timestamptz,
  ADD CONSTRAINT case_images_bulk_draft CHECK (
    NOT upload_pending OR (upload_sha256 IS NOT NULL AND NOT is_published AND NOT is_public_teaser)
  ),
  ADD CONSTRAINT case_images_bulk_cleanup_pending CHECK (upload_cleanup_attempted_at IS NULL OR upload_pending),
  ADD CONSTRAINT case_images_bulk_hash CHECK (
    upload_sha256 IS NULL OR upload_sha256 ~ '^[0-9a-f]{64}$'
  );

CREATE UNIQUE INDEX case_images_case_upload_hash
  ON public.case_images (case_id, upload_sha256) WHERE upload_sha256 IS NOT NULL;

CREATE INDEX case_images_pending_upload_cleanup ON public.case_images (created_at)
  WHERE upload_pending;

CREATE FUNCTION public.guard_bulk_case_image() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.upload_expires_at > pg_catalog.now() OR
      (OLD.upload_pending AND NOT (current_user = 'service_role' AND OLD.upload_cleanup_attempted_at IS NOT NULL)) THEN
      RAISE EXCEPTION 'Image upload is still reserved' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF current_user = 'service_role' OR current_user = 'postgres' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.object_key LIKE 'bulk-case-images/%' OR NEW.upload_sha256 IS NOT NULL
      OR NEW.upload_pending OR NEW.upload_expires_at IS NOT NULL OR NEW.upload_cleanup_attempted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Bulk image metadata is restricted' USING ERRCODE = '42501';
    END IF;
  ELSIF OLD.upload_pending OR
    (NEW.object_key LIKE 'bulk-case-images/%' AND NEW.object_key IS DISTINCT FROM OLD.object_key) OR
    ROW(NEW.upload_sha256, NEW.upload_pending, NEW.upload_expires_at, NEW.upload_cleanup_attempted_at)
      IS DISTINCT FROM ROW(OLD.upload_sha256, OLD.upload_pending, OLD.upload_expires_at, OLD.upload_cleanup_attempted_at)
    OR (OLD.upload_sha256 IS NOT NULL AND
        ROW(NEW.object_key, NEW.case_id) IS DISTINCT FROM ROW(OLD.object_key, OLD.case_id)) THEN
    RAISE EXCEPTION 'Bulk image reservation is restricted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_bulk_case_image() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_bulk_case_image BEFORE INSERT OR UPDATE OR DELETE ON public.case_images
  FOR EACH ROW EXECUTE FUNCTION public.guard_bulk_case_image();

CREATE FUNCTION public.edit_case_image_batch(
  p_case uuid, p_ids uuid[], p_access text, p_sensitive boolean, p_published boolean, p_confirmed boolean
) RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE changed integer;
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 100
    OR (p_access IS NOT NULL AND p_access NOT IN ('public', 'member'))
    OR (p_published IS TRUE AND p_confirmed IS NOT TRUE)
    OR (p_access IS NULL AND p_sensitive IS NULL AND p_published IS NULL) THEN
    RAISE EXCEPTION 'Invalid batch edit' USING ERRCODE = '22023';
  END IF;
  UPDATE public.case_images
  SET access_level = COALESCE(p_access, access_level),
      is_disturbing = COALESCE(p_sensitive, is_disturbing),
      is_published = COALESCE(p_published, is_published),
      is_public_teaser = CASE WHEN p_published IS FALSE THEN false ELSE is_public_teaser END
  WHERE case_id = p_case AND id = ANY(p_ids) AND NOT upload_pending;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> cardinality(p_ids) THEN
    RAISE EXCEPTION 'Selection contains unavailable images' USING ERRCODE = '22023';
  END IF;
  RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.edit_case_image_batch(uuid,uuid[],text,boolean,boolean,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_case_image_batch(uuid,uuid[],text,boolean,boolean,boolean) TO service_role;
-- Claim a bounded set with a durable fence against new upload leases and
-- finalization. A crashed job can retry a claimed row after the cooldown.
CREATE FUNCTION public.claim_abandoned_case_image_uploads()
RETURNS TABLE(image_id uuid, storage_key text)
LANGUAGE sql SET search_path = '' AS $$
  WITH candidates AS (
    SELECT i.id
    FROM public.case_images AS i
    WHERE i.upload_pending
      AND i.created_at < pg_catalog.now() - interval '24 hours'
      AND COALESCE(i.upload_expires_at, i.created_at) < pg_catalog.now() - interval '1 hour'
      AND (i.upload_cleanup_attempted_at IS NULL
        OR i.upload_cleanup_attempted_at < pg_catalog.now() - interval '1 hour')
    ORDER BY i.upload_cleanup_attempted_at NULLS FIRST, i.created_at, i.id
    LIMIT 100
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.case_images AS i
  SET upload_cleanup_attempted_at = pg_catalog.now()
  FROM candidates
  WHERE i.id = candidates.id
  RETURNING i.id, i.object_key;
$$;
REVOKE ALL ON FUNCTION public.claim_abandoned_case_image_uploads() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_abandoned_case_image_uploads() TO service_role;
COMMIT;
