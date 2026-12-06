-- =====================================================================
-- الإصدار 9: تاريخ الدخول إلى مصر لكل مستفيد
--   • عمود beneficiaries.arrival_date (يُدخل يدوياً أو يُستورد من Excel).
--   • للأيتام: يُنسخ من orphans.arrival_date ويبقى متزامناً.
-- شغّله بعد migration_v8.sql:  SQL Editor ➜ New query ➜ Run   (آمن لإعادة التشغيل)
-- =====================================================================

alter table public.beneficiaries add column if not exists arrival_date date;

-- تعبئة الأيتام الحاليين
update public.beneficiaries b set arrival_date = o.arrival_date
from public.orphans o
where b.orphan_id = o.id and b.arrival_date is distinct from o.arrival_date;

-- المزامنة تشمل تاريخ الدخول
create or replace function public.sync_orphan_beneficiary() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  bid uuid;
  code text := nullif(trim(new.orphan_code), '');
  g text; gid text;
begin
  select guardian, guardian_id_number into g, gid from public.families where id = new.family_id;
  select id into bid from public.beneficiaries where orphan_id = new.id;
  if bid is null and code is not null then
    select id into bid from public.beneficiaries where id_number = code and orphan_id is null;
  end if;
  if code is not null and exists (select 1 from public.beneficiaries where id_number = code and id is distinct from bid) then
    code := null;
  end if;
  if bid is null then
    insert into public.beneficiaries (kind, orphan_id, created_by, full_name, id_number, gender, birth_date, phone, address, family_id, guardian_name, guardian_id_number, arrival_date)
    values ('orphan', new.id, new.created_by, new.full_name, code, new.gender, new.birth_date, new.mobile, new.address, new.family_id, g, gid, new.arrival_date);
  else
    update public.beneficiaries set kind = 'orphan', orphan_id = new.id, full_name = new.full_name, id_number = code,
      gender = new.gender, birth_date = new.birth_date, phone = new.mobile, address = new.address,
      family_id = new.family_id, guardian_name = g, guardian_id_number = gid, arrival_date = new.arrival_date
    where id = bid;
  end if;
  return new;
end $$;

-- =====================================================================
-- التشخيص ووصف الحالة: حقول مستقلة بدل خانة الملاحظات
-- =====================================================================
alter table public.beneficiaries add column if not exists diagnosis text;
alter table public.beneficiaries add column if not exists case_description text;

-- فصل الملاحظات المستوردة سابقاً، مثل:
--   «مساعدة بتر 4 نوفمبر - رقم 2 | تاريخ دخول مصر: 01/04/2026 | التشخيص: … | الحالة: …»
-- تُنقل القيم إلى حقولها (إن كانت فارغة)، ويبقى في الملاحظات ما لا ينتمي لحقل (مرجع الكشف ورقم الصف).
update public.beneficiaries set
  arrival_date = coalesce(arrival_date, to_date(substring(notes from 'تاريخ دخول مصر:\s*(\d{1,2}/\d{1,2}/\d{4})'), 'DD/MM/YYYY')),
  diagnosis = coalesce(diagnosis, nullif(trim(substring(notes from 'التشخيص:\s*([^|]+)')), '')),
  case_description = coalesce(case_description, nullif(trim(substring(notes from 'الحالة:\s*([^|]+)')), '')),
  notes = nullif(trim(both ' |' from regexp_replace(notes, '\s*\|?\s*(تاريخ دخول مصر|التشخيص|الحالة):\s*[^|]*', '', 'g')), '')
where notes ~ '(تاريخ دخول مصر|التشخيص|الحالة):';
