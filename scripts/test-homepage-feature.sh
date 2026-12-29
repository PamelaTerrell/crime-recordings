#!/bin/bash
# Pipe into psql -v ON_ERROR_STOP=1 on a local Supabase test database.
set -eu
cd "$(dirname "$0")/.."
cat <<'SQL'
begin;
create schema homepage_test;
set local search_path = homepage_test;
create table cases (id uuid primary key default gen_random_uuid(), title text, slug text,
 summary text, incident_date date, location_city text, location_state text,
 location_country text, case_status text, published_at timestamptz);
create table recordings (id uuid primary key default gen_random_uuid(), case_id uuid references cases,
 title text, file_summary text, thumbnail_object_key text, full_object_key text default 'test',
 is_published boolean default true, access_level text default 'public', mime_type text default 'video/mp4',
 is_featured boolean default false, sort_order int);
insert into cases(id,title, case_status, published_at) values ('8b0aebd0-f1e5-4986-807b-5a2397fce57b','Mackenzie Shirilla','published',now());
insert into recordings(id,thumbnail_object_key,case_id,title,is_featured) select 'f69c264d-2685-40c8-be15-ebc430232175','test.png',id,'original',true from cases;
insert into recordings(case_id,title) select id,'replacement' from cases;
insert into recordings(case_id,title,access_level) select id,'protected','member' from cases;
insert into recordings(case_id,title,mime_type) select id,'audio','audio/wav' from cases;
SQL
sed -e '/^begin;$/d' -e '/^commit;$/d' -e 's/public\./homepage_test./g' supabase/migrations/20261228000000_homepage_feature.sql supabase/migrations/20261229000000_homepage_preview_timing.sql
cat <<'SQL'
do $$
begin
  assert not has_table_privilege('anon','homepage_feature','insert');
  assert not has_table_privilege('authenticated','homepage_feature','update');
  assert not has_table_privilege('authenticated','homepage_videos','select');
  assert (select preview_start is null and preview_duration is null from homepage_feature);
  update homepage_feature set preview_start=65, preview_duration=60;
  assert (select preview_start=65 and preview_duration=60 from homepage_feature);
  begin
    update homepage_feature set preview_duration=25;
    raise exception 'Unsupported duration accepted';
  exception when check_violation then null;
  end;
  update homepage_feature set preview_start=0, preview_duration=0;
  assert (select count(*) from homepage_videos) = 2;
  assert (select title from homepage_videos join homepage_feature on id=recording_id) is not distinct from 'original';
  begin
    update homepage_feature set recording_id=(select id from recordings where title='protected');
    raise exception 'Accepted member video';
  exception when check_violation then null;
  end;
  update homepage_feature set recording_id=(select id from recordings where title='replacement'), heading='test';
  assert (select heading from homepage_feature) = 'test';
  update cases set published_at=now()+interval '1 day';
  assert not exists(select from homepage_videos);
  update cases set published_at=now(),case_status='draft';
  assert not exists(select from homepage_videos);
  update cases set case_status='published';
  update recordings set is_published=false where title='replacement';
  assert not exists(select from homepage_videos join homepage_feature on id=recording_id);
  update recordings set is_published=true,access_level='member' where title='replacement';
  assert not exists(select from homepage_videos join homepage_feature on id=recording_id);
  delete from recordings where title='replacement';
  assert not exists(select from homepage_feature);
end $$;
rollback;
SQL
