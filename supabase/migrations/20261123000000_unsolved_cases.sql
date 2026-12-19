create table public.unsolved_cases (
  id uuid primary key default gen_random_uuid(),
  version uuid not null default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 100 and slug <> 'libby-nixon'),
  name text not null check (length(btrim(name)) between 1 and 150),
  incident_date date not null,
  location text not null check (length(btrim(location)) between 1 and 250),
  summary text not null check (length(btrim(summary)) between 1 and 500),
  narrative text not null check (length(btrim(narrative)) between 1 and 5000),
  investigation_status text not null check (length(btrim(investigation_status)) between 1 and 200),
  published boolean not null default false,
  photo_base64 text,
  photo_type text,
  check ((photo_base64 is null and photo_type is null) or (
    photo_base64 is not null and photo_type is not null and length(photo_base64) between 1 and 1024000
    and photo_type in ('image/jpeg', 'image/png', 'image/webp')
  ))
);

alter table public.unsolved_cases enable row level security;
revoke all on public.unsolved_cases from anon, authenticated;
grant select on public.unsolved_cases to anon, authenticated;
grant insert, update, delete on public.unsolved_cases to authenticated;

create policy "Published unsolved cases are public"
  on public.unsolved_cases for select to anon, authenticated
  using (published);

create policy "Administrators manage unsolved cases"
  on public.unsolved_cases for all to authenticated
  using (exists (select 1 from public.user_roles where user_id = (select auth.uid()) and role = 'admin'))
  with check (exists (select 1 from public.user_roles where user_id = (select auth.uid()) and role = 'admin'));
