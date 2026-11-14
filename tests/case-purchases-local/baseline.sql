-- Synthetic baseline only. Never run against an existing project.
-- Stock Supabase roles must already exist in the new provider image.
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION supabase_auth_admin;
CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);
ALTER TABLE auth.users OWNER TO supabase_auth_admin;
ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA auth TO postgres,anon,authenticated,service_role;
GRANT REFERENCES ON auth.users TO postgres;
-- Use the provider's auth.uid if present. Do not replace its implementation.
-- This is intentionally a precondition rather than simulated gateway proof.
DO $test$ BEGIN
 IF to_regprocedure('auth.uid()') IS NULL THEN RAISE EXCEPTION 'Stock auth.uid() unavailable'; END IF;
END; $test$;
SET ROLE postgres;
CREATE TABLE public.cases(id uuid PRIMARY KEY,case_status text NOT NULL DEFAULT 'published',published_at timestamptz DEFAULT now());
CREATE TABLE public.user_roles(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,role text NOT NULL);
CREATE TABLE public.subscriptions(user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id),stripe_customer_id text UNIQUE,stripe_subscription_id text UNIQUE,status text NOT NULL,current_period_end timestamptz);
ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY cases_published ON public.cases FOR SELECT TO anon,authenticated USING(case_status='published' AND published_at<=now());
CREATE POLICY subscription_self ON public.subscriptions FOR SELECT TO authenticated USING(user_id=auth.uid());
GRANT SELECT ON public.cases TO anon,authenticated,service_role;
GRANT SELECT ON public.subscriptions TO authenticated,service_role;
GRANT SELECT ON public.user_roles TO service_role;
RESET ROLE;

SET ROLE postgres;
ALTER TABLE public.cases ADD COLUMN recording_access_strategy text NOT NULL DEFAULT 'members_only';
CREATE TABLE public.case_documents(id uuid PRIMARY KEY,case_id uuid REFERENCES public.cases(id),title text,description text,source_name text,source_reference text,document_date date,mime_type text,file_size_bytes bigint,is_sensitive boolean,sort_order integer,created_at timestamptz DEFAULT now(),is_published boolean,object_key text);
ALTER TABLE public.case_documents ENABLE ROW LEVEL SECURITY;
INSERT INTO public.cases(id) VALUES('10000000-0000-4000-8000-000000000001');
INSERT INTO public.case_documents(id,case_id,title,description,source_name,source_reference,is_sensitive,is_published) VALUES('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Synthetic private title','Synthetic private description','Synthetic source','Synthetic ref',true,true);
RESET ROLE;
