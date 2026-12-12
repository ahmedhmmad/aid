// نظام إدارة المساعدات: المستفيدون، البحث، ملف المستفيد، صرف المساعدات، الاستيراد من Excel، الإعدادات.
// يُحمَّل قبل main.js، ويستدعيه main.js بأدواته المشتركة: window.AidModule(core) ➜ { routes, adminRoutes, homeSection }
window.AidModule = core => {
  const { sb, $, $$, esc, view, toast, fetchAll, checkId, normN, getMe, printDate } = core;

  const ORPH = window.APP_CONFIG.ORPHANS_URL || ''; // موقع مشروع الأيتام
  const KINDS = { orphan: 'يتيم', widow: 'أرملة', family: 'أسرة', individual: 'فرد', other: 'أخرى' };
  const STATUS = { planned: 'مخطَّط', delivered: 'مُسلَّم', not_received: 'لم يُستلم', cancelled: 'ملغى' };
  const STATUS_TAG = { planned: 'warn', delivered: 'ok', not_received: 'off', cancelled: '' };
  const CURRENCIES = ['USD', 'ILS', 'EGP', 'EUR', 'JOD'];
  const today = () => new Date().toISOString().slice(0, 10);
  const isAdmin = () => getMe().role === 'admin';
  const opt = (obj, sel) => Object.entries(obj).map(([v, t]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`).join('');
  // ⁦…⁩ يعزل المبلغ والعملة فيظهران «150 USD» بالترتيب الصحيح داخل النص العربي
  const money = (n, cur) => `⁦${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}${cur ? ' ' + esc(cur) : ''}⁩`;
  const daysSince = iso => Math.floor((Date.now() - new Date(iso).getTime()) / 864e5);
  const words = q => normN(q).toLowerCase().split(' ').filter(Boolean);
  // عدد أجزاء الاسم: «عبد» + اسم من أسماء الله الحسنى جزء واحد (عبد الله، عبد الرحمن…)، وغير ذلك «عبد» اسم مستقل.
  // «أبو …» جزء واحد (أبو غليون).
  const nKey = w => String(w).replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ؤئ]/g, 'ء');
  const HUSNA = new Set(('الله الرحمن الرحيم الملك القدوس السلام المؤمن المهيمن العزيز الجبار المتكبر الخالق البارئ الباري المصور الغفار القهار ' +
    'الوهاب الرزاق الفتاح العليم القابض الباسط الخافض الرافع المعز المذل السميع البصير الحكم العدل اللطيف الخبير الحليم العظيم الغفور ' +
    'الشكور العلي الكبير الحفيظ المقيت الحسيب الجليل الكريم الرقيب المجيب الواسع الحكيم الودود المجيد الباعث الشهيد الحق الوكيل القوي ' +
    'المتين الولي الحميد المحصي المبدئ المعيد المحيي المميت الحي القيوم الواجد الماجد الواحد الأحد الصمد القادر المقتدر المقدم المؤخر ' +
    'الأول الآخر الظاهر الباطن الوالي المتعالي البر التواب المنتقم العفو الرؤوف المقسط الجامع الغني المغني المانع الضار النافع النور ' +
    'الهادي البديع الباقي الوارث الرشيد الصبور').split(' ').map(nKey));
  const nameParts = s => {
    const w = String(s || '').trim().split(/\s+/).filter(Boolean);
    let n = 0;
    for (let i = 0; i < w.length; i++) {
      const k = nKey(w[i]);
      if ((k === 'عبد' && w[i + 1] && HUSNA.has(nKey(w[i + 1]))) || ((k === 'ابو') && w[i + 1])) i++;
      n++;
    }
    return n;
  };
  const arDigits = s => String(s ?? '').replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660);
  const digitsOf = s => arDigits(s).replace(/\D/g, '');

  // تطابق البحث: رقم هوية المستفيد أو المعيل، أو كل كلمة من الاسم (أي جزء من الاسم الأول أو الأخير…)
  function matches(b, q) {
    if (!q) return true;
    const d = digitsOf(q);
    if (d.length >= 3 && d.length === q.replace(/\s/g, '').length) {
      return digitsOf(b.id_number).includes(d) || digitsOf(b.guardian_id_number).includes(d) || digitsOf(b.phone).includes(d);
    }
    const hay = normN([b.full_name, b.guardian_name].join(' ')).toLowerCase();
    return words(q).every(w => hay.includes(w));
  }

  // مجموع حسب العملة: {USD: 300, ILS: 50}
  const sumBy = recs => recs.reduce((m, r) => { if (r.amount != null) m[r.currency || '—'] = (m[r.currency || '—'] || 0) + Number(r.amount); return m; }, {});
  const sumText = m => Object.keys(m).length ? Object.entries(m).map(([c, v]) => money(v, c)).join(' + ') : '—';
  // في البطاقات: كل عملة في سطر مستقل
  const sumLines = m => Object.keys(m).length ? Object.entries(m).map(([c, v]) => `<div>${money(v, c)}</div>`).join('') : '—';
  const delivered = recs => recs.filter(r => r.status === 'delivered');

  async function loadCore({ records = true } = {}) {
    const [bens, types, progs, recs] = await Promise.all([
      fetchAll('beneficiaries', '*'),
      sb.from('aid_types').select('*').order('created_at'),
      sb.from('aid_programs').select('*').order('created_at', { ascending: false }),
      records ? fetchAll('aid_records', '*') : Promise.resolve([]),
    ]);
    if (types.error) throw types.error;
    if (progs.error) throw progs.error;
    const byB = {};
    recs.forEach(r => (byB[r.beneficiary_id] ||= []).push(r));
    return {
      bens, recs, byB,
      types: types.data, progs: progs.data,
      typeName: Object.fromEntries(types.data.map(t => [t.id, t.name_ar])),
      progName: Object.fromEntries(progs.data.map(p => [p.id, p.name])),
      benById: Object.fromEntries(bens.map(b => [b.id, b])),
    };
  }
  const loadErr = e => `<p class="msg err">تعذّر تحميل بيانات المساعدات: ${esc(e.message)}<br>تأكد من تشغيل الملف <b>supabase/migration_v8.sql</b>.</p>`;

  function downloadCSV(name, header, rows) {
    const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = [header.map(q).join(',')].concat(rows.map(r => r.map(q).join(','))).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${name}-${today()}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
  }

  /* ============================== نافذة: مستفيد ============================== */
  function benDialog(b, ctx, onSaved) {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg wide';
    const kinds = { ...KINDS }; if (!b || b.kind !== 'orphan') delete kinds.orphan;
    dlg.innerHTML = `<form novalidate>
      <h3>${b ? 'تعديل مستفيد' : 'مستفيد جديد'}</h3>
      <div class="grid2">
        <label class="span2">الاسم الكامل *<input name="full_name" required value="${esc(b?.full_name)}"></label>
        <label>رقم الهوية<input name="id_number" dir="ltr" inputmode="numeric" value="${esc(b?.id_number)}"></label>
        <label>الفئة<select name="kind">${opt(kinds, b?.kind || 'widow')}</select></label>
        <label>الجنس<select name="gender"><option value=""></option>${opt({ male: 'ذكر', female: 'أنثى' }, b?.gender)}</select></label>
        <label>تاريخ الميلاد<input name="birth_date" type="date" value="${esc(b?.birth_date)}"></label>
        <label>تاريخ الدخول لمصر<input name="arrival_date" type="date" value="${esc(b?.arrival_date)}"${b?.kind === 'orphan' ? ' disabled title="يُعدَّل من ملف اليتيم"' : ''}></label>
        <label>الهاتف<input name="phone" dir="ltr" inputmode="tel" value="${esc(b?.phone)}"></label>
        <label>المعيل / يعيش مع<input name="guardian_name" value="${esc(b?.guardian_name)}"></label>
        <label>رقم هوية المعيل<input name="guardian_id_number" dir="ltr" inputmode="numeric" value="${esc(b?.guardian_id_number)}"></label>
        <label class="span2">العنوان<input name="address" value="${esc(b?.address)}"></label>
        <label class="span2">التشخيص<input name="diagnosis" value="${esc(b?.diagnosis)}"></label>
        <label class="span2">وصف الحالة<textarea name="case_description" rows="2">${esc(b?.case_description)}</textarea></label>
        <label class="span2">ملاحظات<textarea name="notes" rows="2">${esc(b?.notes)}</textarea></label>
      </div>
      ${b ? '' : `<details><summary><b>تسجيل أول مساعدة الآن (اختياري)</b></summary><div class="grid2" style="margin-top:8px">
        <label>النوع<select name="a_type"><option value=""></option>${ctx.types.filter(t => t.active).map(t => `<option value="${t.id}">${esc(t.name_ar)}</option>`).join('')}</select></label>
        <label>البرنامج / الدفعة<select name="a_prog"><option value=""></option>${ctx.progs.filter(p => p.active).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
        <label>المبلغ<input name="a_amount" type="number" step="any" min="0" inputmode="decimal"></label>
        <label>العملة<select name="a_cur">${CURRENCIES.map(c => `<option>${c}</option>`).join('')}</select></label>
        <label>التاريخ<input name="a_date" type="date" value="${today()}"></label>
      </div></details>`}
      <p class="msg err" data-m></p>
      <div class="btns"><button type="button" class="btn ghost" data-x>إلغاء</button><button type="submit" class="btn">حفظ</button></div></form>`;
    document.body.appendChild(dlg);
    window.initDates(dlg);
    const f = $('form', dlg), m = $('[data-m]', dlg);
    $('[data-x]', dlg).onclick = () => dlg.close();
    dlg.onclose = () => dlg.remove();
    f.onsubmit = async e => {
      e.preventDefault();
      m.textContent = '';
      const v = n => { const x = f.elements[n]?.value?.trim?.() ?? f.elements[n]?.value; return x === '' || x == null ? null : x; };
      if (!v('full_name')) return (m.textContent = 'الاسم إلزامي');
      if (!b && nameParts(v('full_name')) < 4 && !confirm('الاسم ليس رباعياً. الحفظ رغم ذلك؟')) return;
      const idn = v('id_number');
      if (idn) { const c = checkId(idn); if (c && !confirm(`تنبيه: ${c.msg}${c.suggest ? ` (المقترح ${c.suggest})` : ''}. الحفظ رغم ذلك؟`)) return; }
      const row = { full_name: v('full_name'), id_number: idn, kind: v('kind'), gender: v('gender'), birth_date: v('birth_date'), arrival_date: v('arrival_date'), phone: v('phone'),
        guardian_name: v('guardian_name'), guardian_id_number: v('guardian_id_number'), address: v('address'), diagnosis: v('diagnosis'), case_description: v('case_description'), notes: v('notes') };
      if (b?.kind === 'orphan') { delete row.full_name; delete row.id_number; delete row.kind; delete row.gender; delete row.birth_date; delete row.arrival_date; delete row.phone; delete row.address; delete row.guardian_name; delete row.guardian_id_number; }
      const btn = $('[type=submit]', f); btn.disabled = true;
      try {
        let id = b?.id;
        if (b) { const { error } = await sb.from('beneficiaries').update(row).eq('id', b.id); if (error) throw error; }
        else {
          id = crypto.randomUUID();
          const { error } = await sb.from('beneficiaries').insert({ ...row, id }); if (error) throw error;
          if (v('a_type') && v('a_date')) {
            const d = v('a_date');
            const { error: e2 } = await sb.from('aid_records').insert({ beneficiary_id: id, type_id: v('a_type'), program_id: v('a_prog'),
              amount: v('a_amount') == null ? null : Number(v('a_amount')), currency: v('a_cur'), aid_date: d, status: d > today() ? 'planned' : 'delivered' });
            if (e2) throw e2;
          }
        }
        dlg.close();
        toast('تم الحفظ', 'ok');
        onSaved?.(id);
      } catch (err) {
        btn.disabled = false;
        m.textContent = err?.code === '23505' ? 'رقم الهوية مسجَّل لمستفيد آخر' : 'تعذّر الحفظ: ' + (err.message || err);
      }
    };
    dlg.showModal();
  }

  /* ============================== نافذة: تعديل مساعدة ============================== */
  function recDialog(r, ctx, onSaved) {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg wide';
    dlg.innerHTML = `<form novalidate><h3>تعديل مساعدة — ${esc(ctx.benById[r.beneficiary_id]?.full_name)}</h3>
      <div class="grid2">
        <label>النوع<select name="type_id">${ctx.types.map(t => `<option value="${t.id}" ${t.id === r.type_id ? 'selected' : ''}>${esc(t.name_ar)}</option>`).join('')}</select></label>
        <label>البرنامج<select name="program_id"><option value=""></option>${ctx.progs.map(p => `<option value="${p.id}" ${p.id === r.program_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label>المبلغ<input name="amount" type="number" step="any" min="0" value="${esc(r.amount)}"></label>
        <label>العملة<select name="currency">${CURRENCIES.map(c => `<option ${c === r.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
        <label>الكمية<input name="quantity" type="number" step="any" min="0" value="${esc(r.quantity)}"></label>
        <label>التاريخ<input name="aid_date" type="date" value="${esc(r.aid_date)}"></label>
        <label>الحالة<select name="status">${opt(STATUS, r.status)}</select></label>
        <label>سلّمها<input name="delivered_by" value="${esc(r.delivered_by)}"></label>
        <label>رقم الإيصال<input name="receipt_ref" value="${esc(r.receipt_ref)}"></label>
        <label class="span2">ملاحظات<textarea name="notes" rows="2">${esc(r.notes)}</textarea></label>
      </div><p class="msg err" data-m></p>
      <div class="btns"><button type="button" class="btn ghost" data-x>إلغاء</button><button type="submit" class="btn">حفظ</button></div></form>`;
    document.body.appendChild(dlg);
    window.initDates(dlg);
    const f = $('form', dlg);
    $('[data-x]', dlg).onclick = () => dlg.close();
    dlg.onclose = () => dlg.remove();
    f.onsubmit = async e => {
      e.preventDefault();
      const g = n => { const x = f.elements[n].value; return x === '' ? null : x; };
      if (!g('aid_date')) return ($('[data-m]', dlg).textContent = 'التاريخ إلزامي');
      const row = { type_id: g('type_id'), program_id: g('program_id'), amount: g('amount') == null ? null : Number(g('amount')), currency: g('currency'),
        quantity: g('quantity') == null ? null : Number(g('quantity')), aid_date: g('aid_date'), status: g('status'), delivered_by: g('delivered_by'), receipt_ref: g('receipt_ref'), notes: g('notes') };
      const { error } = await sb.from('aid_records').update(row).eq('id', r.id);
      if (error) return ($('[data-m]', dlg).textContent = 'تعذّر الحفظ: ' + error.message);
      dlg.close(); toast('تم الحفظ', 'ok'); onSaved?.();
    };
    dlg.showModal();
  }

  // أزرار مشتركة لسطر مساعدة: تسليم، تعديل، حذف
  const recActs = r => {
    const mine = isAdmin() || r.created_by === getMe().id;
    return `${r.status === 'planned' && mine ? `<button class="btn link" data-deliver="${r.id}">✔ تم التسليم</button>` : ''}${mine ? `<button class="btn link" data-edit="${r.id}">تعديل</button>` : ''}${isAdmin() ? `<button class="btn link red" data-delrec="${r.id}">حذف</button>` : ''}`;
  };
  async function handleRecClick(e, ctx, reload) {
    const dv = e.target.closest('[data-deliver]');
    if (dv) {
      const r = ctx.recs.find(x => x.id === dv.dataset.deliver);
      const patch = { status: 'delivered' };
      if (r.aid_date > today()) patch.aid_date = today(); // سُلِّمت قبل موعدها المخطَّط: التاريخ الفعلي اليوم
      const { error } = await sb.from('aid_records').update(patch).eq('id', r.id);
      if (error) return toast('تعذّر التحديث: ' + error.message, 'err'), true;
      toast('تم تسجيل التسليم', 'ok'); reload(); return true;
    }
    const ed = e.target.closest('[data-edit]');
    if (ed) { recDialog(ctx.recs.find(x => x.id === ed.dataset.edit), ctx, reload); return true; }
    const dl = e.target.closest('[data-delrec]');
    if (dl) {
      if (!confirm('حذف هذه المساعدة؟ تبقى نسخة منها في سجل التعديلات.')) return true;
      const { error } = await sb.from('aid_records').delete().eq('id', dl.dataset.delrec);
      if (error) return toast('تعذّر الحذف: ' + error.message, 'err'), true;
      toast('تم الحذف', 'ok'); reload(); return true;
    }
    return false;
  }

  /* ============================== المستفيدون ============================== */
  async function beneficiariesView() {
    view.innerHTML = `<div class="page-head"><div><h2>المستفيدون</h2><p>كل من يتلقى مساعدة: الأيتام المسجَّلون تلقائياً، وغيرهم يُضافون يدوياً أو بملف Excel.</p></div>
      <div class="cta" style="margin:0"><button class="btn" id="addBen">+ مستفيد جديد</button>${isAdmin() ? '<a class="btn ghost" href="#/aid-import">⬆ استيراد Excel</a>' : ''}<button class="btn ghost" id="benCsv">تصدير CSV</button></div></div>
      <div class="toolbar"><input id="bq" type="search" placeholder="بحث برقم الهوية، رقم هوية المعيل، أو أي جزء من الاسم…">
        <select id="bk"><option value="">كل الفئات</option>${opt(KINDS)}</select><span class="count" id="bc"></span></div>
      <div class="card" style="padding:0"><div class="table-wrap"><table class="list"><thead><tr><th>الاسم</th><th>رقم الهوية</th><th>الفئة</th><th>المعيل</th><th>هوية المعيل</th><th>إجمالي المُسلَّم</th><th>عدد</th><th>آخر مساعدة</th><th></th></tr></thead>
      <tbody id="brows"><tr><td colspan="9" class="empty">جارِ التحميل…</td></tr></tbody></table></div></div>`;
    let ctx;
    try { ctx = await loadCore(); } catch (e) { view.insertAdjacentHTML('beforeend', loadErr(e)); $('#brows').innerHTML = ''; return; }
    const stats = b => {
      const d = delivered(ctx.byB[b.id] || []);
      return { sum: sumBy(d), n: d.length, last: d.reduce((m, r) => (r.aid_date > m ? r.aid_date : m), '') };
    };
    const shown = () => { const q = $('#bq').value.trim(), k = $('#bk').value; return ctx.bens.filter(b => (!k || b.kind === k) && matches(b, q)).sort((a, b) => a.full_name.localeCompare(b.full_name, 'ar')); };
    const draw = () => {
      const l = shown();
      $('#bc').textContent = `${l.length} مستفيد`;
      $('#brows').innerHTML = l.length ? l.slice(0, 1000).map(b => { const s = stats(b); return `<tr class="clk" data-open="${b.id}">
        <td><b>${esc(b.full_name)}</b>${b.active ? '' : ' <span class="tag off">غير نشط</span>'}</td><td dir="ltr" style="text-align:end">${esc(b.id_number)}</td>
        <td><span class="tag">${KINDS[b.kind]}</span></td><td>${esc(b.guardian_name)}</td><td dir="ltr" style="text-align:end">${esc(b.guardian_id_number)}</td>
        <td><b>${sumText(s.sum)}</b></td><td>${s.n}</td><td>${s.last ? printDate(s.last) : '—'}</td>
        <td class="act"><a class="btn link" href="#/aid-new?b=${b.id}">+ مساعدة</a></td></tr>`; }).join('')
        : '<tr><td colspan="9" class="empty">لا توجد نتائج.</td></tr>';
    };
    draw();
    $('#bq').oninput = draw; $('#bk').onchange = draw;
    $('#addBen').onclick = () => benDialog(null, ctx, id => (location.hash = '#/aid-person?id=' + id));
    view.onclick = e => { const r = e.target.closest('tr[data-open]'); if (r && !e.target.closest('a,button')) location.hash = '#/aid-person?id=' + r.dataset.open; };
    $('#benCsv').onclick = () => downloadCSV('beneficiaries', ['الاسم', 'رقم الهوية', 'الفئة', 'الجنس', 'تاريخ الميلاد', 'تاريخ الدخول لمصر', 'الهاتف', 'العنوان', 'المعيل', 'هوية المعيل', 'التشخيص', 'وصف الحالة', 'ملاحظات', 'إجمالي المُسلَّم', 'عدد المساعدات', 'آخر مساعدة'],
      shown().map(b => { const s = stats(b); return [b.full_name, b.id_number, KINDS[b.kind], b.gender === 'male' ? 'ذكر' : b.gender === 'female' ? 'أنثى' : '', printDate(b.birth_date), printDate(b.arrival_date), b.phone, b.address, b.guardian_name, b.guardian_id_number, b.diagnosis, b.case_description, b.notes, sumText(s.sum), s.n, printDate(s.last)]; }));
  }

  /* ============================== بحث المساعدات ============================== */
  async function aidView(params) {
    view.innerHTML = `<div class="page-head"><div><h2>سجل المساعدات</h2><p>كل المساعدات السابقة والمخطَّطة. ابحث برقم الهوية أو رقم هوية المعيل أو أي جزء من الاسم.</p></div>
      <div class="cta" style="margin:0"><a class="btn" href="#/aid-new">+ صرف مساعدة</a><button class="btn ghost" id="aCsv">تصدير CSV</button></div></div>
      <div class="toolbar wrap"><input id="aq" type="search" placeholder="رقم الهوية، هوية المعيل، أو الاسم (الأول، الأخير، أي جزء)…">
        <select id="ak"><option value="">كل الفئات</option>${opt(KINDS)}</select>
        <select id="at"><option value="">كل الأنواع</option></select>
        <select id="ap"><option value="">كل البرامج</option></select>
        <select id="as"><option value="">كل الحالات</option>${opt(STATUS)}</select>
        <label class="inl">من <input id="af" type="date"></label><label class="inl">إلى <input id="ato" type="date"></label></div>
      <div id="aTot" class="stats sm"></div>
      <div class="card" style="padding:0"><div class="table-wrap"><table class="list aid-log"><thead><tr><th>التاريخ</th><th>المستفيد</th><th>رقم الهوية</th><th>الجوال</th><th>العنوان</th><th>المعيل</th><th>الدخول لمصر</th><th>النوع</th><th>المبلغ / الكمية</th><th>البرنامج</th><th>الحالة</th><th></th></tr></thead>
      <tbody id="arows"><tr><td colspan="11" class="empty">جارِ التحميل…</td></tr></tbody></table></div></div>
      <div id="apager" class="pager"></div>`;
    window.initDates(view);
    let ctx;
    const load = async () => {
      try { ctx = await loadCore(); } catch (e) { view.insertAdjacentHTML('beforeend', loadErr(e)); $('#arows').innerHTML = ''; return false; }
      $('#at').innerHTML = '<option value="">كل الأنواع</option>' + ctx.types.map(t => `<option value="${t.id}">${esc(t.name_ar)}</option>`).join('');
      $('#ap').innerHTML = '<option value="">كل البرامج</option>' + ctx.progs.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
      return true;
    };
    const shown = () => {
      const q = $('#aq').value.trim(), k = $('#ak').value, t = $('#at').value, p = $('#ap').value, s = $('#as').value, f = $('#af').value, to = $('#ato').value;
      return ctx.recs.filter(r => {
        const b = ctx.benById[r.beneficiary_id] || {};
        return (!k || b.kind === k) && (!t || r.type_id === t) && (!p || r.program_id === p) && (!s || r.status === s) && (!f || r.aid_date >= f) && (!to || r.aid_date <= to) && matches(b, q);
      }).sort((a, b) => (b.aid_date > a.aid_date ? 1 : b.aid_date < a.aid_date ? -1 : 0));
    };
    let page = 1, pageSize = 50;
    const draw = () => {
      const l = shown();
      const pages = Math.max(1, Math.ceil(l.length / pageSize));
      if (page > pages) page = pages;
      const del = delivered(l), pl = l.filter(r => r.status === 'planned');
      $('#aTot').innerHTML = `<div class="stat"><div class="lbl">عدد السجلات</div><div class="num">${l.length}</div><div class="hint">${new Set(l.map(r => r.beneficiary_id)).size} مستفيد</div></div>
        <div class="stat"><div class="lbl">إجمالي المُسلَّم</div><div class="num txt">${sumLines(sumBy(del))}</div></div>
        <div class="stat"><div class="lbl">المخطَّط</div><div class="num txt">${sumLines(sumBy(pl))}</div><div class="hint">${pl.length} سجل</div></div>`;
      $('#arows').innerHTML = l.length ? l.slice((page - 1) * pageSize, page * pageSize).map(r => { const b = ctx.benById[r.beneficiary_id] || {}; return `<tr>
        <td>${printDate(r.aid_date)}</td><td><a href="#/aid-person?id=${b.id}"><b>${esc(b.full_name)}</b></a> <small class="muted">${KINDS[b.kind] || ''}</small></td>
        <td dir="ltr" style="text-align:end">${esc(b.id_number)}</td><td dir="ltr" style="text-align:end">${esc(b.phone)}</td><td><small>${esc(b.address)}</small></td><td>${esc(b.guardian_name)}</td><td>${printDate(b.arrival_date)}</td><td>${esc(ctx.typeName[r.type_id])}</td>
        <td><b>${r.amount != null ? money(r.amount, r.currency) : ''}</b>${r.quantity != null ? ` <small>× ${esc(r.quantity)}</small>` : ''}</td>
        <td>${esc(ctx.progName[r.program_id] || '')}</td><td><span class="tag ${STATUS_TAG[r.status]}">${STATUS[r.status]}</span></td><td class="act">${recActs(r)}</td></tr>`; }).join('')
        : '<tr><td colspan="11" class="empty">لا توجد مساعدات بهذه المرشحات.</td></tr>';
      const from = l.length ? (page - 1) * pageSize + 1 : 0, to = Math.min(page * pageSize, l.length);
      const near = [...new Set([1, 2, page - 1, page, page + 1, pages - 1, pages])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
      const nums = near.map((n, i) => (i && n - near[i - 1] > 1 ? '<span class="gap">…</span>' : '') + `<button type="button" class="pg${n === page ? ' on' : ''}" data-pg="${n}">${n}</button>`).join('');
      $('#apager').innerHTML = l.length ? `<span class="muted">عرض ${from}–${to} من ${l.length}</span>
        <div class="pgs"><button type="button" class="pg" data-pg="${page - 1}" ${page <= 1 ? 'disabled' : ''}>السابق</button>${nums}<button type="button" class="pg" data-pg="${page + 1}" ${page >= pages ? 'disabled' : ''}>التالي</button></div>
        <label class="inl">لكل صفحة <select id="apsize">${[25, 50, 100, 200].map(n => `<option${n === pageSize ? ' selected' : ''}>${n}</option>`).join('')}</select></label>` : '';
      $('#apager').onclick = e => { const b = e.target.closest('[data-pg]'); if (!b || b.disabled) return; page = Number(b.dataset.pg); draw(); $('#arows').closest('.card').scrollIntoView({ block: 'start' }); };
      const sz = $('#apsize'); if (sz) sz.onchange = () => { pageSize = Number(sz.value); page = 1; draw(); };
    };
    if (!(await load())) return;
    if (params?.get('q')) $('#aq').value = params.get('q'); // قادم من «بحاجة للمراجعة»
    if (params?.get('p')) $('#ap').value = params.get('p'); // قادم من «عرض» في الإعدادات
    draw();
    ['aq', 'ak', 'at', 'ap', 'as', 'af', 'ato'].forEach(id => { $('#' + id).oninput = () => { page = 1; draw(); }; $('#' + id).onchange = () => { page = 1; draw(); }; });
    view.onclick = e => handleRecClick(e, ctx, async () => { await load(); draw(); });
    $('#aCsv').onclick = () => downloadCSV('aid-records', ['التاريخ', 'المستفيد', 'رقم الهوية', 'الجوال', 'العنوان', 'الفئة', 'المعيل', 'هوية المعيل', 'تاريخ الدخول لمصر', 'النوع', 'المبلغ', 'العملة', 'الكمية', 'البرنامج', 'الحالة', 'سلّمها', 'رقم الإيصال', 'ملاحظات'],
      shown().map(r => { const b = ctx.benById[r.beneficiary_id] || {}; return [printDate(r.aid_date), b.full_name, b.id_number, b.phone, b.address, KINDS[b.kind], b.guardian_name, b.guardian_id_number, printDate(b.arrival_date), ctx.typeName[r.type_id], r.amount, r.currency, r.quantity, ctx.progName[r.program_id], STATUS[r.status], r.delivered_by, r.receipt_ref, r.notes]; }));
  }

  /* ============================== ملف المستفيد ============================== */
  async function personView(params) {
    view.innerHTML = '<p class="empty">جارِ التحميل…</p>';
    let ctx;
    try { ctx = await loadCore(); } catch (e) { view.innerHTML = loadErr(e); return; }
    let b = params.get('id') ? ctx.benById[params.get('id')] : ctx.bens.find(x => x.orphan_id === params.get('orphan'));
    if (!b) { view.innerHTML = '<p class="msg err">لم يُعثر على المستفيد. إن كان يتيماً حديث التسجيل فتأكد من تشغيل migration_v8.sql.</p>'; return; }

    const recs = (ctx.byB[b.id] || []).slice().sort((x, y) => (y.aid_date > x.aid_date ? 1 : -1));
    const del = delivered(recs);
    const last = del[0]?.aid_date;
    const fam = b.family_id ? ctx.bens.filter(x => x.family_id === b.family_id) : [b];
    const famRecs = fam.flatMap(x => ctx.byB[x.id] || []);
    const perType = {}, perYear = {};
    del.forEach(r => { const t = ctx.typeName[r.type_id] || '—'; (perType[t] ||= []).push(r); (perYear[r.aid_date.slice(0, 4)] ||= []).push(r); });

    let photo = '';
    let orphan = null;
    if (b.orphan_id) {
      const { data } = await sb.from('orphans').select('*, family:families(*)').eq('id', b.orphan_id).maybeSingle();
      orphan = data;
      if (data?.photo_path) { const { data: s } = await sb.storage.from(window.APP_CONFIG.PHOTO_BUCKET).createSignedUrl(data.photo_path, 3600); photo = s?.signedUrl || ''; }
      if (data?.family_id) { const { data: m } = await sb.rpc('family_members', { fid: data.family_id }); orphan.members = m || []; }
    }
    // ملف اليتيم الكامل: العائلة والإخوة، الصحة، السكن والدخل
    const yn = v => (v === true ? 'نعم' : v === false ? 'لا' : '—');
    const kv = rows => `<dl class="kv">${rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
    const HOUSING = { owned: 'ملك', rented: 'إيجار', temporary: 'مؤقت', shared: 'مشترك', sponsored: 'مكفول' };
    const egp = n => (n == null ? null : money(n, 'EGP'));
    let orphanCards = '';
    if (orphan) {
      const f = orphan.family || {};
      const otherSibs = (orphan.members || []).filter(m => m.id !== orphan.id);
      const benOf = oid => ctx.bens.find(x => x.orphan_id === oid);
      orphanCards = `<div class="cols three" style="margin-top:18px">
        <div class="card"><h3>العائلة والمعيل</h3>${kv([
          ['الأب', esc(f.father_name) || '—'], ['وفاة الأب', [printDate(f.father_death_date), esc(f.father_death_cause)].filter(Boolean).join(' — ') || null],
          ['الأم', esc(f.mother_name) || '—'], ['حالة الأم', f.mother_status === 'deceased' ? 'متوفاة' : f.mother_status === 'alive' ? 'على قيد الحياة' : null],
          ['هاتف الأم', f.mother_phone ? `<span dir="ltr">${esc(f.mother_phone)}</span>` : null],
          ['المعيل', `${esc(f.guardian) || '—'}${f.guardian_relation ? ` (${esc(f.guardian_relation)})` : ''}`]])}
          <h3>الإخوة</h3>${otherSibs.length || (f.siblings || []).length ? `<ul class="by-user">
            ${otherSibs.map(m => { const sb2 = benOf(m.id); return `<li><span>${sb2 ? `<a href="#/aid-person?id=${sb2.id}">${esc(m.full_name)}</a>` : esc(m.full_name)} <small>مسجَّل</small></span><b>${sb2 ? sumText(sumBy(delivered(ctx.byB[sb2.id] || []))) : ''}</b></li>`; }).join('')}
            ${(f.siblings || []).filter(s => s.name).map(s => `<li><span>${esc(s.name)} <small>${esc(s.relation || '')}</small></span><b>${printDate(s.birth_date)}</b></li>`).join('')}</ul>` : '<p class="empty">—</p>'}</div>
        <div class="card"><h3>الحالة الصحية</h3>${kv([
          ['مرض أو إعاقة', yn(orphan.has_illness)], ['التفاصيل', esc(orphan.illness_details) || null],
          ['إصابة حرب', orphan.has_illness ? yn(orphan.war_injury) : null], ['علاج مستمر', orphan.has_illness ? yn(orphan.needs_treatment) : null],
          ['تكلفة العلاج الشهرية', egp(orphan.treatment_cost)]])}</div>
        <div class="card"><h3>السكن والدخل</h3>${kv([
          ['نوع السكن', HOUSING[f.housing_type] || null], ['عنوان السكن', esc(f.housing_address) || null], ['المقيمون في السكن', f.household_members],
          ['الإيجار الشهري', egp(f.monthly_rent)], ['أفراد الأسرة', f.family_members], ['عدد الأيتام', f.orphans_count],
          ['مصدر الدخل', esc(f.income_source) || null], ['متوسط الدخل', egp(f.monthly_income)], ['مساعدات أخرى', yn(f.other_support)],
          ['إجمالي المصروفات', egp(f.exp_total)]])}</div>
      </div>`;
    }

    view.innerHTML = `<div class="page-head"><div><h2>${esc(b.full_name)}</h2><p><span class="tag">${KINDS[b.kind]}</span> ${b.id_number ? `هوية <b dir="ltr">${esc(b.id_number)}</b>` : ''}</p></div>
      <div class="cta" style="margin:0"><a class="btn" href="#/aid-new?b=${b.id}">+ مساعدة</a>${b.orphan_id ? `<a class="btn ghost" href="${ORPH}#/register?id=${b.orphan_id}" target="_blank" rel="noopener">ملف اليتيم</a><a class="btn ghost" href="${ORPH}paper.html?id=${b.orphan_id}&print=1" target="_blank" rel="noopener">🖨 الاستمارة</a><a class="btn ghost" href="${ORPH}cards.html?ids=${b.orphan_id}" target="_blank" rel="noopener">🪪 بطاقة</a>` : ''}${isAdmin() || b.created_by === getMe().id ? '<button class="btn ghost" id="editBen">تعديل</button>' : ''}</div></div>
      <div class="stats sm four">
        <div class="stat hero"><div class="lbl">إجمالي ما استلمه</div><div class="num txt">${sumLines(sumBy(del))}</div><div class="hint">${del.length} مساعدة</div></div>
        <div class="stat"><div class="lbl">آخر مساعدة</div><div class="num txt">${last ? printDate(last) : '—'}</div><div class="hint">${last ? `منذ ${daysSince(last)} يوم` : ''}</div></div>
        <div class="stat"><div class="lbl">إجمالي العائلة</div><div class="num txt">${sumLines(sumBy(delivered(famRecs)))}</div><div class="hint">${fam.length} فرد مستفيد</div></div>
        <div class="stat"><div class="lbl">مساعدات مخطَّطة</div><div class="num txt">${sumLines(sumBy(recs.filter(r => r.status === 'planned')))}</div><div class="hint">${recs.filter(r => r.status === 'planned').length} سجل</div></div>
      </div>
      <div class="cols two">
        <div class="card person">
          ${photo ? `<img class="avatar" src="${esc(photo)}" alt="">` : ''}
          <dl class="kv">
            <dt>الجنس</dt><dd>${b.gender === 'male' ? 'ذكر' : b.gender === 'female' ? 'أنثى' : '—'}</dd>
            <dt>تاريخ الميلاد</dt><dd>${printDate(b.birth_date) || '—'}${orphan?.age != null ? ` (${orphan.age} سنة)` : ''}</dd>
            <dt>تاريخ الدخول لمصر</dt><dd>${printDate(b.arrival_date) || '—'}</dd>
            <dt>الهاتف</dt><dd dir="ltr">${esc(b.phone) || '—'}</dd>
            <dt>العنوان</dt><dd>${esc(b.address || orphan?.family?.housing_address) || '—'}</dd>
            <dt>المعيل / يعيش مع</dt><dd>${esc(b.guardian_name) || '—'}${orphan?.family?.guardian_relation ? ` (${esc(orphan.family.guardian_relation)})` : ''}</dd>
            <dt>هوية المعيل</dt><dd dir="ltr">${esc(b.guardian_id_number) || '—'}</dd>
            ${orphan ? `<dt>الأب</dt><dd>${esc(orphan.family?.father_name) || '—'}</dd><dt>الأم</dt><dd>${esc(orphan.family?.mother_name) || '—'}</dd>` : ''}
            ${b.diagnosis ? `<dt>التشخيص</dt><dd>${esc(b.diagnosis)}</dd>` : ''}
            ${b.case_description ? `<dt>وصف الحالة</dt><dd>${esc(b.case_description)}</dd>` : ''}
            ${b.notes ? `<dt>ملاحظات</dt><dd>${esc(b.notes)}</dd>` : ''}
          </dl>
        </div>
        <div class="card">
          <h3>حسب النوع</h3>${Object.keys(perType).length ? `<ul class="by-user">${Object.entries(perType).map(([t, l]) => `<li><span>${esc(t)} (${l.length})</span><b>${sumText(sumBy(l))}</b></li>`).join('')}</ul>` : '<p class="empty">—</p>'}
          <h3>حسب السنة</h3>${Object.keys(perYear).length ? `<ul class="by-user">${Object.entries(perYear).sort().reverse().map(([y, l]) => `<li><span>${y} (${l.length})</span><b>${sumText(sumBy(l))}</b></li>`).join('')}</ul>` : '<p class="empty">—</p>'}
        </div>
      </div>
      ${orphanCards}
      ${fam.length > 1 ? `<div class="card" style="margin-top:18px"><h3>أفراد العائلة المستفيدون</h3><div class="table-wrap"><table class="list"><thead><tr><th>الاسم</th><th>رقم الهوية</th><th>الفئة</th><th>المُسلَّم</th><th>المخطَّط</th></tr></thead><tbody>
        ${fam.map(x => { const r = ctx.byB[x.id] || []; return `<tr class="clk ${x.id === b.id ? 'cur' : ''}" data-open="${x.id}"><td><b>${esc(x.full_name)}</b></td><td dir="ltr" style="text-align:end">${esc(x.id_number)}</td><td>${KINDS[x.kind]}</td><td>${sumText(sumBy(delivered(r)))}</td><td>${sumText(sumBy(r.filter(y => y.status === 'planned')))}</td></tr>`; }).join('')}
        </tbody></table></div></div>` : ''}
      <div class="card" style="margin-top:18px;padding:0"><h3 style="padding:16px 18px 0">سجل المساعدات (السابقة والمخطَّطة)</h3><div class="table-wrap"><table class="list"><thead><tr><th>التاريخ</th><th>النوع</th><th>المبلغ / الكمية</th><th>البرنامج</th><th>الحالة</th><th>سلّمها / الإيصال</th><th>ملاحظات</th><th></th></tr></thead><tbody>
        ${recs.length ? recs.map(r => `<tr class="st-${r.status}"><td>${printDate(r.aid_date)}</td><td>${esc(ctx.typeName[r.type_id])}</td>
          <td><b>${r.amount != null ? money(r.amount, r.currency) : ''}</b>${r.quantity != null ? ` <small>× ${esc(r.quantity)}</small>` : ''}</td><td>${esc(ctx.progName[r.program_id] || '')}</td>
          <td><span class="tag ${STATUS_TAG[r.status]}">${STATUS[r.status]}</span></td><td>${esc([r.delivered_by, r.receipt_ref].filter(Boolean).join(' / '))}</td><td>${esc(r.notes)}</td><td class="act">${recActs(r)}</td></tr>`).join('')
          : '<tr><td colspan="8" class="empty">لا توجد مساعدات بعد.</td></tr>'}
      </tbody></table></div></div>`;
    $('#editBen')?.addEventListener('click', () => benDialog(b, ctx, () => personView(params)));
    view.onclick = async e => {
      if (await handleRecClick(e, ctx, () => personView(params))) return;
      const r = e.target.closest('tr[data-open]');
      if (r && r.dataset.open !== b.id) location.hash = '#/aid-person?id=' + r.dataset.open;
    };
  }

  /* ============================== صرف مساعدة (فردي أو جماعي) ============================== */
  async function aidNewView(params) {
    view.innerHTML = '<p class="empty">جارِ التحميل…</p>';
    let ctx;
    try { ctx = await loadCore(); } catch (e) { view.innerHTML = loadErr(e); return; }
    const sel = new Set(params.get('b') ? [params.get('b')] : []);
    const types = ctx.types.filter(t => t.active), progs = ctx.progs.filter(p => p.active);
    view.innerHTML = `<div class="page-head"><div><h2>صرف مساعدة</h2><p>حدِّد البيانات مرة واحدة ثم اختر مستفيداً واحداً أو عدة مستفيدين (أو عائلة كاملة). تُسجَّل مساعدة مستقلة لكل مستفيد.</p></div></div>
      <form id="anf" class="card" novalidate><div class="grid3">
        <label>نوع المساعدة *<select name="type_id" required><option value=""></option>${types.map(t => `<option value="${t.id}" data-cur="${esc(t.default_currency || '')}">${esc(t.name_ar)}</option>`).join('')}</select></label>
        <label>البرنامج / الدفعة<select name="program_id"><option value=""></option>${progs.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}${isAdmin() ? '<option value="__new">+ برنامج جديد…</option>' : ''}</select></label>
        <label>التاريخ *<input name="aid_date" type="date" value="${today()}"></label>
        <label>المبلغ (لكل مستفيد)<input name="amount" type="number" step="any" min="0" inputmode="decimal"></label>
        <label>العملة<select name="currency">${CURRENCIES.map(c => `<option>${c}</option>`).join('')}</select></label>
        <label>الكمية<input name="quantity" type="number" step="any" min="0" inputmode="decimal"></label>
        <label>الحالة<select name="status">${opt(STATUS, 'delivered')}</select></label>
        <label>سلّمها<input name="delivered_by" value="${esc(getMe().full_name || '')}"></label>
        <label>رقم الإيصال<input name="receipt_ref"></label>
        <label class="span3">ملاحظات<input name="notes"></label>
      </div></form>
      <div class="card" style="margin-top:18px"><h3>المستفيدون <span class="tag" id="selN">0</span></h3>
        <div id="selChips" class="chips-row" style="margin-bottom:10px"></div>
        <div class="toolbar"><input id="nq" type="search" placeholder="ابحث برقم الهوية، هوية المعيل، أو أي جزء من الاسم…"><select id="nk"><option value="">كل الفئات</option>${opt(KINDS)}</select>
          <button type="button" class="btn ghost sm" id="selShown">تحديد الظاهر</button><button type="button" class="btn ghost sm" id="selNone">إلغاء التحديد</button></div>
        <div class="table-wrap" style="max-height:420px"><table class="list"><thead><tr><th></th><th>الاسم</th><th>رقم الهوية</th><th>الفئة</th><th>المعيل</th><th>آخر مساعدة</th><th></th></tr></thead><tbody id="nrows"></tbody></table></div>
      </div>
      <div class="savebar"><p id="anMsg" class="msg"></p><div class="btns"><a class="btn ghost" href="#/aid">إلغاء</a><button class="btn lg" id="anSave">حفظ المساعدات</button></div></div>`;
    window.initDates(view);
    const f = $('#anf');
    f.type_id.onchange = () => { const c = f.type_id.selectedOptions[0]?.dataset.cur; if (c) f.currency.value = c; };
    f.aid_date.addEventListener('change', () => { if (f.aid_date.value > today()) f.status.value = 'planned'; else if (f.status.value === 'planned') f.status.value = 'delivered'; });
    f.program_id.onchange = async () => {
      if (f.program_id.value !== '__new') return;
      const name = prompt('اسم البرنامج / الدفعة الجديدة (مثال: الدفعة الثانية — يناير 2027):');
      if (!name) { f.program_id.value = ''; return; }
      const { data, error } = await sb.from('aid_programs').insert({ name: name.trim(), start_date: f.aid_date.value || null }).select().single();
      if (error) { f.program_id.value = ''; return toast(error.code === '23505' ? 'الاسم موجود مسبقاً' : 'تعذّر الإنشاء: ' + error.message, 'err'); }
      f.program_id.insertAdjacentHTML('afterbegin', `<option value="${data.id}">${esc(data.name)}</option>`);
      f.program_id.value = data.id;
    };
    const lastOf = id => delivered(ctx.byB[id] || []).reduce((m, r) => (r.aid_date > m ? r.aid_date : m), '');
    const shown = () => { const q = $('#nq').value.trim(), k = $('#nk').value; return ctx.bens.filter(b => b.active && (!k || b.kind === k) && matches(b, q)).sort((a, b) => a.full_name.localeCompare(b.full_name, 'ar')); };
    const drawSel = () => {
      $('#selN').textContent = sel.size;
      $('#selChips').innerHTML = [...sel].map(id => `<span class="chip">${esc(ctx.benById[id]?.full_name)} <button type="button" class="x" data-unsel="${id}">×</button></span>`).join('') || '<small class="muted">لم يُحدَّد أحد بعد.</small>';
    };
    const draw = () => {
      const l = shown();
      $('#nrows').innerHTML = l.slice(0, 500).map(b => `<tr><td><input type="checkbox" data-pick="${b.id}" ${sel.has(b.id) ? 'checked' : ''}></td><td><b>${esc(b.full_name)}</b></td>
        <td dir="ltr" style="text-align:end">${esc(b.id_number)}</td><td>${KINDS[b.kind]}</td><td>${esc(b.guardian_name)}</td><td>${printDate(lastOf(b.id)) || '—'}</td>
        <td>${b.family_id ? `<button type="button" class="btn link" data-fam="${b.family_id}">+ العائلة كلها</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا توجد نتائج.</td></tr>';
      drawSel();
    };
    draw();
    $('#nq').oninput = draw; $('#nk').onchange = draw;
    $('#selShown').onclick = () => { shown().forEach(b => sel.add(b.id)); draw(); };
    $('#selNone').onclick = () => { sel.clear(); draw(); };
    view.onchange = e => { const c = e.target.closest('[data-pick]'); if (c) { c.checked ? sel.add(c.dataset.pick) : sel.delete(c.dataset.pick); drawSel(); } };
    view.onclick = e => {
      const fm = e.target.closest('[data-fam]'); if (fm) { ctx.bens.filter(b => b.family_id === fm.dataset.fam && b.active).forEach(b => sel.add(b.id)); draw(); return; }
      const u = e.target.closest('[data-unsel]'); if (u) { sel.delete(u.dataset.unsel); draw(); }
    };
    $('#anSave').onclick = async () => {
      const m = $('#anMsg'); m.className = 'msg err';
      const g = n => { const x = f.elements[n].value.trim(); return x === '' || x === '__new' ? null : x; };
      if (!g('type_id')) return (m.textContent = 'اختر نوع المساعدة');
      if (!g('aid_date')) return (m.textContent = 'التاريخ إلزامي');
      if (!sel.size) return (m.textContent = 'اختر مستفيداً واحداً على الأقل');
      if (g('amount') == null && g('quantity') == null && !confirm('لم تُدخل مبلغاً ولا كمية. المتابعة؟')) return;
      // تنبيه التكرار: نفس البرنامج والتاريخ لنفس المستفيد (نفس قاعدة الاستيراد)
      const pid = g('program_id');
      const dup = [...sel].filter(id => (ctx.byB[id] || []).some(r => (r.program_id || null) === pid && r.aid_date === g('aid_date') && r.status !== 'cancelled'));
      if (dup.length && !confirm(`${dup.length} من المحدَّدين لديهم مساعدة في نفس البرنامج بنفس التاريخ مسبقاً:\n${dup.slice(0, 8).map(id => ctx.benById[id].full_name).join('\n')}\n\nالمتابعة وتسجيلها مرة أخرى؟`)) return;
      const base = { type_id: g('type_id'), program_id: g('program_id'), aid_date: g('aid_date'), currency: g('currency'), status: g('status'),
        amount: g('amount') == null ? null : Number(g('amount')), quantity: g('quantity') == null ? null : Number(g('quantity')),
        delivered_by: g('delivered_by'), receipt_ref: g('receipt_ref'), notes: g('notes') };
      const rows = [...sel].map(id => ({ ...base, beneficiary_id: id }));
      $('#anSave').disabled = true; m.className = 'msg'; m.textContent = 'جارِ الحفظ…';
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await sb.from('aid_records').insert(rows.slice(i, i + 200));
        if (error) { $('#anSave').disabled = false; m.className = 'msg err'; m.textContent = `تعذّر الحفظ بعد ${i} سجل: ${error.message}`; return; }
      }
      toast(`تم تسجيل ${rows.length} مساعدة`, 'ok');
      location.hash = rows.length === 1 ? '#/aid-person?id=' + rows[0].beneficiary_id : '#/aid';
    };
  }

  /* ============================== الاستيراد من Excel ============================== */
  const COLS = [
    ['full_name', 'الاسم الكامل', ['الاسم', 'الاسم الكامل', 'اسم المستفيد', 'name', 'full name']],
    ['id_number', 'رقم الهوية', ['رقم الهوية', 'الهوية', 'هوية', 'id', 'id number', 'رقم الهويه']],
    ['kind', 'الفئة', ['الفئة', 'الفئه', 'التصنيف', 'نوع الحالة', 'نوع المستفيد', 'kind', 'category']],
    ['gender', 'الجنس', ['الجنس', 'gender']],
    ['birth_date', 'تاريخ الميلاد', ['تاريخ الميلاد', 'الميلاد', 'birth date', 'dob']],
    ['arrival_date', 'تاريخ الدخول لمصر', ['تاريخ الدخول لمصر', 'تاريخ القدوم', 'القدوم', 'تاريخ القدوم لمصر', 'تاريخ الدخول', 'تاريخ دخول مصر', 'دخول مصر', 'الدخول لمصر', 'تاريخ الوصول', 'تاريخ الوصول لمصر', 'الوصول', 'arrival', 'arrival date']],
    ['phone', 'الهاتف', ['الهاتف', 'رقم الهاتف', 'رقم الجوال', 'رقم التواصل', 'الجوال', 'جوال', 'تواصل', 'واتس', 'موبايل', 'تلفون', 'phone', 'mobile', 'whatsapp']],
    ['address', 'العنوان', ['العنوان', 'السكن', 'مكان السكن', 'مكان الاقامة', 'الاقامة', 'المنطقة', 'المحافظة', 'عنوان السكن', 'address']],
    ['guardian_name', 'المعيل', ['المعيل', 'اسم المعيل', 'يعيش مع', 'اسم الام', 'اسم الأم', 'الام', 'الأم', 'ولي الامر', 'اسم ولي الامر', 'الوصي', 'اسم الوصي', 'guardian']],
    ['guardian_id_number', 'رقم هوية المعيل', ['رقم هوية المعيل', 'هوية المعيل', 'رقم هوية الام', 'هوية الام', 'رقم هوية ولي الامر', 'هوية ولي الامر', 'guardian id']],
    ['diagnosis', 'التشخيص', ['التشخيص', 'نوع المرض', 'المرض', 'diagnosis']],
    ['case_description', 'وصف الحالة', ['وصف الحالة', 'الحالة', 'الحالة الصحية', 'حالة', 'case']],
    ['notes', 'ملاحظات', ['ملاحظات', 'notes']],
    ['a_type', 'نوع المساعدة', ['نوع المساعدة', 'المساعدة', 'النوع', 'نوع الدعم', 'نوع الصرف', 'aid type']],
    ['a_amount', 'المبلغ', ['المبلغ', 'القيمة', 'قيمة', 'مبلغ', 'التكلفة', 'التكلفه', 'التكاليف', 'تكلفة', 'amount', 'cost']],
    ['a_currency', 'العملة', ['العملة', 'currency']],
    ['a_quantity', 'الكمية', ['الكمية', 'quantity']],
    ['a_date', 'تاريخ المساعدة', ['تاريخ المساعدة', 'تاريخ الصرف', 'التاريخ', 'aid date', 'date']],
  ];
  let KIND_IN_CACHE; const KIND_IN = () => (KIND_IN_CACHE ||= Object.fromEntries(Object.entries(KINDS).flatMap(([k, v]) => [[normN(v), k], [k, k]]).concat([[normN('ارمله'), 'widow'], [normN('عائلة'), 'family'], [normN('اسرة'), 'family']])));
  const toIso = v => {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return new Date(v.getTime() - v.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    const s = normN(String(v)).replace(/[.\-\s\\]/g, '/');
    if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(s)) { const [y, m, d] = s.split('/'); return window.dmyToIso(`${d}/${m}/${y}`); }
    // يوم/شهر/سنة أولاً (العُرف المحلي)، فإن كان «الشهر» أكبر من 12 (6/16/2026) فهو شهر/يوم/سنة
    return window.dmyToIso(s) || (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s) ? window.dmyToIso(s.replace(/^(\d{1,2})\/(\d{1,2})\//, '$2/$1/')) : null);
  };

  /* ---------- قراءة الملاحظة: اسم البرنامج + التاريخ + المبلغ والعملة + نوع المساعدة ---------- */
  const CUR_RE = [[/(\$|usd|دولار)/i, 'USD'], [/(₪|nis|ils|شيكل|شيقل)/i, 'ILS'], [/(€|eur|يورو)/i, 'EUR'], [/(jod|دينار)/i, 'JOD'], [/(egp|جنيه|جنية|ج\.م)/i, 'EGP']];
  const CUR_SRC = '(?:\\$|usd|دولار[اتا]*|₪|nis|ils|شيكل|شيقل|€|eur|يورو|jod|دينار|egp|جنيه|جنية|ج\\.م)';
  const curOf = s => (CUR_RE.find(([re]) => re.test(s)) || [])[1] || null;
  const TYPE_HINTS = [[/(طرد|طرود|غذائي|غذائية|سلة|سلال)/, 'طرد غذائي'], [/(كسوة|كسوه|ملابس)/, 'ملابس'], [/(حقيبة|حقائب|مدرسي|قرطاسية)/, 'حقيبة مدرسية'],
    [/(علاج|دواء|ادوية|أدوية)/, 'علاج / دواء'], [/(قسيمة|قسائم|كوبون|فاوتشر)/, 'قسيمة شرائية']];
  function parseNote(text) {
    let s = arDigits(text || '').replace(/[‎‏]/g, '').trim();
    let date = null;
    const dm = s.match(/(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})/);
    if (dm) { date = window.dmyToIso(`${dm[1]}/${dm[2]}/${dm[3]}`); s = s.replace(dm[0], ' '); }
    const iso = !date && s.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (iso) { date = iso[0]; s = s.replace(iso[0], ' '); }
    // «20 نوفمبر 2026» أو «20 - نوفمبر» (بلا سنة = السنة الحالية)
    const MONTHS = { يناير: 1, كانون: 1, فبراير: 2, شباط: 2, مارس: 3, اذار: 3, آذار: 3, ابريل: 4, أبريل: 4, نيسان: 4, مايو: 5, ايار: 5, أيار: 5, يونيو: 6, يونيه: 6, حزيران: 6,
      يوليو: 7, يوليه: 7, تموز: 7, اغسطس: 8, أغسطس: 8, آب: 8, سبتمبر: 9, ايلول: 9, أيلول: 9, اكتوبر: 10, أكتوبر: 10, نوفمبر: 11, ديسمبر: 12 };
    const mm = !date && s.match(new RegExp(`(\\d{1,2})\\s*[-–]?\\s*(${Object.keys(MONTHS).join('|')})(?:\\s*[-–,]?\\s*(\\d{4}))?`));
    if (mm) { date = window.dmyToIso(`${mm[1]}/${MONTHS[mm[2]]}/${mm[3] || new Date().getFullYear()}`); s = s.replace(mm[0], ' '); }
    let amount = null, currency = null;
    const withCur = [...s.matchAll(new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(${CUR_SRC})|(\\$|€|₪)\\s*(\\d+(?:[.,]\\d+)?)`, 'gi'))].pop();
    if (withCur) { amount = Number((withCur[1] ?? withCur[4]).replace(',', '.')); currency = curOf(withCur[2] ?? withCur[3] ?? ''); s = s.replace(withCur[0], ' '); }
    else {
      const lab = s.match(/(?:المبلغ|مبلغ|القيمة|قيمة المساعدة|قيمة)\s*[:：-]?\s*(\d+(?:\.\d+)?)/);
      if (lab) { amount = Number(lab[1]); s = s.replace(lab[0], ' '); }
    }
    s = s.replace(/(?:قيمة المساعدة|المبلغ|مبلغ|القيمة|قيمة|للفرد|لكل فرد|لكل مستفيد|التاريخ|بتاريخ)\s*[:：-]?/g, ' ');
    const name = s.replace(/^\s*كشف\s+(?:توزيع\s+)?(?:اسماء\s+|أسماء\s+)?/, '').replace(/^\s*(?:اسم\s*)?(?:المشروع|مشروع|البرنامج|الدفعة)\s*[:：-]\s*/m, '').replace(/[\n|،,:]+/g, ' ').replace(/\s*[-–—]\s*$/, '').replace(/\s+/g, ' ').trim();
    const typeName = (TYPE_HINTS.find(([re]) => re.test(text || '')) || [])[1] || 'نقدية';
    const kind = /(يتيم|ايتام|أيتام|كسوة الايتام|كسوة الأيتام)/.test(text || '') ? 'orphan' : /(ارمل|أرمل|ارامل|أرامل)/.test(text || '') ? 'widow' : 'individual';
    return { programName: name, date, amount, currency, typeName, kind };
  }

  /* ---------- قراءة ملف Word: الجداول صفاً صفاً + النص الذي قبل أول جدول (عنوان الكشف) ---------- */
  async function readDocx(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('ليس ملف Word صالحاً (docx)');
    let p = dv.getUint32(e + 16, true);
    const n = dv.getUint16(e + 10, true);
    let xml = null;
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.slice(p + 46, p + 46 + nl));
      if (name === 'word/document.xml') {
        const ds = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
        const data = u8.slice(ds, ds + csize);
        const raw = method === 0 ? data : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
        xml = new TextDecoder().decode(raw);
        break;
      }
      p += 46 + nl + xl + cl;
    }
    if (!xml) throw new Error('لم أجد محتوى المستند داخل ملف Word');
    const unesc = t => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
    const textOf = frag => unesc((frag.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || [frag]).map(q => (q.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join('')).join(' ')).replace(/\s+/g, ' ').trim();
    const body = xml.slice(xml.indexOf('<w:body>'));
    const first = body.indexOf('<w:tbl>');
    const title = textOf(first > 0 ? body.slice(0, first) : '');
    const rows = [];
    for (const tbl of body.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) || []) {
      for (const tr of tbl.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []) rows.push((tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []).map(textOf));
    }
    return { rows, title };
  }

  // رقم جوال مصري سقط منه الصفر الأول (1xxxxxxxxx) يُصحَّح إلى 01xxxxxxxxx
  const egPhone = v => { if (!v) return null; const d = digitsOf(v); return /^1[0125]\d{8}$/.test(d) ? '0' + d : String(v).trim(); };

  // صفوف أي ملف (Excel / CSV / Word) + عنوانه إن وُجد
  async function readFileRows(file) {
    const buf = await file.arrayBuffer();
    if (/\.docx$/i.test(file.name)) return readDocx(buf);
    if (/\.doc$/i.test(file.name)) throw new Error('صيغة doc القديمة غير مدعومة: افتح الملف في Word واحفظه باسم docx');
    const wb = window.XLSX.read(buf, { cellDates: true });
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true });
    return { rows, title: '' };
  }

  // صف العناوين: أول صف (من أول 15) فيه عمود اسم المستفيد. ما قبله عنوان الكشف
  function splitHeader(rows) {
    const isName = c => { const h = normN(c).toLowerCase(); return (/(^|\s)(الاسم|اسم)(\s|$)/.test(h) && !/(معيل|الام|الاب|والد|المشروع|البرنامج)/.test(h)) || /^(patient |beneficiary |full )?name$/.test(h); };
    const hi = rows.slice(0, 15).findIndex(r => r.some(isName));
    if (hi < 0) return null;
    const title = rows.slice(0, hi).map(r => r.filter(c => String(c).trim()).join(' ')).join(' ').trim();
    return { headers: rows[hi].map(h => String(h ?? '').trim()), data: rows.slice(hi + 1), headerRow: hi + 1, title };
  }

  async function importView() {
    view.innerHTML = `<div class="page-head"><div><h2>استيراد كشف مساعدات</h2><p>اكتب ملاحظة الكشف (اسم المشروع والتاريخ والمبلغ)، وارفع ملف Excel أو Word. يُقرأ الملف ويظهر تقرير الفحص قبل أي حفظ.</p></div>
      <div class="cta" style="margin:0"><button class="btn ghost" id="tpl">⬇ تنزيل قالب Excel</button></div></div>
      <div class="card"><div class="grid2">
        <label class="span2">ملاحظة الكشف<textarea id="note" rows="2" placeholder="مثال: مساعدة بتر 4/11/2026 — 6500 جنيه للفرد&#10;أو: كسوة الأيتام 20 نوفمبر 2026 2500 جنيه"></textarea>
          <small class="muted">إن تُركت فارغة يُقرأ عنوان الكشف من أعلى الملف.</small></label>
        <div class="span2 cta" style="margin:0"><button class="btn" id="pick">📎 اختيار ملف Excel أو Word…</button><span id="fname" class="muted"></span></div>
      </div><input type="file" id="file" accept=".xlsx,.xls,.csv,.docx" hidden></div>
      <div id="report"></div>
      <div id="step2"></div>
      <div class="card" style="margin-top:18px"><h3>دفعات الاستيراد السابقة</h3><div id="batches"><p class="empty">جارِ التحميل…</p></div></div>`;
    let ctx;
    try { ctx = await loadCore({ records: false }); } catch (e) { view.innerHTML = loadErr(e); return; }
    const showBatches = async () => {
      const { data } = await sb.from('import_batches').select('*').order('created_at', { ascending: false }).limit(50);
      $('#batches').innerHTML = data?.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>التاريخ</th><th>الملف</th><th>البرنامج</th><th>الصفوف</th><th>جديد</th><th>محدَّث</th><th>متجاهَل</th><th>مساعدات</th><th></th></tr></thead><tbody>
        ${data.map(x => `<tr><td>${printDate(x.created_at.slice(0, 10))}</td><td>${esc(x.file_name)}</td><td>${esc(ctx.progName[x.program_id] || '')}</td><td>${x.rows_total}</td><td>${x.rows_new}</td><td>${x.rows_updated}</td><td>${x.rows_skipped}</td><td>${x.aid_created}</td>
          <td class="act"><button class="btn link" data-setprog="${x.id}">${x.program_id ? 'تغيير البرنامج' : 'تعيين برنامج'}</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">لا توجد دفعات بعد.</p>';
    };
    // تعيين / تغيير البرنامج لدفعة استيراد سابقة: يُحدِّث كل مساعداتها
    $('#batches').onclick = async e => {
      const btn = e.target.closest('[data-setprog]'); if (!btn) return;
      const dlg = document.createElement('dialog');
      dlg.className = 'dlg';
      dlg.innerHTML = `<form novalidate><h3>برنامج دفعة الاستيراد</h3>
        <label>اختر البرنامج<select name="p"><option value="">— بدون —</option>${ctx.progs.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
        <label>أو أنشئ برنامجاً جديداً<input name="n" placeholder="مثال: مشروع الأرامل — 20 نوفمبر 2026"></label>
        <p class="msg err" data-m></p><div class="btns"><button type="button" class="btn ghost" data-x>إلغاء</button><button class="btn">حفظ</button></div></form>`;
      document.body.appendChild(dlg);
      dlg.onclose = () => dlg.remove();
      $('[data-x]', dlg).onclick = () => dlg.close();
      $('form', dlg).onsubmit = async ev => {
        ev.preventDefault();
        const f = ev.target, m = $('[data-m]', dlg);
        let pid = f.p.value || null;
        if (f.n.value.trim()) {
          const { data: p, error } = await sb.from('aid_programs').insert({ name: f.n.value.trim() }).select().single();
          if (error) return (m.textContent = error.code === '23505' ? 'الاسم موجود مسبقاً: اختره من القائمة' : error.message);
          ctx.progs.unshift(p); ctx.progName[p.id] = p.name; pid = p.id;
        }
        const id = btn.dataset.setprog;
        const { error: e1, count } = await sb.from('aid_records').update({ program_id: pid }, { count: 'exact' }).eq('import_batch_id', id);
        if (e1) return (m.textContent = 'تعذّر التحديث: ' + e1.message);
        await sb.from('import_batches').update({ program_id: pid }).eq('id', id);
        dlg.close();
        toast(`تم تحديث ${count ?? ''} مساعدة`, 'ok');
        showBatches();
      };
      dlg.showModal();
    };
    showBatches();
    $('#tpl').onclick = () => {
      const ws = window.XLSX.utils.aoa_to_sheet([COLS.map(c => c[1]), ['محمد أحمد علي حسن', '123456782', 'أرملة', 'أنثى', '01/02/1985', '15/03/2024', '0599000000', 'غزة', '', '', '', '', '', 'نقدية', 150, 'USD', '', '07/11/2026']]);
      ws['!cols'] = COLS.map(() => ({ wch: 18 }));
      const wb = window.XLSX.utils.book_new(); window.XLSX.utils.book_append_sheet(wb, ws, 'المستفيدون');
      window.XLSX.writeFile(wb, 'beneficiaries-template.xlsx');
    };
    $('#pick').onclick = () => $('#file').click();
    // صفوف فارغة داخل الكشف وصف المجموع: تُسجَّل في التقرير ولا تُستورد
    let emptyRows = [], totalRows = [], fileTitle = '';
    $('#file').onchange = async e => {
      const file = e.target.files[0]; if (!file) return;
      e.target.value = '';
      $('#fname').textContent = 'جارِ قراءة ' + file.name + '…';
      $('#step2').innerHTML = ''; $('#report').innerHTML = '';
      let read;
      try { read = await readFileRows(file); } catch (err) { $('#fname').textContent = ''; return toast('تعذّر قراءة الملف: ' + err.message, 'err'); }
      $('#fname').textContent = file.name;
      const sp = splitHeader(read.rows);
      if (!sp) return toast('لم أجد صف العناوين (عمود «الاسم») في أول 15 صفاً من الملف', 'err');
      fileTitle = [read.title, sp.title].filter(Boolean).join(' ');
      const blank = r => !r.some(c => String(c ?? '').trim() !== '');
      let last = sp.data.length - 1; while (last >= 0 && blank(sp.data[last])) last--;
      emptyRows = []; totalRows = [];
      const data = [], rowNos = [];
      sp.data.slice(0, last + 1).forEach((r, i) => {
        const no = sp.headerRow + i + 1;
        if (blank(r)) return emptyRows.push(no);
        if (i > 0 && r.length === sp.headers.length && r.every((c, j) => normN(c).toLowerCase() === normN(sp.headers[j]).toLowerCase())) return totalRows.push(no); // صف عناوين مكرَّر (جدول ثانٍ في الملف)
        if (r.some(c => /^(المجموع|الإجمالي|الاجمالي|المجموع الكلي)$/.test(String(c).trim()))) return totalRows.push(no);
        data.push(r); rowNos.push(no);
      });
      if (!data.length) return toast('لا توجد صفوف بيانات تحت صف العناوين', 'err');
      const note = parseNote($('#note').value.trim() || fileTitle);
      mapStep(file.name, sp.headers, data, rowNos, note);
    };

    function mapStep(fileName, headers, data, rowNos, note) {
      const nh = h => normN(h).toLowerCase();
      const used = new Set();
      // عمود اسم المستفيد: الاسم العام أولاً («الاسم»، «الاسم رباعي»، «اسم المستفيد»…)، ثم اسم شخص محدد
      // («اسم اليتيم»، «اسم المريض»، «اسم رب الأسرة»…) فقط إن لم يوجد عمود اسم عام. أسماء الأم/الأب/المعيل لا تُعدّ اسم المستفيد
      const notBen = h => /(معيل|الام|الاب|والد|ولي|المشروع|البرنامج|المسلم|المستلم بالنيابه|الموظف)/.test(h);
      const generic = h => /^(الاسم|اسم)(\s|$)/.test(h) && !/^اسم\s+\S/.test(h.replace(/^اسم\s+(المستفيد|المستفيده|رباعي|رباعيا|كامل|الكامل|الثلاثي|الرباعي)\b/, 'الاسم'));
      const nameCol = (() => {
        const H = headers.map(nh);
        let i = H.findIndex(h => h && !notBen(h) && generic(h));
        if (i < 0) i = H.findIndex(h => h && !notBen(h) && /(^|\s)(الاسم|اسم)(\s|$)/.test(h) && !/(صوره|رابط|توقيع)/.test(h));
        if (i < 0) i = H.findIndex(h => /^(patient |beneficiary |full )?name$/.test(h));
        return i;
      })();
      if (nameCol >= 0) used.add(nameCol);
      const guess = Object.fromEntries(COLS.map(([k, , al]) => {
        if (k === 'full_name') return [k, nameCol];
        let i = headers.findIndex((h, j) => !used.has(j) && al.some(a => nh(a) === nh(h)));
        // مطابقة جزئية: «الاسم رباعي»، «رقم الجوال»، «قيمة المساعدة»…
        if (i < 0) i = headers.findIndex((h, j) => !used.has(j) && nh(h) && !/(صوره|رابط|توقيع)/.test(nh(h)) && al.some(a => nh(a).length > 2 && nh(h).includes(nh(a))) &&
          !(k === 'full_name' && /(معيل|الام|الاب|والد)/.test(nh(h))) && !(k === 'id_number' && /معيل/.test(nh(h))) && !(k === 'a_type' && /(قيمه|مبلغ)/.test(nh(h))) && !(k === 'kind' && /مساعد/.test(nh(h))) && !(k === 'diagnosis' && /(وصف|حاله)/.test(nh(h))));
        if (i >= 0) used.add(i);
        return [k, i];
      }));
      const unmapped = headers.filter((h, j) => String(h).trim() && !used.has(j));
      // البرنامج من الملاحظة: موجود (بنفس الاسم) أو جديد يُنشأ عند الاعتماد
      const pKey = s => normN(s).replace(/\s+/g, '');
      const progMatch = note?.programName ? ctx.progs.find(p => pKey(p.name) === pKey(note.programName)) : null;
      const pendingOpt = note?.programName && !progMatch ? `<option value="__pending" selected>➕ جديد: ${esc(note.programName)}</option>` : '';
      $('#step2').innerHTML = `<div class="card" style="margin-top:18px"><h3>من الملاحظة</h3>
        <p class="note">${note?.programName ? `البرنامج: <b>${esc(note.programName)}</b>${progMatch ? ' (موجود)' : ' (جديد)'}` : '<span class="err">لم أجد اسم البرنامج في الملاحظة</span>'} —
          التاريخ: <b>${note?.date ? printDate(note.date) : '<span class="err">غير موجود</span>'}</b> —
          المبلغ: <b>${note?.amount != null ? money(note.amount, note.currency || '') : 'من عمود الملف'}</b> — النوع: <b>${esc(note?.typeName || '')}</b></p>
        ${unmapped.length ? `<p class="note"><span class="err">أعمدة في الملف لم تُطابَق مع أي حقل:</span> ${unmapped.map(h => '«' + esc(h) + '»').join('، ')} — اربطها يدوياً من «مطابقة الأعمدة» إن كانت تخص العنوان أو المعيل أو تاريخ الدخول.</p>` : ''}<details${note?.programName && note?.date ? '' : ' open'}><summary><b>مطابقة الأعمدة والإعدادات</b> <small class="muted">(${data.length} صف — عدّل ثم اضغط «إعادة الفحص»)</small></summary>
        <h3 style="margin-top:12px">1. مطابقة الأعمدة</h3>
        <div class="grid3">${COLS.map(([k, ar]) => `<label>${ar}${k === 'full_name' ? ' *' : ''}<select data-map="${k}"><option value="-1">— لا يوجد —</option>${headers.map((h, i) => `<option value="${i}" ${guess[k] === i ? 'selected' : ''}>${esc(h || `عمود ${i + 1}`)}</option>`).join('')}</select></label>`).join('')}</div>
        <h3 style="margin-top:16px">2. الإعدادات</h3><div class="grid3">
          <label>الفئة الافتراضية (إن لم يوجد عمود)<select id="defKind">${opt(KINDS, note?.kind || 'individual')}</select></label>
          <label>البرنامج / الدفعة<select id="impProg">${pendingOpt}<option value="">— بدون —</option>${ctx.progs.map(p => `<option value="${p.id}" ${progMatch?.id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="__new">+ برنامج جديد…</option></select></label>
          <label>نوع المساعدة الافتراضي<select id="defType"><option value="">— لا تُسجَّل مساعدات —</option>${ctx.types.map(t => `<option value="${t.id}">${esc(t.name_ar)}</option>`).join('')}</select></label>
          <label>المبلغ الافتراضي<input id="defAmt" type="number" step="any" min="0"></label>
          <label>العملة الافتراضية<select id="defCur">${CURRENCIES.map(c => `<option>${c}</option>`).join('')}</select></label>
          <label>تاريخ المساعدة الافتراضي<input id="defDate" type="date" value="${today()}"></label>
          <label class="chk span3"><input type="checkbox" id="updEx" checked> تحديث بيانات المستفيدين الموجودين مسبقاً (المطابَقين برقم الهوية)</label>
        </div>
        <div class="cta"><button class="btn" id="prev">إعادة الفحص</button></div></details></div><div id="step3"></div>`;
      window.initDates($('#step2'));
      // القيم من الملاحظة
      if (note) {
        const t = ctx.types.find(x => x.name_ar === note.typeName); if (t) $('#defType').value = t.id;
        if (note.amount != null) $('#defAmt').value = note.amount;
        if (note.currency) $('#defCur').value = note.currency;
        if (note.date) $('#defDate').value = note.date;
      }
      $('#impProg').dataset.pendingName = progMatch ? '' : (note?.programName || '');
      $('#impProg').dataset.pendingDate = note?.date || '';
      $('#impProg').onchange = async () => {
        if ($('#impProg').value !== '__new') return;
        const name = prompt('اسم البرنامج / الدفعة الجديدة:');
        if (!name) { $('#impProg').value = ''; return; }
        const { data: p, error } = await sb.from('aid_programs').insert({ name: name.trim() }).select().single();
        if (error) { $('#impProg').value = ''; return toast(error.code === '23505' ? 'الاسم موجود مسبقاً' : error.message, 'err'); }
        ctx.progs.unshift(p); ctx.progName[p.id] = p.name;
        $('#impProg').insertAdjacentHTML('afterbegin', `<option value="${p.id}">${esc(p.name)}</option>`); $('#impProg').value = p.id;
      };
      $('#prev').onclick = () => preview(fileName, data, rowNos);
      preview(fileName, data, rowNos);
    }

    async function preview(fileName, data, rowNos) {
      const map = Object.fromEntries($$('[data-map]').map(s => [s.dataset.map, Number(s.value)]));
      if (map.full_name < 0) return toast('اختر عمود الاسم', 'err');
      const typeByName = Object.fromEntries(ctx.types.map(t => [normN(t.name_ar), t.id]));
      const byId = new Map(ctx.bens.filter(b => b.id_number).map(b => [digitsOf(b.id_number), b]));
      const nameKey = s => normN(s).replace(/\s+/g, '');
      const orphByName = new Map();
      ctx.bens.filter(b => b.kind === 'orphan').forEach(b => { const k = nameKey(b.full_name); orphByName.set(k, [...(orphByName.get(k) || []), b]); });
      const seen = new Map();
      // من استلم مساعدة في البرنامج المختار مسبقاً (لمنع تكرار الكشف نفسه)
      const progSel = $('#impProg').value, gotAid = new Set();
      if (progSel && !progSel.startsWith('__')) {
        for (let from = 0; ; from += 1000) {
          const { data: ar } = await sb.from('aid_records').select('beneficiary_id, aid_date').eq('program_id', progSel).order('id').range(from, from + 999);
          (ar || []).forEach(x => gotAid.add(x.beneficiary_id + '|' + x.aid_date));
          if (!ar || ar.length < 1000) break;
        }
      }
      const amtHead = map.a_amount >= 0 ? ($(`[data-map="a_amount"] option[value="${map.a_amount}"]`)?.textContent || '') : ''; // «التكلفة بالجنيه» ➜ EGP
      const get =(r, k) => (map[k] >= 0 ? r[map[k]] : '');
      const str = v => { const s = String(v ?? '').trim(); return s === '' ? null : s; };
      const def = { kind: $('#defKind').value, type: $('#defType').value || null, amt: $('#defAmt').value, cur: $('#defCur').value, date: $('#defDate').value };
      const items = data.map((r, i) => {
        const errs = [], warns = [];
        const name = str(get(r, 'full_name'));
        let idn = str(get(r, 'id_number')); if (idn) idn = digitsOf(idn) || idn;
        if (!name) errs.push('الاسم فارغ');
        else if (nameParts(name) < 4) warns.push('الاسم ليس رباعياً');
        if (idn) { const c = checkId(idn); if (c) warns.push(c.msg); if (seen.has(idn)) errs.push(`الهوية مكرَّرة في الملف (صف ${rowNos[seen.get(idn)]})`); else seen.set(idn, i); }
        const kindRaw = str(get(r, 'kind'));
        const kind = kindRaw ? KIND_IN()[normN(kindRaw)] || KIND_IN()[kindRaw.toLowerCase()] : def.kind;
        if (kindRaw && !kind) warns.push(`فئة غير معروفة «${kindRaw}» ➜ ${KINDS[def.kind]}`);
        const g = normN(str(get(r, 'gender')) || '');
        const gender = /^(ذكر|male|m)$/i.test(g) ? 'male' : /^(انثي|female|f)$/i.test(g) ? 'female' : null;
        const bdRaw = get(r, 'birth_date'); const birth = toIso(bdRaw); if (bdRaw !== '' && !birth) warns.push('تاريخ ميلاد غير مفهوم');
        const arRaw = get(r, 'arrival_date'); const arrival = toIso(arRaw); if (arRaw !== '' && !arrival) warns.push('تاريخ دخول مصر غير مفهوم');
        const ben = { full_name: name, id_number: idn, kind: kind || def.kind, gender, birth_date: birth, arrival_date: arrival, phone: egPhone(str(get(r, 'phone'))), address: str(get(r, 'address')),
          guardian_name: str(get(r, 'guardian_name')), guardian_id_number: digitsOf(get(r, 'guardian_id_number')) || null,
          diagnosis: str(get(r, 'diagnosis')), case_description: str(get(r, 'case_description')), notes: str(get(r, 'notes')) };
        // ملاحظات مركّبة («… | تاريخ دخول مصر: … | التشخيص: … | الحالة: …») تُفصل إلى حقولها
        if (ben.notes) {
          const part = re => (ben.notes.match(re) || [])[1]?.trim() || null;
          ben.arrival_date ||= toIso(part(/تاريخ دخول مصر:\s*([\d٠-٩/.\-]+)/));
          ben.diagnosis ||= part(/التشخيص:\s*([^|]+)/);
          ben.case_description ||= part(/الحالة:\s*([^|]+)/);
          ben.notes = ben.notes.replace(/\s*\|?\s*(تاريخ دخول مصر|التشخيص|الحالة):\s*[^|]*/g, '').replace(/^[\s|]+|[\s|]+$/g, '') || null;
        }
        let existing = idn ? byId.get(idn) : null;
        if (!idn && name && (kind || def.kind) === 'orphan') { // بلا هوية: مطابقة الأيتام بالاسم (إن كان الاسم فريداً)
          const hit = orphByName.get(nameKey(name));
          if (hit && hit.length === 1) { existing = hit[0]; warns.push('طُوبق بالاسم مع يتيم مسجّل'); }
          else if (hit) warns.push(`الاسم يطابق ${hit.length} أيتام — سيُنشأ سجل جديد`);
        }
        // المساعدة
        const tRaw = str(get(r, 'a_type'));
        const type = tRaw ? typeByName[normN(tRaw)] : def.type;
        if (tRaw && !type) errs.push(`نوع مساعدة غير معروف «${tRaw}»`);
        let aid = null;
        if (type) {
          const adRaw = get(r, 'a_date'); const ad = adRaw !== '' ? toIso(adRaw) : def.date;
          if (!ad) errs.push('تاريخ المساعدة غير مفهوم');
          const amtRaw = str(get(r, 'a_amount')) ?? (def.amt || null);
          const amt = amtRaw == null ? null : Number(arDigits(amtRaw).replace(/[٬,،\s]/g, '').replace(/٫/g, '.').replace(/[^\d.]/g, ''));
          if (amtRaw != null && isNaN(amt)) errs.push('مبلغ غير صحيح');
          const q = str(get(r, 'a_quantity'));
          aid = { type_id: type, amount: amt, quantity: q == null ? null : Number(q), currency: (curOf(str(get(r, 'a_currency')) || '') || curOf(String(amtRaw ?? '')) || curOf(amtHead) || str(get(r, 'a_currency')) || def.cur).toUpperCase(), aid_date: ad, status: ad && ad > today() ? 'planned' : 'delivered' };
        }
        if (aid && existing && gotAid.has(existing.id + '|' + aid.aid_date)) errs.push('استلم مساعدة في هذا البرنامج من قبل');
        return { row: rowNos[i], ben, existing, aid, errs, warns, idBad: idn ? checkId(idn) : null };
      });
      const n = { new: items.filter(x => !x.errs.length && !x.existing).length, ex: items.filter(x => !x.errs.length && x.existing).length, err: items.filter(x => x.errs.length).length, aid: items.filter(x => !x.errs.length && x.aid).length };
      const upd = $('#updEx').checked;
      renderReport(items);
      $('#step3').innerHTML = `<div class="card" style="margin-top:18px"><h3>3. المعاينة</h3>
        <div class="chips-row" style="margin-bottom:10px"><span class="chip">جديد ${n.new}</span><span class="chip">موجود مسبقاً ${n.ex}${upd ? ' (سيُحدَّث)' : ' (لن يُعدَّل)'}</span><span class="chip">${n.err} خطأ (سيُتجاهَل)</span><span class="chip">مساعدات ستُسجَّل ${n.aid}</span></div>
        <div class="table-wrap" style="max-height:480px"><table class="list"><thead><tr><th>صف</th><th>الحالة</th><th>الاسم</th><th>رقم الهوية</th><th>الفئة</th><th>المعيل</th><th>المساعدة</th><th>ملاحظات</th></tr></thead><tbody>
        ${items.map(x => `<tr><td>${x.row}</td><td>${x.errs.length ? '<span class="tag off">خطأ</span>' : x.existing ? `<span class="tag warn">موجود</span>` : '<span class="tag ok">جديد</span>'}</td>
          <td><b>${esc(x.ben.full_name)}</b>${x.existing && normN(x.existing.full_name) !== normN(x.ben.full_name) ? `<br><small class="muted">في النظام: ${esc(x.existing.full_name)}</small>` : ''}</td>
          <td dir="ltr" style="text-align:end">${esc(x.ben.id_number)}</td><td>${KINDS[x.ben.kind]}</td><td>${esc(x.ben.guardian_name)}</td>
          <td>${x.aid ? `${esc(ctx.typeName[x.aid.type_id])} ${x.aid.amount != null ? money(x.aid.amount, x.aid.currency) : ''} — ${printDate(x.aid.aid_date)}` : '—'}</td>
          <td>${[...x.errs.map(t => `<span class="err">${esc(t)}</span>`), ...x.warns.map(t => `<span class="muted">${esc(t)}</span>`)].join('<br>')}</td></tr>`).join('')}
        </tbody></table></div>
        <div class="savebar"><p id="impMsg" class="msg"></p><div class="btns"><button class="btn lg" id="commit" ${n.new + n.ex === 0 ? 'disabled' : ''}>اعتماد الاستيراد</button></div></div></div>`;
      $('#commit').onclick = () => commit(fileName, items.filter(x => !x.errs.length), upd, items.length);
    }

    // تقرير الفحص: قبل أي حفظ
    function renderReport(items) {
      const nk = s => normN(s).replace(/\s+/g, '');
      const byName = {};
      items.forEach(x => { if (x.ben.full_name) (byName[nk(x.ben.full_name)] ||= []).push(x); });
      const sections = [
        ['err', 'هويات خاطئة', items.filter(x => x.idBad).map(x => `صف ${x.row}: ${esc(x.ben.full_name || '—')} — ${esc(x.idBad.msg)}${x.idBad.suggest ? ` <small>(المقترح <b dir="ltr">${x.idBad.suggest}</b>)</small>` : ''}`)],
        ['err', 'هويات مكرَّرة في الملف', items.filter(x => x.errs.some(t => t.startsWith('الهوية مكرَّرة'))).map(x => `صف ${x.row}: ${esc(x.ben.full_name || '—')} — <span dir="ltr">${esc(x.ben.id_number)}</span> ${esc(x.errs.find(t => t.startsWith('الهوية مكرَّرة')).replace('الهوية مكرَّرة في الملف', 'مكرر مع'))}`)],
        ['warn', 'أسماء مكرَّرة في الملف', Object.values(byName).filter(l => l.length > 1).map(l => `${esc(l[0].ben.full_name)} — الصفوف ${l.map(x => x.row).join('، ')}`)],
        ['err', 'استلموا في هذا البرنامج بنفس التاريخ من قبل (لن تُكرَّر مساعدتهم)', items.filter(x => x.errs.includes('استلم مساعدة في هذا البرنامج من قبل')).map(x => `صف ${x.row}: ${esc(x.ben.full_name)}`)],
        ['warn', 'أسماء غير رباعية', items.filter(x => x.warns.includes('الاسم ليس رباعياً')).map(x => `صف ${x.row}: ${esc(x.ben.full_name)}`)],
        ['err', 'صفوف بلا اسم (لن تُستورد)', items.filter(x => !x.ben.full_name).map(x => `صف ${x.row}${x.ben.id_number ? ` — هوية <span dir="ltr">${esc(x.ben.id_number)}</span>` : ''}`)],
        ['warn', 'صفوف فارغة داخل الكشف', emptyRows.length ? [`الصفوف ${emptyRows.join('، ')}`] : []],
        ['warn', 'بلا رقم هوية', items.filter(x => x.ben.full_name && !x.ben.id_number).map(x => `صف ${x.row}: ${esc(x.ben.full_name)}${x.existing ? ' <small>(طُوبق بالاسم)</small>' : ''}`)],
        ['warn', 'بلا رقم جوال', items.filter(x => x.ben.full_name && !x.ben.phone).map(x => `صف ${x.row}: ${esc(x.ben.full_name)}`)],
        ['err', 'أخطاء أخرى', items.filter(x => x.errs.some(t => !t.startsWith('الهوية مكرَّرة') && t !== 'الاسم فارغ' && t !== 'استلم مساعدة في هذا البرنامج من قبل')).map(x => `صف ${x.row}: ${esc(x.ben.full_name || '—')} — ${x.errs.map(esc).join('، ')}`)],
      ];
      const ok = items.filter(x => !x.errs.length).length;
      $('#report').innerHTML = `<div class="card" style="margin-top:18px"><h3>تقرير الفحص <small class="muted">${items.length} صف${totalRows.length ? ` (وتُجوهل صف المجموع ${totalRows.join('، ')})` : ''}</small></h3>
        <div class="chips-row" style="margin-bottom:12px"><span class="chip">صالح للاستيراد ${ok}</span><span class="chip">موجودون مسبقاً ${items.filter(x => !x.errs.length && x.existing).length}</span><span class="chip">جدد ${items.filter(x => !x.errs.length && !x.existing).length}</span><span class="chip">سيُتجاهَل ${items.length - ok}</span></div>
        ${sections.map(([sev, title, list]) => `<details class="rep ${list.length ? sev : 'clean'}"${list.length && sev === 'err' ? ' open' : ''}><summary><span class="tag ${list.length ? (sev === 'err' ? 'off' : 'warn') : 'ok'}">${list.length || '✔'}</span> ${title}</summary>${list.length ? `<ul>${list.map(l => `<li>${l}</li>`).join('')}</ul>` : ''}</details>`).join('')}
        <p class="note">الأخطاء (بالأحمر) تُستبعد عند الاعتماد، والملاحظات (بالأصفر) تُستورد كما هي. صحّح الملف وأعد رفعه إن أردت.</p></div>`;
      $('#report').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function commit(fileName, items, upd, total) {
      const pending = $('#impProg').value === '__pending' ? $('#impProg').dataset.pendingName : '';
      if (pending && !confirm(`اعتماد استيراد ${items.length} صف ضمن برنامج جديد «${pending}»؟`)) return;
      // برنامج جديد من الملاحظة: يُنشأ بعد التأكيد (أو يُستخدم إن وُجد بنفس الاسم)
      if (pending) {
        const name = pending;
        let { data: p, error } = await sb.from('aid_programs').insert({ name, start_date: $('#impProg').dataset.pendingDate || null, end_date: $('#impProg').dataset.pendingDate || null }).select().single();
        if (error?.code === '23505') ({ data: p, error } = await sb.from('aid_programs').select().eq('name', name).single());
        if (error) return toast('تعذّر إنشاء البرنامج: ' + error.message, 'err');
        ctx.progs.unshift(p); ctx.progName[p.id] = p.name;
        $('#impProg').insertAdjacentHTML('afterbegin', `<option value="${p.id}">${esc(p.name)}</option>`); $('#impProg').value = p.id;
      }
      const prog = $('#impProg').value && $('#impProg').value !== '__new' ? $('#impProg').value : null;
      if (!prog && items.some(x => x.aid) && !confirm('⚠ لم تختر برنامجاً / دفعة، فستُسجَّل المساعدات بدون برنامج.\nللاختيار اضغط «إلغاء» واختر من خانة «البرنامج / الدفعة».\n\nالمتابعة بدون برنامج؟')) return;
      if (!pending && !confirm(`اعتماد استيراد ${items.length} صف${prog ? ` ضمن «${ctx.progName[prog]}»` : ''}؟`)) return;
      const btn = $('#commit'), m = $('#impMsg'); btn.disabled = true; m.className = 'msg'; m.textContent = 'جارِ الاستيراد…';
      const batchId = crypto.randomUUID();
      const counts = { rows_new: 0, rows_updated: 0, aid_created: 0 };
      try {
        const { error: be } = await sb.from('import_batches').insert({ id: batchId, file_name: fileName, program_id: prog, rows_total: total, rows_skipped: total - items.length });
        if (be) throw be;
        const news = items.filter(x => !x.existing).map(x => { x.id = crypto.randomUUID(); return { ...x.ben, id: x.id, import_batch_id: batchId }; });
        for (let i = 0; i < news.length; i += 200) {
          const { error } = await sb.from('beneficiaries').insert(news.slice(i, i + 200)); if (error) throw error;
          counts.rows_new += Math.min(200, news.length - i); m.textContent = `أُضيف ${counts.rows_new} مستفيد…`;
        }
        for (const x of items.filter(y => y.existing)) {
          x.id = x.existing.id;
          if (!upd || x.existing.kind === 'orphan') continue; // بيانات الأيتام تُعدَّل من ملف اليتيم
          const patch = Object.fromEntries(Object.entries(x.ben).filter(([, v]) => v != null));
          const { error } = await sb.from('beneficiaries').update(patch).eq('id', x.id); if (error) throw error;
          counts.rows_updated++;
        }
        const aids = items.filter(x => x.aid).map(x => ({ ...x.aid, beneficiary_id: x.id, program_id: prog, import_batch_id: batchId }));
        for (let i = 0; i < aids.length; i += 200) {
          const { error } = await sb.from('aid_records').insert(aids.slice(i, i + 200)); if (error) throw error;
          counts.aid_created += Math.min(200, aids.length - i);
        }
      } catch (err) {
        m.className = 'msg err';
        m.textContent = `توقف الاستيراد: ${err.code === '23505' ? 'رقم هوية مكرَّر مع مستفيد موجود' : err.message}. ما تم حفظه: ${counts.rows_new} جديد، ${counts.aid_created} مساعدة.`;
      }
      await sb.from('import_batches').update(counts).eq('id', batchId);
      if (m.className !== 'msg err') { m.className = 'msg ok'; m.textContent = `تم: ${counts.rows_new} مستفيد جديد، ${counts.rows_updated} محدَّث، ${counts.aid_created} مساعدة.`; toast('اكتمل الاستيراد', 'ok'); }
      ctx = await loadCore({ records: false });
      showBatches();
    }
  }

  /* ============================== الإعدادات: الأنواع والبرامج ============================== */
  async function settingsView() {
    view.innerHTML = '<p class="empty">جارِ التحميل…</p>';
    let ctx;
    try { ctx = await loadCore(); } catch (e) { view.innerHTML = loadErr(e); return; }
    const used = (k, id) => ctx.recs.filter(r => r[k] === id).length;
    view.innerHTML = `<div class="page-head"><div><h2>إعدادات المساعدات</h2><p>البرامج / الدفعات / الجهات المانحة، وأنواع المساعدات.</p></div></div>
      <div class="card"><h3>البرامج / الدفعات</h3>
        <form id="pf" class="inline-form"><input name="name" placeholder="اسم البرنامج" required><input name="donor" placeholder="الجهة المانحة"><button class="btn">إضافة</button></form>
        <div class="table-wrap"><table class="list"><thead><tr><th>البرنامج</th><th>المانح</th><th>الفترة</th><th>المساعدات</th><th>المُسلَّم</th><th></th></tr></thead><tbody>
        ${ctx.progs.map(p => { const l = ctx.recs.filter(r => r.program_id === p.id); return `<tr><td><b>${esc(p.name)}</b>${p.active ? '' : ' <span class="tag off">موقوف</span>'}${p.notes ? `<br><small class="muted">${esc(p.notes)}</small>` : ''}</td><td>${esc(p.donor)}</td>
          <td>${[printDate(p.start_date), printDate(p.end_date)].filter(Boolean).join(' – ')}</td><td>${l.length}</td><td>${sumLines(sumBy(delivered(l)))}</td>
          <td class="act"><a class="btn link" href="#/aid?p=${p.id}">عرض</a><button class="btn link" data-rn-p="${p.id}">✏️ تعديل</button>${l.length ? `<button class="btn link" data-bulk-p="${p.id}">💱 المبلغ والعملة</button>` : ''}<button class="btn link ${p.active ? 'red' : ''}" data-tg-p="${p.id}">${p.active ? 'إيقاف' : 'تفعيل'}</button></td></tr>`; }).join('') || '<tr><td colspan="6" class="empty">لا توجد برامج.</td></tr>'}</tbody></table></div></div>
      <div class="card narrow" style="margin-top:18px"><h3>أنواع المساعدات</h3>
        <form id="tf" class="inline-form"><input name="name_ar" placeholder="اسم النوع" required><select name="unit"><option value="cash">نقدي</option><option value="item">عيني</option></select><button class="btn">إضافة</button></form>
        <div class="table-wrap"><table class="list"><thead><tr><th>النوع</th><th>الوحدة</th><th>الاستخدام</th><th></th></tr></thead><tbody>
        ${ctx.types.map(t => `<tr><td><b>${esc(t.name_ar)}</b>${t.active ? '' : ' <span class="tag off">موقوف</span>'}</td><td>${t.unit === 'cash' ? 'نقدي' : 'عيني'}</td><td>${used('type_id', t.id)}</td>
          <td class="act"><button class="btn link" data-rn-t="${t.id}">✏️ تسمية</button><button class="btn link ${t.active ? 'red' : ''}" data-tg-t="${t.id}">${t.active ? 'إيقاف' : 'تفعيل'}</button></td></tr>`).join('')}</tbody></table></div></div>`;
    const done = error => { if (error) return toast(error.code === '23505' ? 'الاسم موجود مسبقاً' : error.message, 'err'); toast('تم الحفظ', 'ok'); settingsView(); };
    $('#tf').onsubmit = async e => { e.preventDefault(); const f = e.target; const { error } = await sb.from('aid_types').insert({ name_ar: f.name_ar.value.trim(), unit: f.unit.value, default_currency: f.unit.value === 'cash' ? 'USD' : null }); done(error); };
    $('#pf').onsubmit = async e => { e.preventDefault(); const f = e.target; const { error } = await sb.from('aid_programs').insert({ name: f.name.value.trim(), donor: f.donor.value.trim() || null }); done(error); };
    view.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if (d.rnT) { const t = ctx.types.find(x => x.id === d.rnT); const n = prompt('الاسم الجديد:', t.name_ar); if (n) done((await sb.from('aid_types').update({ name_ar: n.trim() }).eq('id', t.id)).error); }
      if (d.tgT) { const t = ctx.types.find(x => x.id === d.tgT); done((await sb.from('aid_types').update({ active: !t.active }).eq('id', t.id)).error); }
      if (d.rnP) programDialog(ctx.progs.find(x => x.id === d.rnP), () => settingsView());
      if (d.tgP) { const p = ctx.progs.find(x => x.id === d.tgP); done((await sb.from('aid_programs').update({ active: !p.active }).eq('id', p.id)).error); }
      if (d.bulkP) bulkAmountDialog(ctx.progs.find(x => x.id === d.bulkP), ctx.recs.filter(r => r.program_id === d.bulkP), () => settingsView());
    };
  }

  /* ============================== نافذة: تعديل برنامج (الاسم، المانح، الفترة، ملاحظات) ============================== */
  function programDialog(p, onDone) {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg wide';
    dlg.innerHTML = `<form novalidate><h3>تعديل البرنامج</h3><div class="grid2">
      <label class="span2">اسم البرنامج *<input name="name" required value="${esc(p.name)}"></label>
      <label class="span2">الجهة المانحة<input name="donor" value="${esc(p.donor)}"></label>
      <label>تاريخ البدء<input name="start_date" type="date" value="${esc(p.start_date)}"></label>
      <label>تاريخ الانتهاء<input name="end_date" type="date" value="${esc(p.end_date)}"></label>
      <label class="span2">ملاحظات<textarea name="notes" rows="2">${esc(p.notes)}</textarea></label></div>
      <p class="note">تغيير الاسم لا يمسّ المساعدات المرتبطة بالبرنامج؛ تبقى مرتبطة به وتظهر بالاسم الجديد.</p>
      <p class="msg err" data-m></p><div class="btns"><button type="button" class="btn ghost" data-x>إلغاء</button><button class="btn">حفظ</button></div></form>`;
    document.body.appendChild(dlg);
    window.initDates(dlg);
    const f = $('form', dlg), m = $('[data-m]', dlg);
    dlg.onclose = () => dlg.remove();
    $('[data-x]', dlg).onclick = () => dlg.close();
    f.onsubmit = async e => {
      e.preventDefault();
      const name = f.name.value.trim();
      if (!name) return (m.textContent = 'الاسم إلزامي');
      const { error } = await sb.from('aid_programs').update({ name, donor: f.donor.value.trim() || null, start_date: f.start_date.value || null, end_date: f.end_date.value || null, notes: f.notes.value.trim() || null }).eq('id', p.id);
      if (error) return (m.textContent = error.code === '23505' ? 'يوجد برنامج آخر بهذا الاسم' : 'تعذّر الحفظ: ' + error.message);
      dlg.close(); toast('تم حفظ البرنامج', 'ok'); onDone?.();
    };
    dlg.showModal();
  }

  /* ============================== تعديل جماعي للمبلغ والعملة داخل برنامج ============================== */
  // يعدّل فقط مساعدات هذا البرنامج التي لها المبلغ والعملة المختاران؛ أي برنامج آخر لا يتأثر
  function bulkAmountDialog(prog, recs, onDone) {
    const groups = {};
    recs.forEach(r => { const k = `${r.amount ?? ''}|${r.currency ?? ''}`; (groups[k] ||= { amount: r.amount, currency: r.currency, ids: [] }).ids.push(r.id); });
    const list = Object.entries(groups).sort((a, b) => b[1].ids.length - a[1].ids.length);
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg';
    dlg.innerHTML = `<form novalidate><h3>تعديل المبلغ والعملة — ${esc(prog.name)}</h3>
      <label>المساعدات المراد تعديلها<select name="g">${list.map(([k, g]) => `<option value="${esc(k)}">${g.amount != null ? money(g.amount, g.currency) : 'بدون مبلغ'} — ${g.ids.length} مساعدة</option>`).join('')}</select></label>
      <label>المبلغ الجديد (لكل مساعدة)<input name="amount" type="number" step="any" min="0" inputmode="decimal" required></label>
      <label>العملة الجديدة<select name="currency">${CURRENCIES.map(c => `<option>${c}</option>`).join('')}</select></label>
      <p class="note">التعديل يشمل مساعدات هذا البرنامج فقط، والقيم القديمة تبقى محفوظة في سجل التعديلات.</p>
      <p class="msg err" data-m></p><div class="btns"><button type="button" class="btn ghost" data-x>إلغاء</button><button class="btn">تطبيق</button></div></form>`;
    document.body.appendChild(dlg);
    const f = $('form', dlg), m = $('[data-m]', dlg);
    const sync = () => { const g = groups[f.g.value]; f.amount.value = g.amount ?? ''; f.currency.value = g.currency || 'USD'; };
    f.g.onchange = sync; sync();
    dlg.onclose = () => dlg.remove();
    $('[data-x]', dlg).onclick = () => dlg.close();
    f.onsubmit = async e => {
      e.preventDefault();
      const g = groups[f.g.value];
      if (f.amount.value === '') return (m.textContent = 'أدخل المبلغ الجديد');
      const amount = Number(f.amount.value), currency = f.currency.value;
      if (amount === Number(g.amount) && currency === g.currency) return (m.textContent = 'لا يوجد تغيير');
      if (!confirm(`تغيير ${g.ids.length} مساعدة في «${prog.name}» من ${g.amount != null ? money(g.amount, g.currency) : 'بدون مبلغ'} إلى ${money(amount, currency)}؟`)) return;
      $('button.btn:not(.ghost)', f).disabled = true;
      for (let i = 0; i < g.ids.length; i += 200) {
        const { error } = await sb.from('aid_records').update({ amount, currency }).in('id', g.ids.slice(i, i + 200)).eq('program_id', prog.id);
        if (error) { m.textContent = `تعذّر التعديل بعد ${i} مساعدة: ${error.message}`; return; }
      }
      dlg.close();
      toast(`تم تعديل ${g.ids.length} مساعدة`, 'ok');
      onDone?.();
    };
    dlg.showModal();
  }

  /* ============================== قسم الرئيسية ============================== */
  async function homeSection(el) {
    let ctx;
    try { ctx = await loadCore(); } catch { el.innerHTML = ''; return; }
    const t = today(), mStart = t.slice(0, 8) + '01';
    const del = delivered(ctx.recs);
    const month = del.filter(r => r.aid_date >= mStart && r.aid_date <= t);
    const planned = ctx.recs.filter(r => r.status === 'planned').sort((a, b) => (a.aid_date > b.aid_date ? 1 : -1));
    const lastBy = {}; del.forEach(r => { if (!lastBy[r.beneficiary_id] || r.aid_date > lastBy[r.beneficiary_id]) lastBy[r.beneficiary_id] = r.aid_date; });
    const N = 90;
    const stale = ctx.bens.filter(b => b.active && (!lastBy[b.id] || daysSince(lastBy[b.id]) > N)).sort((a, b) => (lastBy[a.id] || '').localeCompare(lastBy[b.id] || ''));
    const byType = {}; del.forEach(r => { const n = ctx.typeName[r.type_id]; (byType[n] ||= []).push(r); });
    const byKind = {}; ctx.bens.forEach(b => (byKind[b.kind] = (byKind[b.kind] || 0) + 1));
    el.innerHTML = `<h2 class="sec-title">المساعدات</h2>
      <div class="stats">
        <div class="stat hero"><div class="lbl">إجمالي المُسلَّم</div><div class="num txt">${sumLines(sumBy(del))}</div><div class="hint">${del.length} مساعدة لـ ${new Set(del.map(r => r.beneficiary_id)).size} مستفيد</div></div>
        <div class="stat"><div class="lbl">هذا الشهر</div><div class="num txt">${sumLines(sumBy(month))}</div><div class="hint">${month.length} مساعدة</div></div>
        <div class="stat"><div class="lbl">المستفيدون</div><div class="num">${ctx.bens.length}</div><div class="hint">${Object.entries(byKind).map(([k, c]) => `${KINDS[k]} ${c}`).join(' • ')}</div></div>
      </div>
      <div class="cta"><a class="btn lg" href="#/aid-new">+ صرف مساعدة</a><a class="btn ghost lg" href="#/aid">سجل المساعدات</a><a class="btn ghost lg" href="#/beneficiaries">المستفيدون</a></div>
      <div class="cols two">
        <div class="card"><h3>مساعدات مخطَّطة قادمة (${planned.length})</h3>${planned.length ? `<ul class="by-user">${planned.slice(0, 8).map(r => `<li><span>${printDate(r.aid_date)} — <a href="#/aid-person?id=${r.beneficiary_id}">${esc(ctx.benById[r.beneficiary_id]?.full_name)}</a> <small>${esc(ctx.typeName[r.type_id])}</small></span><b>${r.amount != null ? money(r.amount, r.currency) : ''}</b></li>`).join('')}</ul>` : '<p class="empty">لا توجد مساعدات مخطَّطة.</p>'}</div>
        <div class="card"><h3>حسب النوع</h3>${Object.keys(byType).length ? `<ul class="by-user">${Object.entries(byType).map(([n, l]) => `<li><span>${esc(n)} (${l.length})</span><b>${sumText(sumBy(l))}</b></li>`).join('')}</ul>` : '<p class="empty">—</p>'}</div>
      </div>
      <div class="card" style="margin-top:18px"><h3>لم يستلموا مساعدة منذ أكثر من ${N} يوماً (${stale.length})</h3>${stale.length ? `<ul class="by-user">${stale.slice(0, 10).map(b => `<li><span><a href="#/aid-person?id=${b.id}">${esc(b.full_name)}</a> <small>${KINDS[b.kind]}</small></span><b>${lastBy[b.id] ? printDate(lastBy[b.id]) : 'لم يستلم أبداً'}</b></li>`).join('')}</ul>${stale.length > 10 ? '<a class="btn link" href="#/beneficiaries">عرض الكل…</a>' : ''}` : '<p class="empty">الجميع استلم مساعدة مؤخراً.</p>'}</div>`;
  }

  // الرئيسية في مشروع المساعدات (aid.html)
  // بحاجة للمراجعة: ملاحظات عن أخطاء محتملة في البيانات، مع الاقتراح وحالة كل ملاحظة
  const SEV = { critical: ['حرج', 'off'], high: ['مهم', 'warn'], medium: ['متوسط', ''], info: ['للعلم', ''] };
  const RSTAT = { open: 'مفتوحة', resolved: 'تم الحل', dismissed: 'مُتجاهلة' };
  async function reviewView() {
    view.innerHTML = '<p class="empty">جارِ التحميل…</p>';
    let items;
    let bens = [];
    const load = async () => { [items, bens] = await Promise.all([fetchAll('review_items', '*'), fetchAll('beneficiaries', 'id,full_name,kind,id_number,guardian_name,guardian_id_number,phone')]); };
    try { await load(); } catch (e) { view.innerHTML = `<div class="card"><p class="err">تعذّر تحميل الملاحظات: ${esc(e.message || e)}</p><p class="muted">إن لم يُنشأ الجدول بعد فشغّل <code>supabase/migration_v10.sql</code> في Supabase.</p></div>`; return; }
    const cats = [...new Set(items.map(i => i.category).filter(Boolean))].sort();
    const cnt = s => items.filter(i => i.status === 'open' && i.severity === s).length;
    view.innerHTML = `<div class="page-head"><div><h2>بحاجة للمراجعة</h2><p>أخطاء محتملة في البيانات وُجدت عند مطابقة الكشوف بما سُجّل على الموقع، مع الاقتراح لكل منها.</p></div>
      <div class="cta" style="margin:0"><button class="btn ghost" id="rPdf">تصدير PDF</button></div></div>
      <div class="card"><p>${Object.keys(SEV).map(s => `<span class="tag ${SEV[s][1]}">${SEV[s][0]}: ${cnt(s)}</span>`).join(' ')} <span class="muted">— الملاحظات المفتوحة</span></p>
        <div class="toolbar wrap"><input id="rq" type="search" placeholder="بحث بالاسم أو الهوية أو الملف…">
          <select id="rs"><option value="open">المفتوحة</option><option value="">الكل</option>${opt({ resolved: 'تم الحل', dismissed: 'مُتجاهلة' })}</select>
          <select id="rv"><option value="">كل الدرجات</option>${opt(Object.fromEntries(Object.entries(SEV).map(([k, v]) => [k, v[0]])))}</select>
          <select id="rc"><option value="">كل الأنواع</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></div></div>
      <div id="rlist" style="margin-top:18px"></div>`;
    const order = Object.keys(SEV);
    // الأشخاص المعنيون بالبند: برقم الهوية (أو هوية المعيل) وبالأسماء المذكورة بين «»
    const nk = x => normN(x || '').replace(/\s+/g, '');
    const people = i => {
      const ids = new Set([i.id_number, ...[i.title, i.details].join(' ').match(/\b\d{9}\b/g) || []].filter(x => x && !/^0+$/.test(x)));
      const names = new Set([i.beneficiary_name, ...[...[i.title, i.details].join(' ').matchAll(/«([^»]+)»/g)].map(m => m[1])].filter(Boolean).map(nk));
      return bens.filter(b => ids.has(b.id_number) || ids.has(b.guardian_id_number) || names.has(nk(b.full_name))).slice(0, 12);
    };
    // واتساب: أرقام مصر 01xxxxxxxxx أو 1xxxxxxxxx ➜ 20…؛ الأرقام الدولية كما هي
    const wa = ph => { let d = String(ph || '').replace(/\D/g, ''); if (!d) return ''; if (/^00/.test(d)) d = d.slice(2); else if (/^01\d{9}$/.test(d)) d = '2' + d; else if (/^1\d{9}$/.test(d)) d = '20' + d; else if (/^05\d{8}$/.test(d)) d = '970' + d.slice(1); return d.length >= 10 ? d : ''; };
    const contact = b => { const w = wa(b.phone); return `<div class="card" style="padding:10px 12px;margin:6px 0;background:var(--soft)">
        <b><a href="#/aid-person?id=${b.id}">${esc(b.full_name)}</a></b> <small class="muted">${KINDS[b.kind] || ''}${b.id_number ? ` · هوية <span dir="ltr">${esc(b.id_number)}</span>` : ''}${b.guardian_name ? ` · المعيل: ${esc(b.guardian_name)}` : ''}</small><br>
        ${b.phone ? `<span dir="ltr">${esc(b.phone)}</span> <a class="btn link" href="tel:+${w || String(b.phone).replace(/\D/g, '')}">📞 اتصال</a>${w ? ` <a class="btn link" href="https://wa.me/${w}" target="_blank" rel="noopener">واتساب</a>` : ''}` : '<small class="muted">لا يوجد رقم جوال</small>'}</div>`; };
    const shown = () => {
      const q = words($('#rq').value), st = $('#rs').value, sv = $('#rv').value, ct = $('#rc').value;
      return items.filter(i => (!st || i.status === st) && (!sv || i.severity === sv) && (!ct || i.category === ct) &&
        q.every(w => normN([i.title, i.details, i.beneficiary_name, i.id_number, i.source_file, i.program].join(' ')).toLowerCase().includes(w)))
        .sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
    };
    // تقرير للطباعة / الحفظ PDF: الحالات المعروضة مع السبب ومكان الظهور والهويات ووسائل الاتصال
    const exportPdf = () => {
      const l = shown(); if (!l.length) return toast('لا توجد حالات بهذه المرشحات', 'err');
      const filt = [$('#rs').selectedOptions[0].text, $('#rv').selectedOptions[0].text, $('#rc').selectedOptions[0].text, $('#rq').value.trim()].filter(Boolean).join(' · ');
      const phonesIn = t => [...new Set((String(t || '').match(/\+?\d[\d ]{8,14}\d/g) || []).filter(x => x.replace(/\D/g, '').length >= 10 && !/^\d{9}$/.test(x)))];
      const row = (k, v) => v ? `<tr><th>${k}</th><td>${v}</td></tr>` : '';
      const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>بحاجة للمراجعة — ${today()}</title><style>
        body{font-family:Tahoma,Arial,sans-serif;font-size:12.5px;color:#111;margin:18px}
        h1{font-size:18px;margin:0 0 4px} .sub{color:#555;margin:0 0 14px}
        .case{border:1px solid #bbb;border-radius:6px;padding:10px 12px;margin:0 0 12px;page-break-inside:avoid}
        .case h2{font-size:14px;margin:0 0 6px} .tag{display:inline-block;border:1px solid #888;border-radius:10px;padding:0 8px;font-size:11px;margin-inline-end:4px}
        .crit{border-color:#b42318;color:#b42318} .high{border-color:#93370d;color:#93370d}
        table{border-collapse:collapse;width:100%;margin-top:6px} th,td{border:1px solid #ddd;padding:4px 6px;text-align:right;vertical-align:top} th{background:#f3f4f6;width:110px;white-space:nowrap}
        .ppl td,.ppl th{width:auto} [dir=ltr]{unicode-bidi:isolate} @media print{body{margin:0}}
      </style></head><body>
        <h1>بحاجة للمراجعة — ${l.length} حالة</h1><p class="sub">${esc(filt)} · أُعدّ في ${printDate(today())} · سرّي: بيانات شخصية</p>
        ${l.map((i, n) => { const pp = people(i), ph = phonesIn(i.details); return `<div class="case">
          <h2>${n + 1}. ${esc(i.title)}</h2>
          <span class="tag ${i.severity === 'critical' ? 'crit' : i.severity === 'high' ? 'high' : ''}">${SEV[i.severity][0]}</span>${i.category ? `<span class="tag">${esc(i.category)}</span>` : ''}${i.status !== 'open' ? `<span class="tag">${RSTAT[i.status]}</span>` : ''}
          <table>
            ${row('سبب الظهور', esc(i.details))}
            ${row('مكان الظهور', [i.source_file && `الملف: ${esc(i.source_file)}`, i.program && `البرنامج: ${esc(i.program)}`, i.aid_date && `التاريخ: ${printDate(i.aid_date)}`].filter(Boolean).join(' · '))}
            ${row('رقم الهوية', i.id_number ? `<span dir="ltr">${esc(i.id_number)}</span>` : '')}
            ${row('أرقام في الكشوف', ph.map(x => `<span dir="ltr">${esc(x)}</span>`).join(' ، '))}
            ${row('المقترح', esc(i.suggestion))}
            ${row('ما تم', esc(i.resolution))}
          </table>
          ${pp.length ? `<table class="ppl"><tr><th>المعني (على الموقع)</th><th>الفئة</th><th>الهوية</th><th>المعيل</th><th>الجوال</th><th>واتساب</th></tr>
            ${pp.map(b => `<tr><td>${esc(b.full_name)}</td><td>${KINDS[b.kind] || ''}</td><td dir="ltr">${esc(b.id_number || '')}</td><td>${esc(b.guardian_name || '')}${b.guardian_id_number ? ` <span dir="ltr">(${esc(b.guardian_id_number)})</span>` : ''}</td>
              <td dir="ltr">${esc(b.phone || '—')}</td><td dir="ltr">${wa(b.phone) ? '+' + wa(b.phone) : ''}</td></tr>`).join('')}</table>` : ''}
          <p>ملاحظات الاتصال: ..............................................................................................</p></div>`; }).join('')}
        <script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`;
      const w = window.open('', '_blank'); if (!w) return toast('اسمح بالنوافذ المنبثقة لهذا الموقع', 'err');
      w.document.write(html); w.document.close();
    };
    const draw = () => {
      const l = shown();
      $('#rlist').innerHTML = l.length ? l.map(i => `<div class="card" style="margin-bottom:12px">
        <p><span class="tag ${SEV[i.severity][1]}">${SEV[i.severity][0]}</span> ${i.category ? `<span class="tag">${esc(i.category)}</span>` : ''} ${i.status !== 'open' ? `<span class="tag ok">${RSTAT[i.status]}</span>` : ''}</p>
        <h3 style="margin:6px 0">${esc(i.title)}</h3>
        ${i.details ? `<p><b>الخطأ:</b> ${esc(i.details)}</p>` : ''}
        ${i.suggestion ? `<p><b>المقترح:</b> ${esc(i.suggestion)}</p>` : ''}
        <p class="muted"><small>${[i.source_file && `الملف: ${esc(i.source_file)}`, i.program && `البرنامج: ${esc(i.program)}`, i.aid_date && `التاريخ: ${printDate(i.aid_date)}`, i.id_number && `الهوية: <span dir="ltr">${esc(i.id_number)}</span>`].filter(Boolean).join(' · ')}</small></p>
        ${(pp => pp.length ? `<details><summary><b>المعنيون والتواصل (${pp.length})</b></summary>${pp.map(contact).join('')}</details>` : '')(people(i))}
        ${i.resolution ? `<p><b>ما تم:</b> ${esc(i.resolution)} <small class="muted">${i.resolved_at ? printDate(i.resolved_at.slice(0, 10)) : ''}</small></p>` : ''}
        <div class="btns">${i.beneficiary_name || i.id_number ? `<a class="btn link" href="#/aid?q=${encodeURIComponent(i.id_number && !/^0+$/.test(i.id_number) ? i.id_number : i.beneficiary_name)}">عرض في سجل المساعدات</a>` : ''}
          ${isAdmin() ? (i.status === 'open' ? `<button class="btn link" data-res="${i.id}">✔ تم الحل</button><button class="btn link" data-dis="${i.id}">تجاهل</button>` : `<button class="btn link" data-reo="${i.id}">إعادة فتح</button>`) : ''}</div></div>`).join('')
        : '<div class="card"><p class="empty">لا توجد ملاحظات بهذه المرشحات.</p></div>';
    };
    draw();
    ['rq', 'rs', 'rv', 'rc'].forEach(id => { $('#' + id).oninput = draw; $('#' + id).onchange = draw; });
    $('#rPdf').onclick = exportPdf;
    view.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset, id = d.res || d.dis || d.reo; if (!id) return;
      let patch;
      if (d.reo) patch = { status: 'open', resolution: null, resolved_by: null, resolved_at: null };
      else {
        const note = prompt(d.res ? 'ما الذي تم لحل هذه الملاحظة؟' : 'سبب التجاهل:'); if (note === null) return;
        patch = { status: d.res ? 'resolved' : 'dismissed', resolution: note.trim() || null, resolved_by: getMe().id, resolved_at: new Date().toISOString() };
      }
      const { error } = await sb.from('review_items').update(patch).eq('id', id);
      if (error) return toast(error.message, 'err');
      Object.assign(items.find(i => i.id === id), patch); toast('تم الحفظ', 'ok'); draw();
    };
  }

  async function homeView() {
    const me = getMe();
    view.innerHTML = `<div class="page-head"><div><h2>مرحباً، ${esc(me.full_name || '')}</h2><p>${new Date().toLocaleDateString('ar-EG', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p></div></div>
      <div id="aidHome"><p class="empty">جارِ التحميل…</p></div>`;
    view.onclick = null;
    await homeSection($('#aidHome'));
  }

  return {
    homeView,
    routes: { beneficiaries: beneficiariesView, aid: aidView, 'aid-person': personView, 'aid-new': aidNewView, 'aid-import': importView, 'aid-settings': settingsView, 'aid-review': reviewView },
    adminRoutes: ['aid-import', 'aid-settings'],
    homeSection,
  };
};
