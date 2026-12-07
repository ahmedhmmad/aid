-- =====================================================================
-- الإصدار 10: ملاحظات «بحاجة للمراجعة»
--   جدول review_items: كل ملاحظة عن خطأ محتمل في البيانات مع الاقتراح وحالتها.
--   القراءة لكل موظف، والتعديل والإضافة للمشرف فقط.
-- شغّله:  SQL Editor ➜ New query ➜ Run   (آمن لإعادة التشغيل)
-- =====================================================================

create table if not exists public.review_items (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  origin           text,                         -- مصدر الملاحظة (مثل: audit-2026-12-07)
  severity         text not null default 'medium' check (severity in ('critical','high','medium','info')),
  category         text,
  title            text not null,
  details          text,
  suggestion       text,
  source_file      text,
  aid_date         date,
  program          text,
  beneficiary_name text,
  id_number        text,
  status           text not null default 'open' check (status in ('open','resolved','dismissed')),
  resolution       text,
  resolved_by      uuid references auth.users(id),
  resolved_at      timestamptz
);
create index if not exists review_items_status_idx on public.review_items (status, severity);

alter table public.review_items enable row level security;
drop policy if exists "staff read" on public.review_items;
drop policy if exists "admin write" on public.review_items;
create policy "staff read"  on public.review_items for select to authenticated using (public.is_staff());
create policy "admin write" on public.review_items for all    to authenticated using (public.is_admin()) with check (public.is_admin());
