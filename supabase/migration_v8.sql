-- =====================================================================
-- الإصدار 8: نظام إدارة المساعدات (Aid MIS)
--   • beneficiaries: كل مستفيد (يتيم، أرملة، أسرة، فرد…). الأيتام المسجَّلون يُنسخون تلقائياً ويبقون متزامنين.
--   • aid_types / aid_programs: أنواع المساعدات والبرامج/الدفعات/الجهات المانحة.
--   • aid_records: كل مساعدة (سابقة أو مخطَّطة) لمستفيد: النوع، المبلغ، التاريخ، الحالة.
--   • aid_records_audit: سجل كل تعديل أو حذف على المساعدات.
--   • import_batches: دفعات الاستيراد من Excel.
--   • الدفعة الأولى: كل يتيم مسجَّل استلم 150 دولاراً بتاريخ 07/11/2026.
-- شغّله بعد migration_v7.sql:  SQL Editor ➜ New query ➜ Run   (آمن لإعادة التشغيل)
-- =====================================================================

create extension if not exists pg_trgm;

-- ---------- رقم هوية المعيل ----------
alter table public.families add column if not exists guardian_id_number text;
create index if not exists families_guardian_id_idx on public.families (guardian_id_number);

-- ---------- دفعات الاستيراد ----------
create table if not exists public.import_batches (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  created_by    uuid default auth.uid() references auth.users(id) on delete set null,
  file_name     text,
  program_id    uuid,
  rows_total    int not null default 0,
  rows_new      int not null default 0,
  rows_updated  int not null default 0,
  rows_skipped  int not null default 0,
  aid_created   int not null default 0,
  notes         text
);

