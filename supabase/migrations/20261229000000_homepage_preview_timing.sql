begin;
-- Null timing preserves the original excerpt, including its fractional first frame.
-- A duration of zero means through the end of the public recording.
alter table public.homepage_feature
  add column preview_start integer,
  add column preview_duration integer,
  add constraint homepage_preview_timing check (
    (preview_start is null and preview_duration is null) or
    (preview_start is not null and preview_start >= 0 and
     preview_duration is not null and preview_duration in (0,10,30,60,90,120,180))
  );
commit;
