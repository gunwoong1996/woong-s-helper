/* 크롤러 도우미 📌 코드만 따로 (core.js에서 자동으로 잘라 만든 파일 · 직접 고치지 말 것) · rules-version: 152 */
const FILLER_SRC = String(async function () {
  const $ = window.jQuery;
  // 크롤러 설정 페이지면 채우기·점검, 그 밖의 미디어패스 관리자 화면(크롤링 미디어 목록 등)이면 여러 크롤러 일괄 점검
  const onEdit = !!(/\/admin\/crawler\/edit\//.test(location.pathname) && $ && document.querySelector('#spider-edit'));
  if (!onEdit && !/(^|\.)mediapass\.kr$/.test(location.hostname)) { alert('미디어패스 관리자 페이지(크롤러 설정·크롤링 미디어 목록)에서 눌러 주세요.'); return; }
  const VER = '__VER__', HELPER = 'http://127.0.0.1:51888/';
  const Q = s => [...document.querySelectorAll('#spider-edit ' + s)];
  const F = n => document.querySelector('#spider-edit [name="' + n + '"]');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // 필수 추출정보(title·inserted·content): 설정에 없거나 점검에서 비었다고 나온 것 (도우미가 새로 찾아 채우는 것은 뺀다, 포털 연동 방식은 이 화면 설정이 아니라 건너뜀)
  const REQ = { 1: 'title', 3: 'inserted', 5: 'content' };
  const reqMissing = (cur, d) => {
    if (!cur || !['1', '2'].includes(String(cur.spiderTypeID))) return [];
    const fixed = ((((d || {}).changes) || {}).fields || []).map(f => String(f.code));
    const have = new Set((cur.fields || []).map(f => String(f.type)));
    const bad = new Set(((d || {}).report || []).filter(r => r.status === 'bad' && /^f[135]$/.test(r.key || '')).map(r => r.key.slice(1)));
    return Object.keys(REQ).filter(c => (!have.has(c) || bad.has(c)) && !fixed.includes(c)).map(c => REQ[c]);
  };
  // 권장 추출정보(author·category·email): 필수는 아니지만 가능하면 있어야 하는 값 — 설정에도 없고 도우미도 못 찾은 것
  const OPT = { 2: 'author', 7: 'category', 6: 'email' };
  const optMissing = (cur, d) => {
    if (!cur || !['1', '2'].includes(String(cur.spiderTypeID))) return [];
    const fixed = ((((d || {}).changes) || {}).fields || []).map(f => String(f.code));
    const have = new Set((cur.fields || []).filter(f => String(f.val || f.value || '').trim() || f.val === undefined).map(f => String(f.type)));
    return ['2', '7', '6'].filter(c => !have.has(c) && !fixed.includes(c)).map(c => OPT[c]); // author·category·email 순서
  };
  // 반복 문단 자동 빼기로 뺀 문단 (한 줄, 마우스를 올리면 전체 글자)
  const cutBox = d => { const r = (d && d.repeatCut) || []; if (!r.length) return ''; return '<div style="margin:4px 0;padding:3px 8px;border-left:3px solid #22c55e;font-size:12px;opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="' + esc(r.join('\n')) + '">✂️ 반복 문단 ' + r.length + '개 뺌: ' + r.map(t => '"' + esc(t.length > 28 ? t.slice(0, 28) + '…' : t) + '"').join(', ') + '</div>'; };
  // 권장 추출정보가 빠졌으면 항목 이름을 누르면 확인한 기사 원문이 새 탭으로 열린다 (직접 찾아 넣기 쉽게)
  const optBox = (m, d) => { if (!m.length) return ''; const S = ((d && d.samples) || []).filter(u => /^https?:\/\//.test(u)), lk = (t, u) => '<a href="' + esc(u) + '" target="_blank" rel="noopener" style="color:#93c5fd;text-decoration:underline">' + esc(t) + '</a>';
    return '<div style="margin:6px 0;padding:6px 8px;border:1px solid #64748b;border-radius:6px;background:rgba(100,116,139,.18);color:#e2e8f0">ℹ️ <b>권장 추출정보 없음: ' + m.map(x => S[0] ? lk(x, S[0]) : esc(x)).join(', ') + '</b> — 필수는 아니지만 가능하면 넣어 주세요.' + (S.length ? '<div style="font-size:12px;opacity:.85;margin-top:2px">항목 이름을 누르면 기사 원문이 열려요' + (S.length > 1 ? ' · 다른 기사: ' + S.slice(1).map((u, i) => lk(String(i + 2), u)).join(' ') : '') + '</div>' : '') + '</div>'; };
  // AI 재점검 권장: 정말 추출이 안 되거나(0건, 필수값은 절반 이하) 뽑힌 값이 그 항목답지 않을 때만
  //   (일부 기사에서만 맞는 category·XPath가 복잡한 것·최종 기사 등 일반 경고는 문제 삼지 않는다)
  const ODD = {
    1: v => v.length < 4 || /^https?:|^\d{4}[.\-/]\d{1,2}/.test(v),
    2: v => v.length > 30 || /https?:|\d{4}[.\-/]\d{1,2}[.\-/]\d/.test(v),
    6: v => !/@/.test(v),
    7: v => v.length > 30 || /https?:/.test(v)
  };
  const aiNeed = d => {
    const out = [];
    for (const r of (d || {}).report || []) {
      const code = ((r.key || '').match(/^f(\d+)$/) || [])[1]; if (!code || !(r.status === 'ok' || r.status === 'fixed')) continue;
      // 🔧 고친 줄의 "N건 중 M건"·"예: …"는 바꾸기 전 값 이야기 → 새 값은 도우미가 이미 확인했으므로 보지 않는다 (예: 컨슈머뉴스 author 옛 값 URL)
      if (r.status === 'fixed') continue;
      const t = String(r.detail || ''), m = t.match(/(\d+)건 중 (\d+)건/), ex = (t.match(/예: (.+?)\)(?: →|$)/) || [])[1];
      if (m && +m[2] === 0) out.push(r.item + ': 기사 ' + m[1] + '건 모두 추출 안 됨');
      else if (m && REQ[code] && +m[2] * 2 <= +m[1]) out.push(r.item + ': 기사 ' + m[1] + '건 중 ' + m[2] + '건만 추출됨');
      else if (ex && ODD[code] && ODD[code](ex.trim())) out.push(r.item + ': 이상한 값이 뽑힘 ("' + ex.trim().slice(0, 40) + '")');
    }
    return [...new Set(out)];
  };
  const reqBox = m => m.length ? '<div style="margin:6px 0;padding:6px 8px;border:2px solid #ef4444;border-radius:6px;background:rgba(239,68,68,.18);color:#fecaca"><b>🚨 필수 추출정보 없음: ' + esc(m.join(', ')) + '</b><br>이 값이 없으면 기사가 수집·매핑되지 않습니다. 채운 뒤 저장하세요.</div>' : '';
  const aiBox = a => a.length ? '<div style="margin:6px 0;padding:6px 8px;border:2px solid #f59e0b;border-radius:6px;background:rgba(245,158,11,.15);color:#fde68a"><b>🤖 AI 재점검 권장</b> — 도우미가 찾은 값이 확실하지 않아요. 기사 주소와 함께 Claude에게 확인을 맡기세요.<br>· ' + a.map(esc).join('<br>· ') + '</div>' : '';
  // 바탕색·글자색은 건드리지 않고 초록 테두리만 (다크모드·확장 프로그램이 색을 바꿔도 글자가 항상 읽히도록)
  const mark = el => { if (!el) return; el.style.setProperty('outline', '3px solid #22c55e', 'important'); el.style.setProperty('outline-offset', '1px', 'important'); el.style.setProperty('box-shadow', '0 0 0 1px #22c55e, 0 0 8px #22c55e', 'important'); };
  const setVal = (el, v) => { if (!el) return; $(el).val(v).trigger('change'); mark(el); };
  const wait = (fn, ms) => new Promise(r => { const t0 = Date.now(); (function loop() { if (fn() || Date.now() - t0 > ms) r(fn()); else setTimeout(loop, 100); })(); });
  let done = [], warn = [];
  // 채우기 묶음: 지금 화면(document) 또는 일괄 저장 때 숨은 창으로 연 다른 크롤러 설정 페이지에 같은 방식으로 채운다
  //   (그 페이지의 jQuery로 값을 넣어야 그 페이지의 change 처리가 돈다)
  const mkFill = (doc, $) => {
    const Q = s => [...doc.querySelectorAll('#spider-edit ' + s)], F = n => doc.querySelector('#spider-edit [name="' + n + '"]');
    const setVal = (el, v) => { if (!el) return; $(el).val(v).trigger('change'); mark(el); };
    const done = [], warn = [];
    async function rows(row, name, n) {
      for (let k = 0; k < 20 && Q('[name="' + name + '"]:enabled').length < n; k++) {
        const before = Q('[name="' + name + '"]').length;
        $('#spider-edit button[todo="addRow"][row="' + row + '"]').first().trigger('click');
        if (!await wait(() => Q('[name="' + name + '"]').length > before, 5000)) { warn.push(row + ' 줄 추가 실패'); break; }
      }
      return Q('[name="' + name + '"]:enabled');
    }
    // 최소 크롤링 분량은 무조건 2일 (신규 등록·점검 수정·일괄 저장 모두)
    // author 칸에 값이 있으면 '직책 없는 언론인 맵핑 허용'은 항상 체크 (수정기록: 사람이 직접 체크한 경우가 13건)
    // 사용자 기본값(2026.12.29): 모든 신규 등록·수정에 '직책 없는 언론인 맵핑 허용' 체크 + 최소 크롤링 분량 2일 (기자명 유무와 상관없이)
    const authorCk = () => ckOn('allowNoTitleAuthor', '직책 없는 언론인 맵핑');
    const fixMinDays = () => { const mcd = F('min_crawl_days'); if (mcd && String(mcd.value) !== '2') { setVal(mcd, '2'); done.push('최소 크롤링 분량 2일'); } };
    const ckOn = (n, label) => { const el = F(n); if (el && !el.checked) { el.checked = true; $(el).trigger('change'); mark(el.parentElement); done.push(label); } };
    // 관리자 메모: 뒤에 추가하되, 같은 날 도우미가 남긴 기록이 이미 있으면 그 기록(제목 줄과 아래 '- ' 줄들)만 새 내용으로 바꾼다 (사람이 쓴 메모는 그대로)
    // 관리자 메모에는 늘 '- 최종 기사: 날짜 (N일 전)' 줄을 붙인다 — 나중에 추출정보는 맞는데 매핑이 안 될 때 원래 기사가 없던 건지 바로 알 수 있게 (사용자 지시 2026.12.31)
    let LAST = '';
    const lastLine = () => '- 최종 기사: ' + (LAST ? String(LAST).replace(/\s*·.*$/, '') : '확인 못 함');
    const addMemo = t0 => {
      const t = t0 ? t0.replace(/\n- 최종 기사:[^\n]*/g, '') + '\n' + lastLine() : t0;
      const memo = doc.querySelector('#spider-edit textarea[name="memo"]'); if (!memo || !t || memo.value.includes(t)) return;
      const day = t.slice(0, 10), L = memo.value.replace(/\r/g, '').split('\n');
      // 오늘 도우미가 쓴 줄: 예전 말머리(도우미·신규 등록)가 있거나, 날짜 뒤가 고친 항목 이름만으로 된 줄 ("2026.12.24 title값 수정, 파싱링크 변경")
      const ITEM = '[^,\\n]*(?:수정|추가|변경|체크|해제|증가)', FIX = new RegExp('^\\S+\\s+' + ITEM + '(?:, ' + ITEM + ')*$');
      const i = L.findIndex(x => (x.startsWith(day) || x.startsWith(day.slice(5))) && (/도우미|신규 크롤러 등록|신규 등록/.test(x) || FIX.test(x.trim())));
      if (i >= 0) { let j = i + 1; while (j < L.length && /^- /.test(L[j])) j++; L.splice(i, j - i); }
      const v = L.join('\n').trim(); memo.value = (v ? v + '\n' : '') + t; mark(memo); done.push(i >= 0 ? '관리자 메모(오늘 도우미 기록 바꿈)' : '관리자 메모(뒤에 추가)');
    };

    // ---- 채우기: 시작 페이지·파싱 링크 ----
    async function fillStart(d) {
      setVal(F('spiderTypeID'), d.spiderTypeID); done.push('필드 입력방식');
      await wait(() => false, 300);
      const doms = await rows('domain', 'allowedDomains[]', (d.domains || []).length);
      if (doms.every(i => !i.value.trim())) { (d.domains || []).forEach((h, i) => doms[i] && setVal(doms[i], h)); done.push('허용 도메인'); }
      if (d.spiderTypeID === '2') {
        setVal(F('urlPattern'), d.urlPattern); setVal(F('startNo'), d.startNo); setVal(F('endNo'), d.endNo); done.push('Gate URL·페이지');
        if ((d.categs || []).length) { const cs = await rows('categs', 'categ[]', d.categs.length); d.categs.forEach((v, i) => cs[i] && setVal(cs[i], v)); done.push('{categ} ' + d.categs.length + '개'); }
      }
      else { const s = (await rows('startPage', 'startUrls[]', 1))[0]; setVal(s, d.startUrl); done.push('시작 페이지'); }
      const pr = Q('td[inside="parsed"] div.row').find(r => r.querySelector('[name="parsedVal[]"]:enabled'));
      if (pr) { setVal(pr.querySelector('[name="parsedType[]"]'), d.parsed.type); setVal(pr.querySelector('[name="parsedVia[]"]'), d.parsed.via); setVal(pr.querySelector('[name="parsedVal[]"]'), d.parsed.val); done.push('파싱 링크'); }
      // 필드 입력방식을 바꾸면 화면이 gate 줄을 덧붙이는데, 도우미 결과는 article 한 줄로 충분하다 → 나머지 gate 줄·빈 줄은 지운다 (필요하면 사용자가 직접 추가)
      if (d.ajaxStartUrl) ckOn('ajaxStartUrl', 'AJAX(StartUrl)');
      if (pr && d.parsed.type !== 'gate') Q('td[inside="parsed"] div.row').filter(r => r !== pr && r.querySelector('[name="parsedVal[]"]:enabled')).forEach(r => {
        const t = (r.querySelector('[name="parsedType[]"]') || {}).value, v = (r.querySelector('[name="parsedVal[]"]').value || '').trim();
        if (t !== 'gate' && v) return;
        const del = r.querySelector('button[todo="delRow"]');
        if (del) $(del).trigger('click'); else { r.querySelector('[name="parsedVal[]"]').value = ''; $(r.querySelector('[name="parsedType[]"]')).val('0'); }
      });
    }
    // ---- 채우기: 전체 (새로 분석) ----
    // 지금 화면 값 요약 (새로 분석 전·후 비교로 관리자 메모를 고른다)
    const look = () => { const fv = {}; Q('[name="fieldVal[]"]').filter(i => !i.disabled && i.value.trim()).forEach(i => { const r = i.closest('div.row'), t = ((r && r.querySelector('[name="fieldType[]"]')) || {}).value || ''; (fv[t] = fv[t] || []).push(i.value.trim()); });
      return { fv, start: [(F('spiderTypeID') || {}).value || '', (F('urlPattern') || {}).value || '', ...Q('[name="startUrls[]"]').map(i => i.value.trim()).filter(Boolean)].join('|'), parsed: Q('[name="parsedVal[]"]').filter(i => !i.disabled).map(i => i.value.trim()).filter(Boolean).join('|'), ajax: !!(F('ajaxArticle') || {}).checked, nota: !!(F('allowNoTitleAuthor') || {}).checked, mcd: String((F('min_crawl_days') || {}).value || '') }; };
    async function fillFull(d) {
      LAST = d.lastArticleText || '';
      // 값이 있던 크롤러를 새로 분석해 채우면 '신규 크롤러 등록'이 아니라 수정 메모(날짜 항목1, 항목2) — 신규 등록 메모는 빈 크롤러일 때만
      const b0 = look(), wasEmpty = !Object.keys(b0.fv).length && !b0.start.replace(/\|/g, '').replace(/^\d+/, '').trim() && !b0.parsed;
      await fillStart(d);
      setVal(F('uniqInNewsUrl'), d.uniq);
      setVal(F('ignoreParams'), (d.ignore || []).join(','));
      if ((d.ignore || []).length > 1) warn.push('비교 제외키 여러 개를 쉼표로 넣었어요 (' + d.ignore.join(',') + ') → 형식이 맞는지 확인하세요');
      if (d.cycle) { setVal(F('cycle'), d.cycle); done.push('크롤링 주기'); }
      fixMinDays();
      const vals = await rows('field', 'fieldVal[]', d.fields.length);
      const frows = vals.map(v => v.closest('div.row'));
      d.fields.forEach((f, i) => { const r = frows[i]; if (!r) return; setVal(r.querySelector('[name="fieldType[]"]'), String(f.type)); setVal(r.querySelector('[name="fieldVia[]"]'), 'xpath'); setVal(r.querySelector('[name="fieldVal[]"]'), f.val); });
      frows.slice(d.fields.length).forEach(r => { const inp = r.querySelector('[name="fieldVal[]"]'); inp.value = ''; const del = r.querySelector('button[todo="delRow"]'); if (del) $(del).trigger('click'); else { $(r.querySelector('[name="fieldType[]"]')).val('0'); warn.push('남는 추출정보 첫 줄은 직접 지워 주세요'); } });
      done.push('추출정보 ' + d.fields.length + '줄');
      if (d.ajaxArticle) ckOn('ajaxArticle', 'AJAX(Article)');
      if (d.allowNoTitleAuthor) ckOn('allowNoTitleAuthor', '직책 없는 언론인 맵핑');
      authorCk();
      if (wasEmpty) addMemo(d.memo);
      else {
        const a0 = look(), NM = { 1: 'title', 2: 'author', 3: 'inserted', 4: 'updated', 5: 'content', 6: 'email', 7: 'category', 10: 'nocontent', 14: 'email' }, items = [];
        if (a0.start !== b0.start) items.push('URL 수정');
        if (a0.parsed !== b0.parsed) items.push('파싱링크 변경');
        [1, 2, 3, 5, 7, 6, 14, 10, 4].forEach(k => { const x = (b0.fv[k] || []).join('\n'), y = (a0.fv[k] || []).join('\n'); if (x === y || !NM[k]) return; const n = NM[k] + (!x ? ' 추가' : '값 수정'); if (!items.includes(n)) items.push(n); });
        if (a0.ajax && !b0.ajax) items.push('AJAX(Article) 체크');
        if (a0.nota && !b0.nota) items.push('직책 없는 언론인 맵핑 체크');
        if (a0.mcd !== b0.mcd && a0.mcd === '2') items.push('최소 크롤링 분량 2일 변경');
        if (items.length) addMemo(new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, '.') + ' ' + items.join(', '));
      }
    }
    // ---- 채우기: 점검에서 고칠 항목만 ----
    async function replaceField(code, vals, name) {
      const ofCode = () => Q('[name="fieldType[]"]').filter(s => !s.disabled && s.value === String(code)).map(s => s.closest('div.row'));
      let rs = ofCode();
      // 빈 크롤러에 처음부터 있는 빈 추출정보 줄(유형 미지정·값 없음)이 있으면 새 줄을 만들지 않고 그 줄을 쓴다
      for (const r of Q('[name="fieldVal[]"]:enabled').filter(i => !i.value.trim()).map(i => i.closest('div.row'))) {
        if (rs.length >= vals.length) break;
        const t = r && r.querySelector('[name="fieldType[]"]'); if (!t || rs.includes(r) || (t.value && t.value !== '0' && t.value !== String(code))) continue;
        setVal(t, String(code)); rs = ofCode();
      }
      while (rs.length < vals.length) {
        const before = Q('[name="fieldVal[]"]').length;
        $('#spider-edit button[todo="addRow"][row="field"]').first().trigger('click');
        if (!await wait(() => Q('[name="fieldVal[]"]').length > before, 5000)) { warn.push(name + ' 줄 추가 실패'); break; }
        const all = Q('[name="fieldVal[]"]'), r = all[all.length - 1].closest('div.row');
        setVal(r.querySelector('[name="fieldType[]"]'), String(code)); rs = ofCode();
      }
      vals.forEach((v, i) => { const r = rs[i]; if (!r) return; setVal(r.querySelector('[name="fieldVia[]"]'), 'xpath'); setVal(r.querySelector('[name="fieldVal[]"]'), v); mark(r.querySelector('[name="fieldType[]"]')); });
      rs.slice(vals.length).forEach(r => { r.querySelector('[name="fieldVal[]"]').value = ''; const del = r.querySelector('button[todo="delRow"]'); if (del) $(del).trigger('click'); else { $(r.querySelector('[name="fieldType[]"]')).val('0'); warn.push('지울 ' + name + ' 줄을 직접 지워 주세요'); } });
      if (vals.length) done.push(name);
    }
    // 빈 크롤러에 처음부터 있던 빈 줄(허용 도메인·시작 페이지·파싱 링크·추출정보)을 지운다
    //   설정 화면의 저장 검사는 빈 칸이 하나라도 있으면 "기사박스 외의 빈 필드를 채워주세요"로 막는다. 같은 항목에 값이 든 줄이 있을 때만 지운다.
    const tidy = () => {
      let n = 0;
      for (const name of ['fieldVal[]', 'allowedDomains[]', 'startUrls[]', 'parsedVal[]']) {
        const ins = Q('[name="' + name + '"]:enabled');
        if (!ins.some(i => i.value.trim())) continue;
        ins.filter(i => !i.value.trim()).forEach(i => { const r = i.closest('div.row'), del = r && r.querySelector('button[todo="delRow"]'); if (del) { $(del).trigger('click'); n++; } });
      }
      const left = Q('#spider-edit input[type="text"]:enabled, #spider-edit input[type="url"]:enabled').filter(i => ['fieldVal[]', 'allowedDomains[]', 'startUrls[]', 'parsedVal[]'].includes(i.name) && !i.value.trim());
      if (n) done.push('빈 줄 ' + n + '개 지움');
      if (left.length) warn.push('빈 칸이 남았어요: ' + [...new Set(left.map(i => ({ 'fieldVal[]': '추출정보', 'allowedDomains[]': '허용 도메인', 'startUrls[]': '시작 페이지', 'parsedVal[]': '파싱 링크' })[i.name]))].join(', '));
    };
    async function fillPatch(p) {
      LAST = p.lastArticleText || '';
      const c = p.changes || {};
      if (c.start) await fillStart(c.start);
      if (c.parsedVal && !c.start) { const pi = Q('[name="parsedVal[]"]').find(i => !i.disabled && i.value.trim() === c.parsedVal.from); if (pi) { setVal(pi, c.parsedVal.to); done.push('파싱 링크 범위'); } }
      for (const f of c.fields || []) await replaceField(f.code, f.vals, f.name);
      if ('uniq' in c) { setVal(F('uniqInNewsUrl'), c.uniq); done.push('기사 고유키'); }
      if ('ignore' in c) { setVal(F('ignoreParams'), c.ignore.join(',')); done.push('비교 제외키'); }
      if (c.cycle) { setVal(F('cycle'), c.cycle); done.push('크롤링 주기 1시간(신규)'); }
      if ((c.domains || []).length) {
        const have = Q('[name="allowedDomains[]"]:enabled').map(i => i.value.trim().toLowerCase()).filter(Boolean), add = c.domains.filter(d => !have.includes(d.toLowerCase()));
        if (add.length) { const ins = await rows('domain', 'allowedDomains[]', have.length + add.length), empty = ins.filter(i => !i.value.trim()); add.forEach((d, k) => empty[k] && setVal(empty[k], d)); done.push('허용 도메인 추가'); }
      }
      fixMinDays();
      if (c.ajaxArticle) ckOn('ajaxArticle', 'AJAX(Article)');
      const ckOff = (n, label) => { const el = F(n); if (el && el.checked) { el.checked = false; $(el).trigger('change'); mark(el.parentElement); done.push(label); } };
      if (c.startWithPost === false) ckOff('startWithPost', 'POST 시작 해제');
      if (c.ajaxStartUrl === false) ckOff('ajaxStartUrl', 'AJAX(StartUrl) 해제');
      if (c.ajaxGate === false) ckOff('ajaxGate', 'AJAX(Gate) 해제');
      if (c.allowNoTitleAuthor) ckOn('allowNoTitleAuthor', '직책 없는 언론인 맵핑');
      authorCk();
      tidy();
      addMemo(p.memo);
    }

    return { fillStart, fillFull, fillPatch, done, warn };
  };
  // ---- 작은 창 ----
  const mediaUrl = (document.querySelector('#sp-media-url') || {}).href || '';
  const hostOf = u => { try { return new URL(u).host.replace(/^www\./, ''); } catch (e) { return ''; } };
  const mediaHost = hostOf(mediaUrl);
  let P = document.getElementById('woong-panel'); if (P) P.remove();
  P = document.createElement('div'); P.id = 'woong-panel';
  P.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;width:360px;max-height:80vh;overflow:auto;background:#1f2937;color:#f9fafb;border:2px solid #22c55e;border-radius:10px;padding:12px 14px;font:13px/1.55 sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.45);text-align:left';
  P.innerHTML = '<div class="hd" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>🛠️ 크롤러 도우미 ' + VER + '</b><span class="x" style="cursor:pointer;padding:0 4px">✕</span></div><div class="qbar"></div><div class="msg"></div><div class="btns" style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap"></div><div class="links" style="margin-top:6px;font-size:12px"></div><div class="foot"></div><div class="logbar" style="margin-top:8px;border-top:1px solid #374151;padding-top:5px;font-size:11px;opacity:.75"></div>';
  document.body.appendChild(P);
  P.querySelector('.x').onclick = () => P.remove();
  // ---- 서버 확인 명령어: 저장한 뒤 IDC 서버 ~/crawler 에서 붙여 넣어 실행 (도우미가 서버에 접속하지는 않음) ----
  {
    const MID = String((F('mediaID') || {}).value || '').trim();
    if (/^\d+$/.test(MID)) {
      const cmd = 'spdown -d 21 ' + MID + '; scrapy crawl sp' + MID; // spdown은 성공해도 종료 코드가 0이 아니라서 && 로 이으면 scrapy가 안 돌아간다 → ; 로 잇는다
      // 한 줄로: 명령어 + [복사] (확인할 점은 ⓘ에 마우스를 올리면)
      const tip = '저장한 뒤 서버 ~/crawler 에서 실행. 확인: ERROR·Traceback 없는지, 기사 항목(title·content 등)이 채워지는지, Skip Old News·Available Link Not Found만 반복되지 않는지';
      const box = document.createElement('div');
      box.style.cssText = 'margin-top:10px;padding-top:8px;border-top:1px solid #374151;font-size:12px;display:flex;align-items:center;gap:6px';
      box.innerHTML = '<span title="' + esc(tip) + '" style="cursor:help">🖥️ⓘ</span><code title="' + esc(cmd) + '" style="flex:1;min-width:0;padding:5px 6px;background:#111827;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;user-select:all;color:#f9fafb">' + esc(cmd) + '</code>';
      const cb = document.createElement('button'); cb.type = 'button'; cb.textContent = '복사';
      cb.style.cssText = 'flex:none;height:28px;padding:0 10px;border-radius:6px;border:0;cursor:pointer;font-weight:700;font-size:12px;background:#22c55e;color:#052e16';
      const fallback = () => { const t = document.createElement('textarea'); t.value = cmd; document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) { } t.remove(); return ok; };
      cb.onclick = () => { const okf = () => { cb.textContent = '✅ 복사됨'; }; (navigator.clipboard ? navigator.clipboard.writeText(cmd).then(okf, () => fallback() ? okf() : (cb.textContent = '실패')) : (fallback() ? okf() : (cb.textContent = '실패'))); };
      box.appendChild(cb); P.querySelector('.foot').appendChild(box);
    }
  }
  const say = h => { P.querySelector('.msg').innerHTML = h; const L = P.querySelector('.pvline'); if (L) L.remove(); }; // 새 결과가 나오면 지난 미리보기 상태 줄은 지운다
  // 화면 모양: 일괄 점검 첫 화면만 개편안 A(어두운 카드·접기 정리형)로 입히고, 다른 화면으로 넘어가면(clearBtns) 원래대로
  const PSTYLE = P.style.cssText, HDSTYLE = P.querySelector('.hd').style.cssText;
  const skinA = () => { const w = P.style.width; P.dataset.skin = 'a';
    P.style.cssText = PSTYLE + ';background:#151a20;color:#eef1f4;border:1px solid #2a323b;border-radius:16px;padding:12px 22px 14px;box-shadow:0 24px 60px rgba(0,0,0,.5);font:14px/1.5 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;color-scheme:dark'; P.style.width = w;
    P.querySelector('.hd').style.cssText = HDSTYLE + ';margin:0 -10px 0 0;padding:0 0 10px;border-bottom:1px solid #242c35;font-size:13px;color:#b6c0ca';
    P.querySelector('.btns').style.display = 'none'; P.querySelector('.links').style.display = 'none'; P.querySelector('.logbar').style.borderTopColor = '#242c35'; };
  const skinOff = () => { if (!P.dataset.skin) return; const w = P.style.width; P.style.cssText = PSTYLE; P.style.width = w; delete P.dataset.skin; P.querySelector('.hd').style.cssText = HDSTYLE; P.querySelector('.btns').style.display = 'flex'; P.querySelector('.links').style.display = ''; P.querySelector('.logbar').style.borderTopColor = ''; };
  const clearBtns = () => { skinOff(); P.querySelector('.btns').innerHTML = ''; P.querySelector('.links').innerHTML = ''; };
  // 버튼: 주 버튼은 한 줄 전체 폭, 나머지는 같은 높이 / 덜 쓰는 동작은 작은 글자 링크(link)
  const btn = (label, fn, primary) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.style.cssText = 'min-height:34px;padding:6px 12px;border-radius:7px;border:0;cursor:pointer;font-weight:700;font-size:13px;' + (primary ? 'flex:1 1 100%;font-size:14px;background:#22c55e;color:#052e16' : 'background:#374151;color:#f9fafb'); b.onclick = fn; P.querySelector('.btns').appendChild(b); return b; };
  const link = (label, fn) => { const L = P.querySelector('.links'); if (L.children.length) L.appendChild(document.createTextNode(' · ')); const a = document.createElement('a'); a.href = 'javascript:void(0)'; a.textContent = label; a.style.cssText = 'color:#86efac;text-decoration:underline;cursor:pointer'; a.onclick = e => { e.preventDefault(); fn(); }; L.appendChild(a); return a; };
  // 설정 화면 값 읽기: 지금 화면(document) 또는 일괄 점검 때 숨은 창으로 연 다른 크롤러 설정 페이지
  const snap = doc => {
    const Q = s => [...doc.querySelectorAll('#spider-edit ' + s)], F = n => doc.querySelector('#spider-edit [name="' + n + '"]');
    const rowsOf = p => Q('[name="' + p + 'Val[]"]').filter(i => !i.disabled && i.value.trim()).map(i => { const r = i.closest('div.row'); return { type: (r.querySelector('[name="' + p + 'Type[]"]') || {}).value || '', via: (r.querySelector('[name="' + p + 'Via[]"]') || {}).value || '', val: i.value.trim() }; });
    const ck = n => { const e = F(n); return !!(e && e.checked); }, activeBox = () => { const l = [...doc.querySelectorAll('#spider-edit label')].find(x => x.textContent.replace(/\s+/g, '') === '활성'); return l ? l.querySelector('input[type="checkbox"]') : null; };
    return { spiderTypeID: (F('spiderTypeID') || {}).value || '', startUrls: Q('[name="startUrls[]"]').map(i => i.value.trim()).filter(Boolean), urlPattern: (F('urlPattern') || {}).value || '', startNo: (F('startNo') || {}).value || '', endNo: (F('endNo') || {}).value || '', parsed: rowsOf('parsed'), fields: rowsOf('field'), domains: Q('[name="allowedDomains[]"]').map(i => i.value.trim()).filter(Boolean), uniq: (F('uniqInNewsUrl') || {}).value || '', ignore: (F('ignoreParams') || {}).value || '', ajaxArticle: ck('ajaxArticle'), ajaxStartUrl: ck('ajaxStartUrl'), ajaxGate: ck('ajaxGate'), startWithPost: ck('startWithPost'), allowNoTitleAuthor: ck('allowNoTitleAuthor'), cycle: (F('cycle') || {}).value || '', active: (b => b ? b.checked : null)(activeBox()), categs: Q('[name="categ[]"]').map(i => i.value.trim()).filter(Boolean).join(','), minCrawlDays: (F('min_crawl_days') || {}).value || '', memo: ((doc.querySelector('#spider-edit textarea[name="memo"]') || {}).value || '').slice(-2000), userAgent: (F('userAgent') || {}).value || '', cycle: (F('cycle') || {}).value || '' };
  };
  const current = () => snap(document);
  const hasValues = Q('input[name="fieldVal[]"],input[name="parsedVal[]"],input[name="startUrls[]"],input[name="urlPattern"]').some(i => i.value.trim());

  // ---- 수정 기록 (도우미가 채운 값 → 사용자가 저장한 값) ----
  //   📌로 채운 직후의 값을 크롤러 번호별로 이 브라우저에 보관하고, [저장]을 누르는 순간 화면 값과 비교해 달라진 항목만 쌓는다
  //   (저장은 막거나 늦추지 않음 · 매체 사이트·서버로 보내는 것 없음 · 최근 1000건만 보관 · [기록 내보내기]로 파일 저장)
  const LOGK = 'woong_edit_log', BASEK = 'woong_edit_base', CID = (location.pathname.match(/\/edit\/(\d+)/) || [])[1] || location.pathname;
  // 브라우저 저장소(사이트당 약 5MB)가 차면 기록이 조용히 안 남는다 → 실패하면 오래된 기록부터 줄이고 한 번 더 저장
  //   줄이는 순서: 일괄 저장 전 백업 → 효과 수치 원자료 → 지난 일괄 결과의 ✅ 줄 → 수정 기록 → 정답 사례 (최근 것은 남김)
  const LS_TRIM = [['woong_batch_backup', 100], ['woong_metrics', 1500], ['woong_edit_log', 500], ['woong_golden', 300], ['woong_batch_backup', 30], ['woong_metrics', 600], ['woong_edit_log', 250]];
  const lsRaw = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }, put: (k, v) => { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); return true; } catch (e) { return false; } } };
  const lsSqueeze = skip => { for (const [k, n] of LS_TRIM) { if (k === skip) continue; const a = lsRaw.get(k, null); if (Array.isArray(a) && a.length > n) { lsRaw.put(k, a.slice(-n)); return true; } } return false; };
  const ls = { get: lsRaw.get, set: (k, v) => { const t = JSON.stringify(v); for (let i = 0; i < LS_TRIM.length + 1; i++) { if (lsRaw.put(k, t)) return true; if (!lsSqueeze(k)) break; } return false; } };
  const lsUsage = () => { let n = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (/^woong_/.test(k)) n += (k.length + (localStorage.getItem(k) || '').length) * 2; } } catch (e) { } return n; };
  const CODE = { 1: 'title', 2: 'author', 3: 'inserted', 5: 'content', 6: 'email', 7: 'category', 10: 'nocontent', 14: 'email(cf)' };
  const flat = c => {
    const o = { '필드 입력방식': c.spiderTypeID, '시작 페이지': c.startUrls.join(' | '), 'Gate URL': c.urlPattern, 'Gate 페이지': c.startNo + '~' + c.endNo, '{categ}': c.categs !== undefined ? c.categs : Q('[name="categ[]"]').map(i => i.value.trim()).filter(Boolean).join(','),
      '파싱 링크': c.parsed.map(r => r.val).join(' | '), '허용 도메인': c.domains.join(','), '기사 고유키': c.uniq, '비교 제외키': c.ignore, '크롤링 주기': c.cycle !== undefined ? c.cycle : ((F('cycle') || {}).value || ''), /* 일괄 저장은 숨은 창의 화면을 읽는다 — 지금 화면(F)이 아니라 읽은 값(c)으로 (예전엔 주기가 빈 값으로 기록돼 '일괄 저장 후 수정 · 크롤링 주기 → 1'이 거짓으로 쌓임) */
      'AJAX(Article)': c.ajaxArticle ? '체크' : '', 'AJAX(StartUrl)': c.ajaxStartUrl ? '체크' : '', 'AJAX(Gate)': c.ajaxGate ? '체크' : '', '직책 없는 언론인': c.allowNoTitleAuthor ? '체크' : '', 'User Agent': c.userAgent };
    const by = {}; c.fields.forEach(f => { const k = CODE[f.type] || ('추출정보 ' + f.type); (by[k] = by[k] || []).push(f.val); });
    Object.keys(CODE).forEach(n => { o[CODE[n]] = (by[CODE[n]] || []).join(' | '); }); Object.keys(by).forEach(k => { if (!(k in o)) o[k] = by[k].join(' | '); });
    return o;
  };
  const baseOf = () => ls.get(BASEK, {})[CID];
  // 수정기록 중 사람이 도우미 값과 다르게 저장한 추출정보 → 도우미에 넘겨 다음 분석에서 후보로 쓴다
  //   { f: 항목, x: XPath, n: 고친 매체 수, cms: { 솔루션: 그 솔루션에서 고친 매체 수 } } — 솔루션은 📌가 채울 때 도우미가 판별한 값(예전 기록은 없음)
  const learnedOf = () => {
    const o = {};
    for (const r of ls.get(LOGK, [])) for (const d of (r.diffs || [])) {
      const f = ['title', 'author', 'inserted', 'content', 'category', 'email'].includes(d.item) ? d.item : ''; const x = (d.saved || '').trim();
      if (!f || !x || x === (d.helper || '').trim() || x.includes(' | ') || x.length > 400) continue;
      const k = f + '\t' + x, e = o[k] || (o[k] = { f, x, crawlers: new Set(), cms: {} }); e.crawlers.add(r.crawler);
      for (const c of (r.cms || [])) (e.cms[c] = e.cms[c] || new Set()).add(r.crawler);
    }
    return Object.values(o).slice(-300).map(e => ({ f: e.f, x: e.x, n: e.crawlers.size, cms: Object.fromEntries(Object.entries(e.cms).map(([c, set]) => [c, set.size])) }));
  };
  // 채점기 꼬리표: 사람이 저장한 추출정보 XPath = 1, 그때 사람이 바꿔 버린 도우미 값 = 0 (같은 매체에서 둘 다 있을 때만)
  const scLabelsOf = () => { const o = {}; for (const r of ls.get(LOGK, [])) for (const d of (r.diffs || [])) { if (!['title', 'author', 'inserted', 'content', 'category', 'email'].includes(d.item)) continue; const h = (d.helper || '').trim(), u = (d.saved || '').trim(); if (!h || !u || h === u || h.includes(' | ') || u.includes(' | ')) continue; o[d.item + '\t' + u] = { f: d.item, x: u, y: 1 }; if (!o[d.item + '\t' + h]) o[d.item + '\t' + h] = { f: d.item, x: h, y: 0 }; }
    /* 서버(또는 뉴스 > 데이터)까지 맞은 정답 사례의 값도 '맞는 값(1)'으로 채점기에 준다 */
    const CF = { 1: 'title', 2: 'author', 3: 'inserted', 5: 'content', 6: 'email', 7: 'category' };
    for (const g of ls.get('woong_golden', []).slice(-150)) for (const f of (g.fields || [])) { const nm = CF[String(f.type)], x = String(f.val || '').trim(); if (nm && x && f.via !== 'jsonpath' && !x.includes(' | ') && !o[nm + '\t' + x]) o[nm + '\t' + x] = { f: nm, x, y: 1 }; }
    return Object.values(o).slice(-400); };
  function keepBase(kind, cms) {
    const all = ls.get(BASEK, {}); all[CID] = { ts: Date.now(), kind, media: mediaHost, v: flat(current()), cms: (cms || []).slice(0, 5) };
    const ids = Object.keys(all).sort((a, b) => all[b].ts - all[a].ts); ids.slice(300).forEach(k => delete all[k]); // 크롤러 300개까지만 기억
    ls.set(BASEK, all); hookSave();
  }
  function onSave() {
    try {
      // 고칠 매체 대기열: 이 크롤러를 저장했다고 표시 (📌로 다음 매체로 넘어갈 때 씀)
      const q = ls.get('woong_queue', null); if (q && q.ids && q.ids.includes(CID) && !(q.done || []).includes(CID)) { q.done = (q.done || []).concat(CID); ls.set('woong_queue', q); }
      const b = baseOf(); if (!b) return;
      const now = flat(current()), diffs = [];
      Object.keys({ ...b.v, ...now }).forEach(k => { const h = (b.v[k] || '').trim(), u = (now[k] || '').trim(); if (h !== u) diffs.push({ item: k, helper: h, saved: u }); });
      // 같은 📌 채우기에서 여러 번 저장하면(저장 → 데이터 확인 → author 추가 → 다시 저장) 기록을 새로 쌓지 않고 그 기록을 최신 상태로 고친다
      const log = ls.get(LOGK, []), filled = new Date(b.ts + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
      const rec = { crawler: CID, media: b.media || mediaHost, filled, saved: new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' '), kind: b.kind, ver: VER, same: !diffs.length, diffs, fillTs: b.ts, savedTs: Date.now(), cms: b.cms || [], v: xsnap(now) };
      const i = log.findIndex(r => r.crawler === CID && r.fillTs === b.ts);
      if (i >= 0) { rec.saves = (log[i].saves || 1) + 1; log[i] = rec; } else log.push(rec);
      ls.set(LOGK, log.slice(-1000));
      const all = ls.get(BASEK, {}); if (all[CID]) { all[CID].saved = Date.now(); ls.set(BASEK, all); } // 📌로 채운 값은 남겨 두어 나중에 고쳐 저장해도 비교 (다음에 📌로 다시 채우면 새로 기억)
      const lg = P && P.querySelector('.logline'); if (lg) lg.textContent = '📝 수정 기록 남김 (' + (diffs.length ? '바뀐 항목 ' + diffs.length + '개' : '바뀐 것 없음') + ')';
    } catch (e) { }
  }
  // ---- ① 서버 문법 검사: 크롤러 서버(lxml·Scrapy)는 브라우저와 다르게 읽는 XPath가 있다 → [저장] 전에 막고 고친 값을 보여 준다 ----
  //   글자("…") 안 "|"·"/@"·"//"(서버가 거기서 잘라 Unfinished literal), XPath 2.0 함수(lxml 미지원), 문법 오류. tbody는 경고만
  const LIT_BAD = /[|｜]|\/@|\/\//, X2 = /\b(matches|lower-case|upper-case|replace|ends-with|tokenize|string-join|format-date)\s*\(/;
  const litFix = x => String(x || '').replace(/contains\(([^,()]*(?:\([^()]*\))?[^,()]*),\s*"([^"]*)"\)/g, (m, a, lit) => { if (!LIT_BAD.test(lit)) return m; const seg = lit.split(new RegExp(LIT_BAD.source, 'g')).map(v => v.trim()).sort((p2, q) => q.length - p2.length)[0] || ''; return seg.length >= 4 ? `contains(${a},"${seg}")` : m; });
  const FN = { 1: 'title', 2: 'author', 3: 'inserted', 4: 'updated', 5: 'content', 6: 'email', 7: 'category', 10: 'nocontent', 14: 'cfemails' };
  function srvLint(cur) {
    const out = [], rows = (cur.fields || []).map(f => ({ ...f, name: FN[f.type] || ('추출정보 ' + f.type) })).concat((cur.parsed || []).map(f => ({ ...f, name: '파싱 링크' })));
    for (const r of rows) {
      const v = r.val || '', lits = [...v.matchAll(/"([^"]*)"/g)].map(m => m[1]);
      if (lits.some(l => LIT_BAD.test(l))) out.push({ r, hard: true, msg: '글자("…") 안에 "|"·"/@"·"//"가 있어 서버가 XPath를 중간에 잘라요 (Unfinished literal)', fix: litFix(v) });
      if (X2.test(v)) out.push({ r, hard: true, msg: 'XPath 2.0 함수(' + v.match(X2)[1] + ')는 서버(lxml)에서 안 돼요', fix: null });
      const bare = v.replace(/"[^"]*"|'[^']*'/g, '""'); // 따옴표 안 글자(예: "기자]")의 괄호는 세지 않는다
      if ((v.match(/"/g) || []).length % 2 || (bare.split('[').length !== bare.split(']').length) || (bare.split('(').length !== bare.split(')').length)) out.push({ r, hard: true, msg: '따옴표·괄호 짝이 안 맞아요', fix: null });
      else if (r.via !== 'regex' && !/^\s*$/.test(v)) { try { document.evaluate(v.trim(), document, null, 0, null); } catch (e) { if (!/namespace/i.test(String(e))) out.push({ r, hard: true, msg: 'XPath 문법 오류: ' + String(e.message || e).slice(0, 80), fix: null }); } }
      if (/\/tbody\b/.test(v)) out.push({ r, hard: false, msg: 'tbody는 브라우저가 넣는 태그일 수 있어요 (소스 보기에 있으면 괜찮음)', fix: null });
    }
    return out;
  }
  const lintHTML = L => L.map(x => '<div style="margin:3px 0">' + (x.hard ? '⛔' : '⚠️') + ' <b>' + esc(x.r.name) + '</b> ' + esc(x.msg) + '<div style="opacity:.75;font-family:monospace;font-size:11px;word-break:break-all">' + esc(x.r.val.slice(0, 160)) + (x.fix && x.fix !== x.r.val ? '<br>→ ' + esc(x.fix.slice(0, 160)) : '') + '</div></div>').join('');
  function lintApply(L) { // 고친 값 넣기: 화면의 그 칸을 찾아 값만 바꾼다 (저장은 사람이)
    let n = 0; for (const x of L) { if (!x.fix || x.fix === x.r.val) continue; const inp = Q('input[name="fieldVal[]"],input[name="parsedVal[]"]').find(i => !i.disabled && i.value.trim() === x.r.val); if (inp) { inp.value = x.fix; $(inp).trigger('change'); inp.style.outline = '2px solid #16a34a'; n++; } } return n;
  }
  function hookLint() {
    if (window.__woongLintHook || !onEdit) return; window.__woongLintHook = true;
    window.addEventListener('click', e => {
      const t = e.target && e.target.closest && e.target.closest('[control="save-spider"]'); if (!t) return;
      if (window.__woongLintPass) { window.__woongLintPass = false; return; }
      const L = srvLint(current()), hard = L.filter(x => x.hard); if (!hard.length) { try { const W = fitLint(current(), []); if (W.length) alertLine('⚠️ ' + W[0]); } catch (e2) { } return; }
      e.preventDefault(); e.stopImmediatePropagation(); e.stopPropagation();
      if (!document.body.contains(P)) document.body.appendChild(P);
      clearBtns(); say('<b>⛔ 저장 전에 서버 문법 검사에서 걸렸어요</b><div style="margin-top:4px">브라우저에서는 괜찮아 보여도 크롤러 서버에서 오류가 나는 값이에요.</div>' + lintHTML(L));
      if (hard.some(x => x.fix && x.fix !== x.r.val)) btn('🔧 고친 값 넣기', () => { const n = lintApply(hard); alertLine(n + '칸을 고쳤어요. 확인하고 [저장]을 다시 눌러 주세요.'); }, true);
      btn('그래도 저장', () => { window.__woongLintPass = true; t.click(); });
      btn('닫기', () => P.remove());
    }, true);
  }
  // ---- ① 설정 칸끼리 맞춰 보기 (경고만 · 저장은 막지 않음 · 새 버튼 없음) ----
  //   User Agent 모양(공백 수 포함, 브라우저 UA 금지), 기사 고유키가 실제 기사 주소에 있는지, 비교 제외키 모양
  const UA_OK = ['KoreaNewswire (+https://www.newswire.co.kr)', 'news w i r e', 'newswire', 'news wire', 'Newswire', 'korea_newswire', 'KoreaNewswire', 'news_wire'];
  function fitLint(cur, samples) {
    const W = [], ua = String(cur.userAgent || '').trim();
    if (ua && !UA_OK.includes(ua)) {
      const sp = UA_OK.find(x => x === ua.replace(/\s+/g, ' ') || x.replace(/\s+/g, '') === ua.replace(/\s+/g, '') && /\s/.test(x) === /\s/.test(ua));
      if (sp) W.push('User Agent 공백이 지침과 달라요: "' + ua.replace(/ /g, '␣') + '" → 지침 값 "' + sp.replace(/ /g, '␣') + '" (␣ = 공백 한 칸, 도우미는 바꾸지 않아요)');
      else if (/mozilla|chrome|safari|webkit|gecko|edg\//i.test(ua)) W.push('User Agent에 브라우저 값은 쓰지 않아요 (지침: 뉴스와이어임을 알 수 있는 값만)');
      else if (!/news\s*_?\s*w\s*i\s*r\s*e/i.test(ua)) W.push('User Agent "' + ua + '" — 뉴스와이어임을 알 수 있는 값이 아니에요');
    }
    const S = (samples || []).filter(u => /^https?:\/\//.test(u)), uq = String(cur.uniq || '').trim();
    if (uq && S.length >= 2 && !/[^\w.-]/.test(uq)) { const re = new RegExp('[?&;]' + uq.replace(/[.]/g, '\\.') + '=|/' + uq.replace(/[.]/g, '\\.') + '/'); if (!S.some(u => re.test(u))) W.push('기사 고유키 "' + uq + '"가 확인한 기사 주소 ' + S.length + '건 어디에도 없어요 (예: ' + S[0].slice(0, 70) + ')'); }
    const ig = String(cur.ignore || '').trim();
    if (ig && ig.split(/[,\s]+/).some(t => t && (/[=?&\/:]/.test(t) || /^https?/i.test(t)))) W.push('비교 제외키에는 파라미터 이름만 넣어요 (예: page) — 지금 값: ' + ig.slice(0, 60));
    return W;
  }
  const fitHTML = W => W.length ? '<div class="fitln" style="margin-top:6px;padding:5px 8px;border:1px solid #f59e0b;border-radius:6px;font-size:12px">⚠️ <b>설정 확인</b> · ' + W.map(esc).join('<br>⚠️ ') + '</div>' : '';
  // ---- ⑤ 구조 지문: 점검 때 크롤러별로 기억(이 브라우저, 300곳) → 달라지면 7일 동안 '🔄 구조 바뀜' ----
  const FPK = 'woong_fp', FP_NAME = { l: '목록', t: '제목', c: '본문' };
  function fpNote(cid, fp) {
    if (!cid || !fp || !(fp.l || fp.t || fp.c)) return null;
    const all = ls.get(FPK, {}), o = all[cid], now = Date.now();
    if (o && o.fp) { const what = Object.keys(FP_NAME).filter(k => o.fp[k] && fp[k] && o.fp[k] !== fp[k]); if (what.length) { o.chg = now; o.what = what.map(k => FP_NAME[k]); } }
    all[cid] = { fp, ts: now, chg: o && o.chg, what: o && o.what };
    const ks = Object.keys(all).sort((a, b) => all[b].ts - all[a].ts); ks.slice(300).forEach(k => delete all[k]); ls.set(FPK, all);
    const r = all[cid]; return r.chg && now - r.chg < 7 * 86400000 ? r.what : null;
  }
  // ---- ⑤ 정답 사례: 사람이 고쳐 저장하고 서버 대조까지 ✅인 설정 (이 브라우저 'woong_golden', 최근 500곳) ----
  const GK = 'woong_golden';
  // 저장한 설정 중 학습에 쓰는 값만 (아침 자동 학습이 '그대로 저장' 정답 추정·고친 값 비교에 씀)
  const XSNAP = ['필드 입력방식', '시작 페이지', 'Gate URL', 'Gate 페이지', '{categ}', '파싱 링크', '기사 고유키', '비교 제외키', 'AJAX(Article)', 'AJAX(StartUrl)', 'AJAX(Gate)', 'title', 'author', 'inserted', 'content', 'category', 'email', 'email(cf)', 'nocontent'];
  const xsnap = o => { const r = {}; XSNAP.forEach(k => { const v = String((o || {})[k] || '').trim(); if (v && v !== '~') r[k] = v; }); return r; };
  const goldenAdd = (g, why) => { if (!g || !g.cid || !g.cur || !(g.cur.fields || []).length) return false; const L = ls.get(GK, []).filter(x => x.cid !== g.cid); L.push({ cid: g.cid, media: g.media || '', url: g.url || '', mid: g.mid || '', cms: g.cms || [], fields: g.cur.fields, parsed: g.cur.parsed || [], start: g.cur.urlPattern || (g.cur.startUrls || [])[0] || '', why: why || '', ts: Date.now() }); ls.set(GK, L.slice(-500)); return true; };
  const goldenOf = () => ls.get(GK, []).slice(-150).map(g => ({ cid: g.cid, media: g.media, cms: g.cms, fields: g.fields }));
  // ---- ④ 장애 꼬리표 추천: 점검 결과에서 원인이 분명한 것만 (체크는 사람이 버튼으로, 저장도 사람이) ----
  function errTagSuggest(d) {
    const txt = (d.report || []).map(r => r.item + ' ' + r.detail).join('\n'), sug = [];
    if (/원본 소스 어디에도 날짜/.test(txt)) sug.push(['4', '날짜가 기사에 없음 (목록에 날짜가 보이면 \'리스트에만 있음\'으로)']);
    else if (/날짜가[^\n]{0,20}(목록|리스트)에만 있/.test(txt)) sug.push(['13', '날짜가 리스트에만 있음']);
    if (/봇 차단|WAF|챌린지/.test(txt)) sug.push(['16', '차단 (서버 로그로 먼저 확인)']);
    if (/이미지 형식 기사|기사가 이미지로/.test(txt)) sug.push(['8', '이미지 형식 기사']);
    if (/인코딩 오류|UnicodeDecodeError/.test(txt)) sug.push(['11', '인코딩 오류']);
    return sug.filter(([v]) => { const c = document.querySelector('#spider-edit input[name="errors[]"][value="' + v + '"]'); return c && !c.checked; });
  }
  function errTagLinks(d) {
    for (const [v, nm] of errTagSuggest(d)) { const a = link('🏷️ 장애 꼬리표 추천: ' + nm + ' 체크', () => { const c = document.querySelector('#spider-edit input[name="errors[]"][value="' + v + '"]'); if (c && !c.checked) { c.click(); a.textContent = '✅ ' + nm + ' 체크함 (저장하면 장애 상태가 돼요)'; } }); }
  }
  function hookSave() {
    if (window.__woongSaveHook) return; window.__woongSaveHook = true;
    // 캡처 단계에서 읽기만 한다 (기본 동작·다른 처리기는 그대로)
    document.addEventListener('click', e => { const t = e.target && e.target.closest && e.target.closest('[control="save-spider"]'); if (t) onSave(); }, true);
  }
  function exportLog() {
    const log = ls.get(LOGK, []);
    if (!log.length) { alertLine('아직 쌓인 기록이 없어요.'); return; }
    const blob = new Blob([JSON.stringify({ src: 'woong-edit-log', exported: new Date().toISOString(), count: log.length, log, srvFail: ls.get(SFK, []) }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'woong-수정기록-' + new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, '') + '.json';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    alertLine('📤 ' + log.length + '건을 파일로 받았어요 (다운로드 폴더). 공개 저장소에는 올리지 마세요.');
    const c = btn('🗑 내보낸 기록 비우기', () => { ls.set(LOGK, []); alertLine('기록을 비웠어요.'); c.remove(); });
  }
  const alertLine = t => { const lg = P.querySelector('.logline'); if (lg) { lg.textContent = t; return; } let n = P.querySelector('.lnote'); if (!n) { n = document.createElement('div'); n.className = 'lnote'; n.style.cssText = 'margin:6px 0;padding:6px 8px;border-left:3px solid #fcd34d;font-size:12px'; const m = P.querySelector('.msg'); if (m) m.before(n); else P.appendChild(n); } n.textContent = t; };
  // ---- 🧠 학습 묶음: 지난번에 보낸 뒤로 쌓인 것만 — 사람이 고친 값(수정 기록), 👍 맞음(정답 사례), 🙋 못 찾은 값 → '도우미 성장 기록' 학습함에 붙여 넣는다 ----
  const MANK = 'woong_learn_manual', LSK = 'woong_learn_sent';
  const kstTs = t => { const m = String(t || '').match(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d)/); return m ? Date.parse(m[1] + 'T' + m[2] + ':00+09:00') || 0 : 0; };
  function learnBundle() {
    const since = ls.get(LSK, 0);
    const fixes = ls.get(LOGK, []).filter(e => (e.savedTs || kstTs(e.saved) || e.fillTs || 0) > since)
      .map(e => ({ cid: e.crawler, media: e.media || '', kind: e.kind || '', cms: e.cms || [], at: e.saved || '', ver: e.ver || '', d: (e.diffs || []).filter(x => (x.helper || '') !== (x.saved || '')).map(x => ({ i: x.item, h: x.helper || '', s: x.saved || '' })) }))
      .filter(x => x.d.length);
    const ok = ls.get(GK, []).filter(g => (g.ts || 0) > since && /사람/.test(g.why || '')).map(g => ({ cid: g.cid, media: g.media, url: g.url, cms: g.cms, start: g.start, parsed: g.parsed, fields: g.fields }));
    const miss = ls.get(MANK, []).filter(m => (m.ts || 0) > since);
    return { since, fixes, ok, miss, n: fixes.length + ok.length + miss.length };
  }
  function learnCopy() {
    const b = learnBundle(); if (!b.n) { alertLine('🧠 지난번 오후 5시 자동 저장 뒤로 새로 쌓인 학습 거리가 없어요.'); return; }
    const at = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
    const head = `[도우미 학습 묶음] ${at} · 고친 값 ${b.fixes.length}곳 · 맞음 ${b.ok.length}곳 · 못 찾음 ${b.miss.length}건 (📌 ${VER})`;
    const text = head + '\n이 글을 그대로 \'도우미 성장 기록\' 페이지의 🧠 학습함에 붙여 넣으세요.\n@@woong-learn@@' + JSON.stringify({ v: 1, at, ver: VER, fixes: b.fixes, ok: b.ok, miss: b.miss });
    // 직접 누른 복사는 '보냄' 표시를 하지 않는다 — 쌓인 기록은 그대로 남아 오후 5시 자동 저장(→ 아침 자동 학습)에 들어간다 (사용자 지시 2026.12.31)
    copyText(text, () => { learnRefresh(); alertLine('🧠 학습 묶음을 복사했어요 (' + b.n + '건). 기록은 지우지 않아 오후 5시 자동 저장에도 그대로 들어가요.'); });
  }
  // ⏰ 매일 오후 5시 자동 저장: 그날 쌓인 학습 거리를 '도우미_학습묶음_날짜_시각.txt'로 내려받는다 (다운로드 폴더)
  //   아침 8시 30분 예약 작업(Claude)이 다운로드 폴더의 이 파일을 읽어 학습한다. 📌 창이 5시에 열려 있으면 그때, 아니면 5시 뒤 처음 📌를 쓸 때(다음 날 아침 포함) 한 번
  //   내려받은 것은 '보냄'으로 쳐서 다음 파일·복사에 다시 넣지 않는다. 수정 기록 자체는 효과 수치·학습에 계속 쓰므로 지우지 않음(1000건 넘으면 원래대로 오래된 것부터 줄임)
  const LAK = 'woong_learn_auto';
  const learnCut = () => { const k = new Date(Date.now() + 9 * 3600000), d = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), 17) - 9 * 3600000; return Date.now() >= d ? d : d - 86400000; }; // 가장 최근의 오후 5시(한국 시각)
  function learnAuto() {
    try {
      if (ls.get(LAK, 0) >= learnCut()) return;
      // 전날(지난 저장 뒤) 작업 전부: 수정 기록 원본(값 그대로 저장·일괄 자동 저장·저장 후 수정 포함, 저장한 값 v), 정답 사례 전부(👍·미리보기·서버 대조, why), 🙋, 서버에서만 실패
      const b = learnBundle(), since = b.since, tOf = e => e.savedTs || kstTs(e.saved) || e.fillTs || 0;
      const log = ls.get(LOGK, []).filter(e => tOf(e) > since), gold = ls.get(GK, []).filter(g => (g.ts || 0) > since), srv = ls.get(SFK, []).filter(x => (x.ts || 0) > since);
      if (!b.n && !log.length && !gold.length && !srv.length) { ls.set(LAK, Date.now()); return; }
      const now = Date.now(), at = new Date(now + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
      const text = `[도우미 학습 묶음] ${at} · 고친 값 ${b.fixes.length}곳 · 맞음 ${b.ok.length}곳 · 못 찾음 ${b.miss.length}건 · 수정 기록 ${log.length}건 · 정답 사례 ${gold.length}건 · 서버만 실패 ${srv.length}건 (📌 ${VER}) · 오후 5시 자동 저장\n@@woong-learn@@` + JSON.stringify({ v: 2, at, ver: VER, auto: true, since, fixes: b.fixes, ok: b.ok, miss: b.miss, log, golden: gold, srvFail: srv });
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })); a.download = '도우미_학습묶음_' + at.replace(/[-:]/g, '').replace(' ', '_') + '.txt';
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      ls.set(LSK, now); ls.set(LAK, now); learnRefresh();
      alertLine('⏰ 오늘 작업 기록(수정 기록 ' + log.length + '건 · 정답 사례 ' + gold.length + '건 · 🙋 ' + b.miss.length + '건)을 다운로드 폴더에 저장했어요 (' + a.download + ') — 내일 아침 8시 30분에 자동으로 학습해요.');
    } catch (e) { }
  }
  // 📌 창이 열려 있으면 다음 오후 5시에 한 번 더 확인 (12시간 안일 때만)
  const learnTimer = () => { const next = learnCut() + 86400000, ms = next - Date.now(); if (ms > 0 && ms < 12 * 3600000) setTimeout(() => { if (document.body.contains(P)) learnAuto(); }, ms + 5000); };
  // 🙋 도우미가 못 찾은 값을 사람이 찾았을 때: 항목 + XPath(+메모)를 담아 두면 다음 학습 묶음에 들어간다
  function learnMissForm() {
    const old = P.querySelector('.learnf'); if (old) { old.remove(); return; }
    const f = document.createElement('div'); f.className = 'learnf';
    f.style.cssText = 'margin:8px 0;padding:8px;border:1px solid #4b5563;border-radius:8px;background:rgba(255,255,255,.04)';
    const OPT = ['title', 'author', 'inserted', 'content', 'category', 'emails', '파싱 링크', '시작 페이지', '기타'];
    f.innerHTML = '<b>🙋 도우미가 못 찾은 값 알려주기</b><div style="opacity:.8;font-size:12px;margin:2px 0 6px">직접 찾은 XPath를 담아 두면 다음 🧠 학습 묶음에 같이 들어가요.</div>' +
      '<select class="lf" style="width:100%;margin-bottom:4px;background:#111827;color:#f9fafb;border:1px solid #4b5563;border-radius:6px;padding:4px">' + OPT.map(o => '<option>' + o + '</option>').join('') + '</select>' +
      '<textarea class="lx" rows="3" placeholder="직접 찾은 XPath (여러 줄이면 줄마다)" style="width:100%;box-sizing:border-box;background:#111827;color:#f9fafb;border:1px solid #4b5563;border-radius:6px;padding:6px;font:12px monospace"></textarea>' +
      '<input class="lm" placeholder="메모 (선택) 예: 기사마다 위치가 달라요" style="width:100%;box-sizing:border-box;margin-top:4px;background:#111827;color:#f9fafb;border:1px solid #4b5563;border-radius:6px;padding:5px">' +
      '<div style="margin-top:6px;display:flex;gap:6px"><button type="button" class="la" style="padding:4px 12px;border:0;border-radius:6px;background:#22c55e;color:#06210f;font-weight:700;cursor:pointer">담기</button><button type="button" class="lc" style="padding:4px 12px;border:0;border-radius:6px;background:#374151;color:#f9fafb;cursor:pointer">닫기</button><span class="ls" style="font-size:12px;opacity:.85;align-self:center"></span></div>';
    // 누른 링크(맨 아래 줄) 바로 밑에 열고 그쪽으로 스크롤 — 예전엔 창 맨 위에 열려, 결과가 길면 안 보였음
    const lb = P.querySelector('.logbar'); if (lb) lb.after(f); else P.querySelector('.msg').before(f);
    try { f.scrollIntoView({ block: 'nearest' }); f.querySelector('.lx').focus({ preventScroll: true }); } catch (e) { }
    f.querySelector('.lc').onclick = () => f.remove();
    f.querySelector('.la').onclick = () => {
      const x = f.querySelector('.lx').value.trim(); if (!x) { f.querySelector('.ls').textContent = 'XPath를 넣어 주세요.'; return; }
      const L = ls.get(MANK, []); L.push({ cid: CID, media: mediaHost, url: mediaUrl, field: f.querySelector('.lf').value, x, memo: f.querySelector('.lm').value.trim(), cms: ((ls.get(BASEK, {})[CID]) || {}).cms || [], ts: Date.now() }); ls.set(MANK, L.slice(-500));
      f.querySelector('.ls').textContent = '✅ 담았어요 (보낼 것 ' + learnBundle().n + '건)'; learnRefresh(); f.querySelector('.lx').value = ''; f.querySelector('.lm').value = '';
    };
  }
  const learnLabel = () => { const n = learnBundle().n; return '🧠 학습 묶음 복사' + (n ? ' (' + n + '건)' : ''); };
  const learnRefresh = () => P.querySelectorAll('.lrnlink').forEach(a => { a.textContent = learnLabel(); });

  // 일괄 점검 대기열에서 열린 매체면 '닫기' 대신 대기열 버튼(다음 매체·새로 분석 등)을 단다 (점검 결과 버튼·🤖 Claude 요청은 그대로)
  let QNAV = null;
  const endBtns = () => { if (QNAV) QNAV(); else btn('닫기', () => P.remove()); };
  // 점검·채우기 결과 끝에 붙는 한 줄들: ① 설정 확인(경고만) ⑤ 구조 바뀜 — 문제가 있을 때만 보인다
  function extraBox(d) {
    const W = fitLint(current(), d.samples); if (W.length) P.querySelector('.msg').insertAdjacentHTML('beforeend', fitHTML(W));
    { const fw = d.kind === 'patch' ? fpNote(CID, d.fp) : null; if (fw) P.querySelector('.msg').insertAdjacentHTML('beforeend', '<div style="margin-top:6px;padding:5px 8px;border:1px solid #60a5fa;border-radius:6px;font-size:12px">🔄 <b>구조 바뀜</b> · 최근 점검 때와 사이트 ' + esc(fw.join('·')) + ' 칸 모양이 달라졌어요. 값이 이상하면 [🧭 새로 분석해서 전체 채우기]로 다시 찾으세요.</div>'); }
  }
  async function apply(d) {
    done = []; warn = []; clearBtns();
    const last = d.lastArticleText ? '<div style="margin:2px 0 6px">📅 <b>사이트 최종 기사</b>: ' + esc(d.lastArticleText) + '</div>' : '';
    // 사이트 경고(alert: 자체 기사 없음·AI 작성·봇 차단 등)는 빨간 상자로 맨 위에, 나머지(⚠️ 추출정보 확인 등)는 그 아래
    const rows = (d.report || []).filter(r => r.key !== 'last');
    // 신규(빈) 크롤러: '비어 있습니다' 문구 없이 채운 값만 (기존 크롤러는 그대로 자세히)
    const fresh = d.kind === 'patch' && rows.some(r => /^시작 페이지가 비어 있습니다/.test(r.detail || '')) && rows.some(r => /^필수 항목이 비어 있습니다/.test(r.detail || ''));
    const freshTxt = r => { if (!fresh || r.status !== 'fixed') return r.detail || ''; const t = String(r.detail || ''), ex = (t.match(/예: ([^)]*)\)/) || [])[1];
      if (/^기본값/.test(t)) return '기본값';
      const v = t.replace(/^(시작 페이지가 비어 있습니다|필수 항목이 비어 있습니다|비어 있던 항목 → 새로 찾음 \([^)]*\))\s*→\s*/, ''); return v + (ex && v !== t ? ' (예: ' + ex + ')' : ''); };
    const rep = rows.filter(r => r.status === 'alert').map(r => '<div style="margin:3px 0;padding:4px 6px;border-left:3px solid #ef4444;background:rgba(239,68,68,.15);color:#fca5a5"><b>' + esc(r.item) + '</b> ' + esc(r.detail || '') + '</div>').join('')
      + rows.filter(r => r.status !== 'alert').map(r => '<div>' + (fresh && r.status === 'fixed' ? '🆕' : ({ ok: '✅', bad: '❌', unknown: '❔', fixed: '🔧', warn: '⚠️' }[r.status] || '·')) + ' <b>' + esc(r.item) + '</b> ' + esc(freshTxt(r)) + '</div>').join('');
    // 바꿀 값이 없어도 ❌ 항목(접속 실패 등)이 있으면 '문제없음'처럼 보이지 않게
    const badRows = rows.filter(r => r.status === 'bad'), noConn = badRows.some(r => /접속 실패|접속하지 못|얻지 못했|분석하지 못했/.test(r.detail || ''));
    const head = noConn ? '❌ 점검 결과: 사이트에 접속하지 못해 점검을 끝내지 못했습니다' : badRows.length ? '⚠️ 점검 결과: 자동으로 고칠 값은 없지만 ❌ 항목을 확인해 주세요' : '✅ 점검 결과: 바꿀 것이 없습니다';
    const aiLink = () => { const probs = aiNeed(d).concat(reqMissing(current(), d).map(x => '필수 추출정보 없음: ' + x), badRows.map(r => r.item + ': ' + String(r.detail || '').split('\n')[0].slice(0, 120))); if (!probs.length) return;
      const a = link('🤖 Claude 요청 복사', () => copyText(claudeBundle({ cid: CID, mid: midOf(document), media: mediaHost, url: mediaUrl, cur: current(), problems: [...new Set(probs)].slice(0, 12), arts: d.samples || [] }), () => { a.textContent = '✅ 복사됨 — Claude에 붙여 넣으세요'; })); };
    const pathBtn = () => { if (d.pathSuggest) btn('🧭 새로 분석해서 전체 채우기 (' + d.pathSuggest.label + ')', () => start('new'), true); };
    if (d.kind === 'patch' && !Object.keys(d.changes || {}).length) { say('<b>' + head + '</b>' + last + reqBox(reqMissing(current(), d)) + cutBox(d) + optBox(optMissing(current(), d), d) + aiBox(aiNeed(d)) + (rep ? '<div style="margin-top:6px">' + rep + '</div>' : '')); extraBox(d); pathBtn(); endBtns(); link('📋 매핑 미리보기', pvClick); aiLink(); errTagLinks(d); return; }
    const fl = mkFill(document, $); done = fl.done; warn = fl.warn;
    try { if (d.kind === 'patch') await fl.fillPatch(d); else await fl.fillFull(d); }
    catch (e) { warn.push('채우는 중 오류: ' + (e.message || e)); }
    say('<b>' + (fresh ? '🆕 신규 크롤러 — 비어 있던 칸을 새로 채웠어요' : d.kind === 'patch' ? '🔧 점검해서 고쳤어요' : '✅ 도우미 결과로 채웠어요') + '</b> <span style="opacity:.75">[붙여넣기 ' + VER + ']</span>' + last + reqBox(reqMissing(current(), d)) + cutBox(d) + optBox(optMissing(current(), d), d) + aiBox(aiNeed(d)) +
      '<div style="margin-top:6px">✔ ' + esc(done.join(', ') || '-') + '</div>' +
      (warn.length ? '<div style="margin-top:4px;color:#fcd34d">⚠ ' + warn.map(esc).join('<br>⚠ ') + '</div>' : '') +
      (rep ? '<div style="margin-top:8px;border-top:1px solid #4b5563;padding-top:6px">' + rep + '</div>' : '') +
      '<div style="margin-top:8px">초록 테두리 칸을 확인한 뒤 <b>직접 [저장]</b>을 눌러 주세요.</div>' +
      '<div class="logline" style="margin-top:4px;opacity:.75">📝 저장하면 고친 부분이 수정 기록에 남아요 (도우미 개선용)</div>');
    keepBase(d.kind === 'patch' ? '점검' : '새 분석', d.cms);
    if (d.scorer && d.scorer.total) metric('sc', { cid: CID }, d.scorer.agree + '/' + d.scorer.total); // 채점기·규칙 일치율 (📈 효과 수치)
    pathBtn(); endBtns(); link('📋 매핑 미리보기', pvClick); aiLink(); errTagLinks(d);
    extraBox(d);
    { const L = srvLint(current()); if (L.some(x => x.hard)) { P.querySelector('.msg').insertAdjacentHTML('beforeend', '<div style="margin-top:6px;padding:6px 8px;border:1px solid #ef4444;border-radius:6px"><b>⛔ 서버 문법 검사</b>' + lintHTML(L) + '</div>'); if (L.some(x => x.hard && x.fix && x.fix !== x.r.val)) btn('🔧 서버 문법 고친 값 넣기', () => { const n = lintApply(L.filter(x => x.hard)); alertLine(n + '칸을 고쳤어요.'); }); } }
  }

  function start(mode) {
    if (!mediaUrl) { say('이 페이지에서 홈페이지 주소를 찾지 못했어요.'); return; }
    const job = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), mode, url: mediaUrl, origin: location.origin, current: mode === 'check' ? current() : null, learned: learnedOf(), scl: scLabelsOf(), golden: goldenOf() };
    const w = window.open(HELPER + '#woong=' + encodeURIComponent(JSON.stringify(job)), 'woong_helper');
    clearBtns();
    if (!w) { say('팝업이 막혔어요. 주소창 오른쪽의 팝업 차단 아이콘에서 이 사이트를 허용한 뒤 다시 눌러 주세요.'); return; }
    say('도우미 창에서 ' + (mode === 'check' ? '지금 설정을 점검' : '분석') + ' 중… <span style="opacity:.7">(보통 20~60초)</span><div class="prog" style="opacity:.75;margin-top:4px"></div>');
    const to = setTimeout(() => { window.removeEventListener('message', onMsg); say('도우미에서 결과가 오지 않았어요.<br>· 도우미 창에 결과가 나왔다면 그 창의 <b>[📋 결과 복사]</b>를 누른 뒤 여기서 📌를 다시 눌러 주세요.<br>· 도우미 창이 열리지 않았다면 CrawlerHelper.exe를 켜고 다시 눌러 주세요.'); btn('닫기', () => P.remove()); }, 240000);
    const onMsg = async e => {
      if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(e.origin)) return;
      const d = e.data; if (!d || d.src !== 'woong-helper' || d.job !== job.id) return;
      if (d.type === 'progress') { const pg = P.querySelector('.prog'); if (pg) pg.textContent = d.message; return; }
      clearTimeout(to); window.removeEventListener('message', onMsg);
      if (d.type === 'error') { say('❌ ' + esc(d.message)); btn('닫기', () => P.remove()); return; }
      try { window.focus(); } catch (er) { }
      await apply(d);
    };
    window.addEventListener('message', onMsg);
  }

  // ---- 여러 크롤러 일괄 점검 (읽기만) → 고칠 매체 대기열 ----
  //   크롤러 설정 페이지를 숨은 창으로 하나씩 열어 값만 읽고, 도우미 창에 점검을 맡긴다. 저장·수정은 하지 않는다.
  //   대기열: 고를 매체의 점검 결과를 이 브라우저에 보관 → 그 크롤러 설정 페이지에서 📌를 누르면 채워 주고, 저장은 사람이 직접
  const BK = 'woong_batch', QK = 'woong_queue', EDIT = id => '/admin/crawler/edit/' + id;
  // 기다리기: 이 탭이 뒤로 가 있어도(미리보기 새 탭을 보는 중 등) 크롬이 타이머를 1분에 한 번으로 늦추지 않게 작업자(Worker) 타이머를 쓴다
  const WT = (() => { try { const w = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'], { type: 'text/javascript' }))); let n = 0; const m = new Map(); w.onmessage = e => { const f = m.get(e.data); if (f) { m.delete(e.data); f(); } }; return ms => new Promise(r => { const id = ++n; m.set(id, r); w.postMessage([id, ms]); }); } catch (e) { return null; } })();
  const sleep = ms => WT ? WT(ms) : new Promise(r => setTimeout(r, ms));
  const idsFrom = t => [...new Set((String(t).match(/(?:\/edit\/)?\d{2,8}/g) || []).map(x => x.replace(/\D/g, '')))];
  const kst = t => new Date(t + 9 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
  const copyText = (t, ok) => { const fb = () => { const x = document.createElement('textarea'); x.value = t; x.setAttribute('readonly', ''); x.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0'; const sy = window.scrollY; document.body.appendChild(x); x.focus({ preventScroll: true }); x.select(); try { document.execCommand('copy'); } catch (e) { } x.remove(); window.scrollTo(0, sy); }; (navigator.clipboard ? navigator.clipboard.writeText(t).catch(fb) : Promise.resolve(fb())).then(() => ok && ok()); };
  // ---- 효과 수치용 기록: 미리보기·서버 대조 결과 (이 브라우저에만, 최근 3000건) ----
  const MK = 'woong_metrics';
  const metric = (k, it, st) => { const m = ls.get(MK, []); m.push({ ts: Date.now(), k, cid: it.cid, st }); ls.set(MK, m.slice(-3000)); };
  // ---- 🤖 Claude 요청 꾸러미: 도우미가 못 찾은 매체를 한 번에 맡길 수 있게 (붙여 넣은 답을 저장하면 수정기록 학습으로 이어짐) ----
  const FNAME = { 1: 'title', 2: 'author', 3: 'inserted', 5: 'content', 6: 'email', 7: 'category', 10: 'nocontent', 14: 'cfemails' };
  function claudeBundle(o) {
    const c = o.cur || {}, L = [];
    L.push('[크롤러 추출정보 재점검 요청]');
    L.push('매체: ' + (o.media || '') + (o.url ? ' (' + o.url + ')' : ''));
    L.push('크롤러 설정: ' + location.origin + EDIT(o.cid) + (o.mid ? ' · 미디어 번호 ' + o.mid : ''));
    L.push('', '문제:'); (o.problems && o.problems.length ? o.problems : ['도우미가 값을 확실히 찾지 못함']).forEach(p => L.push('- ' + p));
    L.push('', '지금 설정:');
    L.push('필드 입력방식: ' + ({ 1: '일반', 2: 'Gate 패턴' }[String(c.spiderTypeID)] || c.spiderTypeID || '-'));
    if (String(c.spiderTypeID) === '2') L.push('Gate URL: ' + (c.urlPattern || '') + ' (' + (c.startNo || '') + '~' + (c.endNo || '') + ')'); else (c.startUrls || []).forEach(u => L.push('시작 페이지: ' + u));
    (c.parsed || []).forEach(p => L.push('파싱 링크(' + p.type + '): ' + p.val));
    [1, 2, 3, 5, 7, 6, 14, 10].forEach(k => (c.fields || []).filter(f => String(f.type) === String(k)).forEach(f => L.push(FNAME[k] + ': ' + f.val)));
    const on = ['ajaxArticle', 'ajaxStartUrl', 'ajaxGate'].filter(k => c[k]); if (on.length) L.push('AJAX: ' + on.join(', '));
    if (c.userAgent) L.push('User Agent: ' + c.userAgent);
    const arts = [...new Set((o.arts || []).filter(Boolean))].slice(0, 3);
    if (arts.length) { L.push('', '확인용 기사:'); arts.forEach(u => L.push('- ' + u)); }
    L.push('', '요청: 위 기사들을 직접 열어 문제 항목의 XPath를 다시 찾아 주세요. 프로젝트 지침대로 title, author, inserted, content, category, email 순서로, 단순한 XPath로, 실제 기사에 돌려 확인한 값만 주세요.');
    return L.join('\n');
  }
  // ---- 🖥️ 서버 로그 대조: 서버에서 spdown …; scrapy crawl sp번호 결과를 붙여 넣으면 기사별 값을 꺼낸다 (서버에 접속하지 않음) ----
  const pyVal = (b, key) => {
    const i = b.indexOf("'" + key + "': "); if (i < 0) return null;
    let j = i + key.length + 4, out = '', got = false;
    for (;;) {
      while (/\s/.test(b[j] || '')) j++;
      const q = b[j]; if (q !== "'" && q !== '"') break;
      j++; while (j < b.length && b[j] !== q) { if (b[j] === '\\') { const n = b[j + 1]; out += n === 'n' ? '\n' : n === 't' ? '\t' : n; j += 2; } else out += b[j++]; }
      if (j >= b.length) return got || out ? out : null; // 로그가 중간에 잘림
      j++; got = true;
    }
    if (got) return out;
    const m = b.slice(j).match(/^[^,\n}]+/); return m ? m[0].trim() : null;
  };
  function parseSrvLog(text) {
    const T = String(text || '').replace(/\r/g, ''), items = [], per = {}, spAll = [...new Set((T.match(/\bsp(\d{3,})\b/g) || []).map(x => x.slice(2)))];
    const P0 = k => per[k] || (per[k] = { dup: 0, old: 0, fail: 0, nolink: 0, err: 0, codes: {} });
    const re = /Scraped from <(\d{3}) (https?:\/\/[^>\s]+)>\n/g; let m;
    while ((m = re.exec(T))) {
      const rest = T.slice(m.index + m[0].length), end = rest.search(/\n\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \[/), b = end < 0 ? rest : rest.slice(0, end);
      const num = k => { const v = pyVal(b, k); return v === null || v === 'None' ? null : v; };
      const sps = [...T.slice(Math.max(0, m.index - 4000), m.index).matchAll(/\bsp(\d{3,})\b/g)], sp = sps.length ? sps[sps.length - 1][1] : '';
      items.push({ url: m[2], media: String(num('media') || sp || (spAll.length === 1 ? spAll[0] : '')), title: num('title'), author: num('authors'), inserted: num('inserted'), email: num('emails'), len: num('charLen') !== null ? +num('charLen') : null, cut: end < 0 && !/'videoExist'/.test(b) });
    }
    for (const ln of T.split('\n')) {
      const sp = (ln.match(/\[sp(\d+)\]/) || [])[1]; if (!sp) continue; const p = P0(sp);
      if (/Skip Already Gathered/.test(ln)) p.dup++; else if (/Skip Old News/.test(ln)) p.old++; else if (/Please check following fields/.test(ln)) p.fail++; else if (/Available Link Not Found/.test(ln)) p.nolink++; else if (/\bERROR\b|Traceback/.test(ln)) p.err++;
    }
    for (const c of T.matchAll(/Crawled \((\d{3})\)/g)) { const sp = spAll.length === 1 ? spAll[0] : '?'; const p = P0(sp); p.codes[c[1]] = (p.codes[c[1]] || 0) + 1; }
    return { items, per, spAll };
  }
  const nrmU = u => { try { const x = new URL(u); return (x.host.replace(/^www\./, '') + decodeURIComponent(x.pathname).replace(/\/$/, '') + x.search).toLowerCase(); } catch (e) { return String(u || '').toLowerCase(); } };
  const ymdhm = v => { const m = String(v || '').match(/(\d{4})\D{1,3}(\d{1,2})\D{1,3}(\d{1,2})\D{1,12}?(\d{1,2}):(\d{2})/); return m ? [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0'), m[4].padStart(2, '0'), m[5]].join('') : ''; };
  const sp1 = v => String(v || '').replace(/\s+/g, ' ').trim();
  // 미리보기 한 매체(it)와 서버 로그를 맞춰 본다 → it.srv = { st: ok|warn|fail|none, n, lines }
  function srvCompare(it, L) {
    const mine = L.items.filter(x => x.media === String(it.mid)), p = L.per[String(it.mid)] || { dup: 0, old: 0, fail: 0, nolink: 0, err: 0, codes: {} };
    if (!mine.length && !L.per[String(it.mid)]) return null;
    const cur = it.cur || {}, has = k => (cur.fields || []).some(f => String(f.type) === String(k));
    const arts = ((it.pv || {}).arts || []), byUrl = {}; arts.forEach(a => { byUrl[nrmU(a.url)] = a; });
    const bad = [], warn = [], seen = new Set();
    for (const x of mine) {
      if (seen.has(x.url)) continue; seen.add(x.url);
      const tag = '기사 ' + x.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 50);
      if (!x.title && !x.cut) bad.push(tag + ': title 없음');
      if (x.inserted === null && !x.cut) bad.push(tag + ': inserted 없음');
      if (has(2) && (x.author === 'unknown' || (x.author === null && !x.cut))) bad.push(tag + ': author 못 뽑음 (unknown)');
      if (x.len !== null && x.len < 150) warn.push(tag + ': 본문이 짧음 (' + x.len + '자)');
      if ((has(6) || has(14)) && x.email === null && !x.cut) warn.push(tag + ': email 없음');
      const a = byUrl[nrmU(x.url)]; if (!a || !a.v) continue;
      if (x.title && a.v.title && sp1(x.title) !== sp1(a.v.title)) warn.push(tag + ': title이 미리보기와 다름');
      const t1 = ymdhm(x.inserted), t2 = ymdhm(a.v.inserted); if (t1 && t2 && t1 !== t2) warn.push(tag + ': inserted가 미리보기와 다름 (' + x.inserted + ' / ' + a.v.inserted + ')');
      if (x.len && a.v.len && Math.abs(x.len - a.v.len) / Math.max(x.len, a.v.len) > 0.3) warn.push(tag + ': 본문 길이 차이 (서버 ' + x.len + '자 / 미리보기 ' + a.v.len + '자)');
      if (x.author && x.author !== 'unknown' && a.v.author && !sp1(a.v.author).includes(sp1(x.author)) && !sp1(x.author).includes(sp1(a.v.author))) warn.push(tag + ': author가 미리보기와 다름 (' + x.author + ' / ' + a.v.author + ')');
    }
    const n = seen.size, codes = Object.entries(p.codes).filter(([c]) => !/^(200|301|302)$/.test(c));
    if (p.fail) bad.push('추출 실패 ' + p.fail + '건 (Please check following fields)');
    if (p.nolink && !n) bad.push('기사 링크를 못 찾음 (Available Link Not Found)');
    if (p.err) warn.push('ERROR·Traceback ' + p.err + '줄');
    if (codes.length) (n ? warn : bad).push('응답 ' + codes.map(([c, k]) => c + '×' + k).join(' '));
    let st = bad.length ? 'fail' : warn.length ? 'warn' : n ? 'ok' : 'none';
    const head = n ? '새 기사 ' + n + '건 수집' + (p.dup ? ' · 이미 수집 ' + p.dup + '건' : '') + (p.old ? ' · 오래된 기사 ' + p.old + '건' : '') : (p.dup ? '새 기사 없음 · 이미 수집 ' + p.dup + '건 → 비교할 기사가 없어요' : p.old ? '모두 오래된 기사로 건너뜀 ' + p.old + '건' : '수집된 기사 없음');
    if (!n && !bad.length && p.old && !p.dup) st = 'warn';
    return { st, n, head, lines: bad.concat(warn), ts: Date.now() };
  }
  // '뉴스 > 데이터' 화면을 통째로 복사해 붙인 글자와 미리보기 기사를 맞춰 본다 (화면 형식에 기대지 않고, 미리보기 기사 제목을 글자에서 찾은 뒤 그 근처에서 게재시간·기자명을 확인)
  function dataCompare(it, text) {
    const T = sp1(text), arts = ((it.pv || {}).arts || []).filter(a => a.v && a.v.title && sp1(a.v.title).length >= 6);
    if (!arts.length) return null;
    const found = arts.map(a => ({ a, i: T.indexOf(sp1(a.v.title).slice(0, 40)) })).filter(z => z.i >= 0).sort((x, y) => x.i - y.i);
    if (!found.length) return null;
    const bad = [], warn = [], has = k => ((it.cur || {}).fields || []).some(f => String(f.type) === String(k));
    found.forEach((z, k) => {
      const prev = found[k - 1], seg = T.slice(prev ? prev.i + sp1(prev.a.v.title).length : Math.max(0, z.i - 200), Math.min(T.length, found[k + 1] ? found[k + 1].i : z.i + 400)), tag = '기사 ' + String(z.a.url).replace(/^https?:\/\/[^/]+/, '').slice(0, 50);
      const t2 = ymdhm(z.a.v.inserted); if (t2) { const ds = (seg.match(/\d{4}\D{1,3}\d{1,2}\D{1,3}\d{1,2}\D{1,12}?\d{1,2}:\d{2}/g) || []).map(ymdhm); if (ds.length && !ds.includes(t2)) warn.push(tag + ': inserted가 미리보기와 다름 (화면 근처 ' + [...new Set(ds)].slice(-2).map(d => d.replace(/(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)/, '$1-$2-$3 $4:$5')).join(' · ') + ' / 미리보기 ' + z.a.v.inserted + ')'); }
      const au = sp1(z.a.v.author).replace(/\s*(기자|특파원|에디터|통신원).*$/, ''); if (has(2) && au && au.length >= 2 && au.length <= 10 && !seg.includes(au)) warn.push(tag + ': author가 화면에 안 보임 (' + au + ')');
    });
    const miss = arts.length - found.length; if (miss) warn.push('미리보기 기사 ' + arts.length + '건 중 ' + miss + '건은 붙여 넣은 화면에 없음 (아직 수집 전이거나 다른 쪽에 있음)');
    const st = bad.length ? 'fail' : warn.length ? 'warn' : 'ok';
    return { st, n: found.length, head: '뉴스 > 데이터 화면에서 미리보기 기사 ' + found.length + '건 찾음', lines: bad.concat(warn), ts: Date.now(), src: 'data' };
  }
  // 'PC에서는 됐는데 서버에서 안 됨'을 유형별로 모아 규칙 수정 근거로 쓴다 (이 PC 'woong_srvfail', 최근 300건 · 수정기록 내보내기에 같이 담김)
  const SFK = 'woong_srvfail';
  function srvType(it, line) {
    const cur = it.cur || {}, CODE = { title: 1, author: 2, inserted: 3, content: 5, email: 6 };
    const fk = (line.match(/\b(title|author|inserted|email)\b/) || [])[1] || (/본문/.test(line) ? 'content' : '');
    const xs = fk ? (cur.fields || []).filter(f => String(f.type) === String(CODE[fk])).map(f => f.val || '').join(' ') : (cur.parsed || []).map(p => p.val || '').join(' ');
    if (/응답 [45]\d\d|링크를 못 찾음|Available Link/.test(line)) return /tbody/.test(xs) ? 'tbody' : '접속·차단';
    if (/tbody/.test(xs)) return 'tbody';
    if (/본문이 짧음|본문 길이 차이/.test(line)) return cur.ajaxArticle ? 'AJAX' : '본문(AJAX 의심)';
    if (/inserted/.test(line)) return '게재시간';
    if (/author/.test(line)) return '기자명';
    if (/title/.test(line)) return '제목';
    if (/추출 실패/.test(line)) return cur.ajaxArticle ? 'AJAX' : '추출 실패';
    return '기타';
  }
  function srvFailLog(it, r) {
    if (!r || r.st === 'ok' || !it.pv || it.pv.status !== 'ok') return [];
    const add = r.lines.filter(l => !/^미리보기 기사 \d+건 중|^ERROR·Traceback/.test(l)).map(l => ({ ts: Date.now(), cid: it.cid, mid: it.mid, media: it.media, type: srvType(it, l), line: String(l).slice(0, 200), src: r.src || 'log' }));
    const L = ls.get(SFK, []).filter(x => !(x.cid === it.cid && add.some(y => y.line === x.line))); ls.set(SFK, L.concat(add).slice(-300)); return add;
  }
  const FIXN = { start: '시작 페이지·파싱 링크', uniq: '기사 고유키', ignore: '비교 제외키', ajaxArticle: 'AJAX(Article)', allowNoTitleAuthor: '직책 없는 언론인 맵핑', minCrawlDays: '최소 크롤링 분량 2일', parsedVal: '파싱 링크 범위', cycle: '크롤링 주기 1시간', domains: '허용 도메인 추가', startWithPost: 'POST 시작 해제', ajaxStartUrl: 'AJAX(StartUrl) 해제', ajaxGate: 'AJAX(Gate) 해제' };
  const fixNames = d => { const c = d.changes || {}; return Object.keys(c).flatMap(k => k === 'fields' ? (c.fields || []).map(f => f.name) : [FIXN[k] || k]); };
  const stOf = (d, cur) => {
    const rows = (d.report || []).filter(r => r.key !== 'last'), bad = rows.filter(r => r.status === 'bad');
    if (reqMissing(cur, d).length) return 'need';
    if (bad.some(r => /접속 실패|접속하지 못|얻지 못했|분석하지 못했/.test(r.detail || ''))) return 'conn';
    if (fixNames(d).length) return 'fix';
    if (bad.length) return 'bad';
    if (rows.some(r => r.status === 'alert' || r.status === 'warn')) return 'warn';
    if (rows.some(r => r.status === 'unknown') && !rows.some(r => r.status === 'ok')) return 'skip';
    return 'ok';
  };
  const ST = { saved: ['💾', '저장함'], need: ['🚨', '필수값 없음'], fix: ['🔧', '고칠 값 있음'], bad: ['❌', '확인 필요'], conn: ['❌', '접속 실패'], warn: ['⚠️', '주의'], ok: ['✅', '이상 없음'], skip: ['❔', '점검 안 됨'], cut: ['⏭', '거름'], err: ['❌', '점검 못 함'] };
  const slim = d => ({ src: 'woong-helper', v: 1, kind: 'patch', fp: d.fp || null, media: d.media, changes: d.changes || {}, memo: d.memo || '', lastArticleText: d.lastArticleText || '', samples: (d.samples || []).slice(0, 3), cms: (d.cms || []).slice(0, 5), pathSuggest: d.pathSuggest || null, report: (d.report || []).map(r => ({ item: r.item, status: r.status, detail: String(r.detail || '').slice(0, 400), key: r.key })) });
  // 결과 표 칸: 신뢰도는 따로 배지로 — 90 이상은 크게 초록, 70~89 노랑, 70 미만 회색 (복사용 글자는 whyOf 그대로)
  const trustBadge = it => { if (!(it.st === 'fix' && it.d)) return ''; const t = trustOf(it), s = t.s;
    const st = s >= 90 ? 'background:#16a34a;color:#fff;font-size:14px;padding:2px 9px' : s >= 70 ? 'background:#fbbf24;color:#1a1200;font-size:12.5px;padding:1px 7px' : 'background:#4b5563;color:#e5e7eb;font-size:12px;padding:1px 6px';
    return ' <span style="display:inline-block;border-radius:999px;font-weight:800;white-space:nowrap;' + st + '" title="' + esc(t.why.join(', ') || '감점 없음') + '">' + (s >= 90 ? '★ ' : '') + '신뢰도 ' + s + '</span>' + (t.why.length ? '<span style="opacity:.75;font-size:11.5px"> (' + esc(t.why.join(', ')) + ')</span>' : ''); };
  const whyHTML = it => esc(String(whyMain(it) + ((it.opt || []).length && it.st !== 'err' ? ' · 권장값 없음: ' + it.opt.join(', ') : '')).slice(0, 200)) + trustBadge(it);
  const whyOf = it => whyMain(it) + ((it.opt || []).length && it.st !== 'err' ? ' · 권장값 없음: ' + it.opt.join(', ') : '') + (it.st === 'fix' && it.d ? (t => ' · 신뢰도 ' + t.s + (t.why.length ? ' (' + t.why.join(', ') + ')' : ''))(trustOf(it)) : '');
  const whyMain = it => it.saveErr ? '자동 저장 안 함: ' + it.saveErr : it.st === 'saved' ? '저장: ' + (it.savedDone || []).join(', ') : it.st === 'need' ? '없음: ' + (it.req || []).join(', ') + (it.d && fixNames(it.d).length ? ' (도우미가 고칠 값: ' + fixNames(it.d).join(', ') + ')' : '') : it.st === 'err' || it.st === 'cut' ? it.msg : it.st === 'fix' ? fixNames(it.d).join(', ') : (((it.d && it.d.report) || []).find(r => r.status === 'bad' || r.status === 'alert' || r.status === 'warn' || r.status === 'unknown') || {}).detail || '';
  // 다른 크롤러 설정 페이지를 숨은 창(같은 사이트)으로 열어 화면이 다 그려진 뒤 값을 읽는다
  const openCrawler = cid => new Promise((ok, no) => {
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:900px;visibility:hidden';
    const t0 = Date.now(); let seen = 0;
    const fail = e => { f.remove(); no(e); };
    f.src = EDIT(cid); document.body.appendChild(f);
    (async () => {
      for (;;) {
        await sleep(300);
        let d; try { d = f.contentDocument; } catch (e) { return fail(new Error('설정 페이지를 읽을 수 없습니다')); }
        const ready = d && d.readyState === 'complete' && d.location.href !== 'about:blank';
        if (ready && d.querySelector('#spider-edit')) { if (!seen) seen = Date.now(); else if (Date.now() - seen > 900) return ok({ f, doc: d, win: f.contentWindow }); }
        else if (ready && Date.now() - t0 > 8000) return fail(new Error('크롤러 설정 화면이 아닙니다 (없는 번호이거나 로그인이 풀렸을 수 있음)'));
        if (Date.now() - t0 > 30000) return fail(new Error('설정 페이지가 30초 안에 열리지 않았습니다'));
      }
    })();
  });
  const midOf = doc => String((doc.querySelector('#spider-edit [name="mediaID"]') || {}).value || '').trim();
  const readCrawler = async cid => { const o = await openCrawler(cid); try { const a = o.doc.querySelector('#sp-media-url'); return { mediaUrl: (a && a.href) || '', current: snap(o.doc), mid: midOf(o.doc) }; } finally { o.f.remove(); } };
  // 일괄 자동 저장 한 건: 숨은 창으로 설정 페이지를 열어 점검 결과를 채우고, 그 페이지의 저장 검사(spider.checkValid)를 통과하면 그 페이지와 같은 방식으로 저장 요청
  async function saveOne(cid, d) {
    const o = await openCrawler(cid);
    try {
      const w = o.win, $w = w.jQuery;
      if (!$w || !w.spider || typeof w.spider.checkValid !== 'function' || typeof w.spider.getFormData !== 'function') throw new Error('설정 화면의 저장 기능을 찾지 못했습니다');
      const before = snap(o.doc), fl = mkFill(o.doc, $w);
      await fl.fillPatch(d);
      if (fl.warn.length) throw new Error('채우는 중 문제: ' + fl.warn.join(' / '));
      const after = snap(o.doc), miss = reqMissing(after, null);
      if (miss.length) throw new Error('필수 추출정보 없음: ' + miss.join(', '));
      { const L = srvLint(after).filter(x => x.hard); if (L.length) throw new Error('서버 문법 검사: ' + L.map(x => x.r.name + ' — ' + x.msg).join(' / ')); }
      const chk = w.spider.checkValid();
      if (chk !== true) throw new Error('저장 검사 실패: ' + String(chk).replace(/<br\s*\/?>/g, ' / ').replace(/<[^>]+>/g, ''));
      const data = await new Promise((res, rej) => { const x = $w.post('/admin/spider/ajax', { action: 'save', saved: w.spider.getFormData() }, res, 'json'); if (x && x.fail) x.fail(() => rej(new Error('저장 요청이 실패했습니다'))); setTimeout(() => rej(new Error('저장 응답이 30초 안에 오지 않았습니다')), 30000); });
      if (!data || data.result !== 'success') throw new Error('저장 실패: ' + ((data && data.error) || '응답 없음'));
      return { before, after, done: fl.done, mid: midOf(o.doc) };
    } finally { o.f.remove(); }
  }
  // 매핑 미리보기 [✅ 활성으로 저장]: 숨은 창으로 설정 페이지를 열어 '활성'만 체크하고 그 페이지 방식대로 저장한다 (다른 값은 건드리지 않음)
  async function activateOne(cid) {
    const o = await openCrawler(cid);
    try {
      const w = o.win, $w = w.jQuery;
      if (!$w || !w.spider || typeof w.spider.checkValid !== 'function' || typeof w.spider.getFormData !== 'function') throw new Error('설정 화면의 저장 기능을 찾지 못했습니다');
      const l = [...o.doc.querySelectorAll('#spider-edit label')].find(x => x.textContent.replace(/\s+/g, '') === '활성'), box = l && l.querySelector('input[type="checkbox"]');
      if (!box) throw new Error('설정 화면에서 활성 칸을 찾지 못했습니다');
      const syncHere = () => { try { if (!onEdit || String(cid) !== String(CID)) return; const hl = [...document.querySelectorAll('#spider-edit label')].find(x => x.textContent.replace(/\s+/g, '') === '활성'), hb = hl && hl.querySelector('input[type="checkbox"]'); if (hb && !hb.checked) { hb.checked = true; if ($) $(hb).trigger('change'); mark(hb.parentElement); } } catch (e) { } };
      if (box.checked) { syncHere(); return { already: true }; }
      const before = snap(o.doc);
      $w(box).prop('checked', true).trigger('change');
      if (!box.checked) throw new Error('활성 칸을 체크하지 못했습니다');
      const chk = w.spider.checkValid();
      if (chk !== true) throw new Error('저장 검사 실패: ' + String(chk).replace(/<br\s*\/?>/g, ' / ').replace(/<[^>]+>/g, ''));
      const data = await new Promise((res, rej) => { const x = $w.post('/admin/spider/ajax', { action: 'save', saved: w.spider.getFormData() }, res, 'json'); if (x && x.fail) x.fail(() => rej(new Error('저장 요청이 실패했습니다'))); setTimeout(() => rej(new Error('저장 응답이 30초 안에 오지 않았습니다')), 30000); });
      if (!data || data.result !== 'success') throw new Error('저장 실패: ' + ((data && data.error) || '응답 없음'));
      const t = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' '), lg = ls.get(LOGK, []);
      lg.push({ crawler: cid, media: '', filled: t, saved: t, kind: '활성 체크', ver: VER, same: true, diffs: [{ item: '활성', helper: '체크', saved: '체크', before: before.active ? '체크' : '' }], fillTs: Date.now() }); ls.set(LOGK, lg.slice(-1000));
      syncHere(); // 이 화면에서 아직 저장 안 한 값이 있어도, 나중에 이 화면에서 저장할 때 활성이 풀리지 않게
      return { done: true };
    } finally { o.f.remove(); }
  }
  // 자동 저장 신뢰도 (100점에서 깎음): 시작 페이지·파싱 링크 교체, 많이 바뀐 추출정보, 본문 교체, 원본으로 확인 못 한 항목, 주의, 일부 기사에서만 나온 새 값
  //   70점 미만은 자동 저장하지 않고 하나씩 확인 (예: 통영인뉴스처럼 메뉴·버튼을 잘못 잡아 여러 칸이 한꺼번에 바뀌는 경우를 거름)
  const trustOf = it => {
    const d = it.d; if (!d) return { s: 0, why: [] };
    const rp = d.report || [], ch = d.changes || {}, fs = ch.fields || [], why = []; let s = 100;
    const fresh = it.fresh || rp.some(r => /시작 페이지가 비어 있습니다|필수 항목이 비어 있습니다/.test(r.detail || '')); // 빈 크롤러를 새로 채우는 경우는 다 바뀌는 게 정상
    if (ch.start && !fresh) { s -= 20; why.push('시작 페이지·파싱 링크 바뀜'); }
    if (fs.length >= 4 && !fresh) { s -= 10 * (fs.length - 3); why.push('추출정보 ' + fs.length + '개 바뀜'); }
    if (fs.some(f => f.name === 'content') && !fresh) { s -= 10; why.push('본문 바뀜'); }
    const unk = rp.filter(r => r.status === 'unknown' && /^f\d/.test(r.key || '')).length; if (unk) { s -= 15 * unk; why.push('원본으로 확인 못 한 항목 ' + unk + '개'); }
    const wn = rp.filter(r => r.status === 'warn').length; if (wn) { s -= 10 * wn; why.push('주의 ' + wn + '개'); }
    if (rp.some(r => /\(추정 · 기사끼리/.test(r.detail || ''))) { s -= 100; why.push('추정 값(기사끼리 맞대어 만든 XPath) — 사람이 확인'); }
    const part = rp.filter(r => r.status === 'fixed' && (m => m && +m[2] < +m[1])(String(r.detail || '').match(/새로 찾음 \(기사 (\d+)건 중 (\d+)건/))).length; if (part) { s -= 10 * part; why.push('일부 기사에서만 나온 새 값 ' + part + '개'); }
    return { s: Math.max(0, s), why };
  };
  // 알림 중 저장을 막지 않는 것: 요청 간격 알림(잠시 쉬었다 다시 받아 분석은 끝남), AJAX(Article) 필요 알림인데 이번에 체크하거나 이미 체크된 경우
  const softAlert = (r, it) => /요청을 짧은 시간에 여러 번/.test(r.detail || '') || (/AJAX 렌더링\(Article\)/.test(r.detail || '') && ((it.d.changes || {}).ajaxArticle || it.ajaxOn));
  const canAuto = it => it.st === 'fix' && it.d && !it.saved && !(it.ai || []).length && !(it.req || []).length && !(it.d.report || []).some(r => r.status === 'alert' && !softAlert(r, it)) && trustOf(it).s >= 70;
  async function runSave(res, ids) {
    clearBtns(); let stop = false, fails = 0; const sb = btn('■ 멈추기 (여기까지 결과 보기)', () => { stop = true; sb.textContent = '지금 매체까지만 하고 멈춰요…'; });
    for (let i = 0; i < ids.length && !stop; i++) {
      const it = res.items.find(x => x.cid === ids[i]); if (!it || !it.d) continue;
      say('<b>💾 일괄 저장 ' + (i + 1) + '/' + ids.length + '</b> · 크롤러 ' + esc(it.cid) + ' ' + esc(it.media || '') + '<div style="opacity:.75;margin-top:4px">설정 페이지를 열어 고칠 값을 채우고 저장 검사 후 저장하는 중</div>');
      try {
        const r = await saveOne(it.cid, it.d);
        it.st = 'saved'; it.saved = Date.now(); it.savedDone = r.done; delete it.saveErr; fails = 0; if (/^\d+$/.test(r.mid || '')) it.mid = r.mid;
        const bk = ls.get('woong_batch_backup', []); bk.push({ cid: it.cid, media: it.media, ts: it.saved, before: r.before, after: r.after }); ls.set('woong_batch_backup', bk.slice(-200));
        const b = flat(r.before), a = flat(r.after), diffs = Object.keys({ ...b, ...a }).filter(k => (b[k] || '').trim() !== (a[k] || '').trim()).map(k => ({ item: k, helper: (a[k] || '').trim(), saved: (a[k] || '').trim(), before: (b[k] || '').trim() }));
        const lg = ls.get(LOGK, []), t = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
        lg.push({ crawler: it.cid, media: it.media, filled: t, saved: t, kind: '일괄 자동 저장', ver: VER, same: true, diffs, fillTs: it.saved, savedTs: it.saved, cms: (it.d && it.d.cms) || [], v: xsnap(a) }); ls.set(LOGK, lg.slice(-1000));
        // 일괄 저장 값을 이 크롤러의 '도우미 값'으로 기억 → 나중에 이 설정 페이지에서 📌를 열고 사람이 고쳐 저장하면 '일괄 저장 후 수정'으로 차이가 남는다
        //   (지금까지는 일괄 저장 기록이 늘 '같음'이라, 저장 뒤 사람이 고친 오류(예: 통영인뉴스 category //button[@class="login_btn"])가 기록에 안 보였음)
        { const all = ls.get(BASEK, {}); all[it.cid] = { ts: it.saved + 1, kind: '일괄 저장 후 수정', media: it.media, v: a, cms: (it.d && it.d.cms) || [] }; const ids = Object.keys(all).sort((x, y) => all[y].ts - all[x].ts); ids.slice(300).forEach(k => delete all[k]); ls.set(BASEK, all); }
      } catch (e) { it.saveErr = String(e.message || e).slice(0, 300); if (++fails >= 3) { stop = true; it.saveErr += ' (연속 3번 실패해서 멈춤)'; } }
      ls.set(BK, res);
      if (i < ids.length - 1 && !stop) await sleep(2000);
    }
    showBatch(res);
  }
  // ---- 일괄 작업 동시 실행: 도우미 창을 2개 열어 서로 다른 사이트를 동시에 맡긴다 (같은 사이트는 한 번에 하나만 → 사이트 쪽 요청은 늘지 않음) ----
  //   두 번째 창이 팝업 차단으로 안 열리면 예전처럼 창 하나로 차례대로
  const LANES = 2;
  function laneWins(w0) {
    if (Array.isArray(w0)) { const ok = w0.filter(w => w && !w.closed); if (ok.length) return ok; w0 = null; }
    const w1 = w0 && !w0.closed ? w0 : window.open(HELPER, 'woong_helper'); if (!w1) return null;
    const ws = [w1]; for (let k = 2; k <= LANES; k++) { let w = null; try { w = window.open(HELPER, 'woong_helper' + k); } catch (e) { } if (w) ws.push(w); }
    try { window.focus(); } catch (e) { } return ws;
  }
  const laneClose = ws => ws.slice(1).forEach(w => { try { w.close(); } catch (e) { } });
  async function lanes(ws, n, stopped, work) {
    let next = 0; const busy = new Set();
    const hold = async (host, fn) => { const h = String(host || '').replace(/^www\./, ''); while (h && busy.has(h)) await sleep(500); if (h) busy.add(h); try { return await fn(); } finally { if (h) busy.delete(h); } };
    await Promise.all(ws.map(async (w, li) => {
      if (li) await sleep(800 * li); // 창이 뜰 시간
      while (!stopped() && next < n) { const i = next++; await work(i, w, hold); if (!stopped() && next < n) await sleep(1500); }
    }));
  }
  // 도우미 창에 점검 하나를 맡기고 결과를 기다린다 (주소의 # 뒤만 바꾸므로 도우미 창은 새로 열리지 않는다)
  const askHelper = (w, url, cur, mode) => new Promise((ok, no) => {
    const job = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), mode: mode || 'check', url, origin: location.origin, current: cur, learned: learnedOf(), scl: scLabelsOf(), golden: goldenOf() };
    let alive = false;
    const off = () => { clearTimeout(to); clearTimeout(to2); window.removeEventListener('message', on); };
    const to = setTimeout(() => { off(); no(new Error('도우미에서 4분 동안 결과가 오지 않았습니다')); }, 240000);
    const to2 = setTimeout(() => { if (!alive) { off(); no(new Error('NOHELPER')); } }, 45000);
    const on = e => {
      if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(e.origin)) return;
      const d = e.data; if (!d || d.src !== 'woong-helper' || d.job !== job.id) return;
      alive = true;
      if (d.type === 'progress') { const pg = P.querySelector('.prog'); if (pg) pg.textContent = d.message; return; }
      off(); d.type === 'error' ? no(new Error(d.message)) : ok(d);
    };
    window.addEventListener('message', on);
    try { if (w.closed) throw 0; w.location.href = HELPER + '#woong=' + encodeURIComponent(JSON.stringify(job)); } catch (e) { off(); no(new Error('NOHELPER')); }
  });
  // ---- 매핑 미리보기: 자동 저장한 매체를 저장된 설정 그대로 최신 기사 3건에 돌려 크롤러가 뽑을 값을 크게 보여 준다 ----
  //   화면 전체를 덮는 창(이 페이지 안)으로 보여 주고, [새 탭에서 열기]로 같은 내용을 새 탭에 띄울 수 있다. 서버 매핑은 ⚠️·❌만 하면 되게.
  const PVST = { ok: ['✅', '정상'], warn: ['⚠️', '확인 필요'], fail: ['❌', '실패'], skip: ['❔', '미리보기 안 함'], err: ['❌', '미리보기 못 함'] };
  const cmdOf = it => it.mid ? 'spdown -d 21 ' + it.mid + '; scrapy crawl sp' + it.mid : '';
  function pvHTML(res, doneN, total, inTab) {
    const list = res.items.filter(it => it.pv), ord = ['fail', 'err', 'warn', 'skip', 'ok'];
    list.sort((a, b) => ord.indexOf(a.pv.status) - ord.indexOf(b.pv.status));
    const cnt = k => list.filter(it => it.pv.status === k).length;
    const needSrv = it => ['fail', 'err', 'warn'].includes(it.pv.status) || (it.pv.server || []).length;
    const bad = list.filter(it => needSrv(it) && it.mid);
    const SRV = { ok: ['✅', '서버 일치'], warn: ['⚠️', '서버 확인 필요'], fail: ['❌', '서버 문제'], none: ['❔', '서버 비교 못 함'] };
    const srvN = k => list.filter(it => it.srv && it.srv.st === k).length;
    const row = (k, v, hot) => `<tr${hot ? ' class="hot"' : ''}><th>${k}</th><td>${v ? esc(v) : '<span class="none">없음</span>'}</td></tr>`;
    const art = (a, i) => { const f = a.flags || [], v = a.v || {}, has = t => f.some(x => x.includes(t));
      return `<div class="art${f.length ? ' w' : ''}"><div class="ah"><span>기사 ${i + 1}</span><a href="${esc(a.url)}" target="_blank" rel="noopener">원문 열기 ↗</a></div>` +
        (f.length ? `<ul class="fl">${f.map(x => '<li>' + esc(x) + '</li>').join('')}</ul>` : '<div class="okl">이상 없음</div>') +
        `<table>${row('title', v.title, has('title'))}${row('author', v.author, has('author'))}${row('inserted', v.inserted, has('inserted'))}${row('category', v.category, has('category'))}${row('email', v.email, has('email'))}` +
        `<tr${has('content') || has('본문') ? ' class="hot"' : ''}><th>content</th><td>${v.len ? `<b>${v.len}자</b><div class="ct">${esc(v.head)}</div>${v.tail ? `<div class="ct tail">… ${esc(v.tail)}</div>` : ''}` : '<span class="none">없음</span>'}</td></tr></table></div>`; };
    // 활성 버튼: 이미 활성이면 표시만, 아니면 두 번 눌러 저장 (미리보기·서버 확인 뒤 설정 페이지를 다시 열 필요 없이)
    // 원래 활성인 크롤러는 같은 자리에 [✓ 확인 완료] — 누르면 활성 저장과 똑같이 '처리 끝'으로 숨긴다 (크롤러는 바꾸지 않음)
    const actBtn = it => it.activated ? '<span class="tag okb">✅ 활성</span>' : (it.cur && it.cur.active === true) ? `<button class="cp act done1" data-act="done" data-cid="${esc(it.cid)}" style="min-width:10.5em;white-space:nowrap" title="이미 활성인 크롤러 — 매핑 확인이 끝났으면 눌러 숨겨요">✓ 확인 완료 (활성)</button>` : `<button class="cp act" data-act="active" data-cid="${esc(it.cid)}" style="min-width:10.5em;white-space:nowrap">✅ 활성으로 저장</button>`;
    // 👍 정답 사례로: 미리보기에서 바로 (크롤러 설정을 다시 열 필요 없이). 한 번 누르면 저장 — 크롤러는 바꾸지 않고 이 브라우저의 정답 목록에만 담는다
    const goodBtn = it => !(it.cur && (it.cur.fields || []).length) || (it.pv && it.pv.status === 'err') ? '' : (it.golden || ls.get(GK, []).some(g => String(g.cid) === String(it.cid) && /사람/.test(g.why || ''))) ? '<span class="tag okb">👍 정답 사례</span>' : `<button class="cp good" data-act="good" data-cid="${esc(it.cid)}" style="white-space:nowrap">👍 정답 사례로</button>`;
    const card = it => { const d = it.pv, st = PVST[d.status] || PVST.err, sv = it.srv, srvBad = sv && sv.st !== 'ok', open = (d.status !== 'ok' && d.status !== 'skip') || srvBad;
      const quiet = d.status === 'ok' && !(d.server || []).length && !srvBad; // 근거가 다 맞으면 접고 '예외만 보기'에서 숨김
      const tags = d.status === 'err' ? [d.msg] : [d.links ? `링크 ${d.links}건` : '', d.arts && d.arts.length ? `기사 ${d.arts.filter(a => !(a.flags || []).length).length}/${d.arts.length}건 이상 없음` : '', ...(d.flags || []), d.note].filter(Boolean);
      const proof = (d.proof || []).map(p => `<span class="pf${p.ok ? '' : ' no'}">${p.ok ? '✓' : '✗'} ${esc(p.f)} ${esc(p.t)}</span>`).join('');
      const srvTag = (d.server || []).length ? `<span class="tag sv">🖥️ 서버 확인 필요: ${esc(d.server.join(' · '))}</span>` : (d.status === 'ok' ? '<span class="tag okb">브라우저 기준 이상 없음</span>' : '');
      const svTag = sv ? `<span class="st srv ${sv.st}">${SRV[sv.st][0]} ${SRV[sv.st][1]}</span>` : '';
      const probs = [...(d.flags || []), ...(d.arts || []).flatMap(a => (a.flags || []).map(x => x + ' (' + a.url + ')')), ...((sv && sv.lines) || []).map(x => '서버: ' + x)];
      const cb = (d.status !== 'ok' || srvBad) && d.status !== 'skip' ? `<button class="cp ai" data-ck="ai:${esc(it.cid)}" data-copy="${esc(claudeBundle({ cid: it.cid, mid: it.mid, media: it.media, url: it.url, cur: it.cur, problems: probs.slice(0, 12), arts: (d.arts || []).map(a => a.url) }))}">🤖 Claude 요청 복사</button>` : '';
      return `<details class="m ${d.status}${quiet ? ' quiet' : ''}"${open ? ' open' : ''}><summary><span class="st ${d.status}">${st[0]} ${st[1]}</span>${svTag}<span class="nm"><b>${esc(it.media || '')}</b> <span class="cid">크롤러 ${esc(it.cid)}</span></span>` +
        `<span class="tags">${tags.map(t => '<span class="tag">' + esc(t) + '</span>').join('')}${srvTag}</span>${it.mid ? `<span class="cmd"><code>${esc(cmdOf(it))}</code><button class="cp" data-ck="cmd:${esc(it.cid)}" data-copy="${esc(cmdOf(it))}">복사</button></span>` : ''}${cb}${goodBtn(it)}${actBtn(it)}` +
        (proof ? `<div class="pfs">${proof}</div>` : '') + `</summary>` +
        (sv ? `<div class="srvbox ${sv.st}"><b>${sv.src === 'data' ? '📰 뉴스 > 데이터 대조' : '🖥️ 서버 로그 대조'}</b> · ${esc(sv.head)}${sv.lines.length ? '<ul>' + sv.lines.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : (sv.st === 'ok' ? ' · 미리보기와 일치해요' : '')}</div>` : '') +
        `<div class="arts">${(d.arts || []).map(art).join('')}</div></details>`; };
    const TH = ls.get(THK, { dark: false, bri: 100 });
    return `<!DOCTYPE html><html lang="ko"${TH.bri && TH.bri !== 100 ? ` style="filter:brightness(${TH.bri / 100})"` : ''}><head><meta charset="utf-8"><title>매핑 미리보기${doneN < total ? ` (${doneN}/${total})` : ''}</title><style>
      body{margin:0;background:#f3f4f6;color:#111827;font:14px/1.6 'Malgun Gothic',system-ui,sans-serif}
      header{position:sticky;top:0;background:#fff;border-bottom:1px solid #d1d5db;padding:10px 18px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;z-index:2;box-shadow:0 1px 3px rgba(0,0,0,.06)}
      header h1{font-size:17px;margin:0 6px 0 0} .cnt{display:flex;gap:6px} .cnt span{padding:2px 10px;border-radius:999px;background:#f3f4f6;font-weight:700}
      .prog{color:#2563eb;font-weight:700} .win{display:flex;gap:6px;margin-left:auto} button{background:#e5e7eb;color:#111827;border:0;border-radius:6px;padding:6px 12px;cursor:pointer;font:inherit;font-size:13px} button:hover{background:#d1d5db} button.pri{background:#16a34a;color:#fff} button.pri:hover{background:#15803d}
      main{padding:14px 18px;max-width:1500px;margin:0 auto} .note{color:#4b5563;margin:0 0 12px;font-size:13px}
      details.m{background:#fff;border:1px solid #e5e7eb;border-left:6px solid #16a34a;border-radius:10px;margin:0 0 10px}
      details.m.warn{border-left-color:#f59e0b} details.m.fail,details.m.err{border-left-color:#dc2626} details.m.skip{border-left-color:#9ca3af}
      summary{cursor:pointer;padding:10px 14px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;list-style:none} summary::-webkit-details-marker{display:none}
      .st{font-weight:700;padding:2px 10px;border-radius:999px;background:#dcfce7;color:#166534;white-space:nowrap} .st.warn{background:#fef3c7;color:#92400e} .st.fail,.st.err{background:#fee2e2;color:#991b1b} .st.skip{background:#f3f4f6;color:#4b5563}
      .nm b{font-size:15px} .cid{color:#6b7280;font-size:12px;margin-left:4px} .tags{display:flex;flex-wrap:wrap;gap:4px;flex:1} .tag{background:#f3f4f6;border-radius:6px;padding:1px 8px;font-size:12px;color:#374151}
      .m.warn .tag,.m.fail .tag{background:#fff7ed;color:#9a3412} .cmd{display:inline-flex;gap:4px;align-items:center} .cmd code{background:#f3f4f6;border:1px solid #e5e7eb;border-radius:6px;padding:2px 8px;font-size:12px;user-select:all} .cp{font-size:12px;padding:3px 10px}
      .arts{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:10px;padding:0 14px 14px}
      .art{border:1px solid #e5e7eb;border-radius:8px;padding:10px 12px;background:#fafafa} .art.w{border-color:#fbbf24;background:#fffbeb}
      .ah{display:flex;justify-content:space-between;font-weight:700;margin-bottom:6px} .ah a{color:#2563eb;font-weight:400;font-size:13px;text-decoration:none}
      .fl{margin:0 0 8px;padding:6px 10px 6px 24px;background:#fef3c7;color:#92400e;border-radius:6px;font-size:13px} .okl{color:#16a34a;font-size:12px;margin-bottom:6px}
      table{width:100%;border-collapse:collapse} th{width:76px;text-align:left;vertical-align:top;color:#6b7280;font-weight:400;font-size:12px;padding:4px 8px 4px 0;border-top:1px solid #f3f4f6}
      td{padding:4px 0;word-break:break-all;border-top:1px solid #f3f4f6} tr.hot td,tr.hot th{background:#fef3c7} .none{color:#dc2626;font-size:12px}
      .ct{color:#374151;margin-top:2px;font-size:13px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden} .ct.tail{color:#6b7280}
      .pfs{flex-basis:100%;display:flex;flex-wrap:wrap;gap:4px} .pf{font-size:12px;color:#166534;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:6px;padding:0 7px} .pf.no{color:#9a3412;background:#fff7ed;border-color:#fed7aa}
      .tag.sv{background:#eff6ff;color:#1d4ed8} .tag.okb{background:#f0fdf4;color:#166534} .st.srv{background:#e0f2fe;color:#075985} .st.srv.fail{background:#fee2e2;color:#991b1b} .st.srv.warn,.st.srv.none{background:#fef3c7;color:#92400e} .ai{background:#ede9fe;color:#5b21b6}
      .srvbox{margin:0 14px 10px;padding:8px 12px;border-radius:8px;background:#f0fdf4;border:1px solid #bbf7d0;font-size:13px} .srvbox.fail{background:#fef2f2;border-color:#fecaca} .srvbox.warn,.srvbox.none{background:#fffbeb;border-color:#fde68a} .srvbox ul{margin:4px 0 0;padding-left:20px}
      .theme{display:inline-flex;gap:6px;align-items:center;font-size:12px;color:#6b7280} .theme input{width:90px;accent-color:#16a34a}
      button.done{background:#dcfce7!important;color:#166534!important;outline:2px solid #16a34a} button.done::before{content:'✓ '}
      details.m.copied{border-left:6px solid #16a34a!important;opacity:.82} details.m.copied .nm::after{content:'✓ 복사함';margin-left:8px;padding:1px 8px;border-radius:999px;background:#16a34a;color:#fff;font-size:12px;font-weight:700}
      body.dark button.done{background:#14532d!important;color:#bbf7d0!important}
      body.dark{background:#0b1220;color:#e5e7eb} body.dark header,body.dark .paste{background:#111827;border-color:#374151;box-shadow:none} body.dark .cnt span{background:#1f2937}
      body.dark button{background:#374151;color:#f3f4f6} body.dark button:hover{background:#4b5563} body.dark button.pri{background:#16a34a;color:#fff} body.dark .ai{background:#3b2a63;color:#ddd6fe}
      body.dark .note,body.dark .cid,body.dark th,body.dark .theme{color:#9ca3af} body.dark details.m{background:#111827;border-color:#1f2937} body.dark .art{background:#0f172a;border-color:#1f2937} body.dark .art.w{background:#2a2110;border-color:#a16207}
      body.dark .tag{background:#1f2937;color:#d1d5db} body.dark .m.warn .tag,body.dark .m.fail .tag{background:#3a2412;color:#fdba74} body.dark .cmd code{background:#0f172a;border-color:#374151;color:#e5e7eb}
      body.dark .pf{background:#052e1a;border-color:#14532d;color:#86efac} body.dark .pf.no{background:#3a2412;border-color:#7c2d12;color:#fdba74} body.dark .tag.sv{background:#0c2340;color:#93c5fd} body.dark .tag.okb{background:#052e1a;color:#86efac}
      body.dark td,body.dark th{border-color:#1f2937} body.dark tr.hot td,body.dark tr.hot th{background:#3a2a0a} body.dark .ct{color:#d1d5db} body.dark .ct.tail{color:#9ca3af} body.dark .fl{background:#3a2a0a;color:#fcd34d} body.dark .ah a{color:#93c5fd}
      body.dark .srvbox{background:#052e1a;border-color:#14532d} body.dark .srvbox.fail{background:#3b0d0d;border-color:#7f1d1d} body.dark .srvbox.warn,body.dark .srvbox.none{background:#2a2110;border-color:#a16207} body.dark .paste textarea{background:#0f172a;color:#e5e7eb;border-color:#374151}
      body.dark .st{background:#052e1a;color:#86efac} body.dark .st.warn{background:#3a2a0a;color:#fcd34d} body.dark .st.fail,body.dark .st.err{background:#3b0d0d;color:#fca5a5} body.dark .st.srv{background:#0c2340;color:#93c5fd}
      body.ex details.quiet{display:none} .paste{display:none;padding:10px 18px;background:#fff;border-bottom:1px solid #d1d5db} body.ps .paste{display:block} .paste textarea{width:100%;box-sizing:border-box;height:140px;font:12px monospace;border:1px solid #d1d5db;border-radius:6px;padding:6px}
    </style></head><body class="${(pvEx === null ? list.length > 1 : pvEx) ? 'ex' : ''}${TH.dark ? ' dark' : ''}"><header><h1>📋 매핑 미리보기</h1><span class="cnt"><span>✅ ${cnt('ok')}</span><span>⚠️ ${cnt('warn')}</span><span>❌ ${cnt('fail') + cnt('err')}</span>${list.some(it => it.srv) ? `<span>🖥️ 서버 ✅ ${srvN('ok')} · ⚠️ ${srvN('warn') + srvN('none')} · ❌ ${srvN('fail')}</span>` : ''}${res.srvSum ? `<span>${esc(res.srvSum)}</span>` : ''}</span>${doneN < total ? `<span class="prog">진행 중 ${doneN}/${total} (새 결과가 나오면 자동으로 바뀌어요)</span>` : ''}` +
      `<button class="pri" data-copy="${esc(bad.map(cmdOf).join('\n'))}">🖥️ 서버 확인 필요한 것 명령어 복사 (${bad.length})</button><button data-copy="${esc(list.filter(it => it.mid).map(cmdOf).join('\n'))}">전체 명령어 복사</button><button data-act="srv">🖥️ 서버 결과 붙여 넣기</button><button data-act="ex">${(pvEx === null ? list.length > 1 : pvEx) ? '☑' : '☐'} 예외만 보기</button>` +
      `<span class="theme"><button data-act="dark">${TH.dark ? '☀️ 밝게' : '🌙 다크'}</button>밝기 <input type="range" min="50" max="130" step="5" value="${TH.bri || 100}" data-act="bri"><span class="bv">${TH.bri || 100}%</span></span>` +
      `${inTab ? '' : '<span class="win"><button data-act="tab">새 탭으로 보기</button><button data-act="min">작게</button><button data-act="close">닫기 ✕</button></span>'}</header>` +
      `<div class="paste"><textarea placeholder="서버에서 돌린 결과(spdown …; scrapy crawl sp번호) 또는 '뉴스 > 데이터' 화면(전체 선택 → 복사)을 통째로 붙여 넣으세요. 여러 매체를 이어 붙여도 돼요."></textarea><div style="display:flex;gap:6px;margin-top:6px;align-items:center"><button class="pri" data-act="srvgo">대조하기</button><span class="pmsg" style="color:#4b5563;font-size:13px"></span></div></div><main>` +
      `<p class="note">${esc(kst(res.ts))} ${res.single ? (res.unsaved ? '아직 저장하지 않은 지금 화면 설정' : '지금 설정') : '일괄 점검에서 자동 저장한 매체를 저장된 설정'} 그대로 최신 기사 3건에 돌린 결과예요. 브라우저(이 PC) 기준이라 서버와 다를 수 있는 매체(AJAX·tbody·접속 실패 등)는 '🖥️ 서버 확인 필요'로 표시해요. 그런 매체와 ⚠️·❌만 서버 명령어로 확인하고, 결과를 [서버 결과 붙여 넣기]에 넣으면 기사별로 자동 대조해요.</p>` +
      (list.some(it => it.activated) ? `<p class="note">✅ 활성으로 저장했거나 확인 완료한 ${list.filter(it => it.activated).length}곳은 처리가 끝나 숨겼어요.</p>` : '') +
      list.filter(it => !it.activated).map(card).join('') + `</main></body></html>`; // 미리보기에서 활성으로 저장한 매체는 다 끝난 것이라 숨긴다 (이미 활성이던 크롤러는 '✅ 활성' 표시로 남김)
  }
  // 미리보기 창: 이 페이지 안의 큰 창(📌 창은 그대로 보임, [작게]로 접기) + [새 탭으로 보기]를 누르면 새 탭도 진행 중에 같이 바뀐다
  let pvTab = null;
  // 이미 복사한 명령어·Claude 요청은 초록색으로 남긴다 (다시 열어도 3일 동안 기억) — 더블체크했는지 헷갈리지 않게
  const CPK = 'woong_pv_copied';
  const pvWire = (d, closeFn) => {
    const markCopied = () => { const m = ls.get(CPK, {}), now = Date.now(); let ch = false; for (const k in m) if (now - m[k] > 3 * 86400000) { delete m[k]; ch = true; } if (ch) ls.set(CPK, m);
      d.querySelectorAll('button[data-ck]').forEach(b => { if (m[b.dataset.ck]) { b.classList.add('done'); const x = b.closest('details.m'); if (x) x.classList.add('copied'); } }); };
    // 복사 버튼: 미리보기 문서 안에서 복사한다. 예전에는 대신 쓰는 숨은 입력칸을 페이지 맨 밑에 붙여 선택해서 화면이 맨 밑으로 튀었다
    //   (바깥 창의 클립보드는 미리보기 창을 누르는 중에는 거절되는 일이 많아 그 대신 쓰는 길을 자주 탔음) → 화면 위에 고정해 붙이고 스크롤 위치도 되돌린다
    const copyIn = t => new Promise(res => {
      const w = d.defaultView, fb = () => { const x = d.createElement('textarea'); x.value = t; x.setAttribute('readonly', ''); x.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none'; const sy = w.scrollY; d.body.appendChild(x); x.focus({ preventScroll: true }); x.select(); let ok = false; try { ok = d.execCommand('copy'); } catch (e) { } x.remove(); w.scrollTo(0, sy); res(ok); };
      const c = w && w.navigator && w.navigator.clipboard; if (!c) return fb();
      let done = false; const to = setTimeout(() => { if (!done) { done = true; fb(); } }, 800);
      c.writeText(t).then(() => { if (!done) { done = true; clearTimeout(to); res(true); } }, () => { if (!done) { done = true; clearTimeout(to); fb(); } });
    });
    if (!d.__woongWired) { d.__woongWired = true; d.addEventListener('click', ev => { const b = ev.target && ev.target.closest && ev.target.closest('button[data-copy]'); if (!b) return; ev.preventDefault(); ev.stopPropagation();
      const t = b.dataset.copy; if (!b.dataset.lbl) b.dataset.lbl = b.textContent; if (!t) { b.textContent = '복사할 명령어 없음'; return; }
      copyIn(t).then(ok => { b.textContent = ok ? '✅ 복사됨 (' + t.split('\n').length + '줄)' : '⚠️ 복사 안 됨 — 다시 눌러 주세요'; clearTimeout(b.__t); b.__t = setTimeout(() => { b.textContent = b.dataset.lbl; }, 2500);
        if (ok && b.dataset.ck) { const m = ls.get(CPK, {}); m[b.dataset.ck] = Date.now(); ls.set(CPK, m); markCopied(); } }); }, true); }
    markCopied();
    // 🌙 다크 모드 · 밝기 (이 PC에 기억)
    const dk = d.querySelector('[data-act="dark"]'), br = d.querySelector('[data-act="bri"]'), bv = d.querySelector('.bv');
    const thSave = o => { const t = { ...ls.get(THK, { dark: false, bri: 100 }), ...o }; ls.set(THK, t); return t; };
    if (dk) dk.onclick = () => { const t = thSave({ dark: !d.body.classList.contains('dark') }); d.body.classList.toggle('dark', t.dark); dk.textContent = t.dark ? '☀️ 밝게' : '🌙 다크'; };
    if (br) br.oninput = () => { const v = +br.value; d.documentElement.style.filter = v === 100 ? '' : 'brightness(' + v / 100 + ')'; if (bv) bv.textContent = v + '%'; thSave({ bri: v }); };
    // 예외만 보기: 근거가 다 맞고 서버 확인도 필요 없는 매체는 숨김
    const ex = d.querySelector('[data-act="ex"]'); if (ex) ex.onclick = () => { const on = d.body.classList.toggle('ex'); pvEx = on; ex.textContent = (on ? '☑' : '☐') + ' 예외만 보기'; };
    const sp = d.querySelector('[data-act="srv"]'); if (sp) sp.onclick = () => { d.body.classList.toggle('ps'); const t = d.querySelector('.paste textarea'); if (t) t.focus(); };
    const go = d.querySelector('[data-act="srvgo"]'); if (go) go.onclick = () => {
      const ta = d.querySelector('.paste textarea'), msg = d.querySelector('.pmsg'), cur = pvCur; if (!ta || !cur) return;
      const L = parseSrvLog(ta.value), list = cur.res.items.filter(it => it.pv); let hit = 0; const isLog = L.items.length || L.spAll.length, typed = {};
      for (const it of list) { if (!it.mid && isLog) continue; const r = isLog ? srvCompare(it, L) : dataCompare(it, ta.value); if (r) srvFailLog(it, r).forEach(x => { typed[x.type] = (typed[x.type] || 0) + 1; }); if (r) { it.srv = r; hit++; metric('srv', it, r.st); if (r.st === 'ok' && it.pv && it.pv.status === 'ok') goldenAdd({ cid: it.cid, media: it.media, url: it.url, mid: it.mid, cms: (it.d && it.d.cms) || [], cur: it.cur }, r.src === 'data' ? '뉴스 > 데이터 ✅' : '서버 대조 ✅'); } }
      cur.res.srvSum = Object.keys(typed).length ? 'PC ✅·서버 ❌ 유형: ' + Object.entries(typed).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n).join(' · ') + ' (누적 ' + ls.get(SFK, []).length + '건 — 수정기록 내보내기에 담김)' : '';
 if (!hit) { msg.textContent = isLog ? '로그의 매체 번호(' + (L.spAll.join(', ') || [...new Set(L.items.map(x => x.media))].join(', ')) + ')가 이 미리보기에 없어요.' : '서버 로그도 아니고, 미리보기 기사 제목도 붙여 넣은 글자에서 못 찾았어요. 서버 명령어 결과나 \'뉴스 > 데이터\' 화면(전체 선택 → 복사)을 붙여 넣어 주세요.'; return; }
      ls.set(cur.res.single ? PVK : BK, cur.res); pvShow(cur.res, cur.doneN, cur.total);
    };
    d.querySelectorAll('button[data-act="good"]').forEach(b => { b.onclick = ev => { ev.preventDefault(); ev.stopPropagation();
      const cur = pvCur, it = cur && cur.res.items.find(x => String(x.cid) === b.dataset.cid); if (!it) return;
      const ok = goldenAdd({ cid: it.cid, media: it.media, url: it.url, mid: it.mid, cms: (it.d && it.d.cms) || [], cur: it.cur }, '사람이 표시 (매핑 미리보기' + (cur.res.unsaved ? ' · 저장 전 값' : '') + ')');
      if (ok) { it.golden = Date.now(); ls.set(cur.res.single ? PVK : BK, cur.res); b.outerHTML = '<span class="tag okb">👍 정답 사례로 담음</span>'; try { learnRefresh(); } catch (e) { } } else b.textContent = '⚠️ 설정 값이 없어 못 담아요';
    }; });
    d.querySelectorAll('button[data-act="done"]').forEach(b => { b.onclick = ev => { ev.preventDefault(); ev.stopPropagation();
      const cur = pvCur, it = cur && cur.res.items.find(x => String(x.cid) === b.dataset.cid); if (!it) return;
      it.activated = Date.now(); it.checkedOnly = true; ls.set(cur.res.single ? PVK : BK, cur.res);
      const card0 = b.closest('details'); b.outerHTML = '<span class="tag okb">✓ 확인 완료 · 곧 숨겨요</span>';
      if (card0) setTimeout(() => { card0.style.transition = 'opacity .4s'; card0.style.opacity = '0'; setTimeout(() => card0.remove(), 450); }, 1200);
    }; });
    // ✅ 활성으로 저장 (두 번 눌러 확인 — 저장이라서)
    d.querySelectorAll('button[data-act="active"]').forEach(b => { b.onclick = async ev => { ev.preventDefault(); ev.stopPropagation(); if (b.disabled) return;
      // 글자 길이를 비슷하게 유지: 길어지면 줄이 바뀌어 버튼이 아래로 밀리고 두 번째 클릭이 빗나간다 (12.30 사용자 제보)
      const errBox = b.closest('details') && b.closest('details').querySelector('.acterr'); if (errBox) errBox.remove();
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '한 번 더 → 저장'; clearTimeout(b.__t); b.__t = setTimeout(() => { delete b.dataset.sure; b.textContent = '✅ 활성으로 저장'; }, 8000); return; }
      clearTimeout(b.__t); b.disabled = true; b.textContent = '저장하는 중…';
      const cur = pvCur, it = cur && cur.res.items.find(x => String(x.cid) === b.dataset.cid);
      try { const r = await activateOne(b.dataset.cid); if (it) { it.activated = Date.now(); if (it.cur) it.cur.active = true; ls.set(cur.res.single ? PVK : BK, cur.res); } const card0 = b.closest('details'); b.outerHTML = '<span class="tag okb">✅ 활성' + (r.already ? ' (이미 활성)' : ' 저장함') + ' · 곧 숨겨요</span>'; if (card0) setTimeout(() => { card0.style.transition = 'opacity .4s'; card0.style.opacity = '0'; setTimeout(() => card0.remove(), 450); }, 1500); }
      catch (e) { b.disabled = false; delete b.dataset.sure; b.textContent = '⚠️ 저장 못 함 · 다시'; const sm = b.closest('summary'); if (sm) sm.insertAdjacentHTML('afterend', '<div class="acterr" style="margin:6px 12px;padding:6px 10px;border:1px solid #dc2626;border-radius:6px;color:#dc2626;font-size:13px">활성으로 저장하지 못했어요: ' + esc(String(e.message || e)) + '</div>'); }
    }; });
    if (closeFn) closeFn(d);
  };
  let pvEx = null, pvCur = null; const PVK = 'woong_last_pv', THK = 'woong_pv_theme';
  function pvShow(res, doneN, total) {
    pvCur = { res, doneN, total };
    let f = document.getElementById('woong-preview');
    if (!f) { f = document.createElement('iframe'); f.id = 'woong-preview'; document.body.appendChild(f); f.dataset.mode = 'big'; }
    f.style.cssText = f.dataset.mode === 'min'
      ? 'position:fixed;left:12px;bottom:12px;width:420px;height:56px;border:2px solid #16a34a;border-radius:10px;z-index:2147483646;background:#fff;box-shadow:0 6px 24px rgba(0,0,0,.3)'
      : 'position:fixed;left:12px;top:12px;width:' + Math.max(520, innerWidth - (P.getBoundingClientRect().width || 0) - 40) + 'px;height:calc(100vh - 24px);border:2px solid #16a34a;border-radius:10px;z-index:2147483646;background:#fff;box-shadow:0 6px 24px rgba(0,0,0,.3)'; // 오른쪽 📌 창을 가리지 않는 너비
    P.style.visibility = '';
    const y = f.contentWindow ? f.contentWindow.scrollY : 0;
    f.srcdoc = pvHTML(res, doneN, total, false);
    f.onload = () => { const d = f.contentDocument; if (!d) return; try { f.contentWindow.scrollTo(0, y); } catch (e) { }
      pvWire(d, dd => {
        const c = dd.querySelector('[data-act="close"]'); if (c) c.onclick = () => f.remove();
        const m = dd.querySelector('[data-act="min"]'); if (m) { m.textContent = f.dataset.mode === 'min' ? '크게' : '작게'; m.onclick = () => { f.dataset.mode = f.dataset.mode === 'min' ? 'big' : 'min'; pvShow(res, doneN, total); }; }
        const tb = dd.querySelector('[data-act="tab"]'); if (tb) tb.onclick = () => { if (!pvTab || pvTab.closed) pvTab = window.open('', 'woong_preview_tab'); if (!pvTab) { tb.textContent = '팝업이 막혔어요'; return; } pvTabWrite(res, doneN, total); try { pvTab.focus(); } catch (e) { } };
      });
    };
    pvTabWrite(res, doneN, total);
  }
  function pvTabWrite(res, doneN, total) {
    if (!pvTab || pvTab.closed) return;
    try { const d = pvTab.document, y = pvTab.scrollY; d.open(); d.write(pvHTML(res, doneN, total, true)); d.close(); pvWire(d); pvTab.scrollTo(0, y); } catch (e) { }
  }
  async function runPreview(res) {
    const ids = res.items.filter(it => it.st === 'saved').map(it => it.cid);
    if (!ids.length) { alertLine('자동 저장한 매체가 없어요.'); return; }
    const ws = laneWins(null);
    if (!ws) { say('팝업이 막혔어요. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.'); return; }
    clearBtns(); let stop = false, dead = false, done = 0; const sb = btn('■ 멈추기', () => { stop = true; sb.textContent = '지금 매체까지만 하고 멈춰요…'; });
    res.items.forEach(it => { if (ids.includes(it.cid)) delete it.pv; });
    await lanes(ws, ids.length, () => stop || dead, async (i, w, hold) => {
      const it = res.items.find(x => x.cid === ids[i]);
      say('<b>📋 매핑 미리보기 ' + done + '/' + ids.length + ' 끝</b> · 크롤러 ' + esc(it.cid) + ' ' + esc(it.media || '') + '<div class="prog" style="opacity:.75;margin-top:4px">저장된 설정 읽는 중</div>');
      try {
        const c = await readCrawler(it.cid); if (/^\d+$/.test(c.mid)) it.mid = c.mid;
        it.cur = c.current; it.url = c.mediaUrl || it.url; delete it.srv;
        it.pv = await hold(hostOf(it.url), () => askHelper(w, c.mediaUrl || it.url, c.current, 'preview')); metric('pv', it, it.pv.status);
      } catch (e) {
        if (e.message === 'NOHELPER') { dead = true; say('❌ 도우미 창이 응답하지 않아요. CrawlerHelper.exe를 켜고 다시 눌러 주세요.'); return; }
        it.pv = { status: 'err', msg: String(e.message || e).slice(0, 200), arts: [], flags: [] };
      }
      done++; ls.set(BK, res); pvShow(res, done, ids.length);
    });
    laneClose(ws);
    pvShow(res, ids.length, ids.length); showBatch(res);
  }
  // ---- 📋 매핑 미리보기 (하나씩 고칠 때): 📌 창의 버튼을 누를 때만, 지금 화면 설정 그대로 최신 기사 3건을 돌려 본다 (저장하지 않음) ----
  let pvWin = null;
  // 버튼 클릭(사람 동작) 때 도우미 창을 바로 잡아 둬야 팝업이 막히지 않는다
  const pvClick = () => { try { pvWin = window.open(HELPER, 'woong_helper'); window.focus(); } catch (e) { pvWin = null; } quickPreview(); };
  async function quickPreview() {
    if (!document.body.contains(P)) document.body.appendChild(P);
    // 점검·채우기 결과(경고·고친 내용)와 버튼은 그대로 두고, 맨 위 한 칸에만 미리보기 상태를 쓴다
    let L = P.querySelector('.pvline');
    if (!L) { L = document.createElement('div'); L.className = 'pvline'; L.style.cssText = 'margin:0 0 8px;padding:6px 8px;border:1px solid #16a34a;border-radius:6px;background:rgba(22,163,74,.15)'; P.querySelector('.msg').before(L); }
    const mini = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.style.cssText = 'margin:6px 6px 0 0;padding:4px 10px;border:0;border-radius:6px;cursor:pointer;font-weight:700;font-size:12px;background:#374151;color:#f9fafb'; b.onclick = fn; L.appendChild(b); return b; };
    const w = pvWin && !pvWin.closed ? pvWin : window.open(HELPER, 'woong_helper'); pvWin = null;
    if (!w) { L.innerHTML = '팝업이 막혀 매핑 미리보기를 열지 못했어요.'; mini('📋 매핑 미리보기 열기', pvClick); return; }
    try { window.focus(); } catch (e) { }
    let unsaved = false; try { unsaved = !!(window.spider && spider.getFormData && spider.initData !== undefined && spider.getFormData() !== spider.initData); } catch (e) { }
    const it = { cid: CID, media: mediaHost, url: mediaUrl, mid: midOf(document), st: 'saved', saved: Date.now(), cur: current() };
    const res = { ts: Date.now(), single: true, unsaved, items: [it] };
    L.innerHTML = '<b>📋 매핑 미리보기 중</b><div class="prog" style="opacity:.75;margin-top:2px">' + (unsaved ? '아직 저장하지 않은 화면 값으로' : '지금 설정으로') + ' 최신 기사 3건을 돌리는 중</div>';
    try { it.pv = await askHelper(w, mediaUrl, it.cur, 'preview'); }
    catch (e) { it.pv = { status: 'err', msg: e.message === 'NOHELPER' ? '도우미 창이 응답하지 않아요. CrawlerHelper.exe를 켜 주세요' : String(e.message || e).slice(0, 200), arts: [], flags: [] }; }
    metric('pv', it, it.pv.status); ls.set(PVK, res); pvShow(res, 1, 1);
    const d = it.pv, srvNeed = (d.server || []).length, st = PVST[d.status] || PVST.err;
    L.innerHTML = '<b>📋 미리보기 ' + st[0] + ' ' + st[1] + '</b>' + (unsaved ? ' <span style="color:#fcd34d">(저장 전 화면 값 기준)</span>' : '') + '<div style="margin-top:2px;opacity:.9">' + (d.status === 'ok' && !srvNeed ? '브라우저 기준 이상 없어요.' : srvNeed ? '🖥️ 서버 확인 필요 (' + esc(d.server.join(' · ')) + ')' : '⚠️·❌ 항목은 미리보기 창에서 확인하세요.') + '</div>';
    mini('미리보기 다시 보기', () => pvShow(res, 1, 1)); mini('다시 돌리기', pvClick);
    if (it.mid) { const cmd = cmdOf(it); const b = mini('🖥️ 서버 명령어 복사', () => copyText(cmd, () => { b.textContent = '✅ 복사됨'; })); }
  }
  // ---- 일괄 점검 거르기: 크롤러 설정 페이지만 읽고(빠름) 도우미 점검 전에 뺀다 ----
  //   주기: 설정 페이지의 크롤링 주기 값 · 솔루션: 시작 페이지·파싱 링크 주소 모양과 관리자 메모의 '사용 솔루션'으로 추정
  const FK = 'woong_batch_filter';
  const CYC = [['0.2', '12분'], ['0.5', '30분'], ['1', '1시간'], ['1.5', '90분'], ['2', '2시간'], ['3', '3시간'], ['4', '4시간'], ['6', '6시간'], ['8', '8시간'], ['12', '12시간'], ['24', '24시간']];
  // 솔루션: 미디어 화면(/admin/media/edit/번호)의 '기자뉴스 검색 → 솔루션' 칸 (거르기에 솔루션을 고른 때만 읽음)
  //   선택지는 고정하지 않고 미디어 화면의 실제 목록을 읽어 기억한다 (관리자가 솔루션을 지우거나 추가해도 따라감)
  const SLK = 'woong_sol_list', NOSOL = '솔루션 아님(URL·미입력)';
  const MSOL0 = ['NDSOFT', '인스정보기술 인터넷뉴스', '미디어온', '다다미디어', 'NETFU', 'NETPRO', 'NewsBridge', 'Pango Lingo'];
  const msol = () => { const L = ls.get(SLK, null); return Array.isArray(L) && L.length ? L : MSOL0; };
  const solOptions = d => { const known = new Set([...msol(), ...MSOL0]); const sel = [...d.querySelectorAll('select')].find(s => [...s.options].filter(o => known.has(o.textContent.trim())).length >= 2);
    const L = sel ? [...sel.querySelectorAll('option')].filter(o => o.value).map(o => o.textContent.trim()).filter(Boolean) : []; return L.length ? L : null; };
  const solCache = {};
  // 화면 값 읽기 — 구조를 하나로 가정하지 않는다: 선택지가 솔루션 이름인 select를 찾고(같은 칸이 여러 벌이어도 모두 봄),
  //   그 옆(위쪽 조상 안)의 '미입력·URL·솔루션·URL 작동 안함' 라디오 묶음에서 켜진 것을 본다.
  //   돌려주는 값: 솔루션 이름 | NOSOL(다른 라디오가 켜짐) | null(못 읽음) — 못 읽은 이유는 solWhy에 남긴다
  let solWhy = '';
  const solRead = (d, live) => {
    const known = new Set([...msol(), ...MSOL0]);
    const sels = [...d.querySelectorAll('select')].filter(s => [...s.options].filter(o => known.has(o.textContent.trim())).length >= 2);
    if (!sels.length) { solWhy = '솔루션 칸 없음'; return null; }
    const isOn = x => live ? x.checked : x.hasAttribute('checked');
    let sawRadio = false;
    for (const sel of sels) {
      let box = sel.parentElement, rs = [];
      for (let k = 0; k < 6 && box; k++, box = box.parentElement) { rs = [...box.querySelectorAll('input[type="radio"]')].filter(x => /^(empty|url|solution|lame)$/i.test(x.value)); if (rs.some(x => x.value === 'solution')) break; }
      const sr = rs.find(x => x.value === 'solution'); if (!sr) continue; sawRadio = true;
      const grp = sr.name ? rs.filter(x => x.name === sr.name) : rs, on = grp.find(isOn);
      const o = live ? sel.options[sel.selectedIndex] : (sel.querySelector('option[selected]') || null), nm = o && o.value && known.has(o.textContent.trim()) ? o.textContent.trim() : '';
      if (on && on.value === 'solution') { if (nm) return nm; solWhy = '솔루션은 켜졌는데 이름 선택 표시 없음'; continue; }
      if (on) return NOSOL;
      if (nm && live) return nm; // 화면에서 라디오 표시를 못 읽어도 솔루션 이름이 골라져 있으면 그 값
    }
    if (!solWhy) solWhy = sawRadio ? '켜진 라디오 표시 없음' : '솔루션 라디오 없음';
    return null;
  };
  // 미디어 화면을 숨은 창으로 실제로 띄워 선택된 값을 읽는다 (원본 소스에는 선택 표시가 없고 화면이 뜬 뒤 채워질 수 있음)
  const solLive = mid => new Promise(ok => {
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:900px;visibility:hidden';
    const t0 = Date.now(); let seen = 0; const end = v => { f.remove(); ok(v); };
    f.src = '/admin/media/edit/' + mid; document.body.appendChild(f);
    (async () => { for (;;) {
      await sleep(300); let d; try { d = f.contentDocument; } catch (e) { solWhy = '미디어 화면을 열 수 없음'; return end(null); }
      if (d && d.readyState === 'complete' && d.location.href !== 'about:blank') {
        if (!seen) seen = Date.now(); const v = solRead(d, true), t = Date.now() - seen;
        if (v && v !== NOSOL) return end(v); if (t > 3000) return end(v); // 솔루션 이름이 보이면 바로, 아니면 화면이 다 채워질 때까지(3초) 기다린 뒤 확정
      }
      if (Date.now() - t0 > 20000) { solWhy = solWhy || '미디어 화면이 20초 안에 안 열림'; return end(null); }
    } })();
  });
  const mediaSol = async mid => {
    if (!mid) { solWhy = '미디어 번호 없음'; return null; } if (solCache[mid]) return solCache[mid];
    let v = null; solWhy = '';
    try { const r = await fetch('/admin/media/edit/' + mid, { credentials: 'same-origin' }); const d = new DOMParser().parseFromString(await r.text(), 'text/html');
      const L = solOptions(d); if (L && L.join('|') !== msol().join('|')) ls.set(SLK, L);
      v = solRead(d, false); if (!r.ok) solWhy = '미디어 화면 응답 ' + r.status; } catch (e) { solWhy = '미디어 화면을 받지 못함'; }
    if (!v || v === NOSOL) { const w = await solLive(mid); if (w) v = w; } // 원본에서 솔루션 이름이 바로 나올 때만 그대로 믿고, 아니면 화면으로 다시 확인
    if (v) solCache[mid] = v; return v;
  };
  // 최종 기사 거르기: 도우미가 사이트에서 확인한 최종 기사 날짜가 고른 기간보다 오래되면 거름 (점검은 하고 결과를 '거름'으로)
  const PERIODS = [['1주', 7], ['2주', 14], ['한달', 30], ['3개월', 90], ['6개월', 180], ['1년', 365]];
  const fltOf = () => ({ cyc: [], noSol: [], memo: '', old: '', ...ls.get(FK, {}) });
  const memoTerms = f => String(f.memo || '').split(',').map(x => x.trim()).filter(Boolean);
  const fltSum = f => [(f.cyc || []).length ? '주기 ' + f.cyc.map(v => (CYC.find(x => x[0] === v) || [v, v])[1]).join('·') + '만' : '', (f.noSol || []).length ? f.noSol.join('·') + ' 빼기' : '', memoTerms(f).length ? '메모 "' + memoTerms(f).join('", "') + '" 빼기' : '', f.old ? '최종 기사 ' + f.old + ' 넘게 없음 빼기' : ''].filter(Boolean).join(' · ');
  const fltWhy = async (c, f, cid, mid) => {
    if ((f.cyc || []).length && !f.cyc.includes(String(c.cycle || ''))) return '거름: 주기 ' + ((CYC.find(x => x[0] === String(c.cycle)) || [0, c.cycle || '모름'])[1]);
    const mt = memoTerms(f).find(t => String(c.memo || '').includes(t)); if (mt) return '거름: 메모에 "' + mt + '"';
    if ((f.noSol || []).length) { const so = await mediaSol(mid || cid); if (so && f.noSol.includes(so)) return '거름: 솔루션 ' + so; if (!so) return '거름: 솔루션 확인 못 함 (' + (solWhy || '미디어 화면을 읽지 못함') + ' · 미디어 ' + (mid || cid) + ' → 직접 확인)'; }
    return '';
  };
  // ---- 📄 설정 CSV 추출: 크롤러 설정 화면의 값을 '크롤러 설정 추출 양식' 23칸으로 뽑는다 (도우미 학습용 · 읽기만 하고 저장 안 함) ----
  //   설정 화면 = 대부분의 칸 · 미디어 화면 = 솔루션 · 크롤링 미디어 목록 = 최종 크롤러 수정(마지막 칸)
  const CSVH = ['크롤러 ID', '미디어 ID', '매체명', '홈페이지 URL', '크롤러 상태', '필드 입력방식', '시작 페이지', 'Gate 패턴', '시작 페이지 번호', '끝 페이지 번호', '파싱 링크', '추출정보', '기사 고유키', '비교 제외키', '허용 도메인', 'AJAX StartUrl', 'AJAX Gate', 'AJAX Article', 'User Agent', '크롤링 주기', '최소 크롤링 분량', '솔루션', '크롤러 최종 수정일'];
  const csvText = rows => '\ufeff' + [CSVH, ...rows].map(r => r.map(v => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\r\n') + '\r\n';
  const setRow = (d, cid) => {
    const c = snap(d), F = n => d.querySelector('#spider-edit [name="' + n + '"]');
    const opt = e => { const o = e && e.options && e.options[e.selectedIndex]; return o && o.value !== '' ? o.textContent.trim() : ''; };
    const lines = p => [...d.querySelectorAll('#spider-edit [name="' + p + 'Val[]"]')].filter(i => !i.disabled && i.value.trim()).map(i => {
      const row = i.closest('div.row'), via = opt(row.querySelector('[name="' + p + 'Via[]"]')); let t = opt(row.querySelector('[name="' + p + 'Type[]"]')); if (t === 'authors') t = 'author';
      return t + (via && !/^(xpath|유형)$/i.test(via) ? '[' + via + ']' : '') + '=' + i.value.trim(); }).join('\n');
    const lab = t => { const l = [...d.querySelectorAll('#spider-edit label')].find(x => x.textContent.replace(/\s+/g, '') === t), b = l && l.querySelector('input[type="checkbox"]'); return !!(b && b.checked); };
    const a = d.querySelector('#sp-media-url'), gate = String(c.spiderTypeID) === '2', yn = b => b ? 'Y' : 'N', ua = F('userAgent');
    const mode = opt(F('spiderTypeID')) || ({ 1: '일반', 2: 'Gate 패턴' }[String(c.spiderTypeID)] || '');
    return [cid, midOf(d), (d.title || '').replace(/^\s*CR\.\s*/, '').trim(), a ? (a.getAttribute('href') || '').trim() : '', lab('장애') ? '장애' : c.active ? '활성' : '비활성', mode.replace(/\s*사용$/, ''),
      gate ? '' : c.startUrls.join('\n'), gate ? c.urlPattern + (c.categs ? '\n{categ}=' + c.categs : '') : '', gate ? c.startNo : '', gate ? c.endNo : '', lines('parsed'), lines('field'), c.uniq, c.ignore, c.domains.join('\n'),
      yn(c.ajaxStartUrl), yn(c.ajaxGate), yn(c.ajaxArticle), c.userAgent || (ua && ua.placeholder) || '', opt(F('cycle')).replace(/\s*(간격|주기)$/, ''), opt(F('min_crawl_days')), '', ''];
  };
  // 크롤링 미디어 목록 한 쪽에서 번호와 '최종 크롤러 수정' 날짜 (줄의 마지막 칸이 날짜일 때만)
  const listRows = d => [...d.querySelectorAll('tr')].map(tr => { const a = tr.querySelector('a[href*="/admin/crawler/edit/"]'), t = tr.cells; if (!a || !t || !t.length) return null;
    const id = (a.getAttribute('href').match(/\/edit\/(\d+)/) || [])[1], m = t[t.length - 1].textContent.trim().match(/^(\d{4}-\d\d-\d\d)(?:\s*(\d\d:\d\d))?/); return id ? { id, dt: m ? m[1] + (m[2] ? ' ' + m[2] : '') : '' } : null; }).filter(Boolean);
  // 한 번 뽑은 크롤러는 다음에 건너뛴다: { 크롤러 번호: 뽑은 때 'YYYY-MM-DD HH:MM' } — 그 뒤에 설정을 고친 크롤러(목록의 최종 수정일이 더 나중)는 다시 뽑는다
  const SDK = 'woong_set_done', SNK = 'woong_set_opt', LISTMAX = 500, LDATE = new Map();
  const nowK = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
  const setOpt = () => ({ n: 100, again: false, ...ls.get(SNK, {}) });
  const isDone = (id, D) => { const t = D[id], m = LDATE.get(id); return !!t && !(m && (m.length > 10 ? m > t : m > t.slice(0, 10))); };
  const zz3 = () => sleep(250);
  // 지금 검색 조건의 목록을 앞에서부터 읽는다 (조건은 바꾸지 않음). enough(모은 번호)가 참이면 거기서 멈춘다
  async function listScan(enough, prog) {
    const seen = new Set();
    for (let p = 1; p <= LISTMAX && !enough(seen); p++) {
      let L; try { const r = await fetch('/admin/crawler/media/' + p, { credentials: 'same-origin' }); if (!r.ok) break; L = listRows(new DOMParser().parseFromString(await r.text(), 'text/html')); } catch (e) { break; }
      const n0 = seen.size; L.forEach(x => { seen.add(x.id); if (x.dt) LDATE.set(x.id, x.dt); }); if (seen.size === n0) break; // 빈 쪽이거나 같은 쪽이 되풀이되면 끝
      if (prog) prog(seen.size, p); await zz3();
    }
    return seen;
  }
  // 가볍게 읽기: 화면을 띄우지 않고 원본만 받는다. 처음 3곳은 화면으로 띄운 값과 견줘 똑같을 때만 그 뒤로 원본을 믿는다 (다르면 끝까지 화면으로)
  const lite = { ok: 0, off: false, solOk: 0, solOff: false };
  const rawDoc = async u => { const r = await fetch(u, { credentials: 'same-origin' }); if (!r.ok) throw new Error('응답 ' + r.status); return new DOMParser().parseFromString(await r.text(), 'text/html'); };
  const readRow = async cid => {
    let raw = null;
    if (!lite.off) try { const d = await rawDoc(EDIT(cid)); if (d.querySelector('#spider-edit') && midOf(d)) raw = setRow(d, cid); } catch (e) { }
    if (raw && lite.ok >= 3) return raw;
    const o = await openCrawler(cid); let row; try { row = setRow(o.doc, cid); } finally { o.f.remove(); }
    if (raw) { if (row[10] && raw.join('\u0001') === row.join('\u0001')) lite.ok++; else if (row[10]) lite.off = true; } // 빈 크롤러는 견줄 값이 없어 세지 않음
    return row;
  };
  const readSol = async mid => {
    if (solCache[mid]) return solCache[mid];
    let v = null; try { v = solRead(await rawDoc('/admin/media/edit/' + mid), false); } catch (e) { }
    if (v && v !== NOSOL) return (solCache[mid] = v);
    if (v === NOSOL && !lite.solOff && lite.solOk >= 3) return (solCache[mid] = v);
    const w = await solLive(mid); if (v === NOSOL && w) { if (w === NOSOL) lite.solOk++; else lite.solOff = true; }
    v = w || v; if (v) solCache[mid] = v; return v;
  };
  let csvBusy = false;
  // src: 번호 배열(칸에 넣은 번호) 또는 null(지금 목록 검색 결과에서 앞에서부터)
  async function exportSet(src) {
    if (csvBusy) return; csvBusy = true; const { n: max, again } = setOpt(), D = ls.get(SDK, {}), left = x => again || !isDone(x, D);
    clearBtns(); let stop = false; const sb = btn('■ 멈추기 (여기까지 CSV로 받기)', () => { stop = true; sb.textContent = '읽던 매체까지만 하고 멈춰요…'; });
    const note = '<div style="opacity:.7;margin-top:4px">설정 화면을 읽기만 해요. 수정·저장은 하지 않아요.</div>';
    say('<b>📄 설정 CSV 추출</b><div class="prog" style="opacity:.8;margin-top:4px">뽑을 매체 고르는 중…</div>' + note);
    const pr = (n, p) => { const e = P.querySelector('.prog'); if (e) e.textContent = '목록 ' + p + '쪽까지 ' + n + '곳 확인'; };
    let pool;
    if (src) { pool = src; if (src.some(x => !LDATE.has(x)) && /^\/admin\/crawler\/media/.test(location.pathname)) { let pg = 0; await listScan(m => stop || pg++ >= 10 || src.every(id => m.has(id)), pr); } } // 최종 수정일만 찾는 것이라 10쪽까지만
    else pool = [...await listScan(m => stop || [...m].filter(left).length >= max, pr)];
    const todo = pool.filter(left), ids = todo.slice(0, max), skip = pool.length - todo.length;
    const home = () => { btn('처음으로', batchHome); btn('닫기', () => P.remove()); };
    if (!ids.length) { csvBusy = false; clearBtns(); say('<b>📄 새로 뽑을 매체가 없어요</b><div style="margin-top:4px">' + (skip ? skip + '곳 모두 이미 뽑았어요. 다시 뽑으려면 처음 화면에서 <b>이미 뽑은 것도 포함</b>을 체크하세요.' : src ? '크롤러 번호를 먼저 넣어 주세요.' : '지금 검색 결과에 크롤러가 없어요.') + '</div>'); home(); return; }
    const out = [], bad = [], noSol = [], t0 = Date.now();
    const show = () => { const n = out.filter(Boolean).length + bad.length, m = n > 4 ? Math.ceil((Date.now() - t0) / n * (ids.length - n) / 60000) : 0; say('<b>📄 설정 CSV 추출 ' + n + '/' + ids.length + '</b><div style="opacity:.8;margin-top:4px">' + (skip ? '이미 뽑은 ' + skip + '곳 건너뜀' : '설정 읽는 중') + (m ? ' · 약 ' + m + '분 남음' : '') + '</div>' + note); };
    show(); let next = 0;
    const one = async () => { const i = next++, cid = ids[i];
      try { const row = await readRow(cid), so = await readSol(row[1] || cid); if (so) row[21] = so; else noSol.push(cid); row[22] = LDATE.get(cid) || ''; out[i] = row; }
      catch (e) { bad.push(cid + ' (' + String(e.message || e).slice(0, 60) + ')'); }
      show(); await zz3(); };
    while (!stop && next < ids.length && next < 3) await one(); // 처음 3곳은 견줘 보느라 하나씩
    const lane = async () => { while (!stop && next < ids.length) await one(); }; await Promise.all([lane(), lane(), lane()]);
    csvBusy = false; clearBtns(); const rows = out.filter(Boolean), noDt = rows.filter(r => !r[22]).length;
    const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' })); a.download = '크롤러_설정_추출_' + nowK().replace(/[-:]/g, '').replace(' ', '_') + '_' + rows.length + '곳.csv'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
    let kept = true; if (rows.length) { save(); const D2 = ls.get(SDK, {}), t = nowK(); rows.forEach(r => { D2[r[0]] = t; }); kept = ls.set(SDK, D2); }
    const more = src ? todo.length - rows.length - bad.length : ids.length === max ? max : 0;
    say('<b>📄 설정 CSV ' + (rows.length ? '✅ ' + rows.length + '곳을 받았어요' : '❌ 읽은 매체가 없어요') + '</b>' + (rows.length ? ' (다운로드 폴더)<div style="margin-top:4px">' + (kept ? '이 매체들은 다음에 건너뛰어요.' : '⚠️ 뽑은 기록을 저장하지 못해 다음에 다시 나올 수 있어요 (저장 공간 부족).') + '</div>' : '') +
      (noDt ? '<div style="margin-top:4px">· 최종 수정일을 못 찾아 빈칸: ' + noDt + '곳 (크롤링 미디어의 지금 검색 결과에서 뽑으면 채워져요)</div>' : '') + (noSol.length ? '<div>· 솔루션을 못 읽어 빈칸: ' + noSol.length + '곳 (' + esc(noSol.slice(0, 10).join(', ')) + (noSol.length > 10 ? ' …' : '') + ')</div>' : '') +
      (bad.length ? '<div style="color:#fca5a5">· 설정 화면을 못 읽음: ' + bad.length + '곳 — ' + esc(bad.slice(0, 5).join(', ')) + (bad.length > 5 ? ' …' : '') + '</div>' : ''));
    if (more > 0 && rows.length) btn('▶ 이어서 다음 ' + Math.min(more, max) + '곳 뽑기', () => exportSet(src), true);
    if (rows.length) btn('⬇ 같은 파일 다시 받기', save); home();
  }
  // 일괄 점검 첫 화면의 설정 CSV 칸: 한 번에 몇 곳 · 이미 뽑은 것 건너뛰기
  // ---- 일괄 점검 첫 화면 (개편안 A · 접기 정리형) ----
  const UI = {
    sub: '#a3afba', line: '#262e37', green: '#7fd8ae',
    field: 'box-sizing:border-box;font:inherit;color:#eef1f4;background:#0f1317;border:1px solid #2e3741;border-radius:9px',
    btn2: 'font:inherit;font-weight:600;color:#eef1f4;background:#2b343e;border:1px solid #3b4652;border-radius:9px;cursor:pointer',
    chev: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="flex:none;transition:transform .15s"><path d="M4 6l4 4 4-4"/></svg>',
    chip: on => 'height:32px;padding:0 12px;font:inherit;font-size:13px;border-radius:8px;cursor:pointer;color:' + (on ? '#a5ecca' : '#c3ccd5') + ';background:' + (on ? '#1d3a2f' : '#1c232b') + ';border:1px solid ' + (on ? '#3a7a5d' : '#303a45'),
    row: (cls, title, right) => '<button type="button" class="' + cls + '" aria-expanded="false" style="width:100%;min-height:48px;padding:0;display:flex;align-items:center;gap:12px;font:inherit;text-align:left;color:#eef1f4;background:none;border:0;cursor:pointer"><span style="font-weight:600;flex:none">' + title + '</span>' + right + '<span class="cv" style="display:flex;color:#93a0ad">' + '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="transition:transform .15s"><path d="M4 6l4 4 4-4"/></svg></span></button>'
  };
  // 접는 줄: 머리를 누르면 아래 칸이 열리고 닫힘 (열림 상태는 기억하지 않음 — 매번 닫힌 채로 시작)
  const foldRow = (head, body) => { head.onclick = () => { const open = body.style.display === 'none'; body.style.display = open ? 'flex' : 'none'; head.setAttribute('aria-expanded', String(open)); const sv = head.querySelector('.cv svg'); if (sv) sv.style.transform = open ? 'rotate(180deg)' : ''; }; };
  // 📄 설정 CSV 추출 (도우미 학습용 · 읽기만): 접는 줄 안에 들어감
  const setBox = (ta, body) => {
    const o = setOpt(), D = ls.get(SDK, {}), cnt = Object.keys(D).length, onList = /^\/admin\/crawler\/media/.test(location.pathname);
    body.innerHTML = '<div style="color:' + UI.sub + '">도우미 학습용이에요. 설정을 읽기만 해요.' + (cnt ? ' 뽑은 뒤 설정을 고친 매체는 다시 나와요.' : '') + '</div>' +
      '<div style="display:flex;align-items:center;gap:10px 24px;flex-wrap:wrap"><div style="display:flex;align-items:center;gap:8px;white-space:nowrap"><label>한 번에</label><input class="sn" type="number" min="1" max="2000" value="' + (+o.n || 100) + '" style="width:84px;height:38px;padding:0 10px;' + UI.field + '"><span>곳</span></div>' +
      '<label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input class="sa" type="checkbox"' + (o.again ? ' checked' : '') + ' style="width:16px;height:16px;margin:0;accent-color:#43b883">이미 뽑은 것도 포함</label>' +
      (cnt ? '<a href="javascript:void(0)" class="sc" style="margin-left:auto;font-size:12.5px;color:' + UI.sub + ';text-decoration:underline">뽑은 기록 지우기</a>' : '') + '</div>' +
      '<div class="sb" style="display:grid;grid-template-columns:repeat(' + (onList ? 2 : 1) + ',minmax(0,1fr));gap:8px"></div>';
    const keep = () => { const n = Math.max(1, Math.min(2000, Math.round(+body.querySelector('.sn').value) || 100)); ls.set(SNK, { n, again: body.querySelector('.sa').checked }); };
    body.querySelector('.sn').onchange = keep; body.querySelector('.sa').onchange = keep;
    const sc = body.querySelector('.sc'); let arm = 0; if (sc) sc.onclick = e => { e.preventDefault(); if (Date.now() - arm > 4000) { arm = Date.now(); sc.textContent = '한 번 더 누르면 ' + cnt + '곳 기록 지움'; return; } ls.set(SDK, {}); batchHome(); };
    const add = (t, f, main) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.style.cssText = 'height:40px;' + UI.btn2 + (main ? '' : ';background:none'); x.onclick = () => { keep(); f(); }; body.querySelector('.sb').appendChild(x); };
    if (onList) add('이 검색 결과에서 뽑기', () => exportSet(null), true);
    add('위 칸의 번호로 뽑기', () => exportSet(idsFrom(ta.value)), !onList);
    return cnt;
  };
  function batchHome() {
    clearBtns(); P.style.width = 'min(640px,94vw)'; skinA();
    const onList = /^\/admin\/crawler\/media/.test(location.pathname) && !!document.getElementById('srchoptSubmit');
    // 미디어 목록의 크롤러 칸: '+'(아직 크롤러 설정이 없는 신규)와 연필 아이콘(이미 등록된 크롤러)을 나눠 고를 수 있게 한다
    const pageLinks = onEdit ? [] : [...document.querySelectorAll('a[href*="/admin/crawler/edit/"]')].map(a => ({ id: (a.href.match(/\/edit\/(\d+)/) || [])[1], plus: a.textContent.trim() === '+' })).filter(x => x.id);
    const uniqIds = a => [...new Set(a.map(x => x.id))], pageNew = uniqIds(pageLinks.filter(x => x.plus)), pageReg = uniqIds(pageLinks.filter(x => !x.plus)).filter(id => !pageNew.includes(id));
    let pkSel = 'new'; const pickKind = () => pageNew.length && pageReg.length ? pkSel : 'all'; // 섞여 있으면 매번 '신규만'으로 시작
    const idsOfKind = k => k === 'new' ? pageNew : k === 'reg' ? pageReg : uniqIds(pageLinks);
    const pageIds = idsOfKind(pickKind());
    const last = ls.get(BK, null), hasLast = !!(last && last.items && last.items.length), G = ls.get(GK, []);
    const fb = (cls, t, extra) => '<button type="button" class="' + cls + '" style="height:36px;padding:0 8px;font:inherit;font-size:13px;color:#b6c0ca;background:none;border:0;border-radius:8px;cursor:pointer' + (extra || '') + '">' + t + '</button>';
    say('<div style="display:flex;flex-direction:column;gap:18px;padding-top:18px">' +
      '<div><div style="font-size:21px;font-weight:700;letter-spacing:-.02em;line-height:1.3">여러 크롤러 일괄 점검</div><div style="margin-top:4px;font-size:13px;color:' + UI.sub + '">점검만 하고 저장하지 않아요. 한 번에 100개까지, 매체 사이에 잠깐씩 쉬어요.</div></div>' +
      (onList ? '<div style="display:flex;align-items:center;gap:14px;padding:14px 14px 14px 18px;background:#1c232b;border-radius:12px"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="#e8c26a" stroke-width="1.6" stroke-linecap="round" style="flex:none"><circle cx="11" cy="11" r="4"/><path d="M11 2v2M11 18v2M2 11h2M18 11h2M4.6 4.6L6 6M16 16l1.4 1.4M4.6 17.4L6 16M16 6l1.4-1.4"/></svg>' +
        '<div style="flex:1;min-width:0"><div style="font-weight:600">오늘 점검 한 번에</div><div style="font-size:12.5px;color:' + UI.sub + '">장애, 기사 수 감소, 2주 기사 없음</div></div><button type="button" class="today" style="flex:none;height:38px;padding:0 16px;font-size:13px;' + UI.btn2 + '">모아서 바로 점검</button></div>' : '') +
      '<div style="display:flex;flex-direction:column;gap:8px">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><label style="font-weight:600">점검할 크롤러</label>' +
        (onList ? '<button type="button" class="pretg" style="height:32px;padding:0 4px;display:flex;align-items:center;gap:6px;font:inherit;font-size:13px;color:' + UI.green + ';background:none;border:0;cursor:pointer">이상 크롤러 불러오기 <span class="cv" style="display:flex">' + UI.chev + '</span></button>' : '') + '</div>' +
        (onList ? '<div class="premenu" style="display:none;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px"></div>' : '') +
        (pageNew.length && pageReg.length ? '<div class="pk" style="display:flex;gap:6px;flex-wrap:wrap"></div>' : '') +
        '<textarea class="ids" rows="4" placeholder="크롤러 번호나 설정 페이지 주소를 줄마다 붙여 넣으세요" style="width:100%;padding:12px 14px;resize:vertical;font:13px/1.6 Consolas,monospace;' + UI.field + ';border-radius:10px"></textarea>' +
        '<div class="cnt" style="font-size:12.5px;color:' + UI.sub + '"></div>' +
      '</div>' +
      '<div style="border-top:1px solid ' + UI.line + ';border-bottom:1px solid ' + UI.line + '">' +
        UI.row('fhead', '거르기', '<span class="fsum" style="flex:1;min-width:0;font-size:13px;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></span>') +
        '<div class="fbody" style="display:none;padding:4px 0 18px;flex-direction:column;gap:14px;font-size:13px">' +
          '<div style="display:flex;flex-direction:column;gap:8px"><div style="color:' + UI.sub + '">점검할 주기 (안 고르면 전체)</div><div class="fcyc" style="display:flex;flex-wrap:wrap;gap:6px"></div></div>' +
          '<div style="display:flex;flex-direction:column;gap:8px"><div style="color:' + UI.sub + '">뺄 솔루션 <span style="opacity:.8">(미디어 화면의 기자뉴스 검색 → 솔루션)</span></div><div class="fsol" style="display:flex;flex-wrap:wrap;gap:6px"></div></div>' +
          '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px">' +
            '<div style="display:flex;flex-direction:column;gap:6px"><label style="color:' + UI.sub + '">메모에 이 글자가 있으면 빼기</label><input class="fmemo" placeholder="예: 크롤링 중단, 사이트 일시장애" style="height:38px;padding:0 12px;' + UI.field + '"></div>' +
            '<div style="display:flex;flex-direction:column;gap:6px"><label style="color:' + UI.sub + '" title="도우미가 사이트에서 확인한 최종 기사 기준">새 기사가 이 기간 없으면 빼기</label><select class="fold" style="height:38px;padding:0 10px;' + UI.field + '"><option value="">사용 안 함</option></select></div>' +
          '</div>' +
        '</div>' +
        '<div style="height:1px;background:' + UI.line + '"></div>' +
        UI.row('chead', '설정 CSV 추출', '<span class="csum" style="flex:1;font-size:13px;color:' + UI.sub + ';text-align:right"></span>') +
        '<div class="cbody" style="display:none;padding:4px 0 18px;flex-direction:column;gap:14px;font-size:13px"></div>' +
      '</div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="go" style="flex:1 1 220px;height:48px;font:inherit;font-size:15px;font-weight:700;color:#06281a;background:#56cf98;border:0;border-radius:11px;cursor:pointer">점검 시작</button>' +
        (hasLast ? '<button type="button" class="lastb" style="flex:none;height:48px;padding:0 18px;font:inherit;font-size:13px;color:#d5dce3;background:none;border:1px solid #3b4652;border-radius:11px;cursor:pointer">지난 결과 <span style="color:' + UI.sub + '">' + esc(kst(last.ts)) + ', ' + last.items.length + '개</span></button>' : '') + '</div>' +
      '<div style="display:flex;align-items:center;gap:2px;flex-wrap:wrap;padding:4px 8px;background:#11161b;border:1px solid #242c35;border-radius:10px">' +
        (G.length ? fb('gre', '정답 사례 다시 점검 ' + Math.min(G.length, 100) + '곳') + fb('gex', '정답 사례 내보내기') : '') +
        fb('lrnlink', esc(learnLabel()), ';color:#fcd34d;font-weight:600') + fb('stat', '주간 효과 수치', ';margin-left:auto') +
      '</div>' +
      '</div>');
    const $q = s => P.querySelector(s);
    const ta = $q('.ids'), cnt = $q('.cnt'), go = $q('.go'); ta.value = pageIds.join('\n');
    const KL = { new: '신규(미등록)만', reg: '등록된 크롤러만', all: '전부' };
    const upd = () => { const n = idsFrom(ta.value).length, k = pickKind();
      cnt.textContent = n + '개' + (n > 100 ? ' → 앞의 100개만 점검' : '') + (pageLinks.length && n ? ', 이 화면에서 가져왔어요' + (pageNew.length && pageReg.length ? ' (' + KL[k] + ')' : '') : n ? '' : ' · 번호를 넣어 주세요');
      go.textContent = n ? Math.min(n, 100) + '개 점검 시작' : '점검 시작'; go.style.opacity = n ? '1' : '.55'; };
    { const pk = $q('.pk'); if (pk) { const draw = () => { pk.innerHTML = ''; [['new', pageNew.length], ['reg', pageReg.length], ['all', uniqIds(pageLinks).length]].forEach(([k, n]) => { const b = document.createElement('button'); b.type = 'button'; const on = pickKind() === k; b.textContent = KL[k] + ' ' + n; b.style.cssText = UI.chip(on); b.setAttribute('aria-pressed', String(on)); b.onclick = () => { pkSel = k; ta.value = idsOfKind(k).join('\n'); draw(); upd(); }; pk.appendChild(b); }); }; draw(); } }
    ta.oninput = upd; upd();
    foldRow($q('.fhead'), $q('.fbody')); foldRow($q('.chead'), $q('.cbody'));
    // 거르기: 고른 것은 바로 저장 (머리 줄에 요약)
    const fsumSet = g => { const t = fltSum(g), e = $q('.fsum'); e.textContent = t || '안 씀 · 전부 점검'; e.style.color = t ? UI.green : UI.sub; e.title = t; };
    { const f = fltOf(), chips = (sel, arr, key) => { const el = $q(sel); el.innerHTML = ''; arr.forEach(([v, lb]) => { const b = document.createElement('button'); b.type = 'button'; let on = (fltOf()[key] || []).includes(v); const paint = () => { b.style.cssText = UI.chip(on); b.setAttribute('aria-pressed', String(on)); }; b.textContent = lb; paint();
          b.onclick = () => { on = !on; paint(); const g = fltOf(); g[key] = (g[key] || []).filter(x => x !== v).concat(on ? [v] : []); ls.set(FK, g); fsumSet(g); }; el.appendChild(b); }); };
      chips('.fcyc', CYC, 'cyc'); chips('.fsol', msol().concat([NOSOL]).map(n => [n, n]), 'noSol');
      // 솔루션 선택지 새로 읽기: 이 화면의 첫 크롤러(=미디어 번호) 미디어 화면에서 한 번 (바뀌었으면 다시 그림·없어진 솔루션은 거르기에서 뺌)
      (async () => { const id = idsFrom(ta.value)[0]; if (!id) return; try { const d = new DOMParser().parseFromString(await (await fetch('/admin/media/edit/' + id, { credentials: 'same-origin' })).text(), 'text/html'); const L = solOptions(d); if (!L || L.join('|') === msol().join('|')) return;
        ls.set(SLK, L); const g = fltOf(); g.noSol = (g.noSol || []).filter(x => x === NOSOL || L.includes(x)); ls.set(FK, g); if (!$q('.fsol')) return; chips('.fsol', L.concat([NOSOL]).map(n => [n, n]), 'noSol'); fsumSet(g); } catch (e) { } })();
      const save = (k, v) => { const g = fltOf(); g[k] = v; ls.set(FK, g); fsumSet(g); };
      const fm = $q('.fmemo'); fm.value = f.memo || ''; fm.oninput = () => save('memo', fm.value);
      const fo = $q('.fold'); PERIODS.forEach(([n]) => { const o = document.createElement('option'); o.value = n; o.textContent = n; fo.appendChild(o); }); fo.value = f.old || ''; fo.onchange = () => save('old', fo.value);
      fsumSet(f); }
    { const n = setBox(ta, $q('.cbody')); $q('.csum').textContent = '이미 뽑은 매체 ' + n + '곳'; }

    // 크롤링 미디어 목록 화면: 이상 크롤러를 사이트 필터로 골라 앞의 100개까지 한 번에 넣는다 (목록 화면 필터를 바꾸고 검색만 함 · 저장 없음)
    if (onList) {
      const zz = ms => new Promise(r => setTimeout(r, ms));
      const totalOf = () => { const b = [...document.querySelectorAll('button')].find(x => /Total/.test(x.textContent)); return b ? b.textContent.trim() : ''; };
      const on = (n, v) => document.querySelectorAll('input[name="' + n + '"]' + (v ? '[value="' + v + '"]' : '')).forEach(c => { if (!c.checked) c.click(); });
      const base = () => { on('spiderValid'); on('edit', '1'); }; // 크롤링 정보 '활성' + 매체 작업 '작업'
      const sel = (n, v) => { const x = document.querySelector('select[name="' + n + '"]'); if (x) { x.value = v; x.dispatchEvent(new Event('change', { bubbles: true })); } };
      const collect = async (label, fn) => {
        cnt.textContent = label + ' 필터 적용 중…';
        const rs = document.getElementById('media-filter-reset'); if (rs) { rs.click(); await zz(1200); }
        const pub = document.querySelector('input[name="cease"][value="0"]'); if (pub && !pub.checked) pub.click(); // 매체 상태 '발행'
        fn(); const t0 = totalOf(); document.getElementById('srchoptSubmit').click();
        for (let i = 0; i < 30 && totalOf() === t0; i++) await zz(500);
        await zz(800);
        const ids = [];
        for (let p = 1; p <= 5 && ids.length < 100; p++) {
          const d = new DOMParser().parseFromString(await (await fetch('/admin/crawler/media/' + p, { credentials: 'same-origin' })).text(), 'text/html');
          const got = [...d.querySelectorAll('a[href*="/admin/crawler/edit/"]')].map(a => (a.getAttribute('href').match(/\/edit\/(\d+)/) || [])[1]).filter(Boolean);
          if (!got.length) break; got.forEach(x => { if (!ids.includes(x)) ids.push(x); }); await zz(400);
        }
        return { ids, total: totalOf() };
      };
      // '장애'는 '활성'과 같은 묶음(크롤링 정보)이라 같이 체크하면 '활성 또는 장애'가 된다 → 장애 + 작업만
      const P3 = [['장애', () => { on('spiderNeedChk'); on('edit', '1'); }, '장애 크롤러 (작업)'], ['기사 수 감소', () => { base(); on('crawlDecrease'); on('crawlDaily'); }, '기사 수가 크게 준 크롤러 (활성·작업)'], ['2주 기사 없음', () => { base(); sel('noNewsPeriod', 'news2w'); }, '2주 동안 기사 없는 크롤러 (활성·작업)']];
      // ☀️ 하루 예외 처리: 세 필터를 차례로 모아(겹치면 한 번만, 100개까지) 바로 일괄 점검 → 결과는 '예외만 보기'로
      $q('.today').onclick = async () => {
        const w = laneWins(null); // 버튼을 누른 순간에 창을 잡아 둬야 팝업이 안 막힌다
        const all = [], src = {};
        for (const [lb, fn] of P3) { const r = await collect(lb, fn); r.ids.forEach(id => { if (!all.includes(id)) all.push(id); (src[id] = src[id] || []).push(lb); }); await zz(600); }
        const rs = document.getElementById('media-filter-reset'); if (rs) rs.click();
        if (!all.length) { cnt.textContent = '오늘 점검할 이상 크롤러가 없어요 🎉'; return; }
        ls.set('woong_today_src', src); runBatch(all.slice(0, 100), w);
      };
      // 이상 크롤러 불러오기: 누르면 아래에 세 가지 버튼
      const tg = $q('.pretg'), menu = $q('.premenu'), turn = open => { menu.style.display = open ? 'grid' : 'none'; const sv = tg.querySelector('svg'); if (sv) sv.style.transform = open ? 'rotate(180deg)' : ''; };
      P3.forEach(([lb, fn, tip]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = lb; b.title = tip; b.style.cssText = 'height:40px;font:inherit;font-size:13px;color:#eef1f4;background:#222a33;border:1px solid #333d48;border-radius:9px;cursor:pointer';
        b.onclick = async () => { turn(false); const r = await collect(lb, fn); ta.value = r.ids.slice(0, 100).join('\n'); upd(); cnt.textContent += ' · ' + tip + ' (' + r.total + ' 중 앞의 ' + Math.min(r.ids.length, 100) + '개)'; }; menu.appendChild(b); });
      tg.onclick = () => turn(menu.style.display === 'none');
    }
    go.onclick = () => runBatch(idsFrom(ta.value).slice(0, 100));
    if (hasLast) $q('.lastb').onclick = () => showBatch(last);
    queueBtn();
    // ⑤ 정답 사례 다시 점검: 사람이 확인한 설정에 도우미가 '고칠 값'을 내면 도우미 쪽 회귀(나빠짐) → 바로 보이게
    if (G.length) {
      $q('.gre').onclick = () => runBatch(G.slice(-100).map(g => g.cid), null, { golden: true });
      $q('.gex').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ src: 'woong-golden', exported: new Date().toISOString(), count: G.length, golden: G }, null, 1)], { type: 'application/json' })); a.download = '도우미 정답 사례 ' + new Date(Date.now() + 9 * 3600000).toISOString().slice(5, 16).replace(/[-T:]/g, '') + '.json'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
    }
    $q('.msg .lrnlink').onclick = learnCopy;
    $q('.stat').onclick = showStats;
  }
  // ---- 📈 효과 수치: 수정기록(woong_edit_log)과 미리보기·서버 대조 기록으로 주마다 계산 (이 브라우저 기준) ----
  function weekOf(t) { const d = new Date(t + 9 * 3600000); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); return d.toISOString().slice(0, 10); }
  function statsRows() {
    const W = {}, g = k => W[k] || (W[k] = { media: new Set(), human: 0, humanItems: 0, asis: 0, auto: 0, fixAfter: 0, pv: 0, pvOk: 0, srv: 0, srvOk: 0, sc: 0, scOk: 0 });
    const tOf = r => { const m = String(r.saved || r.filled || '').match(/(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 9 * 3600000 : r.fillTs || 0; };
    const XF = ['title', 'author', 'inserted', 'content', 'category', 'email', 'email(cf)', 'nocontent', '파싱 링크', '시작 페이지', 'Gate URL'];
    for (const r of ls.get(LOGK, [])) {
      const t = tOf(r); if (!t) continue; const w = g(weekOf(t)); w.media.add(r.crawler);
      if (r.kind === '일괄 자동 저장') { w.auto++; continue; }
      if (r.kind === '일괄 저장 후 수정') w.fixAfter++;
      w.human++; const di = (r.diffs || []).filter(d => XF.includes(d.item)).length; w.humanItems += di; if (!di) w.asis++; /* 📌 값 그대로 저장 */
    }
    for (const m of ls.get(MK, [])) { const w = g(weekOf(m.ts)); if (m.k === 'pv') { w.pv++; if (m.st === 'ok') w.pvOk++; } if (m.k === 'srv') { w.srv++; if (m.st === 'ok') w.srvOk++; } if (m.k === 'sc') { const [a, b] = String(m.st).split('/').map(Number); if (b) { w.sc += b; w.scOk += a; } } }
    return Object.keys(W).sort().slice(-8).map(k => { const w = W[k], saves = w.auto + w.human; return { wk: k, media: w.media.size, saves, autoPct: saves ? Math.round(w.auto * 100 / saves) : null, asisPct: saves ? Math.round((w.auto + w.asis) * 100 / saves) : null, touch: w.human ? Math.round(w.humanItems * 10 / w.human) / 10 : null, fixAfter: w.fixAfter, pv: w.pv, pvPct: w.pv ? Math.round(w.pvOk * 100 / w.pv) : null, srv: w.srv, srvPct: w.srv ? Math.round(w.srvOk * 100 / w.srv) : null, scPct: w.sc ? Math.round(w.scOk * 100 / w.sc) : null, sc: w.sc }; });
  }
  function showStats() {
    clearBtns(); P.style.width = 'min(760px,96vw)';
    const rows = statsRows(), pc = v => v === null ? '-' : v + '%', nv = v => v === null ? '-' : v;
    if (!rows.length) { say('<b>📈 효과 수치</b><div style="margin-top:6px">아직 쌓인 기록이 없어요. 📌로 채우고 저장하거나 일괄 저장·미리보기를 하면 주마다 계산돼요.</div>'); btn('처음으로', batchHome); return; }
    const td = 'style="padding:4px 6px;border-bottom:1px solid #374151;text-align:right"';
    const used = lsUsage(), usedTxt = '<div style="margin-top:4px;opacity:.75">💾 도우미 기록 저장 공간: ' + Math.round(used / 1024) + 'KB / 약 5,000KB' + (used > 4e6 ? ' — 거의 찼어요. 차면 오래된 기록부터 자동으로 줄여요.' : '') + '</div>';
    say('<b>📈 프로젝트 혁명 · 효과 수치</b> <span style="opacity:.7">(이 브라우저 기록 기준, 최근 8주)</span>' + usedTxt +
      '<table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;color:#f9fafb"><thead><tr style="text-align:right;border-bottom:1px solid #4b5563"><th style="text-align:left">주(월요일)</th><th>매체</th><th>저장</th><th>도우미 값 그대로</th><th>자동 저장 비율</th><th>매체당 사람 손 항목</th><th>자동 저장 후 사람 수정</th><th>미리보기 통과</th><th>서버 대조 통과</th><th>채점기·규칙 일치</th></tr></thead><tbody>' +
      rows.map(r => '<tr><td style="padding:4px 6px;border-bottom:1px solid #374151">' + r.wk + '</td><td ' + td + '>' + r.media + '</td><td ' + td + '>' + r.saves + '</td><td ' + td + '><b>' + pc(r.asisPct) + '</b></td><td ' + td + '>' + pc(r.autoPct) + '</b></td><td ' + td + '><b>' + nv(r.touch) + '</b></td><td ' + td + '>' + r.fixAfter + '</td><td ' + td + '>' + pc(r.pvPct) + (r.pv ? ' (' + r.pv + ')' : '') + '</td><td ' + td + '><b>' + pc(r.srvPct) + '</b>' + (r.srv ? ' (' + r.srv + ')' : '') + '</td><td ' + td + '>' + pc(r.scPct) + (r.sc ? ' (' + r.sc + ')' : '') + '</td></tr>').join('') + '</tbody></table>' +
      '<div style="opacity:.75;margin-top:6px">· 도우미 값 그대로: 저장 중 도우미가 넣은 추출정보·수집 경로를 사람이 하나도 안 바꾸고 저장한 비율 (자동 저장 포함, 높을수록 좋음) · 자동 저장 비율: 저장 중 💾 일괄 자동 저장 몫 · 매체당 사람 손 항목: 📌 값과 다르게 저장한 추출정보·수집 경로 항목 수 평균 (낮을수록 좋음) · 서버 대조 통과: 붙여 넣은 서버 로그가 미리보기와 일치한 비율 · 채점기·규칙 일치: 새 분석에서 채점기 1등 후보가 규칙이 고른 값과 같은 비율 (높아지면 2단계 검토)</div>');
    btn('📋 회의용 요약 복사', () => {
      const t = ['주\t매체\t저장\t도우미 값 그대로\t자동 저장 비율\t매체당 사람 손 항목\t자동 저장 후 사람 수정\t미리보기 통과\t서버 대조 통과\t채점기·규칙 일치'].concat(rows.map(r => [r.wk, r.media, r.saves, pc(r.asisPct), pc(r.autoPct), nv(r.touch), r.fixAfter, pc(r.pvPct), pc(r.srvPct), pc(r.scPct)].join('\t'))).join('\n');
      copyText(t, () => alertLine('표를 복사했어요 (엑셀·게시판에 붙여 넣기).'));
    }, true);
    btn('처음으로', batchHome);
    if (!P.querySelector('.logline')) P.querySelector('.logbar').innerHTML = '<span class="logline" style="opacity:.8"></span>';
  }
  // 고칠 매체 대기열: 창 맨 위 초록 띠 한 줄 (대기열이 있을 때만)
  function queueBtn() {
    const bar = P.querySelector('.qbar'); bar.innerHTML = '';
    const q = ls.get(QK, null); if (!q || !q.ids || !q.ids.length) return;
    const left = q.ids.filter(id => !(q.done || []).includes(id) && id !== CID);
    if (!left.length) return;
    const a = document.createElement('div'); a.style.cssText = 'margin-bottom:8px;padding:6px 8px;background:#14532d;border-radius:6px;font-weight:700;display:flex;align-items:center;gap:8px';
    const go = document.createElement('span'); go.style.cssText = 'flex:1;cursor:pointer'; go.textContent = '▶ 고칠 매체 ' + (q.done || []).length + '/' + q.ids.length + ' 저장함 · 다음 매체 (' + left[0] + ') →';
    go.onclick = () => { location.href = EDIT(left[0]); };
    // 남은 매체를 안 고칠 거면 대기열을 지운다 (두 번 눌러야 지움)
    const del = document.createElement('span'); del.textContent = '삭제'; del.title = '고칠 매체 대기열 지우기'; del.style.cssText = 'flex:none;cursor:pointer;font-weight:400;font-size:12px;text-decoration:underline;color:#bbf7d0';
    let arm = 0; del.onclick = () => { if (Date.now() - arm > 4000) { arm = Date.now(); del.textContent = '한 번 더 누르면 삭제'; return; } ls.set(QK, null); bar.innerHTML = ''; alertLine('고칠 매체 대기열을 지웠어요.'); };
    a.appendChild(go); a.appendChild(del); bar.appendChild(a);
  }
  async function runBatch(ids, w0, opts) {
    if (!ids.length) return;
    const ws = laneWins(w0);
    if (!ws) { say('팝업이 막혔어요. 주소창 오른쪽의 팝업 차단 아이콘에서 이 사이트를 허용한 뒤 다시 눌러 주세요.'); return; }
    clearBtns(); let stop = false, dead = false; const sb = btn('■ 멈추기 (여기까지 결과 보기)', () => { stop = true; sb.textContent = '지금 점검 중인 매체까지만 하고 멈춰요…'; });
    const res = { ts: Date.now(), items: [], golden: !!(opts && opts.golden) }, doing = new Map(), flt = res.golden ? {} : fltOf(); // 정답 사례 점검은 거르지 않음
    if (fltSum(flt)) res.filter = fltSum(flt);
    const show = () => { const tally = Object.keys(ST).map(k => [k, res.items.filter(x => x.st === k).length]).filter(a => a[1]).map(a => ST[a[0]][0] + ' ' + a[1]).join(' · ');
      say('<b>📚 일괄 점검 ' + res.items.length + '/' + ids.length + ' 끝</b>' + (ws.length > 1 ? ' · 도우미 창 ' + ws.length + '개로 동시에' : '') + '<div style="opacity:.8;margin-top:4px">점검 중: ' + esc([...doing.values()].join(', ') || '-') + '</div><div class="prog" style="opacity:.75;margin-top:4px">설정 페이지 읽는 중</div><div style="margin-top:6px">' + esc(tally) + '</div>'); };
    await lanes(ws, ids.length, () => stop || dead, async (i, w, hold) => {
      const cid = ids[i], it = { cid }; doing.set(i, cid); show();
      try {
        const c = await readCrawler(cid); it.url = c.mediaUrl; it.media = hostOf(c.mediaUrl); if (/^\d+$/.test(c.mid)) it.mid = c.mid;
        if (!c.mediaUrl) throw new Error('설정 페이지에 홈페이지 주소가 없습니다');
        { const why = await fltWhy(c.current, flt, cid, c.mid); if (why) { it.st = 'cut'; it.msg = why; it.cur = c.current; doing.delete(i); it.ord = i; res.items.push(it); res.items.sort((a, b) => a.ord - b.ord); ls.set(BK, res); show(); return; } }
        doing.set(i, cid + ' ' + it.media); show();
        const d = await hold(it.media, () => askHelper(w, c.mediaUrl, c.current));
        { const days = (PERIODS.find(x => x[0] === flt.old) || [])[1]; if (days && d.lastArticle && Date.now() - d.lastArticle > days * 86400000) { it.st = 'cut'; it.msg = '거름: 사이트 최종 기사 ' + (d.lastArticleText || '') + ' (' + flt.old + ' 넘게 새 기사 없음)'; it.cur = c.current; it.d = slim(d); doing.delete(i); it.ord = i; res.items.push(it); res.items.sort((a, b) => a.ord - b.ord); ls.set(BK, res); show(); return; } }
        it.cur = c.current; // 못 찾은 매체 묶음 내보내기(도우미 학습용)에 지금 설정을 같이 싣는다
        it.fpChg = fpNote(it.cid, d.fp); it.d = slim(d); it.st = stOf(d, c.current); it.req = reqMissing(c.current, d); it.opt = optMissing(c.current, d); it.ai = aiNeed(d); it.ajaxOn = !!c.current.ajaxArticle; it.fresh = !(c.current.fields || []).length && !(c.current.startUrls || []).filter(Boolean).length && !String(c.current.urlPattern || '').trim();
      } catch (e) {
        if (e.message === 'NOHELPER') { dead = true; doing.delete(i); return; }
        it.st = 'err'; it.msg = String(e.message || e).slice(0, 300);
      }
      doing.delete(i); it.ord = i; res.items.push(it); res.items.sort((a, b) => a.ord - b.ord);
      if (!ls.set(BK, res)) { res.items.forEach(x => { if (x.d) x.d.report = x.d.report.filter(r => r.status !== 'ok'); }); ls.set(BK, res); }
      show();
    });
    laneClose(ws);
    if (dead) { say('❌ 도우미 창이 응답하지 않아요. CrawlerHelper.exe를 켜고 다시 눌러 주세요.' + (res.items.length ? '<br>여기까지 ' + res.items.length + '개 결과는 [지난 결과 보기]에 남아 있어요.' : '')); clearBtns(); btn('처음으로', batchHome, true); btn('닫기', () => P.remove()); return; }
    showBatch(res);
  }
  function showBatch(res) {
    if (res && res.golden) setTimeout(() => { // 정답 사례 점검 결과 요약
      const bad = (res.items || []).filter(it => it.d && Object.keys(it.d.changes || {}).length);
      const box = '<div style="margin:6px 0;padding:6px 8px;border:1px solid ' + (bad.length ? '#f59e0b' : '#16a34a') + ';border-radius:6px"><b>🧪 정답 사례 점검</b> · ' + res.items.length + '곳 중 ' + (bad.length ? '도우미가 사람이 확인한 값을 바꾸려는 곳 ' + bad.length + '곳 (도우미 규칙이 나빠졌을 수 있어요 — 묶음으로 내보내 Claude에 주세요)<br>· ' + bad.map(it => esc(it.media || it.cid) + ': ' + esc(fixNames(it.d).join(', '))).join('<br>· ') : '도우미가 바꾸려는 값 없음 ✅') + '</div>';
      const m = P.querySelector('.msg'); if (m) m.insertAdjacentHTML('afterbegin', box);
    }, 0);
    clearBtns(); P.style.width = 'min(760px,96vw)';
    const order = ['need', 'fix', 'bad', 'conn', 'err', 'warn', 'skip', 'ok', 'saved', 'cut'], items = [...res.items].sort((a, b) => order.indexOf(a.st) - order.indexOf(b.st));
    const sum = order.map(k => [k, items.filter(x => x.st === k).length]).filter(a => a[1]).map(a => ST[a[0]][0] + ' ' + ST[a[0]][1] + ' ' + a[1]).join(' · ');
    say('<b>📚 일괄 점검 결과</b> <span style="opacity:.7">(' + kst(res.ts) + ', ' + items.length + '개)</span><div style="margin:4px 0 8px">' + esc(sum) + (res.filter ? ' <span style="opacity:.75">(거르기: ' + esc(res.filter) + ')</span>' : '') + '</div>' +
      '<div style="opacity:.8;margin-bottom:6px">💾 <b>자동으로 고치고 저장</b>: 체크한 매체 중 🔧 고칠 값이 있고 🤖·🚨·주의가 없고 신뢰도 70 이상인 매체만 설정 페이지 저장 검사를 거쳐 저장해요 (관리자 메모에 기록). 🔧 <b>하나씩 고치기</b>: 설정 페이지를 열어 📌로 채우고 직접 저장해요.</div>' +
      '<table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr style="text-align:left;border-bottom:1px solid #4b5563"><th style="padding:4px"><input type="checkbox" class="all"></th><th>크롤러</th><th>매체</th><th>결과</th><th>내용</th></tr></thead><tbody>' +
      items.map(it => '<tr data-st="' + it.st + '" style="border-bottom:1px solid #374151;vertical-align:top"><td style="padding:4px"><input type="checkbox" class="pick" value="' + esc(it.cid) + '"' + (it.st === 'fix' ? ' checked' : '') + (it.d && it.st !== 'saved' ? '' : ' disabled') + '></td><td style="padding:4px;white-space:nowrap"><a href="' + EDIT(esc(it.cid)) + '" style="color:#86efac">' + esc(it.cid) + '</a></td><td style="padding:4px;word-break:break-all">' + esc(it.media || '-') + '</td><td style="padding:4px;white-space:nowrap">' + ST[it.st][0] + ' ' + ST[it.st][1] + '</td><td style="padding:4px">' + (it.fpChg ? '<span style="color:#93c5fd" title="최근 점검 때와 사이트 칸 모양이 달라졌어요. 값이 이상하면 새로 분석하세요.">🔄 구조 바뀜(' + esc(it.fpChg.join('·')) + ') </span>' : '') + whyHTML(it) + ((it.ai || []).length ? '<div style="color:#fcd34d">🤖 AI 재점검 권장: ' + esc(it.ai.join(' · ').slice(0, 200)) + '</div>' : '') + '</td></tr>').join('') + '</tbody></table>');
    const picks = () => [...P.querySelectorAll('.pick:checked')].map(x => x.value);
    const go = btn('🔧 체크한 매체 고치기', () => {
      const ids = picks(); if (!ids.length) return;
      const patches = {}; ids.forEach(id => { const it = res.items.find(x => x.cid === id); if (it && it.d) patches[id] = Object.assign({}, it.d, { batchTs: res.ts }); });
      if (!ls.set(QK, { ts: Date.now(), ids, done: [], patches })) { say('이 브라우저에 대기열을 저장하지 못했어요 (저장 공간 부족). 매체 수를 줄여 다시 해 주세요.'); return; }
      location.href = EDIT(ids[0]);
    }, true);
    const old = Date.now() - res.ts > 86400000;
    let arm = 0;
    const sv = btn('💾', () => {
      const ids = picks(), ok = ids.filter(id => canAuto(res.items.find(x => x.cid === id) || {}));
      if (old) { alertLine('점검한 지 하루가 지났어요. 다시 점검한 뒤 자동 저장하세요.'); return; }
      if (!ok.length) { alertLine('자동 저장할 수 있는 매체가 없어요 (🔧 고칠 값 있음 중 🤖·🚨·주의가 없고 신뢰도 70 이상인 매체만 자동 저장).'); return; }
      if (Date.now() - arm > 5000) { arm = Date.now(); sv.textContent = '⚠️ 한 번 더 누르면 ' + ok.length + '개 저장 시작'; return; }
      runSave(res, ok);
    }, true);
    const upd = () => {
      const ids = picks(), n = ids.filter(id => canAuto(res.items.find(x => x.cid === id) || {})).length;
      go.textContent = '🔧 하나씩 고치기 (' + ids.length + ')'; sv.textContent = '💾 자동으로 고치고 저장 (' + n + '개' + (ids.length > n ? ', 나머지 ' + (ids.length - n) + '개는 하나씩' : '') + ')'; arm = 0;
    }; upd();
    P.querySelectorAll('.pick').forEach(x => x.onchange = upd);
    P.querySelector('.all').onchange = e => { P.querySelectorAll('.pick:not(:disabled)').forEach(x => { x.checked = e.target.checked; }); upd(); };
    // 서버 확인 명령어: 저장한 매체(없으면 체크한 매체)의 미디어 번호로 한 번에 (서버 ~/crawler 에서 붙여 넣기, 도우미가 서버에 접속하지는 않음)
    btn('🖥️ 서버 명령어 복사', () => {
      const saved = items.filter(it => it.st === 'saved' && it.mid), pick = picks().map(id => items.find(x => x.cid === id)).filter(it => it && it.mid);
      const list = saved.length ? saved : pick;
      if (!list.length) { alertLine(items.some(it => it.st === 'saved') ? '미디어 번호를 읽지 못했어요. 다시 점검한 뒤 눌러 주세요.' : '저장한 매체나 체크한 매체가 없어요.'); return; }
      // 매체마다 한 줄씩: 하나씩 돌려 보고 결과를 확인할 수 있게 (줄마다 [복사], 전체는 한 줄에 매체 하나씩)
      const rows = list.filter((it, i) => list.findIndex(x => x.mid === it.mid) === i).map(it => ({ it, cmd: 'spdown -d 21 ' + it.mid + '; scrapy crawl sp' + it.mid }));
      const copy = (t, ok) => { const fb = () => { const x = document.createElement('textarea'); x.value = t; document.body.appendChild(x); x.select(); try { document.execCommand('copy'); } catch (e) { } x.remove(); }; (navigator.clipboard ? navigator.clipboard.writeText(t).catch(fb) : Promise.resolve(fb())).then(ok); };
      const box = P.querySelector('.cmdbox') || P.querySelector('.msg').appendChild(document.createElement('div')); box.className = 'cmdbox';
      box.innerHTML = '<div style="margin-top:10px;border-top:1px solid #4b5563;padding-top:6px">🖥️ <b>서버 확인 명령어</b> <span style="opacity:.7">(' + (saved.length ? '저장한' : '체크한') + ' 매체 ' + rows.length + '개 · 서버 ~/crawler 에서 한 줄씩 실행해 확인)</span></div>' +
        rows.map((r, i) => '<div style="display:flex;gap:6px;align-items:center;margin:4px 0"><span style="min-width:120px;opacity:.85;word-break:break-all">' + esc(r.it.cid) + ' ' + esc(r.it.media || '') + '</span><code style="flex:1;padding:4px 6px;background:#111827;border-radius:6px;word-break:break-all;user-select:all;color:#f9fafb">' + esc(r.cmd) + '</code><button type="button" data-i="' + i + '" style="padding:4px 8px;border-radius:6px;border:0;cursor:pointer;font-size:12px;background:#374151;color:#f9fafb;white-space:nowrap">복사</button></div>').join('') +
        '<div style="opacity:.75;margin-top:4px">확인: ERROR·Traceback 없는지, 기사 항목(title·content 등)이 채워지는지, \'Skip Old News\'·\'Available Link Not Found\'만 반복되지 않는지</div>';
      box.querySelectorAll('button[data-i]').forEach(b => b.onclick = () => copy(rows[+b.dataset.i].cmd, () => { b.textContent = '✅ 복사됨'; b.style.background = '#14532d'; }));
      const all = rows.map(r => r.cmd).join('\n');
      copy(all, () => alertLine('매체 ' + rows.length + '개 명령어를 한 줄에 하나씩 복사했어요. 줄마다 [복사]로 하나씩 복사할 수도 있어요.'));
    });
    if (items.some(it => it.st === 'saved')) {
      const hasPv = items.some(it => it.pv);
      btn('📋 매핑 미리보기 ' + (hasPv ? '다시 돌리기' : '열기') + ' (저장한 ' + items.filter(it => it.st === 'saved').length + '개)', () => runPreview(res), !hasPv);
      if (hasPv) btn('📋 지난 미리보기 보기', () => { const n = items.filter(it => it.pv).length; pvShow(res, n, n); });
    }
    btn('📋 결과 표 복사', () => {
      const t = ['크롤러\t매체\t결과\t내용\t서버 확인 명령어'].concat(items.map(it => [it.cid, it.media || '', ST[it.st][1], String(whyOf(it)).replace(/\s+/g, ' '), it.mid ? 'spdown -d 21 ' + it.mid + '; scrapy crawl sp' + it.mid : ''].join('\t'))).join('\n');
      const fb = () => { const x = document.createElement('textarea'); x.value = t; document.body.appendChild(x); x.select(); try { document.execCommand('copy'); } catch (e) { } x.remove(); };
      (navigator.clipboard ? navigator.clipboard.writeText(t).catch(fb) : Promise.resolve(fb())).then(() => alertLine('표를 복사했어요 (엑셀·게시판에 붙여 넣기).'));
    });
    const again = items.filter(x => x.st === 'err' || x.st === 'conn').map(x => x.cid);
    if (again.length) btn('↻ 실패한 ' + again.length + '개 다시 점검', () => runBatch(again));
    btn('처음으로', batchHome);
    // 예외만 보기: ✅ 문제없음·💾 저장함 줄은 숨기고 사람이 볼 것만
    { const quiet = items.filter(it => it.st === 'ok' || it.st === 'saved').length; if (quiet) { let on = false; const a = link('예외만 보기 (' + (items.length - quiet) + '개)', () => { on = !on; P.querySelectorAll('tr[data-st="ok"],tr[data-st="saved"]').forEach(r => { r.style.display = on ? 'none' : ''; }); a.textContent = on ? '전체 보기 (' + items.length + '개)' : '예외만 보기 (' + (items.length - quiet) + '개)'; }); } }
    // 🤖 못 찾은 매체 묶음: 필수값 없음·AI 재점검 권장·❌ 항목이 있는 매체를 한 파일로 → Claude에 주면 도우미 규칙을 고치는 데 씀
    { const miss = items.filter(it => it.d && ((it.req || []).length || (it.ai || []).length || ((it.d.report || []).some(r => r.status === 'bad'))));
      // 한 번 내보낸 묶음은 [🧹 묶음 초기화]로 비운다 (결과 표는 그대로, 묶음 대상에서만 뺌 · 새로 점검하면 다시 잡힘)
      const left = miss.filter(it => !it.sent), gone = miss.filter(it => it.sent), redo = () => { ls.set(BK, res); showBatch(res); };
      const wipe = () => { left.forEach(it => { it.sent = Date.now(); }); redo(); };
      if (left.length) link('🧹 묶음 초기화 (' + left.length + ')', () => { if (confirm('못 찾은 매체 ' + left.length + '개를 묶음에서 비울까요? 결과 표는 그대로 남고, 되돌릴 수 있어요.')) wipe(); });
      if (gone.length) link('↩️ 초기화한 묶음 되돌리기 (' + gone.length + ')', () => { gone.forEach(it => { delete it.sent; }); redo(); });
      if (left.length) link('🤖 못 찾은 매체 묶음 내보내기 (' + left.length + ')', () => { const miss = left;
        const t = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
        const head = ['[도우미 학습 묶음] ' + t + ' · 일괄 점검에서 도우미가 값을 확실히 못 찾은 매체 ' + miss.length + '개 (📌 ' + VER + ')', '', '요청: 매체마다 확인용 기사를 직접 열어 문제 항목의 맞는 XPath를 찾고, 도우미(core.js)가 왜 못 찾았는지 원인을 묶어 특정 매체 땜질이 아닌 일반 규칙으로 고쳐 주세요. 지침(추출정보 순서 title, author, inserted, content, category, email · 단순한 XPath · 실제 기사에 돌려 확인)을 따르고, 고친 뒤 회귀 허브로 이전 결과가 깨지지 않는지 확인해 주세요.', ''];
        const body = miss.map((it, i) => '==================== ' + (i + 1) + '/' + miss.length + ' ====================\n' + claudeBundle({ cid: it.cid, mid: it.mid, media: it.media, url: it.url, cur: it.cur, problems: [...new Set([...(it.req || []).map(x => '필수 추출정보 없음: ' + x), ...(it.ai || []), ...((it.d.report || []).filter(r => r.status === 'bad').map(r => r.item + ': ' + String(r.detail || '').split('\n')[0].slice(0, 160)))])].slice(0, 12), arts: it.d.samples || [] }).split('\n').filter(l => !/^요청: 위 기사들을/.test(l)).join('\n'));
        const txt = head.concat(body).join('\n');
        try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + txt], { type: 'text/plain;charset=utf-8' })); a.download = '도우미 학습 묶음 ' + t.replace(/[-: ]/g, '').slice(4, 12) + '.txt'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); } catch (e) { }
        copyText(txt, () => alertLine('못 찾은 매체 ' + miss.length + '개를 파일로 받고 클립보드에도 복사했어요. Claude에 파일을 올리거나 붙여 넣으면 도우미를 고쳐요. 다 보냈으면 [🧹 묶음 초기화]를 누르세요.'));
      }); }
    link('📈 효과 수치', showStats);
    if (!P.querySelector('.logline')) P.querySelector('.logbar').innerHTML = '<span class="logline" style="opacity:.8"></span>';
  }
  // 대기열에 있는 크롤러 설정 페이지에서 📌를 누르면: 보관한 점검 결과로 채우고(저장은 직접) 다음 매체로 넘어가는 버튼을 준다
  async function queueStep(q) {
    const idx = q.ids.indexOf(CID), done = q.done || [], next = q.ids.slice(idx + 1).concat(q.ids.slice(0, idx)).find(id => id !== CID && !done.includes(id));
    const head = '<div style="margin-bottom:6px;padding:4px 6px;background:#14532d;border-radius:6px">📚 고칠 매체 ' + (idx + 1) + '/' + q.ids.length + ' · 저장함 ' + done.length + '개</div>';
    const navBtns = () => {
      if (next) btn('➡️ 다음 매체 (' + next + ')', () => { location.href = EDIT(next); }, true);
      else btn('🏁 대기열 끝내기', () => { ls.set(QK, null); alertLine('대기열을 비웠어요.'); clearBtns(); btn('닫기', () => P.remove()); }, true);
      link('일괄 점검 화면', batchHome);
      if (next) { let arm = 0; const d = link('대기열 삭제', () => { if (Date.now() - arm > 4000) { arm = Date.now(); d.textContent = '한 번 더 누르면 대기열 삭제'; return; } ls.set(QK, null); P.querySelector('.qbar').innerHTML = ''; alertLine('고칠 매체 대기열을 지웠어요.'); clearBtns(); btn('닫기', () => P.remove()); }); }
    };
    // 새로 분석·다시 점검을 눌러도 대기열 버튼이 남게 (apply가 '닫기' 대신 이걸 단다)
    QNAV = () => { navBtns(); link('다시 점검', () => start('check')); link('🧭 새로 분석해서 전체 채우기', () => start('new')); };
    if (done.includes(CID)) { say(head + '✅ 이 매체는 저장했어요.'); clearBtns(); QNAV(); return; }
    const d = q.patches[CID];
    if (!d) { say(head + '이 매체의 점검 결과가 없어요.'); clearBtns(); QNAV(); return; }
    await apply(d);
    P.querySelector('.msg').insertAdjacentHTML('afterbegin', head + (Date.now() - (d.batchTs || q.ts) > 2 * DAYMS ? '<div style="color:#fcd34d">⚠ 이틀 넘게 지난 점검 결과예요. 이상하면 [다시 점검]을 누르세요.</div>' : ''));
  }
  const DAYMS = 86400000;

  learnAuto(); learnTimer();
  if (!onEdit) { batchHome(); return; }
  // 도우미 창에서 '결과 복사'한 내용이 있으면 바로 적용할지 묻는다 (자동 전달이 안 되는 환경 대비)
  let clip = null;
  try { const j = JSON.parse(await navigator.clipboard.readText()); if (j && j.src === 'woong-helper' && (!j.media || !mediaHost || hostOf('http://' + j.media) === mediaHost)) clip = j; } catch (e) { }
  say('<div>매체: <b>' + esc(mediaHost || '(주소 없음)') + '</b></div>' + (hasValues ? '<div style="opacity:.8">이미 설정이 들어 있는 크롤러입니다.</div>' + reqBox(reqMissing(current(), null)) + optBox(optMissing(current(), null)) : ''));
  // 수정 기록 상태줄: 쌓인 건수 + 내보내기, 이 크롤러를 전에 📌로 채운 적이 있으면 이번 [저장] 때 비교
  { const n = ls.get(LOGK, []).length, b = baseOf(); const bar = P.querySelector('.logbar');
    bar.innerHTML = '<span class="logline">📝 수정 기록 ' + n + '건' + (b ? ' · ' + new Date(b.ts + 9 * 3600000).toISOString().slice(5, 16).replace('T', ' ') + ' 📌 값과 [저장] 때 비교' : '') + '</span> · ';
    const ex = document.createElement('a'); ex.href = 'javascript:void(0)'; ex.textContent = '내보내기'; ex.style.cssText = 'color:#d1d5db;text-decoration:underline;cursor:pointer'; ex.onclick = e => { e.preventDefault(); exportLog(); }; bar.appendChild(ex);
    bar.appendChild(document.createTextNode(' · ')); const lb = document.createElement('a'); lb.href = 'javascript:void(0)'; lb.textContent = learnLabel(); lb.className = 'lrnlink'; lb.style.cssText = 'color:#fcd34d;text-decoration:underline;cursor:pointer;font-weight:700'; lb.onclick = e => { e.preventDefault(); learnCopy(); }; bar.appendChild(lb);
    // 👍·🙋는 화면이 바뀌어도(📌 채우기·점검·저장 뒤) 남도록 맨 아래 줄에 둔다 (예전엔 첫 화면 링크 줄에만 있어 채우고 나면 사라짐)
    { const row = document.createElement('div'); row.className = 'lrnrow'; row.style.cssText = 'margin-top:4px;font-size:12px';
      const mk = (t, f) => { const a = document.createElement('a'); a.href = 'javascript:void(0)'; a.textContent = t; a.style.cssText = 'color:#86efac;text-decoration:underline;cursor:pointer;font-weight:700'; a.onclick = e => { e.preventDefault(); f(); }; return a; };
      const goodMark = () => { setTimeout(learnRefresh, 0); const ok = goldenAdd({ cid: CID, media: mediaHost, url: mediaUrl, mid: midOf(document), cms: ((ls.get(BASEK, {})[CID]) || {}).cms || [], cur: current() }, '사람이 표시'); alertLine(ok ? '이 크롤러 설정을 정답 사례로 기억했어요 (같은 솔루션 매체 분석·도우미 회귀 점검에 씀).' : '추출정보가 없어 정답 사례로 기억하지 않았어요.'); };
      row.append(mk('👍 맞음 (정답 사례로)', goodMark), document.createTextNode(' · '), mk('🙋 못 찾은 값 알려주기', learnMissForm)); bar.appendChild(row); }
    if (b) hookSave(); }
  hookLint();
  { const q = ls.get(QK, null); if (q && q.ids && q.ids.includes(CID)) { hookSave(); await queueStep(q); return; } }
  if (clip) btn('📋 복사한 결과 적용' + (clip.kind === 'patch' ? ' (점검)' : ''), () => apply(clip), true);
  // 주 버튼은 상황에 맞는 것 하나만 크게, 나머지는 아래 작은 링크로
  if (hasValues) { btn('🔍 지금 설정 점검', () => start('check'), !clip); link('새로 분석해서 전체 채우기', () => start('new')); }
  else btn('🆕 분석해서 채우기', () => start('new'), !clip);
  link('여러 크롤러 일괄 점검', batchHome);
  if (hasValues) link('📋 매핑 미리보기', pvClick);
  { const lp = ls.get(PVK, null); if (lp && lp.items && lp.items[0] && lp.items[0].cid === CID && lp.items[0].pv) link('지난 미리보기', () => pvShow(lp, 1, 1)); }
  queueBtn();
});
// 즐겨찾기 안에 코드가 통째로 들어가므로, 어떤 버전의 즐겨찾기인지 이름과 작은 창에 표시 (규칙 버전과 같이 올릴 것)
const FILLER_VER = 'v135';
const FILLER_BOOKMARKLET = 0;