-- ---------- المستفيدون ----------
create table if not exists public.beneficiaries (
  id                  uuid primary key default gen_random_uuid(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid default auth.uid() references auth.users(id) on delete set null,
  kind                text not null default 'individual' check (kind in ('orphan', 'widow', 'family', 'individual', 'other')),
  full_name           text not null,
  id_number           text unique,
  gender              text check (gender in ('male', 'female')),
  birth_date          date,
  phone               text,
  address             text,
  guardian_name       text,
  guardian_id_number  text,
  family_id           uuid references public.families(id) on delete set null,
  orphan_id           uuid unique references public.orphans(id) on delete set null,
  import_batch_id     uuid references public.import_batches(id) on delete set null,
  notes               text,
  active              boolean not null default true
);
create index if not exists beneficiaries_name_trgm on public.beneficiaries using gin (full_name gin_trgm_ops);
create index if not exists beneficiaries_guardian_id_idx on public.beneficiaries (guardian_id_number);
create index if not exists beneficiaries_family_idx on public.beneficiaries (family_id);
create index if not exists beneficiaries_kind_idx on public.beneficiaries (kind);

drop trigger if exists beneficiaries_set_updated_at on public.beneficiaries;
create trigger beneficiaries_set_updated_at before update on public.beneficiaries
  for each row execute function public.set_updated_at();

-- ---------- أنواع المساعدات والبرامج ----------
create table if not exists public.aid_types (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  name_ar           text not null unique,
  unit              text not null default 'cash' check (unit in ('cash', 'item')),
  default_currency  text default 'USD',
  active            boolean not null default true
);

create table if not exists public.aid_programs (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null unique,
  donor       text,
  start_date  date,
  end_date    date,
  notes       text,
  active      boolean not null default true
);

alter table public.import_batches drop constraint if exists import_batches_program_fk;
alter table public.import_batches add constraint import_batches_program_fk foreign key (program_id) references public.aid_programs(id) on delete set null;

insert into public.aid_types (name_ar, unit, default_currency) values
  ('نقدية', 'cash', 'USD'), ('طرد غذائي', 'item', null), ('ملابس', 'item', null),
  ('حقيبة مدرسية', 'item', null), ('علاج / دواء', 'cash', 'USD'), ('قسيمة شرائية', 'cash', 'USD'), ('أخرى', 'item', null)
on conflict (name_ar) do nothing;

-- ---------- سجلات المساعدات ----------
create table if not exists public.aid_records (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid default auth.uid() references auth.users(id) on delete set null,
  beneficiary_id   uuid not null references public.beneficiaries(id) on delete restrict,
  family_id        uuid references public.families(id) on delete set null,
  type_id          uuid not null references public.aid_types(id) on delete restrict,
  program_id       uuid references public.aid_programs(id) on delete set null,
  amount           numeric(12,2),
  quantity         numeric(12,2),
  currency         text default 'USD',
  aid_date         date not null,
  status           text not null default 'delivered' check (status in ('planned', 'delivered', 'not_received', 'cancelled')),
  delivered_by     text,
  receipt_ref      text,
  notes            text,
  import_batch_id  uuid references public.import_batches(id) on delete set null
);
create index if not exists aid_records_beneficiary_idx on public.aid_records (beneficiary_id);
create index if not exists aid_records_family_idx on public.aid_records (family_id);
create index if not exists aid_records_date_idx on public.aid_records (aid_date desc);
create index if not exists aid_records_type_idx on public.aid_records (type_id);
create index if not exists aid_records_status_idx on public.aid_records (status);

drop trigger if exists aid_records_set_updated_at on public.aid_records;
create trigger aid_records_set_updated_at before update on public.aid_records
  for each row execute function public.set_updated_at();

-- العائلة تُنسخ من المستفيد عند الإضافة (لحساب إجمالي العائلة)
create or replace function public.aid_fill_family() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.family_id is null or tg_op = 'INSERT' then
    select family_id into new.family_id from public.beneficiaries where id = new.beneficiary_id;
  end if;
  return new;
end $$;
drop trigger if exists aid_records_fill_family on public.aid_records;
create trigger aid_records_fill_family before insert on public.aid_records
  for each row execute function public.aid_fill_family();

-- ---------- سجل التعديلات ----------
create table if not exists public.aid_records_audit (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  by_user    uuid default auth.uid(),
  action     text not null,
  record_id  uuid not null,
  old_row    jsonb,
  new_row    jsonb
);
create or replace function public.aid_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.aid_records_audit (action, record_id, old_row, new_row)
  values (lower(tg_op), old.id, to_jsonb(old), case when tg_op = 'UPDATE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
drop trigger if exists aid_records_audit_trg on public.aid_records;
create trigger aid_records_audit_trg after update or delete on public.aid_records
  for each row execute function public.aid_audit();

-- ---------- مزامنة الأيتام مع المستفيدين ----------
create or replace function public.sync_orphan_beneficiary() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  bid uuid;
  code text := nullif(trim(new.orphan_code), '');
  g text; gid text;
begin
  select guardian, guardian_id_number into g, gid from public.families where id = new.family_id;
  select id into bid from public.beneficiaries where orphan_id = new.id;
  if bid is null and code is not null then  -- مستفيد أُضيف سابقاً بنفس الهوية: نربطه
    select id into bid from public.beneficiaries where id_number = code and orphan_id is null;
  end if;
  if code is not null and exists (select 1 from public.beneficiaries where id_number = code and id is distinct from bid) then
    code := null; -- رقم مستخدم لمستفيد آخر: لا نكسر حفظ اليتيم
  end if;
  if bid is null then
    insert into public.beneficiaries (kind, orphan_id, created_by, full_name, id_number, gender, birth_date, phone, address, family_id, guardian_name, guardian_id_number)
    values ('orphan', new.id, new.created_by, new.full_name, code, new.gender, new.birth_date, new.mobile, new.address, new.family_id, g, gid);
  else
    update public.beneficiaries set kind = 'orphan', orphan_id = new.id, full_name = new.full_name, id_number = code,
      gender = new.gender, birth_date = new.birth_date, phone = new.mobile, address = new.address,
      family_id = new.family_id, guardian_name = g, guardian_id_number = gid
    where id = bid;
  end if;
  return new;
end $$;

create or replace function public.sync_family_beneficiaries() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.beneficiaries set guardian_name = new.guardian, guardian_id_number = new.guardian_id_number
  where family_id = new.id and kind = 'orphan';
  return new;
end $$;

-- نسخ الأيتام الحاليين (مرة واحدة)
insert into public.beneficiaries (kind, orphan_id, created_by, created_at, full_name, id_number, gender, birth_date, phone, address, family_id, guardian_name, guardian_id_number)
select 'orphan', o.id, o.created_by, o.created_at, o.full_name, nullif(trim(o.orphan_code), ''), o.gender, o.birth_date, o.mobile, o.address, o.family_id, f.guardian, f.guardian_id_number
from public.orphans o left join public.families f on f.id = o.family_id
where not exists (select 1 from public.beneficiaries b where b.orphan_id = o.id)
on conflict do nothing;

drop trigger if exists orphans_sync_beneficiary on public.orphans;
create trigger orphans_sync_beneficiary after insert or update on public.orphans
  for each row execute function public.sync_orphan_beneficiary();

drop trigger if exists families_sync_beneficiaries on public.families;
create trigger families_sync_beneficiaries after update of guardian, guardian_id_number on public.families
  for each row execute function public.sync_family_beneficiaries();

-- ---------- الدفعة الأولى: 150 دولاراً لكل يتيم بتاريخ 07/11/2026 ----------
insert into public.aid_programs (name, donor, start_date, end_date, notes)
values ('الدفعة الأولى (نوفمبر 2026)', null, '2026-11-07', '2026-11-07', 'كل الأيتام المسجَّلين: 150 دولاراً')
on conflict (name) do nothing;

insert into public.aid_records (beneficiary_id, family_id, type_id, program_id, amount, currency, aid_date, status, notes)
select b.id, b.family_id,
       (select id from public.aid_types where name_ar = 'نقدية'),
       (select id from public.aid_programs where name = 'الدفعة الأولى (نوفمبر 2026)'),
       150, 'USD', '2026-11-07', 'delivered', 'الدفعة الأولى'
from public.beneficiaries b
where b.kind = 'orphan' and b.orphan_id is not null
  and not exists (select 1 from public.aid_records r
                  where r.beneficiary_id = b.id
                    and r.program_id = (select id from public.aid_programs where name = 'الدفعة الأولى (نوفمبر 2026)'));

-- ---------- الصلاحيات ----------
alter table public.beneficiaries     enable row level security;
alter table public.aid_types         enable row level security;
alter table public.aid_programs      enable row level security;
alter table public.aid_records       enable row level security;
alter table public.aid_records_audit enable row level security;
alter table public.import_batches    enable row level security;

revoke all on public.beneficiaries, public.aid_types, public.aid_programs, public.aid_records, public.aid_records_audit, public.import_batches from anon;
grant select, insert, update, delete on public.beneficiaries, public.aid_types, public.aid_programs, public.aid_records, public.import_batches to authenticated;
grant select on public.aid_records_audit to authenticated;

-- المستفيدون والمساعدات: كل موظف مفعّل يقرأ ويضيف، ويعدّل ما أدخله هو فقط، والمشرف كل شيء
do $$
declare t text;
begin
  foreach t in array array['beneficiaries', 'aid_records'] loop
    execute format('drop policy if exists "staff read" on public.%I', t);
    execute format('drop policy if exists "staff insert" on public.%I', t);
    execute format('drop policy if exists "staff update" on public.%I', t);
    execute format('drop policy if exists "admin delete" on public.%I', t);
    execute format('create policy "staff read" on public.%I for select to authenticated using (public.is_staff())', t);
    execute format('create policy "staff insert" on public.%I for insert to authenticated with check (public.is_staff() and created_by = auth.uid())', t);
    execute format('create policy "staff update" on public.%I for update to authenticated using (public.is_admin() or (public.is_staff() and created_by = auth.uid())) with check (public.is_admin() or (public.is_staff() and created_by = auth.uid()))', t);
    execute format('create policy "admin delete" on public.%I for delete to authenticated using (public.is_admin())', t);
  end loop;

  -- الأنواع والبرامج: قراءة للجميع، إدارة للمشرف
  foreach t in array array['aid_types', 'aid_programs'] loop
    execute format('drop policy if exists "staff read" on public.%I', t);
    execute format('drop policy if exists "admin write" on public.%I', t);
    execute format('create policy "staff read" on public.%I for select to authenticated using (public.is_staff())', t);
    execute format('create policy "admin write" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

drop policy if exists "admin all" on public.import_batches;
create policy "admin all" on public.import_batches for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admin read" on public.aid_records_audit;
create policy "admin read" on public.aid_records_audit for select to authenticated using (public.is_admin());

-- فحص سريع بعد التشغيل:
--   select count(*) from beneficiaries where kind = 'orphan';          -- = عدد الأيتام
--   select count(*), sum(amount) from aid_records where aid_date = '2026-11-07';
