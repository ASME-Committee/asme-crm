-- ASME CRM — replies to website enquiries (run once in the Supabase SQL Editor,
-- after team.sql). One row per email sent from the Enquiries page through the
-- `enquiry-reply` edge function, so the team can see who answered what, and when.
-- Safe to re-run.

-- 1. Helper: may the signed-in user edit? (admins and editors, not viewers).
--    Identical to the definition in linkedin.sql; repeated so this file stands
--    alone.
create or replace function public.crm_can_edit()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.crm_team
    where lower(email) = lower(auth.jwt() ->> 'email') and active
      and role in ('admin', 'editor')
  );
$$;

-- 2. The reply log.
create table if not exists public.enquiry_replies (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references public.contact_messages(id) on delete cascade,
  to_email text not null,
  from_email text not null,   -- the ASME Microsoft 365 mailbox it was sent from
  subject text not null,
  body text not null,         -- the full email exactly as sent
  sent_by text not null,      -- the CRM user who sent it
  sent_at timestamptz not null default now()
);
create index if not exists enquiry_replies_enquiry_id on public.enquiry_replies (enquiry_id);

-- 3. Team members can read the log. Nobody writes it from the browser: only the
--    edge function does (with the service-role key), and only after Microsoft
--    365 has accepted the email, so every row is a reply that really went out.
alter table public.enquiry_replies enable row level security;
grant select on public.enquiry_replies to authenticated;

drop policy if exists "team read enquiry_replies" on public.enquiry_replies;
create policy "team read enquiry_replies" on public.enquiry_replies
  for select to authenticated using (public.crm_is_member());
