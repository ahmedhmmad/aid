// نظام إدارة المساعدات — الهيكل العام: الدخول، كلمة المرور، التوجيه، والأدوات المشتركة.
// الشاشات نفسها في aid.js. قاعدة البيانات والحسابات مشتركة مع مشروع الأيتام (نفس Supabase).
(() => {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.APP_CONFIG;
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const view = $('#view');
  const ROLE_AR = { admin: 'مشرف', registrar: 'مسجِّل' };
  let me = null;

  // الجوال: كل خلية تأخذ عنوان عمودها (data-label) لتُعرض الجداول كبطاقات على الشاشات الصغيرة.
  function labelTables() {
    $$('table.list', view).forEach(t => {
      const heads = $$('thead th', t).map(th => th.textContent.trim());
      $$('tbody tr', t).forEach(tr => [...tr.children].forEach((td, i) => {
        if (!td.hasAttribute('colspan') && td.dataset.label !== heads[i]) td.dataset.label = heads[i] || '';
      }));
    });
  }
  new MutationObserver(labelTables).observe(view, { childList: true, subtree: true });

  /* ============================== أدوات ============================== */
  let toastTimer;
  function toast(text, kind = '') {
    const t = $('#toast');
    t.textContent = text;
    t.className = 'toast ' + kind;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 3800);
  }

  const normN = t => String(t || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660).replace(/[_\-.()]+/g, ' ').replace(/\s+/g, ' ').trim();

  async function fetchAll(table, cols) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from(table).select(cols).order('created_at').order('id').range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  // رقم الهوية الفلسطيني: 9 أرقام، آخرها رقم تحقق (Luhn)
  const idCheckDigit = first8 => {
    const d = String(first8).padStart(8, '0').slice(-8).split('').map(Number);
    let sum = 0;
    d.forEach((x, i) => { let p = x * (i % 2 ? 2 : 1); if (p > 9) p -= 9; sum += p; });
    return (10 - (sum % 10)) % 10;
  };
  const validId9 = t => /^\d{9}$/.test(t) && idCheckDigit(t.slice(0, 8)) === Number(t[8]);
  const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
  // يرجع null إن كان الرقم صحيحاً، وإلا {msg, suggest}
  function checkId(raw) {
    const code = String(raw || '').trim();
    if (!code) return { msg: 'رقم الهوية فارغ', suggest: null };
    const digits = code.replace(/[٠-٩]/g, d => AR_DIGITS.indexOf(d)).replace(/\D/g, '');
    const dirty = /[^0-9]/.test(code);
    if (!digits) return { msg: `ليس رقماً: «${code}»`, suggest: null };
    if (digits.length === 9) {
      if (validId9(digits)) return dirty ? { msg: `يحوي رموزاً غير رقمية: «${code}»`, suggest: digits } : null;
      return { msg: `رقم التحقق (الرقم التاسع) غير صحيح في «${code}»`, suggest: digits.slice(0, 8) + idCheckDigit(digits.slice(0, 8)) };
    }
    if (digits.length === 8) return { msg: `ثمانية أرقام فقط: «${code}» — ينقصه رقم التحقق`, suggest: digits + idCheckDigit(digits) };
    return { msg: `عدد خاناته ${digits.length} والمطلوب 9 أرقام: «${code}»`, suggest: null };
  }

  /* ============================== الدخول ============================== */
  async function boot() {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return showLogin();
      await enter(session.user);
    } catch (e) {
      console.error(e);
      showLogin('تعذّر الاتصال بالخادم');
    }
  }

  function showLogin(msg = '') {
    $('#boot').hidden = true;
    $('#app').hidden = true;
    $('#loginView').hidden = false;
    $('#loginMsg').textContent = msg;
  }

  async function enter(user) {
    const { data: prof, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
    if (error) { console.error(error); await sb.auth.signOut(); return showLogin('تعذّر قراءة بيانات الحساب'); }
    if (!prof || !prof.active) {
      await sb.auth.signOut();
      return showLogin('هذا الحساب غير مفعّل في النظام. تواصل مع المشرف.');
    }
    me = { ...prof, email: user.email };
    $('#boot').hidden = true;
    $('#loginView').hidden = true;
    $('#app').hidden = false;
    $('#meName').textContent = me.full_name || me.email;
    $('#meRole').textContent = ROLE_AR[me.role];
    $$('[data-admin]').forEach(a => (a.hidden = me.role !== 'admin'));
    route();
  }

  const UNAVAILABLE_MSG = 'الخدمة غير متاحة حاليًا. يرجى المحاولة لاحقًا أو التواصل مع المشرف.';
  function isUnavailable(err) {
    const s = err && err.status;
    return !!err && (err.name === 'AuthRetryableFetchError' || s === 0 || s >= 500 ||
      /failed to fetch|networkerror|load failed/i.test(err.message || ''));
  }

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('button');
    $('#loginMsg').textContent = '';
    btn.disabled = true;
    let id = f.email.value.trim();
    if (!id.includes('@')) {
      const { data: em, error: rpcErr } = await sb.rpc('email_for_username', { u: id });
      if (rpcErr && isUnavailable(rpcErr)) { btn.disabled = false; return ($('#loginMsg').textContent = UNAVAILABLE_MSG); }
      id = em || '';
    }
    const { data, error } = id ? await sb.auth.signInWithPassword({ email: id, password: f.password.value }) : { error: true };
    btn.disabled = false;
    if (error && isUnavailable(error)) return ($('#loginMsg').textContent = UNAVAILABLE_MSG);
    if (error) return ($('#loginMsg').textContent = 'اسم المستخدم أو كلمة المرور غير صحيحة');
    f.reset();
    await enter(data.user);
  });

  const pwDlg = $('#pwDialog');
  $('#pwBtn').addEventListener('click', () => { $('#pwForm').reset(); $('#pwMsg').textContent = ''; pwDlg.showModal(); });
  $('#pwCancel').addEventListener('click', () => pwDlg.close());
  $('#pwForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, m = $('#pwMsg'), btn = f.querySelector('[type=submit]');
    m.className = 'msg err'; m.textContent = '';
    if (f.new1.value.length < 8) return (m.textContent = 'كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف');
    if (f.new1.value !== f.new2.value) return (m.textContent = 'تأكيد كلمة المرور غير مطابق');
    if (f.new1.value === f.cur.value) return (m.textContent = 'كلمة المرور الجديدة مطابقة للحالية');
    btn.disabled = true;
    const { error: e1 } = await sb.auth.signInWithPassword({ email: me.email, password: f.cur.value });
    if (e1) { btn.disabled = false; return (m.textContent = 'كلمة المرور الحالية غير صحيحة'); }
    const { error: e2 } = await sb.auth.updateUser({ password: f.new1.value });
    btn.disabled = false;
    if (e2) return (m.textContent = 'تعذّر التغيير: ' + e2.message);
    pwDlg.close();
    toast('تم تغيير كلمة المرور', 'ok');
  });

  $('#logoutBtn').addEventListener('click', async () => {
    await sb.auth.signOut();
    me = null;
    view.innerHTML = '';
    location.hash = '#/';
    showLogin();
  });

  /* ============================== التوجيه ============================== */
  const AID = window.AidModule({
    sb, $, $$, esc, view, toast, fetchAll, checkId, normN, getMe: () => me,
    printDate: d => (d ? window.isoToDMY(d) : ''),
  });
  const ROUTES = { home: AID.homeView, ...AID.routes };

  function route() {
    if (!me) return;
    const [path, qs] = (location.hash.replace(/^#\/?/, '') || 'home').split('?');
    let name = path || 'home';
    if (!ROUTES[name] || (AID.adminRoutes.includes(name) && me.role !== 'admin')) name = 'home';
    const navName = name === 'aid-person' ? 'aid' : name === 'aid-new' ? 'aid-new-nav' : name;
    $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === navName));
    window.scrollTo(0, 0);
    view.onclick = null; view.onchange = null;
    ROUTES[name](new URLSearchParams(qs || ''));
  }
  window.addEventListener('hashchange', route);

  boot();
})();
