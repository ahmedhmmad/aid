// إعدادات الاتصال بـ Supabase (نفس قاعدة بيانات مشروع الأيتام)
// المفتاح العام (Publishable / anon) فقط — آمن للوضع في الموقع لأن الجداول محمية بـ Row Level Security.
// ⚠️ لا تضع هنا مفتاح service_role / secret أبداً.
window.APP_CONFIG = {
  SUPABASE_URL: 'https://bzaheeyodulinlzinbyb.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_6AwVkRDq6X0zkv45Hkmhlw_TDVHeb1z',
  PHOTO_BUCKET: 'orphan-photos',
  // موقع مشروع الأيتام: لفتح ملف اليتيم وطباعة استمارته وبطاقته
  ORPHANS_URL: 'https://ahmedhmmad.github.io/orphans/',
};
