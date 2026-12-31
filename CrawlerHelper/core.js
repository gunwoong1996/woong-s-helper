/* rules-version: 153 */
/* 크롤러 설정 도우미 - 분석 엔진 (AI 없이 규칙 기반) */
'use strict';
const DAY = 86400000;
let LOG = () => {};

/* ---------- 네트워크 ---------- */
async function api(url) {
  const r = await fetch('/api/fetch?url=' + encodeURIComponent(url) + '&ua=' + encodeURIComponent(window.__UA || ''));
  const j = await r.json();
  if (j.b64) {
    const bin = atob(j.b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    j.text = decodeBytes(bytes, j.ct || '');
  } else j.text = '';
  return j; // {ok,status,ct,final,text,err,insecure}
}
function decodeBytes(bytes, ct) {
  let cs = (ct.match(/charset=([\w-]+)/i) || [])[1];
  if (!cs) {
    const head = new TextDecoder('latin1').decode(bytes.slice(0, 4096));
    cs = (head.match(/charset=["']?([\w-]+)/i) || [])[1] || (head.match(/encoding=["']([\w-]+)/i) || [])[1];
  }
  cs = (cs || 'utf-8').toLowerCase();
  if (/ks_c_5601|euc-kr|cp949|ksc5601|x-windows-949/.test(cs)) cs = 'euc-kr';
  try { return new TextDecoder(cs).decode(bytes); } catch (e) { return new TextDecoder('utf-8').decode(bytes); }
}
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = { error: String(e) }; } }
  }));
  return out;
}
// 짧은 시간에 여러 번 요청하면 403·429로 막는 사이트(예: 세종25시 — 기사 3건을 동시에 받으면 2건이 403)
//   짧은 오류 응답이면 잠시 쉬었다 다시 받는다 (분석 한 번에 10번까지만 · 계속 막힌 사이트는 그대로 오류)
let RATE_HIT = 0, RATE_OK = 0;
const __apiRaw = api;
api = async function (url) {
  let r = await __apiRaw(url);
  for (let k = 0; k < 2 && RATE_HIT < 10 && r && (r.status === 429 || ((r.status === 403 || r.status === 503) && (r.text || '').length < 3000)); k++) {
    RATE_HIT++; await new Promise(res => setTimeout(res, 1500 * (k + 1)));
    r = await __apiRaw(url); if (r && r.status === 200) RATE_OK++;
  }
  return r;
};
// 같은 주소를 짧은 시간 안에 다시 받지 않는다 (점검의 기존 설정 확인과 새 분석, 저장 뒤 미리보기가 같은 홈·기사를 받음)
//   정상 응답(200)만 3분 동안 기억, 받는 중인 주소는 그 요청을 같이 기다림. 글자 수 합 3천만 자를 넘으면 오래된 것부터 버림
const PAGE_CACHE = new Map(); let PAGE_CHARS = 0;
const __apiRetry = api;
api = function (url) {
  const k = (window.__UA || '') + '\n' + url, hit = PAGE_CACHE.get(k);
  const cp = r => (r && typeof r === 'object' ? { ...r } : r); // 받은 쪽이 응답을 고쳐도(meta refresh 등) 기억한 원본은 그대로
  if (hit && Date.now() - hit.t < 180000) return hit.p.then(cp);
  if (hit) { PAGE_CACHE.delete(k); PAGE_CHARS -= hit.n; }
  const e = { t: Date.now(), n: 0, p: null };
  e.p = __apiRetry(url).then(r => {
    if (!r || r.status !== 200 || r.err) { if (PAGE_CACHE.get(k) === e) PAGE_CACHE.delete(k); return r; }
    e.n = (r.text || '').length + (r.b64 || '').length; PAGE_CHARS += e.n;
    for (const [k2, v] of PAGE_CACHE) { if (PAGE_CHARS <= 3e7 || k2 === k) break; PAGE_CACHE.delete(k2); PAGE_CHARS -= v.n; }
    return r;
  }, err => { if (PAGE_CACHE.get(k) === e) PAGE_CACHE.delete(k); throw err; });
  PAGE_CACHE.set(k, e); return e.p.then(cp);
};

/* ---------- 파싱 유틸 ---------- */
const parseHTML = t => new DOMParser().parseFromString(t, 'text/html');
function parseXML(t) {
  const d = new DOMParser().parseFromString(t, 'text/xml');
  return d.getElementsByTagName('parsererror').length ? null : d;
}
// 같은 문서에 같은 XPath를 여러 번 돌리지 않는다 (후보 고르기·검증·채점기가 같은 식을 반복). 문서는 받은 뒤 고치지 않으므로 문서별로 기억
//   결과 배열은 복사해서 돌려준다 (호출한 쪽이 고쳐도 기억한 값은 그대로)
const XP_CACHE = new WeakMap();
function xp(doc, expr) {
  let m = doc && XP_CACHE.get(doc); if (!m && doc) { m = new Map(); XP_CACHE.set(doc, m); }
  let r = m && m.get(expr);
  if (!r) { r = xpRaw(doc, expr); if (m && m.size < 5000) m.set(expr, r); }
  return { ...r, vals: r.vals.slice(), nodes: r.nodes.slice() };
}
function xpRaw(doc, expr) {
  try {
    let r = doc.evaluate(expr, doc, null, XPathResult.ANY_TYPE, null);
    if (r.resultType === XPathResult.STRING_TYPE) return { ok: true, vals: r.stringValue.trim() ? [r.stringValue.replace(/\s+/g, ' ').trim()] : [], nodes: [], str: true };
    if (r.resultType === XPathResult.NUMBER_TYPE) return { ok: true, vals: [String(r.numberValue)], nodes: [] };
    if (r.resultType === XPathResult.BOOLEAN_TYPE) return { ok: true, vals: [String(r.booleanValue)], nodes: [] };
    r = doc.evaluate(expr, doc, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    const vals = [], nodes = [];
    for (let i = 0; i < r.snapshotLength; i++) {
      const n = r.snapshotItem(i); nodes.push(n);
      vals.push(((n.nodeType === 2 || n.nodeType === 3) ? n.nodeValue : n.textContent || '').replace(/\s+/g, ' ').trim());
    }
    return { ok: true, vals, nodes };
  } catch (e) { return { ok: false, err: String(e.message || e), vals: [], nodes: [] }; }
}
function decodeEnt(s) {
  // 숫자 참조(&#038; = &)도 푼다 — 워드프레스 RSS link의 "?utm_source=rss&#038;utm_medium=…"를 그대로 두면 # 뒤가 잘린 주소가 된다 (예: 테크42)
  return s.replace(/&#0*(\d{2,5});/g, (m, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]{2,4});/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}
function tagText(b, tag) {
  const t = tag.replace(':', '\\:');
  const m = b.match(new RegExp('<' + t + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + t + '>', 'i'));
  return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
}
function parseDate(s) {
  if (!s) return null; s = String(s).trim();
  s = s.replace(/\s(KST|JST)$/, ' +0900'); // RSS pubDate "Mon, 21 Dec 2026 14:03:49 KST" (자바스크립트는 KST를 모름)
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const d = Date.parse(s); if (!isNaN(d)) return d; }
  if (/^[A-Z][a-z]{2},/.test(s) || /GMT$|[+-]\d{4}$/.test(s)) { const d = Date.parse(s); if (!isNaN(d)) return d; }
  const m = s.match(/(20\d\d|\b\d\d)[-.\/년]\s?(\d{1,2})[-.\/월]\s?(\d{1,2})(?:[^\d]{1,12}?(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    let y = +m[1]; if (y < 100) y += 2000;
    let h = m[4] ? +m[4] : 0; if (/오후/.test(s) && h < 12) h += 12;
    const p = x => String(x).padStart(2, '0');
    const d = Date.parse(`${y}-${p(m[2])}-${p(m[3])}T${p(h)}:${m[5] || '00'}:${m[6] || '00'}+09:00`);
    if (!isNaN(d)) return d;
  }
  const d = Date.parse(s); return isNaN(d) ? null : d;
}
const fmt = ms => ms ? new Date(ms + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '-';
const fmtMD = ms => ms ? new Date(ms + 9 * 3600000).toISOString().slice(5, 10) : '-';
function safeDec(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
// 쿠키를 안 쓰는 접속(크롤러·도우미)에 PHP가 링크마다 붙이는 세션값(&PHPSESSID=…)은 빼고 본다 — 접속마다 달라 같은 기사가 다른 주소가 된다 (예: 고려일보)
function abs(href, base) { try { const u = new URL(href, base); if (/[?&](PHPSESSID|jsessionid|sessionid)=/i.test(u.search)) { for (const k of [...u.searchParams.keys()]) if (/^(PHPSESSID|jsessionid|sessionid)$/i.test(k)) u.searchParams.delete(k); } return u.href; } catch (e) { return null; } }

/* ---------- URL 분류 ---------- */
// 중국 CMS 주소 /2026-12/28/content_118829932.html (중국망 한글판·신화망 등)도 기사
const ART_RE = /(articleView\.html\?idxno=|article\.html\?no=|view\.php\?idx=|View\.aspx\?No=|news_view\.jsp\?|view\.do\?articleId=|wr_id=\d+|\/news\/\d+|\/article\/|\/articles\/\d+(?:[/?#]|$)|\/(?:19|20)\d\d\/[01]\d\/[^\/?#]+\.html?(?=$|[?#])|\/(?:19|20)\d\d\/[01]\d\/(?:[0-3]\d\/)?[^\/?#.]{12,}\/?(?=$|[?#])|\/post\/|\/a\/\d+|\/(?:19|20)\d\d-[01]\d\/[0-3]\d\/[^\/?#]+\.s?html?(?=$|[?#])|\/(?:content|c)_\d{6,}\.s?html?(?=$|[?#])|[?&](idxno|no|idx|nid|aid|news_id|articleId|ncd|newsid)=\d+|[?&](number|num|news_no|art_no|article_no)=\d{3,}|[?&][a-z_]{1,12}=(?:19|20)\d\d[01]\d[0-3]\d\w{6,}(?:$|[&#])|[?&](articleId|article_id|newsId|news_id|nttId|contentId|cntntsId)=[A-Za-z]{2,12}[_-]?\d{5,}(?:$|[&#]))/i; // 끝: 날짜로 시작하는 영숫자 기사 번호 (예: 글로벌에픽 view.php?ud=2026122209260331217cc35ccc5c_29)
const LIST_RE = /(\/category\/|\/tag\/|\/tags\/|\/author\/|List\.aspx|list\.php|articleList|\/section\/|\/page\/\d+|\/search|\/login|\/signup|\/register|\/member|\/about|\/privacy|\/terms|\/policy|\/wp-content\/|\/sitemaps?\/|\/rss)/i;
// 처음 보는 CMS용: 상세 페이지 파일명 + id·no·number 계열 숫자 파라미터 (예: /atl/view.asp?a_id=5680, detail.php?number=2576)
const ART_GENERIC = /(view|read|detail|show|article|content|news_?view)\w*\.(php|asp|aspx|jsp|do|html?)\?(?:[^#]*&)?[a-z_]*(id|no|num|number|idx|seq|key|code)=\d{3,}/i;
// 사이트 안에서 배운 기사 주소 모양 (홈페이지에서 같은 주소·같은 파라미터로 숫자만 바뀌는 링크가 5개 이상)
let LEARNED_ART = [];
// 다국어 사이트의 외국어판 경로 (예: 타타타 저널 ['/en/','/es/','/zh/','/ja/']) → 이 경로의 주소는 기사로 세지 않는다 (한국어만 수집)
let LANG_FOREIGN = [];
let BYLINE_HINT = ''; // 홈페이지·목록에 "(지역=매체) 홍길동 기자 =" 표기가 여러 번 보이면 그 표기 (샘플 기사에 없어도 본문 첫 줄 빼기에 씀)
let SITE_NAME = ''; // 홈페이지 <title>·og:site_name (기자명 자리에 매체명이 들어 있는지 볼 때)
const ID_PARAM_SKIP = /^(page|page_id|p|pg|cpage|gotopage|start|offset|limit|cate|category|section|thread|sort|type|mode|year|month|day|date|sca|bo_table|tb)$/i;
function learnArticlePatterns(doc, base) {
  const host = new URL(base).host.replace(/^www\./, ''), groups = {};
  doc.querySelectorAll('a[href]').forEach(a => {
    let u; try { u = new URL(a.getAttribute('href'), base); } catch (e) { return; }
    if (u.host.replace(/^www\./, '') !== host) return;
    // 광고·배너·이동용 주소는 기사 모양으로 배우지 않는다 (예: 울산뉴스 /ad_link.php?banner_uid=123)
    if (/(^|[\/_-])(ad|ads|adv|banner|bn|click|redirect|outlink|out|go|count|link)([\/_.-]|$)|ad_?link|banner/i.test(u.pathname)) return;
    for (const [k, v] of u.searchParams) {
      if (/banner|^ad_|_ad$|^bn_|click/i.test(k)) continue;
      // 분류 번호(gisa_category=03070000)는 기사 번호가 아니고, 목록 파일(gisa_list.htm)은 기사가 아니다 (예: 인천사이다뉴스)
      if (/(^|_)(cate|categ|category|section|sec|code|menu|part|kind|group)$/i.test(k) || /list/i.test(u.pathname.split('/').pop())) continue;
      if (!/^\d{3,}$/.test(v) || ID_PARAM_SKIP.test(k)) continue;
      if (!/(view|read|detail|show|article|news|content|post)/i.test(u.pathname) && !/(id|no|num|number|idx|seq|key)$/i.test(k)) continue;
      const key = u.pathname + '\n' + k; (groups[key] = groups[key] || new Set()).add(v);
    }
  });
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  LEARNED_ART = Object.entries(groups).filter(([, set]) => set.size >= 5).map(([key]) => { const [path, k] = key.split('\n'); return { path, key: k, re: new RegExp('^' + esc(path) + '\\?(?:[^#]*&)?' + esc(k) + '=\\d{3,}') }; });
  return LEARNED_ART;
}
function classifyUrl(u) {
  let url; try { url = new URL(u); } catch (e) { return 'bad'; }
  const p = url.pathname + url.search;
  if (/\.(jpe?g|png|gif|webp|svg|pdf|xml|css|js)$/i.test(url.pathname)) return 'file';
  // 광고·배너 클릭 주소는 번호가 붙어도 기사가 아님 (예: 골프장골프파크골프신문 banner_click.php?idx=922 → 광고주 사이트로 넘어감)
  if (/(^|[\/_-])(banners?|ads?|adv|advert|bn|bnr|popup)[_-]?(click|link|redirect|go|count|hit|out)(\.\w+)?$|\/(banners?|ads?|adv)\/(click|go|redirect|out)\b|(^|\/)(click|redirect|out|go)\.(php|asp|aspx|jsp|html?)$/i.test(url.pathname)) return 'list';
  if (LANG_FOREIGN.length && LANG_FOREIGN.some(x => (url.pathname + '/').toLowerCase().startsWith(x))) return 'foreign'; // 주소 맨 앞 경로만 본다 (/news/en/123 은 해당 없음)
  // 고유주소를 안 쓰는 기본형 WordPress: 글은 /?p=숫자, 고정 페이지는 /?page_id=숫자 (예: 한국탄소신문)
  if (/^\/(index\.php)?\?p=\d+(&|$)/.test(p)) return 'article';
  if (/^\/(index\.php)?\?(page_id|cat|tag|author|m|paged|s)=/.test(p)) return 'list';
  // 호(號)별 모아보기 주소(/weekly/2671/, /issue/45, /vol/12)는 기사가 아니라 그 호의 기사 목록 (예: 신앙신보 weekly-issues.xml)
  if (/^\/(weekly|issues?|vol|volumes?|editions?)\/\d{1,5}\/?$/i.test(url.pathname) && !url.search) return 'list';
  // 그누보드 '내용 관리' 고정 페이지(/bbs/content.php?co_id=회사소개·약관)는 메뉴라 번호가 붙어도 기사가 아님 (예: 청주BBS 최신글 화면이 메뉴 링크만 남음)
  if (/\/bbs\/content\.php$/i.test(url.pathname) && url.searchParams.has('co_id')) return 'list';
  if (LEARNED_ART.some(l => l.re.test(p))) return 'article';
  // 학습한 기사 주소(예: /h/contentxxx.html?idx=875137)와 다른 파일인데 번호가 한두 자리뿐이면 메뉴·목록 (예: 한반도투데이 /h/pview.html?idx=4&zcd=A)
  if (LEARNED_ART.length && url.search && !LEARNED_ART.some(l => l.path === url.pathname) && !ART_RE.test(p)) { /* 기사 주소 모양(view.do?articleId= 등)이면 쪽 번호(pageIndex=1)만 짧아도 기사 */ const nums = [...url.searchParams.values()].filter(v => /^\d+$/.test(v)); if (nums.length && nums.every(v => v.length <= 2)) return 'list'; }
  if (LIST_RE.test(p)) return 'list';
  if (ART_RE.test(p) || ART_GENERIC.test(p)) return 'article';
  // 기사 번호가 UUID·긴 해시인 주소 (예: 인슈시그널 /article?id=9de87eea-9f22-4b8f-beaf-cc0f578e943b)
  if ([...url.searchParams].some(([k, v]) => /^(id|uid|aid|no|idx|article_?id|news_?id|post_?id)$/i.test(k) && /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$|^[0-9a-f]{20,}$/i.test(v))) return 'article';
  if (/\.(php|html?|aspx?|jsp|do)$/i.test(url.pathname)) return 'list';
  const segs = url.pathname.split('/').filter(Boolean);
  if (!segs.length) return 'list';
  const last = safeDec(segs[segs.length - 1]);
  // 목록 이름(/ko-kr/articles)이나 분류값만 붙은 주소(/ko-kr/articles?category=LY9O)는 기사가 아니다
  if (/^(articles?|news|posts?|magazines?|categor(y|ies)|sections?|tags?)$/i.test(last)) return 'list';
  if (url.search && [...url.searchParams.keys()].every(k => /^(category|categ|cat|section|sc|sca|tag|page|sort|order|lang)$/i.test(k))) return 'list';
  if (/\d{3,}/.test(last) || last.length >= 12) return 'article';
  // 이름 뒤에 한두 자리 번호만 붙은 고정 페이지(/page/page11, /myreg/myreg2, /myboard/myboard10)는 기사가 아니다 (예: 인천사이다뉴스 사이트맵 앞부분)
  if (/^[a-z_-]+\d{1,2}$/i.test(last)) return 'list';
  if (segs.length >= 2 && last.length >= 6) return 'article';
  return 'list';
}

/* ---------- CMS 판별 ---------- */
const CMS_RULES = [
  ['ND소프트', /articleView\.html\?idxno=|\/news\/articleList\.html/],
  ['jtnews형', /\/news\/article\.html\?no=/],
  ['list.php 계열', /list\.php\?mcode=|\/news\/view\.php\?idx=/],
  ['coenworks', /View\.aspx\?No=|List\.aspx\?CNO=/],
  ['WordPress', /wp-content\/|content="WordPress/i],
  ['그누보드', /\/bbs\/board\.php\?bo_table=/],
  ['해피CGI', /happy_imgmaker\.php|js\/happynews\.js/], // 해피CGI 뉴스 솔루션: 기사 제목을 이미지(happy_imgmaker)로 그림 (예: 진도신문)
  ['ICMS', /front\/news\/view\.do/],
  ['JSP 자체', /news_view\.jsp/],
  ['Next.js', /\/_next\/static/],
  ['아임웹', /cdn\.imweb\.me|class="[^"]*doz_sys|_imweb_|imweb\.me\/js/],
  ['크리에이터링크', /ig-cl-gen|content="Creatorlink"|creatorlink\.net/i],
  // 따로 흩어져 있던 판별을 여기로 모음 (기사 원본에서도 본다 — detectCMSAll)
  ['랭크업', /__tmp_content__|rankup/i],
  ['netfu', /netfu|넷퓨/i],
  ['웹투웹', /web2web/i],
];
// 솔루션별 기본 후보: 회귀 허브에서 같은 솔루션 2곳 이상이 정답으로 확인된 XPath (2026.12.29)
//   기존 규칙·화면 후보 뒤에 덧붙여, 앞의 후보가 하나도 맞지 않을 때만 쓰인다 (지금 잘 찾는 매체 결과는 그대로)
const CMS_DEFAULTS = {
  '그누보드': { title: ['//h2[@id="bo_v_title"]', '//div[@class="view-wrap"]/section/article/h1'], author: ['//section[@id="bo_v_info"]//span[@class="sv_member"]'], content: ['//div[@id="bo_v_con"]//p[not(.//img)]'] },
  '랭크업': { author: ['//div[@id="article_text"]/font'], inserted: ['//dd[@class="info"]'] },
  'ICMS': { title: ['//div[@id="newsView"]/h2'], inserted: ['//p[@class="date"]'], content: ['//div[@class="news"]//p'], category: ['//div[@class="location_area"]//li[last()]'], email: ['//div[@id="newsView"]/p[contains(.,"@")]'] },
  // 제목 글자는 이미지라 없고 본문(div#ct) 첫 굵은 글씨가 제목 (진도신문 기사 3건 확인)
  '해피CGI': { title: ['(//div[@id="ct"]//strong)[1]'], inserted: ['//font[contains(.,"등록날짜")]'], content: ['//div[@id="ct"]'] },
  'jtnews형': { author: ['//ul[@class="art_info"]/li[1]/a'], inserted: ['//ul[@class="art_info"]/li[2]'], content: ['//div[@id="news_body_area"]//p[not(.//img)]'], email: ['//ul[@class="art_info"]/li[1]/a'] },
};
// 홈페이지 + 기사 원본을 함께 보고 솔루션을 고른다 (학습·기본 후보용)
const detectCMSAll = texts => { const t = texts.filter(Boolean).map(x => String(x).slice(0, 400000)); return CMS_RULES.filter(r => t.some(x => r[1].test(x))).map(r => r[0]); };
// 본문을 자바스크립트로 그리는 빌더: 원본 소스로는 확인할 수 없어, 렌더링된 화면 기준 공통 위치를 드린다 (AJAX 렌더링 Article 필요)
// 확인: 예산미디어뉴스 /forum/view/ 기사 3건 (2026.12.17)
const RENDERED_RULES = {
  '크리에이터링크': {
    url: /\/forum\/view\//,
    fields: {
      title: '//div[@class="tpl-forum-title"]',
      inserted: '//div[contains(@class,"tpl-forum-date")]',
      content: '//div[@class="fr-element fr-view"]/div[not(contains(.,"@"))]',
      author: '//div[@class="fr-element fr-view"]/div[contains(.,"@")]',
      email: '//div[@class="fr-element fr-view"]/div[contains(.,"@")]',
    },
    notes: {
      content: '마지막 줄 "○○뉴스 ○○○ 기자 (메일)"은 메일 주소(@)로 걸러 냅니다. 본문 중에 메일 주소가 든 문단이 있으면 그 문단도 빠지니 데이터에서 확인하세요. (예: 매체명으로 거르기 //div[@class="fr-element fr-view"]/div[not(contains(.,"매체명"))])',
      author: '기자명이 본문 마지막 줄 "○○뉴스 ○○○ 기자 (메일)"에 있습니다. 이름 글자 사이에 띄어쓰기가 있는 경우(손 상 혁)가 있어 맵핑 결과를 확인하세요.',
      inserted: '날짜만 있고 시간은 없습니다 (예: 2026. 12. 17).',
    },
  },
};
const detectCMS = html => CMS_RULES.filter(r => r[1].test(html)).map(r => r[0]);

/* ---------- robots.txt ---------- */
function parseRobots(txt) {
  const groups = []; let cur = null, lastWasAgent = false; const sitemaps = [];
  for (let line of txt.split(/\r?\n/)) {
    line = line.replace(/#.*/, '').trim(); if (!line) continue;
    const m = line.match(/^([\w-]+)\s*:\s*(.*)$/); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'sitemap') { sitemaps.push(v); continue; }
    if (k === 'user-agent') { if (!lastWasAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', path: v });
  }
  const star = groups.filter(g => g.agents.includes('*')).flatMap(g => g.rules);
  const blockedAll = groups.filter(g => g.rules.some(r => !r.allow && r.path === '/')).flatMap(g => g.agents);
  return { groups, star, blockedAll, sitemaps };
}
function robotsAllows(rules, path) {
  let best = null;
  for (const r of rules) {
    if (!r.path) continue;
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}

/* ---------- 피드/사이트맵 ---------- */
function parseFeed(text) {
  const t = text.slice(0, 4e6); let kind = null;
  if (/<sitemapindex[\s>]/i.test(t)) kind = 'index';
  else if (/<urlset[\s>]/i.test(t)) kind = 'urlset';
  else if (/<rss[\s>]|<rdf:RDF/i.test(t)) kind = 'rss';
  else if (/<feed[\s>]/i.test(t) && /2005\/Atom/.test(t)) kind = 'atom';
  if (!kind) return null;
  const tag = { index: 'sitemap', urlset: 'url', rss: 'item', atom: 'entry' }[kind];
  const re = new RegExp('<' + tag + '[\\s>][\\s\\S]*?</' + tag + '>', 'gi');
  const entries = []; let dblEsc = false;
  for (const m of t.matchAll(re)) {
    const b = m[0]; let link;
    if (kind === 'rss') link = tagText(b, 'link') || tagText(b, 'guid');
    else if (kind === 'atom') link = (b.match(/<link[^>]*href="([^"]+)"/i) || [])[1] || '';
    else link = tagText(b, 'loc');
    if (/&amp;amp;/.test(link)) dblEsc = true;
    const ds = tagText(b, 'pubDate') || tagText(b, 'dc:date') || tagText(b, 'news:publication_date') || tagText(b, 'published') || tagText(b, 'updated') || tagText(b, 'lastmod');
    entries.push({ link: decodeEnt(link || ''), dateStr: ds, date: parseDate(ds) });
  }
  return { kind, entries, dblEsc };
}

/* ---------- 목록 페이지 XPath 자동 생성 ---------- */
// keep: 이 목록 자신의 기사만 고를 때 (예: 게시판별 {categ} Gate에서 bo_table=02 목록이면 bo_table=02 기사만 → 옆 상자의 다른 게시판 최신글 목록을 고르지 않음)
// 고른 목록에 예전 기사(섹션별 상자)가 잔뜩 섞여 있고, 기사 번호가 가장 큰(최신) 기사들이 한 상자에 모여 있으면 그 상자만 읽는다
//   (예: 경북교육문화신문 메인 86건 중 최신기사 11건은 div.left_news 안 → //div[@class="left_news"]//a[@class="news"]/@href)
//   매번 예전 기사 수십 건을 받아서 '오래된 기사'로 버리는 낭비와 차단 위험을 줄인다
function latestBox(doc, baseUrl, homeHost, keep, res) {
  const isArt = u => classifyUrl(u) === 'article' && (!keep || keep(u));
  const idOf = u => { const m = u.match(/(\d{3,})(?!.*\d{3,})/); return m ? +m[1] : null; };
  const ids = [...new Set(res.links.map(idOf).filter(v => v !== null))].sort((a, b) => b - a);
  if (res.links.length < 20 || ids.length < res.links.length * 0.8) return null;
  const K = 8, topK = new Set(ids.slice(0, K));
  const own = u => { try { return noWww(new URL(u).host) === noWww(homeHost); } catch (e) { return false; } };
  const arts = [...doc.querySelectorAll('a[href]')].map(a => ({ a, u: abs(a.getAttribute('href'), baseUrl) })).filter(x => x.u && own(x.u) && isArt(x.u));
  const top = arts.filter(x => topK.has(idOf(x.u)));
  if (!top.length) return null;
  // 최신 기사 번호를 80% 이상 품은 상자(id·class 있고 문서에 하나뿐) 중 기사 수가 가장 적은 것. '많이 본 기사' 같은 인기 상자는 뺀다
  //   (경북교육문화신문: 인기 상자 div.most_news도 지금은 최신 번호뿐이라 이름·제목으로 거른다)
  const POP = /most|best|rank|popular|hot|많이\s?본|인기|랭킹|화제/i;
  const seen = new Set(); let p = null, pn = 1e9;
  for (const x of top) for (let q = x.a.parentElement; q && q.tagName !== 'BODY'; q = q.parentElement) {
    if (seen.has(q)) continue; seen.add(q);
    const id = q.getAttribute('id'), cls = q.getAttribute('class');
    if (!id && !cls) continue;
    if ((id && /^\d|[\s"]/.test(id)) || (!id && /["=<>]/.test(cls))) continue;
    const cov = new Set(top.filter(y => q.contains(y.a)).map(y => idOf(y.u))).size; if (cov < topK.size * 0.8) continue;
    let pop = false; for (let k = 0, z = q; k < 3 && z && z.tagName !== 'BODY'; k++, z = z.parentElement) if (POP.test((z.getAttribute('id') || '') + ' ' + (z.getAttribute('class') || '')) || POP.test(fbNorm(z.textContent).slice(0, 20)) || (z.previousElementSibling && POP.test(fbNorm(z.previousElementSibling.textContent).slice(0, 20)))) { pop = true; break; } // 안쪽 목록(ol.list)도 바깥 '많이 본 기사' 상자 것이면 뺀다
    if (pop) continue;
    const n = new Set(arts.filter(y => q.contains(y.a)).map(y => y.u)).size; if (n < pn) { p = q; pn = n; }
  }
  if (!p) return null;
  {
    const id = p.getAttribute('id'), cls = p.getAttribute('class');
    const key = id ? `//${p.tagName.toLowerCase()}[@id="${id}"]` : `//${p.tagName.toLowerCase()}[@class="${cls}"]`;
    if (xp(doc, key).nodes.length !== 1) return null;
    const boxArts = arts.filter(x => p.contains(x.a)), boxU = [...new Set(boxArts.map(x => x.u))];
    // 상자가 충분히 크고(8건 이상), 고른 목록보다 훨씬 작고(40% 이하), 상자 기사 대부분이 최신 번호여야
    const recent = new Set(ids.slice(0, Math.ceil(boxU.length * 1.5)));
    if (boxU.length < 8 || boxU.length > res.links.length * 0.4 || boxU.filter(u => recent.has(idOf(u))).length < boxU.length * 0.7) return null;
    const cl = {}; boxArts.forEach(x => { const c = (x.a.getAttribute('class') || '').trim(); if (c && !/["=<>]/.test(c)) cl[c] = (cl[c] || 0) + 1; });
    const tc = Object.entries(cl).sort((a, b) => b[1] - a[1])[0];
    const tails = ['//a/@href']; if (tc && tc[1] >= boxArts.length * 0.8) tails.unshift(`//a[@class="${tc[0]}"]/@href`);
    for (const t of tails) {
      const r = xp(doc, key + t); const L = r.vals.map(v => abs(v, baseUrl)).filter(Boolean);
      if (!L.length || r.vals.some(v => /^\s*javascript:/i.test(v)) || L.filter(isArt).length < L.length * 0.9) continue;
      return { xpath: key + t, links: [...new Set(L.filter(isArt))], raw: L.length, latestNote: `메인의 기사 ${res.links.length}건 중 대부분은 섹션별 예전 기사라, 최신 기사가 모인 상자(${boxU.length}건)만 읽습니다` };
    }
    return null;
  }
}
function buildListXPath(doc, baseUrl, homeHost, keep) {
  const isArt = u => classifyUrl(u) === 'article' && (!keep || keep(u));
  const anchors = [...doc.querySelectorAll('a[href]')];
  const score = new Map();
  for (const a of anchors) {
    const u = abs(a.getAttribute('href'), baseUrl); if (!u) continue;
    let h; try { h = new URL(u).host; } catch (e) { continue; }
    if (h.replace(/^www\./, '') !== homeHost.replace(/^www\./, '') || !isArt(u)) continue;
    let p = a.parentElement;
    for (let lv = 0; lv < 6 && p && p.tagName !== 'BODY'; lv++, p = p.parentElement) {
      const id = p.getAttribute('id'), cls = p.getAttribute('class');
      if (!id && !cls) continue;
      if (id && /^\d|[\s"]/.test(id)) continue;
      const key = id ? `//${p.tagName.toLowerCase()}[@id="${id}"]` : `//${p.tagName.toLowerCase()}[@class="${cls}"]`;
      if (cls && /["=<>]/.test(cls)) continue; // class="class="title"처럼 깨진 값은 XPath로 못 씀 → 위 상자로
      if (!score.has(key)) score.set(key, { set: new Set(), lv, txt: 0, side: /(^|[\s_-])(rank|ranking|best|popular|most|top_?view)/i.test((cls || '') + ' ' + (id || '')) }); // 순위·많이 본 기사 상자 표시
      score.get(key).set.add(u); if (a.textContent.trim().length >= 5) score.get(key).txt++;
      break;
    }
  }
  let best = null;
  // 같은 기사 수면 제목 글자가 있는 링크 쪽(h2.media-heading)을 사진 링크 쪽(div.img-item)보다 먼저 (사진 없는 기사는 사진 링크가 없음)
  // 옆 단의 많이 본 기사·순위 상자(예: 호남미디어연합 div.dan4_box > ul.top_view_photo — 목록 페이지를 넘겨도 그대로)는 본문 목록이 따로 있으면 쓰지 않는다
  const mainOk = [...score.values()].some(v => !v.side && v.set.size >= 5);
  for (const [key, v] of score) if (!(mainOk && v.side) && (!best || v.set.size > best.n || (v.set.size === best.n && v.txt > best.txt))) best = { key, n: v.set.size, txt: v.txt };
  // id·class가 없는 표(table) 레이아웃 구형 사이트: 기사 링크 앞에 붙은 글머리 이미지로 묶는다 (예: <td><img src="/homeimg/jung_dot.gif"> … <a href="read.php3?no=…">)
  const bullet = new Map();
  for (const a of anchors) {
    const u = abs(a.getAttribute('href'), baseUrl); if (!u || !isArt(u)) continue;
    let h; try { h = new URL(u).host; } catch (e) { continue; }
    if (h.replace(/^www\./, '') !== homeHost.replace(/^www\./, '')) continue;
    const p = a.parentElement; if (!p) continue;
    const img = [...p.children].find(c => c.tagName === 'IMG' && c.compareDocumentPosition(a) & 4);
    const src = img && img.getAttribute('src');
    if (!src || /["\s]/.test(src)) continue;
    const key = `//${p.tagName.toLowerCase()}[img[@src="${src}"]]`;
    if (!bullet.has(key)) bullet.set(key, new Set());
    bullet.get(key).add(u);
  }
  for (const [key, set] of bullet) if (set.size >= 5 && (!best || set.size > best.n)) best = { key, n: set.size };
  // 상자에 id·class가 없고 링크 안 글자 태그에만 class가 있는 목록 (예: 경기북부종합뉴스 <a href="?doc=news/read.htm&ns_id=…"><font class="11pt_b">제목</font></a>)
  {
    const inner = new Map();
    for (const a of anchors) {
      const u = abs(a.getAttribute('href'), baseUrl); if (!u || !isArt(u)) continue;
      let h; try { h = new URL(u).host; } catch (e) { continue; } if (h.replace(/^www\./, '') !== homeHost.replace(/^www\./, '')) continue;
      const ch = a.children.length === 1 ? a.children[0] : null, cl = ch && (ch.getAttribute('class') || '').trim();
      if (!cl || /["\s=<>]/.test(cl)) continue;
      const key = `//a[${ch.tagName.toLowerCase()}[@class="${cl}"]]`; if (!inner.has(key)) inner.set(key, new Set()); inner.get(key).add(u);
    }
    for (const [key, set] of inner) if (set.size >= 5 && (!best || set.size > best.n)) best = { key, n: set.size, inner: true };
  }
  if (!best || best.n < 3) return keep ? null : hrefPrefixList(doc, anchors, baseUrl, homeHost);
  // 기사 링크들이 공통 class를 가지면(예: a.new_tit) 그 class로 좁힌 경로도 시도
  const artA = anchors.filter(a => { const u = abs(a.getAttribute('href'), baseUrl); return u && isArt(u); });
  const clsCount = {}; artA.forEach(a => { const c = (a.getAttribute('class') || '').trim(); if (c && !/["=<>]/.test(c)) clsCount[c] = (clsCount[c] || 0) + 1; });
  const topCls = Object.entries(clsCount).sort((a, b) => b[1] - a[1])[0];
  const tails = best.inner ? ['/@href'] : ['/a/@href', '//a/@href'];
  if (topCls && topCls[1] >= Math.max(3, artA.length * 0.6)) tails.push(`//a[@class="${topCls[0]}"]/@href`);
  let jsHit = null;
  for (const tail of tails) {
    const x = best.key + tail; const r = xp(doc, x);
    const links = r.vals.map(v => abs(v, baseUrl)).filter(Boolean);
    const arts = links.filter(l => isArt(l));
    if (links.length && arts.length / links.length >= 0.8) {
      const res = { xpath: x, links: [...new Set(arts)], raw: links.length };
      // javascript: 링크(예: 거제인터넷뉴스 fn_article_latestView('ARTICLE_…'))가 섞이면 크롤러가 그 주소로 접속을 시도하므로,
      //   기사 주소 앞부분으로 고르는 경로(//a[contains(@href,"view.do?articleId=ARTICLE_")]/@href)가 있으면 그쪽을 쓴다
      if (r.vals.some(v => /^\s*javascript:/i.test(v))) { jsHit = jsHit || res; continue; }
      return res;
    }
  }
  if (jsHit) { const alt = hrefPrefixList(doc, anchors, baseUrl, homeHost); return alt && alt.links.length >= Math.min(5, jsHit.links.length) ? alt : jsHit; }
  return keep ? null : hrefPrefixList(doc, anchors, baseUrl, homeHost);
}

// id·class가 하나도 없는 표 레이아웃(예: 그누보드4 프린팅코리아 <td><a href="../bbs/board.php?bo_table=B11&wr_id=4056">)
//   기사 링크 주소에서 번호 앞까지 같은 부분으로 고른다 → //a[contains(@href,"bo_table=B11&wr_id=")]/@href
function hrefPrefixList(doc, anchors, baseUrl, homeHost) {
  const cnt = {};
  for (const a of anchors) {
    const h = a.getAttribute('href') || ''; const u = abs(h, baseUrl); if (!u || classifyUrl(u) !== 'article') continue;
    let host; try { host = new URL(u).host; } catch (e) { continue; } if (noWww(host) !== noWww(homeHost)) continue;
    const m = h.match(/^(?:\.{0,2}\/)*(.*?[?&\/=_-])\d+(?:$|[&#\/.])/); if (!m || m[1].length < 4 || /["\s]/.test(m[1])) continue;
    const key = m[1].replace(/^.*?(?=[\w-]+\.(php|html?|aspx?|jsp)\?)/, ''); // 앞의 ../bbs/ 같은 상대 경로는 떼고 파일명부터
    (cnt[key] = cnt[key] || new Set()).add(u);
    // 여러 게시판 글이 섞인 목록(그누보드 최신글 new.php)은 기사 번호 이름(wr_id=)만으로 묶은 것도 센다
    const loose = (key.match(/[?&]([\w-]+=)$/) || [])[1];
    if (loose && loose !== key) (cnt[loose] = cnt[loose] || new Set()).add(u);
  }
  const ent = Object.entries(cnt).sort((a, b) => b[1].size - a[1].size || b[0].length - a[0].length);
  let top = ent[0];
  // 같은 수면 더 좁은(긴) 쪽, 넓은 쪽(wr_id=)이 1.5배 이상 많을 때만 넓은 쪽
  if (top && !/[?&]/.test(top[0])) { const strict = ent.find(e => /[?&]/.test(e[0]) && e[0].endsWith(top[0])); if (strict && strict[1].size * 1.5 >= top[1].size) top = strict; }
  if (!top || top[1].size < 5) return null;
  const x = `//a[contains(@href,"${top[0]}")]/@href`;
  const links = xp(doc, x).vals.map(v => abs(v, baseUrl)).filter(Boolean);
  const arts = links.filter(l => classifyUrl(l) === 'article');
  return links.length && arts.length / links.length >= 0.8 ? { xpath: x, links: [...new Set(arts)], raw: links.length } : null;
}

/* ---------- 기사 날짜 추정(목록용) ---------- */
function sniffDate(html) {
  const m1 = html.match(/property="article:published_time"\s+content="([^"]+)"/) || html.match(/"datePublished"\s*:\s*"([^"]+)"/) || html.match(/<time[^>]+datetime="([^"]+)"/);
  if (m1) return parseDate(m1[1]);
  const m2 = html.replace(/<[^>]+>/g, ' ').match(/(등록|입력|승인|게재|작성|발행|기사입력|글쓴날)[^0-9]{0,15}((?:20)?\d\d[-.]\s?\d{1,2}[-.]\s?\d{1,2}[^<\n]{0,20})/); // "입력 : 2026. 12.24(목) 16:10"처럼 점 뒤 공백·요일이 있어도 (예: 호남미디어연합)
  return m2 ? parseDate(m2[2]) : null;
}

/* ---------- 추출정보 후보 ---------- */
const FIELDS = [
  ['title', 'title (제목)'], ['author', 'author (기자명)'], ['inserted', 'inserted (게재시간)'],
  ['content', 'content (본문)'], ['category', 'category (카테고리)'], ['email', 'email (이메일)'],
];
const T = {
  title: ['//h2[@id="bo_v_title"]', '//h1[@class="heading"]', '//h3[@class="heading"]', '//div[@class="art_top"]/h1', '//div[@class="titleWrap"]/strong', '//h1[@class="article-head-title"]', '//div[@class="article-head-title"]', '//h4[@class="article-title"]', '//div[@class="kboard-title"]', '//h1[contains(@class,"entry-title")]', '//h1[@class="tdb-title-text"]', '//div[@id="newsView"]/h2', '//span[@class="bo_v_tit"]', '//h1[@id="bo_v_title"]'],
  author: ['//meta[@property="og:article:author"]/@content', '//a[@class="ultp-authMeta-name"]' /* 워드프레스 PostX(ultp) 기자명 (예: hgnet) */, '//div[@class="art_etc"]/span[1]', '//div[@class="account-cont"]/a[1]', '//ul[@class="art_info"]/li[1]/a', '//ul[@class="art_info"]/li[1]', '//div[@class="else-area"]/p', '//ul[@class="info-text clearfix"]/li[1]', '//span[@class="author-name"]', '//span[@class="author vcard"]/a', '//strong[@class="name"]', '//span[contains(@class,"__author")]', '//a[@class="tdb-author-name"]', '//div[contains(@class,"detail-writer")]/div[@class="detail-value"]', '//section[@id="bo_v_info"]//span[@class="sv_member"]', '//div[@id="bo_v_info"]//span[@class="sv_member"]', '//meta[@property="article:author"]/@content', '//meta[@name="author"]/@content'],
  inserted: ['//span[@class="publish-date"]', '//*[@itemprop="datePublished"]/@content', '//meta[@property="article:published_time"]/@content', '//meta[@name="article:published_time"]/@content', '//ul[@class="art_info"]/li[2]', '//div[@class="registModifyDate"]/ul/li[1]', '//ul[@class="info-text clearfix"]/li[2]', '//strong[@class="if_date"]', '//time/@datetime'],
  content: ['//article[@id="article-view-content-div"]/p', '//div[@id="article-view-content-div"]/p', '//div[@id="news_body_area"]/p', '//div[@id="viewContent"]/div[@class="fr-view"]/p', '//div[@class="fr-view"]/p', '//div[@class="article-body"]/p', '//div[contains(@class,"tdb_single_content")]/div/p', '//div[contains(@class,"entry-content")]/p', '//div[@class="news"]/p', '//div[@id="bo_v_con"]/p', '//div[@id="bo_v_con"]/text()', '//div[@id="bo_v_con"]'],
  category: ['//meta[@property="article:section1"]/@content', '//meta[@property="article:section"]/@content', '//ul[@class="art_top_nav pt00"]/li/a', '//ul[contains(@class,"art_top_nav")]/li/a', '//span[@class="entry-terms category"]/a', '//span[contains(@class,"entry-categories")]/a', '//span[contains(@class,"cat-links")]/a', '//ul[@class="breadCrumbs"]/li[last()]/a', '//ul[@class="article-head-nav clearfix"]/li[last()]', '//div[@class="path_wrap"]/h3', '//strong[@class="page_tit"]', '//div[contains(@class,"detail-category1")]/div[@class="detail-value"]', '//div[@class="board_name"]', '//h2[@id="container_title"]', '//p[@class="kt-crumb"]', '//nav[contains(@class,"breadcrumb")]/a[last()]', '//li[@class="menu-li on"]/a'],
  email: ['//span[@class="view_title_info"]/text()[contains(.,"@")]' /* 제목 아래 '기자 / 메일' 줄 (예: 고타야뉴스·sj상주시대, 수정기록) */, '//div[@class="article-writer-content"]/a[starts-with(@href,"mailto:")]/@href', '//div[@class="acb-footer-author-email"]/a' /* 기사 아래 기자 칸 (예: 컨슈머뉴스) */, '//article[contains(@class,"writer")]//a[@class="email"]', '//div[@class="new_profile"]//a[starts-with(@href,"mailto:")]/@href', '//a[@id="aWriterEmail"]', '//ul[@class="art_info"]/li[1]/a', '//li[@class="re_text"]', '//ul[@class="reporter_box"]//a[starts-with(@href,"mailto:")]/@href'],
};
const VALID = {
  title: v => !!v[0] && v[0].length >= 2 && v.join(' ').length >= 5 && v[0].length <= 300, // 크롤러는 첫 노드 값을 씀
  author: v => v[0] && new Set(v.map(x => String(x).trim()).filter(Boolean)).size <= 5 && v[0].length <= 60 && // 값이 6개 넘게 나오면 메뉴 목록 (예: 통영인뉴스 //a[@class="gnb_1da"] 12개)
    !/https?:|\/\//.test(v[0]) && !/^@\w/.test(v[0].trim()) && /[가-힣A-Za-z]/.test(v[0]) /* "@hgnet_korea" 같은 SNS 계정(twitter:creator)은 기자명이 아님 */ && !/^(web2web|creatorlink|imweb|아임웹|wix|wordpress|cafe24|카페24|godomall|고도몰|xpressengine|gnuboard|그누보드)$/i.test(v[0].trim()) && !/\\u[0-9a-f]{4}/i.test(v[0]) && !/(니다|습니다|한다|했다|이다|있다)\.?\s*$/.test(v[0].trim()) && !/^(관리자|운영자|최고관리자|admin|administrator)(\s?기자)?$/i.test(v[0].trim()), // 사이트 빌더 이름·기자 소개 글(…담당합니다.)은 기자명 아님
  inserted: v => v[0] && /(20\d\d|\d\d[-.]\d\d[-.]\d\d)/.test(v[0]),
  content: v => v.filter(Boolean).join('').length >= 100,
  category: v => v[0] && v[0].length <= 40 && !/^\s*(홈|home|메인|main|처음으로)\s*$/i.test(v[0]) &&
    !/^\s*(본문|본문\s?내용|기사\s?본문|작성자\s?정보|컨텐츠\s?정보|콘텐츠\s?정보|게시물\s?정보|관련\s?자료|댓글(\s?목록)?|목록|이전글|다음글|공유|SNS\s?공유|(이?메일|기사|글)\s?(보내기|전송)|인쇄(하기)?|프린트|스크랩|글자\s?(크기|크게|작게))\s*$/i.test(v[0]) && /* 화면 읽기용 숨은 제목(그누보드 sr-only "본문" 등)은 카테고리 아님 */ !/(기자|특파원|통신원|에디터|논설위원)(\s|$)|@[\w-]+\./.test(v[0]) && // 기자명·이메일 칸(예: li.re_text strong "정승호 기자")은 카테고리 아님
    !/(^|\s)(홈|home)\s*[›>»\/]|[›>»].*[›>»]|\Sㅣ\S|\sㅣ\s/i.test(v[0]) && new Set(v.filter(Boolean)).size <= 3, // 값이 4개 이상이면 메뉴 목록
  email: v => v.some(x => /[\w.-]+@[\w-]+\.[\w.]+/.test(x)),
};
function cfDecode(h) { const k = parseInt(h.substr(0, 2), 16); let s = ''; for (let i = 2; i < h.length; i += 2) s += String.fromCharCode(parseInt(h.substr(i, 2), 16) ^ k); return s; }

// 같은 class를 여러 영역이 같이 쓸 때(예: Elementor의 elementor-widget-container) 문서에서 딱 한 곳만 가리키는 경로를 만든다
// 기사마다 바뀌는 class(숫자·해시가 낀 값, 예: _comment_body_m202603230d1f66c638879)와
// 여백·정렬 같은 꾸밈용 class(margin-top-xxl, text-center 등)는 XPath 기준으로 쓰지 않는다
const CLS_RANDOM = /\d{4,}|[0-9a-f]{12,}|^elementor-element-[0-9a-f]+$/i;
const CLS_UTIL = /^(margin|padding|m[tblrxy]?-\d|p[tblrxy]?-\d|text-(left|right|center|justify)|clearfix|cf$|float|fl$|fr$|pull-|hidden|visible|d-|flex|w-\d|h-\d|col-|row$|no-margin|no-padding|ani-|animate)/i;
// Tailwind 변형·임의값 class(lg:grid-cols-[…], [&_p]:…, hover:underline)는 XPath로 쓰기 어렵고 바뀌기 쉬워 뺀다
const stableToks = cl => (cl || '').trim().split(/\s+/).filter(t => t && fbQ(t) && !CLS_RANDOM.test(t) && !CLS_UTIL.test(t) && !/[\[\]:()&%=!@#]/.test(t));
function uniquePreds(el) {
  const out = [], id = el.getAttribute('id');
  if (id && fbQ(id) && !/\d{3,}/.test(id)) out.push(`@id="${id}"`);
  const ip = el.getAttribute('itemprop'); if (ip && fbQ(ip)) out.push(`@itemprop="${ip}"`);
  for (const a of el.attributes) if (/^data-.*(type|widget|role|name|section)/i.test(a.name) && a.value && fbQ(a.value) && a.value.length <= 60) out.push(`@${a.name}="${a.value}"`);
  stableToks(el.getAttribute('class')).sort((a, b) => b.length - a.length).forEach(t => out.push(`contains(@class,"${t}")`));
  return out;
}
function uniqueBase(el, doc) {
  const tag = el.tagName.toLowerCase();
  for (const p of uniquePreds(el)) { const x = `//${tag}[${p}]`; if (xp(doc, x).nodes.length === 1) return x; }
  const par = el.parentElement; if (!par) return null;
  const same = [...par.children].filter(c => c.tagName === el.tagName), nth = same.length > 1 ? `[${same.indexOf(el) + 1}]` : '';
  for (const p of uniquePreds(par)) { const x = `//${par.tagName.toLowerCase()}[${p}]/${tag}${nth}`; if (xp(doc, x).nodes.length === 1) return x; }
  return null;
}
function dynamicCandidates(samples) {
  const c = { title: [], author: [], inserted: [], content: [], category: [], email: [] };
  const d0 = samples[0].doc, raw0 = samples[0].raw;
  // JSON-LD datePublished (따옴표 없는 substring)
  const ld = [...d0.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent).find(t => /datePublished/.test(t));
  if (ld) {
    const after = ld.slice(ld.indexOf('datePublished') + 13);
    const off = after.search(/\d/); const m = after.slice(off).match(/^[^"]+/);
    // ld+json 스크립트가 여러 개면 datePublished가 든 것을 고른다 (첫 스크립트가 사이트 정보일 수 있음)
    const ldSel = d0.querySelectorAll('script[type="application/ld+json"]').length > 1 ? '//script[@type="application/ld+json"][contains(.,"datePublished")]' : '//script[@type="application/ld+json"]';
    if (off > 0 && m) c.inserted.push(`substring(substring-after(${ldSel},"datePublished"),${off + 1},${m[0].length})`);
  }
  // 단일 h1
  const allH1 = [...d0.querySelectorAll('h1')].filter(h => h.id !== 'hd_h1' && !/sound_only/.test(h.getAttribute('class') || '')), h1s = allH1.filter(h => h.textContent.trim());
  if (allH1.length === 1 && h1s.length === 1) c.title.push('//h1');
  else h1s.forEach(h => {
    const cl = h.getAttribute('class');
    if (cl && !/sr-only|logo|hidden|masthead/.test(cl) && !/"/.test(cl)) c.title.push(`//h1[@class="${cl}"]`);
    else if (!cl) { const p = fbPath(h); if (p) c.title.push(p); }
  });
  c.title.push('//meta[@property="og:title"]/@content');
  // 본문 컨테이너 추정
  // 본문 컨테이너: <p> 단락형과 <br> 텍스트형을 모두 찾는다
  // 본문 상자 후보는 기사마다 모은다 (첫 기사가 영상·사진 기사라 글이 거의 없어도 다른 기사에서 찾도록)
  const bare = [];
  for (const smp of samples.slice(0, 3)) {
  const d0 = smp.doc;
  const bodies = [];
    d0.querySelectorAll('div,article,section,td,span').forEach(el => { // span: 페이지 빌더 본문 상자 (예: 테크42 Oxygen <span class="ct-span oxy-stock-content-styles"><p>…)
      if (el.tagName === 'SPAN' && !stableToks(el.getAttribute('class')).length) return; // 이름 없는 span(글자 감싸개)은 본문 상자로 보지 않는다 (예: 새조선신문 span[4])
      let pl = 0, tl = 0;
      for (const ch of el.childNodes) {
        if (ch.nodeType === 1 && ch.tagName === 'P') pl += ch.textContent.trim().length;
        else if (ch.nodeType === 3) tl += ch.nodeValue.trim().length;
      }
      if (pl > 150) bodies.push({ el, len: pl, tail: '/p' });
      if (tl > 150) bodies.push({ el, len: tl, tail: '/text()' });
      // 줄마다 <div>로 나눈 편집기 본문 (글꼴 <font>·<span> 감싸개 안쪽까지, 예: 문경포커스뉴스 <td width="615"><font><font><div>줄</div>…)
      if (!pl && el.tagName === 'TD' || el.tagName === 'DIV' && !pl && tl < 50) {
        const lines = [], walk = n => { for (const ch of n.children) { if (ch.tagName === 'DIV' && !ch.querySelector('div,p,table,ul,ol,li') && ch.textContent.trim()) lines.push(ch); else if (/^(FONT|SPAN)$/.test(ch.tagName)) walk(ch); } };
        walk(el); const dl = lines.reduce((n, x) => n + x.textContent.trim().length, 0);
        if (lines.length >= 3 && dl > 150 && !fbInChrome(el)) {
          const b0 = fbPath(el) || fbPathStyle(el), w = el.getAttribute('width');
          // 이름 없는 표 칸은 너비(width)로 — 같은 너비 칸이 여럿이어도 고른 줄들만 잡히면 쓴다
          const xs = [b0 && xp(d0, b0).nodes[0] === el ? b0 + '//div' : null, !b0 && w && /^\d{2,4}$/.test(w) ? `//${el.tagName.toLowerCase()}[@width="${w}"]//div` : null].filter(Boolean);
          for (const x of xs) { const n = xp(d0, x).nodes.filter(v => v.textContent.trim()); if (lines.every(l => n.includes(l)) && n.length <= lines.length + 2 && !c.content.includes(x)) { c.content.push(x); break; } }
        }
      }
    });
    bodies.sort((a, b) => b.len - a.len);
    for (const b of bodies.slice(0, 3)) {
      const el = b.el, tag = el.tagName.toLowerCase(), id = el.getAttribute('id'), cl = el.getAttribute('class');
      let base = null;
      if (id && !/"/.test(id) && /^[A-Za-z_-]{4,}\d{2,}$/.test(id) && !(cl && stableToks(cl).length)) base = `//${tag}[starts-with(@id,"${id.replace(/\d+$/, '')}")]`; // 기사 번호가 붙은 id (예: 고려일보 bodytextID1173)
      else if (id && !/"/.test(id) && !(/\d{3,}/.test(id) && cl && stableToks(cl).length)) base = `//${tag}[@id="${id}"]`; // 글 번호가 든 id(span-39-30019)는 class가 있으면 class로 (예: 테크42)
      else if (cl && !/"/.test(cl) && stableToks(cl).length) { const tk = stableToks(cl); base = !/\s/.test(cl.trim()) ? `//${tag}[@class="${cl.trim()}"]` : `//${tag}[contains(@class,"${tk.sort((a, b) => b.length - a.length)[0]}")]`; }
      else if (el.parentElement && el.parentElement.getAttribute('id')) base = `//${el.parentElement.tagName.toLowerCase()}[@id="${el.parentElement.getAttribute('id')}"]/${tag}`;
      // 본문이 광고를 사이에 두고 같은 class 상자 여러 개로 나뉜 경우 (예: 부사관저널 article > div.kIoOHW_body ×2, 사이에 광고)
      //   class 앞부분이 빌드 해시라 그대로 못 쓰면, 끝 이름(_body)으로 형제 상자를 모두 잡는다 (n번째 상자 하나만 잡으면 본문 앞부분이 빠짐)
      let multi = false;
      if (!base && el.parentElement && cl && !/"/.test(cl) && !/\s/.test(cl.trim())) {
        const par = el.parentElement, ptag = par.tagName.toLowerCase(), pa = fbAttr(par), suf = (cl.trim().match(/[_-](body|content|text|txt|prose)$/i) || [])[0];
        const sib = [...par.children].filter(c => c.tagName === el.tagName && (c.getAttribute('class') || '').trim() === cl.trim());
        const pp = /^(article|main|section)$/.test(ptag) && d0.querySelectorAll(ptag).length === 1 ? `//${ptag}` : pa ? `//${ptag}${pa}` : null;
        if (suf && pp && sib.length >= 2 && sib.every(x => [...x.children].some(c => c.tagName === 'P'))) {
          const x = `${pp}/${tag}[contains(@class,"${suf}")]`, n = xp(d0, x).nodes;
          if (n.length === sib.length && n.includes(el)) { base = x; multi = true; }
        }
      }
      // 본문 상자에 id·class가 하나도 없는 경우 (예: <article><div><p>…) → 부모 기준 또는 가까운 이름 있는 조상 기준으로 경로를 만든다
      if (!base && el.parentElement) {
        const par = el.parentElement, ptag = par.tagName.toLowerCase(), pa = fbAttr(par);
        const same = [...par.children].filter(c => c.tagName === el.tagName);
        const nth = same.length > 1 ? `[${same.indexOf(el) + 1}]` : '';
        if (pa) base = `//${ptag}${pa}/${tag}${nth}`;
        else if (/^(article|main|section)$/.test(ptag) && d0.querySelectorAll(ptag).length === 1) base = `//${ptag}/${tag}${nth}`;
        else base = fbPath(el);
      }
      // class로 잡은 경로가 같은 부모 아래 같은 class 형제 상자(광고로 나뉜 본문)만 가리키면 모두 본문으로 쓴다
      if (base && !multi) { const n = xp(d0, base).nodes; if (n.length > 1 && n.includes(el) && n.every(x => x.parentElement === el.parentElement && [...x.children].some(c => c.tagName === 'P'))) multi = true; }
      if (base && !multi && xp(d0, base).nodes.length > 1) { const u = uniqueBase(el, d0); if (u) { c.content.push(u + b.tail); bare.push(u); } }
      // 같은 경로가 앞쪽의 다른 상자(사이드바 기사 목록 등)를 먼저 가리키면 쓰지 않는다 (예: //div[contains(@class,"min-w-0")]/div[2])
      if (base && !multi && xp(d0, base).nodes[0] !== el) base = null;
      if (base) { c.content.push(base + b.tail); bare.push(base); }
    }
    // 본문이 <span>·<br>·<div>가 섞여 단락 글자가 적은 상자: class·id가 본문 상자 이름인 요소 (예: 채널Q뉴스 div.article-prose)
    [...d0.querySelectorAll('[class],[id]')].filter(el => /(^|[\s_-])(article[-_]?(body|content|text|prose|view|txt)|news[-_]?(body|content|text|view|txt)|entry-content|post-content|view[-_]?(content|body|cont|txt)|prose)($|[\s_-])/i.test((el.getAttribute('class') || '') + ' ' + (el.id || '')) && el.textContent.replace(/\s/g, '').length > 200)
      // 본문 상자 이름이 겹겹이 있으면(article#article-body > div.article-prose) 글자 대부분을 가진 가장 안쪽 상자부터 (바깥 상자엔 제목·공유 버튼·관련 기사가 같이 있음)
      .map((el, i, all) => ({ el, n: el.textContent.replace(/\s/g, '').length, dep: (function d(e) { return e.parentElement ? 1 + d(e.parentElement) : 0; })(el) }))
      .filter((o, i, all) => o.n >= 0.3 * Math.max(...all.map(x => x.n))).sort((a, b) => b.dep - a.dep).map(o => o.el).forEach(el => {
      const tag = el.tagName.toLowerCase(), id = el.getAttribute('id'); const tok = (el.getAttribute('class') || '').split(/\s+/).find(t => /prose|content|body|text|view|txt/i.test(t) && !/[\[\]:()&%=!@#"]/.test(t));
      const base = id && !/"|\d{4,}/.test(id) ? `//${tag}[@id="${id}"]` : tok ? `//${tag}[contains(@class,"${tok}")]` : null;
      if (base && xp(d0, base).nodes.length === 1 && !bare.includes(base)) bare.push(base);
    });
  }
  // 상자 전체(사진 설명·출처 줄까지 들어감)는 단락 단위 후보를 모두 시험한 뒤에
  c.content.push(...bare);
  // 기자명 요소 추정
  //   이름 상자를 감싼 큰 상자(사진+이름+소개 글)가 먼저 걸리면, 다른 기사에서 소개 글까지 들어오므로 가장 안쪽 요소를 쓴다
  const AUTH_RE = /^[가-힣]{2,4}\s?(기자|특파원|논설위원|객원기자|에디터|칼럼니스트)$/;
  const authEls = [...d0.querySelectorAll('span,div,p,a,em,strong,li')].filter(el => { const t = el.textContent.replace(/\s+/g, ' ').trim(); return t.length <= 25 && el.children.length <= 2 && AUTH_RE.test(t) && !fbInChrome(el); }); // 메뉴의 "명예기자" 같은 링크는 빼기 (예: 통영인뉴스 a.gnb_1da)
  for (const el of authEls.filter(el => !authEls.some(o => o !== el && el.contains(o)))) {
    const cl = el.getAttribute('class');
    if (cl && !/"/.test(cl)) { c.author.push(`//${el.tagName.toLowerCase()}[@class="${cl}"]`); break; }
  }
  // 제목 바로 위의 짧은 꼬리표(분류명)를 카테고리로 (예: 화순중앙신문 div#title_wrap > span "탑뉴스" + div#adttl 제목)
  {
    const tt = ((d0.querySelector('meta[property="og:title"]') || {}).content || '').replace(/\s+/g, ' ').trim().slice(0, 12);
    // 제목과 같은 글자로 시작하는 요소 중 짧은 것부터 (옆 기사 목록의 같은 제목은 링크·목록 안이라 뺀다)
    const tEls = tt.length >= 6 ? [...d0.querySelectorAll('h1,h2,h3,div,p,strong')].filter(el => el.textContent.replace(/\s+/g, ' ').trim().startsWith(tt) && !el.closest('a,li')).sort((a, b) => a.textContent.length - b.textContent.length) : [];
    tl: for (const tEl of tEls) for (let pv = tEl.previousElementSibling, k = 0; pv && k < 2; pv = pv.previousElementSibling, k++) {
      const t = pv.textContent.replace(/\s+/g, ' ').trim(), par = pv.parentElement, tag = pv.tagName.toLowerCase();
      if (!t || t.length > 20 || /\d{4}[.\-/]|기자|입력|등록|홈\s*>|>/.test(t) || pv.querySelector('img,a[href*="http"]')) continue;
      // 버튼·입력칸·로그인·검색 같은 화면 조작 요소는 분류명이 아니다 (예: 통영인뉴스 button.login_btn "로그인")
      if (/^(button|input|select|label|form|script|style|svg)$/.test(tag) || pv.querySelector('button,input,select,form') || /btn|button|login|search|util|share|lang|sns|print|font/i.test(pv.getAttribute('class') || '') || /로그인|로그아웃|회원|검색|메뉴|닫기|공유|인쇄|구독|글자|스크랩/.test(t)) continue;
      const pa = par && par.getAttribute('id') && !/"|\d{3,}/.test(par.getAttribute('id')) ? `[@id="${par.getAttribute('id')}"]` : ''; // 제목 상자에 id가 있을 때만 (옆 목록의 같은 제목 오인 방지)
      if (pa && [...par.children].filter(x => x.tagName === pv.tagName).length === 1) { c.category.push(`//${par.tagName.toLowerCase()}${pa}/${tag}`); break tl; }
      // 꼬리표 자체에 class가 있고 문서에 하나뿐이면 그 class로 (예: 시니어경제신문 main.public-article > span.pill "연금·복지" + h1)
      const pc = (pv.getAttribute('class') || '').trim();
      //   로고·매체명 칸(예: 뉴스헤드라인 div.aht-logo)은 빼고, 사이트 머리말·메뉴 안도 뺀다
      if (pc && !/"/.test(pc) && !/logo|brand|site|header|gnb|menu|nav/i.test(pc) && !pv.closest('nav') && !(pv.closest('header') && !pv.closest('header').closest('article,main')) && !pv.querySelector('img,svg') && xp(d0, `//${tag}[@class="${pc}"]`).nodes.length === 1) { c.category.push(`//${tag}[@class="${pc}"]`); break tl; }
    }
  }
  // 본문 끝의 '매체명·기자명·이메일' 한 줄(예: 화순중앙신문 div#content > b > div "화순중앙신문 박하은 대표 hwasun…@daum.net")을 기자명 칸으로
  {
    const tails = [...d0.querySelectorAll('div,p,span')].filter(el => !el.children.length && /[\w.-]+@[\w-]+\.[\w.]+/.test(el.textContent) && el.textContent.replace(/\s+/g, ' ').trim().length <= 80 && /[가-힣]{2,}/.test(el.textContent.replace(/[\w.-]+@[\w-]+\.[\w.]+/, '')) && !el.closest('footer,[class*="footer" i],[id*="footer" i]'));
    for (const el of tails) {
      const par = el.parentElement, tag = el.tagName.toLowerCase(); if (!par) continue;
      const gp = par.parentElement, pid = gp && gp.getAttribute('id');
      const x = pid && !/"/.test(pid) ? `//${gp.tagName.toLowerCase()}[@id="${pid}"]/${par.tagName.toLowerCase()}/${tag}` : null;
      if (x && xp(d0, x).nodes.length === 1) { c.author.push(x); break; }
    }
  }
  // Cloudflare 이메일
  if (/__cf_email__/.test(raw0)) c.email.unshift('CF');
  // 클래스 이름에 email이 든 칸에 이메일 주소만 적혀 있으면 그 칸을 먼저 쓴다 (광고·문의용 mailto 링크보다 우선)
  //   예) 시사큐브: //div[@class="reporter-card-email"]
  for (const el of d0.querySelectorAll('div,span,p,li,em,dd,strong')) {
    const cls = el.getAttribute('class') || '';
    // 안에 mailto 링크 하나만 있는 칸도 같다 (예: 헤일메리뉴스 <div class="ahb-author-email"><a href="mailto:…">…</a></div>)
    const oneMail = el.children.length === 1 && el.children[0].tagName === 'A' && /^mailto:/i.test(el.children[0].getAttribute('href') || '');
    if ((el.children.length && !oneMail) || !/e-?mail/i.test(cls) || /"/.test(cls) || !/^[\w.-]+@[\w-]+\.[\w.]+$/.test(el.textContent.trim()) || el.closest('footer,header,nav,aside')) continue;
    const x = `//${el.tagName.toLowerCase()}[@class="${cls}"]`;
    if (xp(d0, x).nodes.length === 1 && !c.email.includes(x)) { c.email.push(x); break; }
  }
  // 기자 칸(class에 writer·reporter·author·byline)의 글자에 이메일이 직접 적혀 있으면 그 칸을 쓴다 (안의 mailto 링크가 엉뚱한 값일 때)
  //   예) 인저리타임: <p class="writer-name">인저리타임 조송원 ouasaint@kakao.com <a href="mailto:작가">…</a></p> → //p[@class="writer-name"]
  for (const el of d0.querySelectorAll('p,div,span,li,dd')) {
    const cls = el.getAttribute('class') || '', own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ');
    if (!/writer|reporter|author|byline|journalist/i.test(cls) || /"/.test(cls) || !/[\w.-]+@[\w-]+\.[\w.]+/.test(own) || own.replace(/\s+/g, ' ').trim().length > 120 || el.closest('footer,header,nav,aside')) continue;
    const x = `//${el.tagName.toLowerCase()}[@class="${cls}"]`;
    if (xp(d0, x).nodes.length === 1 && !c.email.includes(x)) { c.email.push(x); break; }
  }
  // 경로 표시줄(홈›분류›기사)의 분류 링크 (예: 오피니언타임즈 <nav class="…">홈›머니/재테크›기사</nav>) — nav라도 짧은 경로 줄이면 쓴다
  for (const el of d0.querySelectorAll('nav,ol,ul,div,p')) {
    const raw = el.textContent.replace(/\s+/g, ' ').trim(); if (raw.length > 80 || !/[›>»]/.test(raw) || el.querySelectorAll('a').length > 6) continue;
    const as = [...el.querySelectorAll('a[href]')].filter(a => /\/category\/|\/section\/|[?&](cate|category|section)=/i.test(a.getAttribute('href') || ''));
    if (!as.length || el.closest('footer,header')) continue;
    const frag = ((as[0].getAttribute('href') || '').match(/\/category\/|\/section\/|[?&](?:cate|category|section)=/i) || [])[0]; if (!frag) continue;
    const b0 = fbPath(el); if (!b0 || xp(d0, b0).nodes[0] !== el) continue;
    const x = `${b0}//a[contains(@href,"${frag.replace(/^[?&]/, '')}")]`; if (xp(d0, x).nodes[0] === as[0] && !c.category.includes(x)) { c.category.push(x); break; }
  }
  // 기사 끝 "( 이름, 이메일)" 한 줄 (예: 문경포커스뉴스 <font>( 편집인 정왕식, jws1558@hanmail.net)</font>) → 괄호 안 쉼표 앞은 기자명, 뒤는 이메일
  for (const el of d0.querySelectorAll('td,div,p,span,font,li')) {
    if (el.children.length > 1) continue; const t = el.textContent.replace(/\s+/g, ' ').trim();
    if (!/^\(\s*[가-힣][가-힣\s]{1,14},\s*[\w.+-]+@[\w-]+(\.[\w-]+)+\s*\)$/.test(t) || fbInChrome(el)) continue;
    const b0 = fbPath(el) || fbPathStyle(el); if (!b0) continue; const X = b0 + '[contains(.,"@")]'; if (xp(d0, X).nodes[0] !== el) continue;
    c.author.push(`normalize-space(substring-before(substring-after(${X},"("),","))`); c.email.push(`normalize-space(substring-before(substring-after(${X},","),")"))`); break;
  }
  // 게시판 표의 '이름표 칸 + 값 칸' (예: 육아방송 <th>작성자</th><td>미국 통신원</td>, <th>E-mail</th><td>…</td>)
  //   이름표가 <td>인 구형 게시판도 (예: 고려일보 <td class=b_detail_left>ㆍ기사 작성일</td><td>2026-12-23 (수) 12:45</td>, <td>ㆍ고려일보 기자</td><td>신호선</td>)
  { const LB = { author: /^(작성자|글쓴이|기자명?|기고자|[가-힣A-Za-z]{2,10}\s기자)$/, email: /^(e-?mail|이메일|메일)$/i, inserted: /^(기사\s?)?(등록일시?|작성일시?|게재일시?|입력일시?)$/ };
    for (const { doc: d } of samples) for (const f of ['author', 'email', 'inserted']) for (const el of d.querySelectorAll('th,dt,td')) {
      if (el.tagName === 'TD' && (el.children.length || el.textContent.trim().length > 16)) continue;
      const t = el.textContent.replace(/\s+/g, ' ').replace(/[:：]/g, '').trim().replace(/^[ㆍ·•\-*▶■□◆◇○●]\s?/, ''), nx = el.nextElementSibling;
      if (!LB[f].test(t) || !nx || !/^(TD|DD)$/.test(nx.tagName) || el.closest('footer,header,nav,aside') || /"/.test(t)) continue;
      const x = el.tagName === 'TD' ? `//td[contains(text(),"${t}")]/following-sibling::td[1]` : `//${el.tagName.toLowerCase()}[contains(.,"${t}")]/following-sibling::${nx.tagName.toLowerCase()}[1]`;
      if (xp(d, x).nodes[0] === nx) { if (!c[f].includes(x)) c[f].push(x); break; }
    } }
  // 제목 바로 아래 한 줄에 날짜·기자·이메일이 같이 적힌 경우 (예: 빌보드코리아 <span><time>2026.12.15</time> | by 김수경 | ksk@…</span>)
  //   첫 기사에 이메일이 없을 수 있어 기사마다 본다
  for (const { doc: d } of samples) { const h = [...d.querySelectorAll('h1,h2,h3')].find(e => e.textContent.trim().length > 5 && !e.closest('footer,header nav,aside')), box = h && h.parentElement;
    for (const el of box ? box.querySelectorAll('span,p,div,em,li') : []) {
      const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ');
      if (!/[\w.+-]+@[\w-]+\.[\w.]+/.test(own) || el.textContent.replace(/\s+/g, ' ').trim().length > 120 || fbInChrome(el)) continue;
      const x = uniqueBase(el, d); if (x && !c.email.includes(x)) c.email.push(x); break;
    } }
  c.email.push('//a[starts-with(@href,"mailto:") and not(starts-with(@href,"mailto:?"))]/@href');
  return c;
}

const BODY_SKIP = 'section,aside,nav,figure,figcaption,h1,h2,h3,h4,h5,h6,script,style,noscript,form,button,iframe';
// 항목 절반 이상이 링크인 목록 = "(바로가기)" 모음·관련 링크 → 본문 아님 (지침: 관련 기사·링크 제외)
const isLinkList = n => { const li = [...n.querySelectorAll('li')]; return li.length > 0 && li.filter(x => x.querySelector('a[href]')).length / li.length >= 0.5; };
function bodyTextLen(node, skipped) {
  if (!node || node.nodeType !== 1) return node ? String(node.nodeValue || '').replace(/\s/g, '').length : 0;
  const c = node.cloneNode(true);
  c.querySelectorAll(BODY_SKIP).forEach(el => {
    const t = el.textContent.replace(/\s+/g, ' ').trim();
    if (skipped && t.replace(/\s/g, '').length > 50 && !el.parentElement.closest(BODY_SKIP) && !/^(STYLE|SCRIPT|NOSCRIPT|FIGURE|FIGCAPTION|FORM|BUTTON|IFRAME)$/.test(el.tagName)) skipped.push(`<${el.tagName.toLowerCase()}> ${t.replace(/\s/g, '').length}자 "${t.slice(0, 25)}…"`);
    el.remove();
  });
  c.querySelectorAll('ul,ol').forEach(l => { if (isLinkList(l)) l.remove(); });
  return c.textContent.replace(/\s/g, '').length;
}
// 지침: tbody는 브라우저(DOMParser)가 끼워 넣는 태그라 원본 소스에 없으면 XPath에 넣지 않는다 → '//'로 건너뛴다
function noTbody(x, samples) {
  if (typeof x !== 'string' || !/\/tbody/.test(x) || samples.some(s => /<tbody/i.test(s.raw || ''))) return x;
  return x.replace(/\/+tbody(\[\d+\])?(?=\/)/g, '/');
}
// 기자명이 두 번 나오는지 (예: meta가 2개라 "홍길동"이 두 번, 또는 "홍길동 기자 홍길동")
function authorDup(vals) {
  const v = vals.filter(Boolean);
  if (v.length > 1 && new Set(v).size < v.length) return true;
  const toks = (v[0] || '').split(/[^가-힣]+/).filter(t => t.length >= 2 && t.length <= 4 && !/^(기자|특파원|에디터|위원|객원기자|통신원)$/.test(t));
  return new Set(toks).size < toks.length;
}
// '기사입력'·'입력'·'등록' 같은 이름표 바로 뒤 칸의 날짜 (예: <span class="sm_tit">기사입력</span> <span class="sm_num">2026.11.17 14:06</span>)
function dateCellCands(samples) {
  const out = [], d = samples[0].doc;
  for (const e of d.querySelectorAll('span,td,dd,li,p,em,time,div')) {
    if (e.children.length || !/20\d\d\s*[-.\/년]\s*\d{1,2}\s*[-.\/월]\s*\d{1,2}\D{0,4}\d{1,2}:\d{2}/.test(e.textContent)) continue;
    const pv = e.previousElementSibling; if (!pv || !/^\s*(기사)?\s*(입력|등록|작성|승인|게재)(일시?|시간)?\s*[:：]?\s*$/.test(pv.textContent)) continue;
    const c = (e.getAttribute('class') || '').trim(); if (!c) continue;
    const x = `//${e.tagName.toLowerCase()}[@class="${c}"]`; out.push(xp(d, x).nodes.length > 1 ? `(${x})[1]` : x);
  }
  return [...new Set(out)];
}
function pickField(field, cands, samples) {
  cands = [...new Set(cands.map(x => noTbody(x, samples)))];
  const need = Math.max(1, Math.ceil(samples.length * 2 / 3));
  const tried = [];
  for (const x of cands) {
    if (x === 'CF') {
      // Cloudflare가 가린 이메일은 <a> 또는 <span class="__cf_email__"> 로 나온다 → 실제 태그로 지정
      const cfEl = samples.map(s => s.doc.querySelector('[class="__cf_email__"][data-cfemail]')).find(Boolean);
      const cfx = `//${cfEl ? cfEl.tagName.toLowerCase() : 'a'}[@class="__cf_email__"]`;
      const per = samples.map(s => { const r = xp(s.doc, cfx + '/@data-cfemail'); return r.vals.map(cfDecode); });
      const pass = per.filter(v => VALID.email(v)).length;
      if (pass >= need) return { xpath: cfx, type: 'cfemails', per, pass, tried };
      continue;
    }
    const per = samples.map(s => xp(s.doc, x));
    if (per.some(r => !r.ok)) { tried.push(x); continue; }
    // 지침: meta 기자명이 중복으로 추출되면 meta는 쓰지 않는다
    if (field === 'author' && /\/\/meta\[/.test(x) && per.some(r => authorDup(r.vals))) { tried.push(x + ' (기자명 중복 추출)'); continue; }
    const pass = per.filter(r => r.vals.length && VALID[field](r.vals)).length;
    // 기자명 자리에 매체명(og:site_name·<title>)만 들어 있으면 기자명이 아니다 (예: og:article:author = "한반도투데이")
    if (field === 'author') {
      const a0 = per.map(r => (r.vals[0] || '').trim()).filter(Boolean); const d0 = samples[0].doc;
      const site = [(d0.querySelector('meta[property="og:site_name"]') || { getAttribute: () => '' }).getAttribute('content') || '', SITE_NAME].join(' ');
      if (a0.length && new Set(a0).size === 1 && a0[0].length >= 2 && !/기자|특파원|에디터/.test(a0[0]) && site.includes(a0[0])) { tried.push(x + ` ("${a0[0]}"는 매체명)`); continue; }
    }
    // 서로 다른 기사인데 제목·게재시간이 모두 같으면(예: og:title이 매체명 "일간경찰신문", 하단 "등록번호 … (2017.3.14)") 기사 값이 아니다
    if ((field === 'title' || field === 'inserted') && samples.length > 1 && new Set(samples.map(s => s.url)).size > 1 && new Set(samples.map(s => (s.raw || '').length)).size > 1) { // 같은 페이지를 여러 번 받은 경우는 판단하지 않음
      const t0 = per.map(r => (r.vals[0] || '').trim()).filter(Boolean);
      // 게재시간은 같은 날 기사끼리 날짜만 같을 수 있어, 두 달 넘게 지난 날짜(창간·등록일)일 때만
      // 단, 기사마다 <title>이 "그 값 | 매체명"(앞 칸 = 값, 뒤 칸 = 같은 매체명)이면 제목을 일부러 같게 단 글(사진 화보 'FASHION' 등)이라 제목으로 인정 (예: 스타일조선)
      const docHead = field === 'title' && t0.length > 1 && samples.every(sm => { const pt = String(sm.doc.title || '').split(/\s+[|:\-–—]\s+/).map(z => z.trim()); return pt.length > 1 && pt[0] === t0[0] && pt.slice(1).join('|') !== t0[0]; }) && new Set(samples.map(sm => String(sm.doc.title || '').split(/\s+[|:\-–—]\s+/).slice(1).join('|').trim())).size === 1;
      if (t0.length > 1 && new Set(t0).size === 1 && !docHead && (field === 'title' || !(parseDate(t0[0]) > Date.now() - 60 * DAY))) { tried.push(x + ` (모든 기사에서 "${t0[0].slice(0, 20)}"로 같음 → 기사 ${field === 'title' ? '제목' : '게재시간'} 아님)`); continue; }
    }
    // 기사(제목)는 서로 다른데 '본문'만 모든 기사에서 똑같으면 푸터 같은 공통 영역 (같은 페이지를 여러 번 받은 경우는 판단하지 않음)
    const heads = samples.map(s => { const h = s.doc.querySelector('h1,h2,title'); return (s.doc.title || '') + '|' + (h ? h.textContent.trim() : ''); });
    const diffPages = new Set(samples.map(s => s.url)).size > 1 && new Set(samples.map(s => (s.raw || '').length)).size > 1; // <title>·h1이 모두 사이트 이름뿐인 솔루션(킴스큐 계열 josun.kr·yltopnews.kr)은 주소·원본 길이로 다른 기사인지 본다
    if (field === 'content' && samples.length > 1 && (new Set(heads).size > 1 || diffPages)) {
      const txt = per.map(r => r.vals.join('').replace(/\s/g, '')).filter(Boolean);
      if (txt.length > 1 && new Set(txt).size === 1) { tried.push(x + ' (모든 기사에서 글이 똑같음 → 푸터 같은 사이트 공통 영역)'); continue; }
    }
    if (pass >= need && field === 'content') {
      const cont = x.replace(/\/(p|text\(\))(\[.*\])?$/, '');
      if (cont !== x) {
        // 본문 상자 안의 별도 영역(section·aside·figure·소제목 등)은 단락이 아니므로 '누락' 계산에서 뺀다
        const skipped = [];
        const low = samples.filter((s, i) => {
          const r = xp(s.doc, cont);
          const full = r.nodes.length ? r.nodes.reduce((a, n) => a + bodyTextLen(n, i === 0 ? skipped : null), 0) : r.vals.join('').replace(/\s/g, '').length;
          const got = per[i].vals.join('').replace(/\s/g, '').length;
          return (full > 200 && got / full < 0.6) || (got === 0 && full > 80); // 짧은 기사라도 본문이 하나도 안 나오면 누락
        });
        if (low.length && (x === cont + '/p' || x === cont + '/text()')) {
          // 상자 바로 아래 글자(<br> 본문)와, 링크 위주가 아닌 목록(ul/ol: 요약·글머리표 본문)을 함께 본다
          // div: 기사에 따라 본문이 <p> 없이 하위 상자(<div><span>…<br>)에 통째로 들어 있는 경우 (예: 다른 곳에서 복사해 붙인 기사)
          const listOk = tag => samples.some(s => xp(s.doc, `${cont}/${tag}`).nodes.some(n => { const all = n.textContent.replace(/\s/g, '').length, link = [...n.querySelectorAll('a')].reduce((a, e) => a + e.textContent.replace(/\s/g, '').length, 0); return tag === 'div' ? all > 100 && link / all < 0.2 && !fbInChrome(n) : all > 20 && link / all < 0.5 && !isLinkList(n); }));
          const lists = ['ul', 'ol', 'div'].filter(listOk);
          const xu = [`${cont}/p`, `${cont}/text()`, ...lists.map(t => `${cont}/${t}`)].join(' | ');
          const perU = samples.map(s => xp(s.doc, xu));
          const lowU = samples.filter((s, i) => {
            const r = xp(s.doc, cont);
            const full = r.nodes.length ? r.nodes.reduce((a, n) => a + bodyTextLen(n, null), 0) : 0;
            const g = perU[i].vals.join('').replace(/\s/g, '').length;
            return (full > 200 && g / full < 0.6) || (g === 0 && full > 80);
          });
          if (!lowU.length && perU.filter(r => r.vals.length && VALID.content(r.vals)).length >= need)
            return { xpath: cont + '/p', type: field, per: perU.map(r => r.vals), nodes: perU.map(r => r.nodes), pass, tried, skipped, withText: true, withLists: lists };
        }
        if (low.length) { tried.push(x + ' (일부 기사 본문 누락)'); continue; }
        if (pass >= need) return { xpath: x, type: field, per: per.map(r => r.vals), nodes: per.map(r => r.nodes), pass, tried, skipped };
      }
    }
    // 기자 메일 자리에 매체 제보·문의 메일만 나오면 기자 메일이 아니다 (예: 한국탄소신문 '작성자' 링크 = 상단 '문의/제보 carbonjebo@…')
    if (field === 'email' && pass >= need) {
      const ems = [...new Set(per.flatMap(r => r.vals.join(' ').match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []).map(e => e.toLowerCase()))];
      const named = per.some(r => /기자|특파원|에디터|reporter/i.test(r.vals.join(' '))); // "○○○ 기자 : 메일"이면 매체 대표 메일과 같아도 기자 메일 (예: 골프장골프파크골프신문)
      const tip = e => /jebo|^tips?@|^report@|^contact@|^webmaster@|^help@/.test(e) || !named && samples.some(sm => new RegExp('(제보|문의)[^<>@]{0,40}' + e.replace(/[.+]/g, '\\$&'), 'i').test(sm.raw || ''));
      if (ems.length && ems.every(tip)) { tried.push(x + ` (매체 제보·문의 메일 ${ems[0]} → 기자 메일 아님)`); continue; }
    }
    if (pass >= need) return { xpath: x, type: field === 'email' ? 'emails' : field, per: per.map(r => r.vals), nodes: per.map(r => r.nodes), pass, tried };
    tried.push(x);
  }
  return null;
}

/* ---------- 본문 정제 (프로젝트 지침의 제외 항목) ---------- */
// [이름, 감지 정규식(단락 텍스트), XPath 조건, 짧은 단락에만 적용할 최대 길이]
const NOISE = [
  ['해시태그', /^#/, 'starts-with(.,"#")', 0],
  // 앞뒤를 '-'로 감싼 매체 안내·면책 문구 ("- ○○는 현장의 목소리를 우선합니다 -", "- 이 기사는 … 다를 수 있습니다 -", 예: KOREA ISSUE TIMES) — 끝도 '-'인 줄만 ("- 소제목" 줄은 본문)
  ['앞뒤 - 안내 문구', /^\s*-.{4,250}-\s*$/, 'starts-with(.,"-") and contains(substring(.,string-length(.)-1),"-")', 260],
  // "○○ 바로가기☞" 같은 안내 링크 줄 (예: 경기도 뉴스포털 "경기주거복지포털 바로가기☞")
  ['바로가기 링크', /바로\s?가기/, 'contains(.,"바로가기")', 60],
  // 저작권 표기로 시작하는 단락은 길어도 뺀다 (뒤에 "제보 및 문의: (이메일 보호 스크립트)"가 붙어 길어진 경우, 예: 복음기도신문 "<저작권자 ⓒ … 출처를 기재하고 사용하세요.> 제보 및 문의: …")
  ['저작권 줄', /^\s*[<\[(〈]?\s*(저작권자|Copyright|[ⓒ©])/i, t => `starts-with(.,"${t.trim().match(/^[<\[(〈]?\s*(저작권자|Copyright|[ⓒ©])/i)[0]}")`, 0],
  // 기사마다 문구가 달라도(무단 전재 / 저작권자) 나온 낱말을 모두 조건에 넣는다
  ['재배포 금지·저작권', /무단\s?전재|재배포\s?금지|저작권자|Copyright|^\s*[<\[(〈]?\s*[ⓒ©]/i, (t, hits) => { const ks = [...new Set((hits || [t]).map(h => (h.match(/무단|재배포|저작권자|Copyright|[ⓒ©]/i) || ['무단'])[0]))]; return ks.length > 1 ? '(' + ks.map(k => `contains(.,"${k}")`).join(' or ') + ')' : `contains(.,"${ks[0]}")`; }, 150],
  // "제보 및 문의: …", "기사제보: …" 안내 줄 (뒤에 이메일 보호 스크립트가 붙어 길 수 있음)
  ['제보 안내', /^(기사\s?)?제보\s?(및\s?문의|하기|안내|메일)?\s?[:：|]/, t => `starts-with(.,"${t.trim().match(/^(기사\s?)?제보/)[0]}")`, 0],
  ['출처·참조 줄', /^\*\s?\S.{2,250}(참조|인용|발췌|재구성)\.?\s*$/, 'starts-with(.,"*") and string-length(.)<251', 0],
  ['취재·편집 크레딧', /^(기자|취재|글|사진|영상|편집|기획|촬영|그래픽|디자인|카피\s?에디터|에디터|취재\s?지원)\s?[:：]/, t => `starts-with(.,"${t.match(/^(기자|취재|글|사진|영상|편집|기획|촬영|그래픽|디자인|카피\s?에디터|에디터|취재\s?지원)\s?[:：]/)[0]}")`, 0],
  ['제작 지원 문구', /(지원을?\s?받아|후원을?\s?받아|지원으로|후원으로)\s?(제작|작성|취재|보도)/, t => `contains(.,"${t.match(/(지원을?\s?받아|후원을?\s?받아|지원으로|후원으로)\s?(제작|작성|취재|보도)/)[0]}")`, 150],
  ['기자 이메일 줄', /@[\w-]+\.[\w.]+/, t => `contains(.,"@${t.match(/@([\w-]+\.[\w.]+)/)[1]}")`, 80],
  ['사진·영상 출처', /^(대표\s?)?(사진|영상|그래픽|이미지)\s?(:|=|제공|출처)/, t => { const k = t.match(/^(대표\s?)?(사진|영상|그래픽|이미지)/)[2]; return `starts-with(.,"${k}") or starts-with(.,"대표 ${k}")`; }, 0],
  ['사진·영상 출처', /^[(\[〈<]\s?(사진|영상|그래픽|이미지|자료\s?사진)\s?(제공|출처)?\s?([=:：]|[)\]〉>])/, t => `starts-with(.,"${t.match(/^[(\[〈<]\s?(사진|영상|그래픽|이미지|자료\s?사진)/)[0]}")`, 60],
  // 본문 끝 매체 제보·대표 전화 줄 ("제보 ☎ 062-000-0000", "BBS광주 대표전화 062-…")
  //   ☎·Tel만 붙은 줄은 전화번호만 있는 줄일 때만 (기사 속 "(문의) ○○복지관 (☎ 055-…)"은 본문)
  ['매체 전화번호', /(제보|대표\s?전화|대표\s?번호)\s?(☎|Tel\.?|TEL)?\s?[:：]?\s?.{0,20}\d{2,4}[-.)\s]\d{3,4}[-.\s]\d{4}|^\s*[(\[]?\s*(☎|Tel\.?|TEL)\s?[:：.]?\s?\d{2,4}[-.)\s]\d{3,4}[-.\s]\d{4}\s*[)\]]?\s*$/, t => `contains(.,"${t.match(/제보|대표\s?전화|대표\s?번호|☎|Tel|TEL/)[0]}")`, 80],
  // "출처: ○○ 보도자료(뉴스와이어) …, https://…"처럼 주소가 붙어 길어지는 줄도 있어, 줄 맨 앞이 "출처:"면 길이와 상관없이 뺀다
  ['자료·출처 표기', /^(뉴스\s?출처|기사\s?출처|보도\s?출처|자료|출처|출처자료)\s?[:：]/, t => `starts-with(.,"${t.match(/^(뉴스\s?출처|기사\s?출처|보도\s?출처|자료|출처자료|출처)\s?[:：]/)[0]}")`, 0],
  ['자료·출처 표기', /^[<\[(〈]\s?(자료|출처|출처자료)\s?[:=]/, t => `contains(.,"${t.match(/(자료|출처자료|출처)\s?[:=]/)[0]}")`, 60],
  // 본문 끝 연락처·링크·참고자료 줄 ("언론 연락처: …", "링크: https://…", "참고자료: …") — 여러 종류가 나오면 모두 조건에 넣는다
  ['연락처·링크·참고자료 줄', /^(언론\s?연락처|미디어\s?연락처|보도\s?문의|언론\s?문의|연락처|문의처|문의|관련\s?링크|링크|참고\s?자료|참고|웹사이트|홈페이지|원문\s?보기|원문)\s?[:：]/, (t, hits) => {
    const re = /^(언론\s?연락처|미디어\s?연락처|보도\s?문의|언론\s?문의|연락처|문의처|문의|관련\s?링크|링크|참고\s?자료|참고|웹사이트|홈페이지|원문\s?보기|원문)/;
    const labs = [...new Set((hits || [t]).map(h => (h.match(re) || [])[1]).filter(Boolean))];
    return labs.map(l => `starts-with(.,"${l}")`).join(' or ');
  }, 0],
  // 외신 번역 기사 끝 "글 ○○○(이름), 직함", "번역 ○○○", "한국어판 편집 ○○○ 기자" 같은 필자·번역·편집 표기
  ['필자·번역·편집 표기', /^(글|글·사진|사진·글|번역|정리|편집|한국어판\s?편집|한국어판)\s+[가-힣A-Za-z]/, (t, hits) => {
    const re = /^(글·사진|사진·글|글|번역|정리|한국어판\s?편집|한국어판|편집)\s/;
    const labs = [...new Set((hits || [t]).map(h => (h.match(re) || [])[0]).filter(Boolean))];
    return labs.length > 1 ? '(' + labs.map(l => `starts-with(.,"${l}")`).join(' or ') + ')' : `starts-with(.,"${labs[0]}")`;
  }, 120],
  // 본문 끝 "※ 이 기사는 ○○에서 배포한 보도자료를 바탕으로 작성했습니다." (배포처가 기사마다 달라 공통 낱말로)
  ['보도자료 작성 안내', /보도\s?자료[를을]?\s?(바탕|토대|기초|참고|근거)(으)?로\s?(작성|재구성|정리|구성)/, t => `contains(.,"${t.match(/보도\s?자료[를을]?\s?(바탕|토대|기초|참고|근거)/)[0]}")`, 150],
  ['다른 기사 읽기 안내', /다른\s?(소식|기사)[도을를]?\s?(함께\s?)?(읽어|보세요|확인)|함께\s?읽(어|으면)\s?(보세요|좋은)/, t => `contains(.,"${t.match(/다른\s?(소식|기사)[도을를]?\s?(함께\s?)?(읽어|보세요|확인)|함께\s?읽(어|으면)\s?(보세요|좋은)/)[0]}")`, 250],
  ['관련 기사', /관련\s?기사|함께\s?보면|추천\s?기사|많이\s?본\s?기사/, t => `contains(.,"${t.match(/관련\s?기사|함께\s?보면|추천\s?기사|많이\s?본\s?기사/)[0]}")`, 80],
  ['기자 더보기', /다른\s?기사|기사\s?더\s?보기|기자의\s?기사/, t => `contains(.,"${t.match(/다른\s?기사|기사\s?더\s?보기|기자의\s?기사/)[0]}")`, 60],
  // 문장으로 끝나는 줄(…다. …요.)은 SNS를 언급한 본문이므로 빼지 않는다 (예: 아트타임즈 "이러한 활동은 유튜브라는 온라인 플랫폼을 통해 …")
  ['SNS 링크', /^(?![\s\S]*(다|요)[.!]?["”'’)]*\s*$)[\s\S]*(카카오톡|페이스북|인스타그램|유튜브|네이버\s?밴드|카카오\s?채널|텔레그램)/, t => `contains(.,"${t.match(/카카오톡|페이스북|인스타그램|유튜브|네이버\s?밴드|카카오\s?채널|텔레그램/)[0]}")`, 60],
  ['후원 문구', /후원\s?(하기|계좌|안내|문의|[:：])|정기\s?후원|구독\s?(하기|신청)|예금주/, t => `contains(.,"${t.match(/후원|구독/)[0]}")`, 100],
  ['추천 키워드', /^(추천\s?키워드|키워드|태그)\s?[:：]/, t => `starts-with(.,"${t.match(/^(추천\s?키워드|키워드|태그)/)[1]}")`, 0],
  ['광고 문구', /^(광고|AD|\[광고\])/, 'starts-with(.,"광고")', 40],
  // 본문 끝 "작성·취재 | ○○ 기자", "이메일 | …", "카카오톡 | …"처럼 이름표와 세로줄로 된 바이라인·연락처 줄 (예: 넥스트인사이트뉴스)
  ['이름표 바이라인', /^(작성\s?·\s?취재|취재\s?·\s?작성|작성\s?·\s?편집|취재|작성|글|기사|사진|편집|이메일|E-?mail|카카오톡|홈페이지|문의|연락처)\s?[|｜]/i, (t, hits) => {
    const labs = [...new Set((hits || [t]).map(h => h.match(/^(작성\s?·\s?취재|취재\s?·\s?작성|작성\s?·\s?편집|취재|작성|글|기사|사진|편집|이메일|E-?mail|카카오톡|홈페이지|문의|연락처)/i)[1]))];
    return labs.length > 1 ? '(' + labs.map(l => `starts-with(.,"${l}")`).join(' or ') + ')' : `starts-with(.,"${labs[0]}")`;
  }, 0],
  // 본문 끝 "-홍길동기자", "-○○일보"처럼 줄표로 시작하는 서명·출처 줄 (여러 줄이면 나온 끝말을 모두 조건에 넣는다)
  //   기사마다 매체가 달라(-○○일보, -△△신문) 끝말을 다 적으면 길어지므로, 같은 조건(줄표로 시작 + 짧음)에 걸리는 본문 줄이 없으면 짧은 조건만 쓴다
  ['끝 기자명·매체명 (줄표)', /^[-–—―]\s?[가-힣A-Za-z0-9·\s]{1,15}?(기자|특파원|통신원|일보|신문|뉴스|방송|타운|저널|미디어|투데이|타임즈|경제)$/, (t, hits, all) => {
    const dash = t.trim()[0], MAX = 21;
    const sig = /^[-–—―]\s?[가-힣A-Za-z0-9·\s]{1,15}?(기자|특파원|통신원|일보|신문|뉴스|방송|타운|저널|미디어|투데이|타임즈|경제)$/;
    // 줄표 + 띄어쓰기 없는 한 낱말(-KBS, -울산매일UTV)도 서명·출처로 본다. 이 밖의 짧은 줄표 줄(- 일정 안내 등)이 있으면 끝말 조건을 붙인다
    const other = (all || []).filter(x => x.startsWith(dash) && x.length < MAX && !sig.test(x) && !/^[-–—―]\S{1,15}$/.test(x));
    if (!other.length) return `starts-with(.,"${dash}") and string-length(.)<${MAX}`;
    const roles = [...new Set((hits || [t]).map(h => (h.match(/(기자|특파원|통신원|일보|신문|뉴스|방송|타운|저널|미디어|투데이|타임즈|경제)$/) || [])[1]).filter(Boolean))];
    return `starts-with(.,"${dash}") and string-length(.)<${MAX} and ${roles.length > 1 ? '(' + roles.map(r => `contains(.,"${r}")`).join(' or ') + ')' : `contains(.,"${roles[0]}")`}`;
  }, 0],
  ['끝 기자명', /^[\[(]?[가-힣A-Za-z\s]{0,12}[가-힣]{2,4}\s?(기자|특파원|객원기자|통신원)\.?\s?[\])]?[\s|·\/,]*$/, 'string-length(.)<25 and contains(.,"기자")', 25],
  // 기사 끝 맺음 표시 "(끝)", "<끝>", "-끝-", "/끝/" 만 있는 줄 (예: 레슬미디어)
  ['끝 표시', /^[\s(<\[［〈《/-]*끝[\s)>\]］〉》./-]*$/, 'contains(.,"끝") and string-length(.)<8', 8],
  ['기자 약력', /^(약력|프로필|필자\s?소개|글쓴이)\s?[:：]?/, t => `starts-with(.,"${t.match(/^(약력|프로필|필자\s?소개|글쓴이)/)[1]}")`, 0],
];
// 매체 이름 (og:site_name → 없으면 <title>의 "기사 제목 - 매체명" 끝부분)
function siteNameOf(samples) {
  for (const s of samples) { const m = s.doc.querySelector('meta[property="og:site_name"]'); const v = m && (m.getAttribute('content') || '').trim(); if (v && v.length <= 20 && !/"/.test(v)) return v; }
  const t = ((samples[0] && samples[0].doc.title) || '').split(/\s[-|:·–]\s|[|]/).map(x => x.trim()).filter(x => x.length >= 2 && x.length <= 12 && !/"/.test(x));
  return t.length > 1 ? t[t.length - 1] : (t[0] && t[0].length <= 8 ? t[0] : '');
}
// content 줄 전체(서버가 이 순서대로 이어 붙임): 앞 줄(첫 줄 살리기·중간 문단 앞) → 본문 → 뒤 줄(끝 문단 살리기)
function contentRowsOf(f) { return [...((f && f.pre) || []), f.sel.xpath, ...((f && f.extras) || [])]; }
function refineContent(sel, samples, more) {
  const notes = [];
  // 본문 상자 안에 관련기사·광고·기자 상자가 없는 사이트는 /p 대신 //p(하위 전체)로 잡는다
  //   → 한글 문서 붙여넣기처럼 본문이 한 단계 안쪽 상자(<div class="inner">, <section>)에 들어간 기사도 나온다 (예: 울산예술 g7rXiztt·pYnfMc6g — /p로는 0자)
  {
    const mm = sel.xpath.match(/^(\/\/[a-z0-9]+\[[^\]]+\])\/p$/);
    if (mm) {
      const pool = samples.concat(more || []);
      const pure = pool.every(s => { const box = xp(s.doc, mm[1]).nodes[0]; return !box || ![...box.querySelectorAll('*')].some(c => /^(ASIDE|IFRAME|FORM|NAV|FOOTER)$/.test(c.tagName) || /relat|recommend|banner|(^|[\s_-])ads?($|[\s_-])|advert|sns|share|copyright|reporter|byline|journalist|writer|comment|tag|more|list|popular|best|rank|caption/i.test((c.getAttribute('class') || '') + ' ' + (c.id || ''))); }); // caption: 워드프레스 사진 설명 상자(div.wp-caption 안의 p)가 //p로 들어오지 않게 (예: 신앙신보) // 본문 상자 안에 관련기사·광고·기자 상자 같은 이름의 요소, aside·nav·footer·form·iframe이 하나도 없을 때만 (감싸개 div·section, 사진은 괜찮음)
      if (pure && pool.length >= 3) { sel.xpath = mm[1] + '//p'; sel.nodes = samples.map(s => xp(s.doc, sel.xpath).nodes); notes.push('본문 상자 안에 관련기사·광고 같은 다른 상자가 없어 //p(하위 전체)로 잡았습니다 → 본문이 한 단계 안쪽 상자에 들어간 기사(한글 문서 붙여넣기 등)도 나옵니다.'); }
    }
  }
  // 끝에 조건이 붙은 경로(…//p[not(starts-with(.,"#"))])도 정리한다 — 조건은 그대로 두고 그 앞 상자·단락으로 나눈다 (예: 시사큐브 첫 줄 [시사큐브=○○ 기자])
  const m = sel.xpath.match(/^(.*)\/(p|text\(\))$/) || sel.xpath.match(/^(.*?)\/(p|text\(\))((?:\[(?:[^\[\]]|\[[^\[\]]*\])*\])+)$/);
  if (!m || /\|/.test(sel.xpath)) { notes.push(...containerNoise(sel, samples)); return { xpath: sel.xpath, notes }; }
  const cont = m[1], tail = m[2];
  // //div[@id="x"]//p 처럼 하위 전체(//)로 잡은 경우 cont가 "/"로 끝난다 → 줄바꿈 글자(text())는 상자 바로 아래 것만 잡아야 <p> 글자와 겹치지 않는다
  const contT = cont.replace(/\/$/, ''); const at = br => br === 'text()' ? `${contT}/text()` : `${cont}/${br}`;
  const allN = sel.nodes.flat();
  const texts = allN.map(n => (n.nodeType === 3 ? n.nodeValue : n.textContent).replace(/\s+/g, ' ').trim()).filter(Boolean);
  const rawOf = new Map(allN.map(n => [(n.nodeType === 3 ? n.nodeValue : n.textContent).replace(/\s+/g, ' ').trim(), (n.nodeType === 3 ? n.nodeValue : n.textContent)]));
  const conds = [], found = [];
  const covered = new Set();
  // 지침(관련 기사·자료 출처 제외): "※ 참고자료", "참고문헌", "References" 같은 제목 줄이 나오면 그 줄부터 끝까지 본문이 아니다
  //   "관련기사 링크", "관련 기사", "추천 기사", "함께 보면 좋은 기사" 제목 줄도 같다 → 그 아래 링크 주소 줄·링크 미리보기 상자까지 모두 뺀다 (예: 믜디일보 sharimanzu.today)
  const REF_HEAD = /^[※*■□▶▷●○◆◇\-\[\(<〈【\s]*(참고\s?자료|참고한\s?자료|참고\s?문헌|참고\s?링크|참고\s?사이트|References?|Sources?|관련\s?기사(?:\s?(?:링크|보기|목록|더\s?보기))?|관련\s?링크|참고\s?게재(?:\s?및\s?링크)?|추천\s?기사|함께\s?(?:보면\s?좋은|읽을|볼\s?만한)\s?기사)\s*[\]\)>〉】:：]?\s*$/i;
  const refPer = sel.nodes.concat((more || []).map(s => xp(s.doc, sel.xpath).nodes)).map(ns => ns.map(n => (n.nodeType === 3 ? n.nodeValue : n.textContent).replace(/\s+/g, ' ').trim()));
  const refHeads = [...new Set(refPer.flat().filter(t => t && t.length < 20 && REF_HEAD.test(t)))];
  const refHead = refHeads[0];
  if (refHead) {
    // 기사마다 제목 줄이 다르면(예: "참고 게재 및 링크" / "관련기사 링크") 나온 것을 모두 조건에 넣는다
    const toks = [...new Set(refHeads.map(h => h.match(REF_HEAD)[1]))];
    const sib = tail === 'p' ? 'p' : 'text()';
    const one = toks.map(tok => `contains(.,"${tok}")`), any = one.length > 1 ? '(' + one.join(' or ') + ')' : one[0];
    conds.push(`((${any} and string-length(.)<20) or preceding-sibling::${sib}[${any} and string-length(.)<20])`);
    found.push(`${toks.join('·')} 제목 줄과 그 아래 전부: "${refHeads.join('", "')}"`);
    refPer.forEach(ts => { const i = ts.findIndex(t => t && t.length < 20 && toks.some(tok => t.includes(tok))); if (i >= 0) ts.slice(i).forEach(t => t && covered.add(t)); });
  }
  // 지침(본문 끝 출처·기자 표기 제외): 본문 상자 안 구분선(<hr>) 아래가 출처·기자명·이메일 같은 짧은 꼬리면 그 아래 전부를 뺀다
  //   (예: K-Study Times <hr> 아래 "사고 내용은 … 메일(2026년 12월 21일)을 바탕으로 했다", 기자명·이메일)
  {
    const pool = samples.concat(more || []);
    const withHr = pool.filter(s => { const b = xp(s.doc, contT).nodes[0]; return b && [...b.children].some(c => c.tagName === 'HR'); });
    if (withHr.length && withHr.every(s => {
      const b = xp(s.doc, contT).nodes[0], kids = [...b.children], i = kids.findIndex(c => c.tagName === 'HR');
      const after = kids.slice(i + 1).map(c => c.textContent).join(' ').replace(/\s+/g, ' ').trim(), all = b.textContent.replace(/\s+/g, ' ').trim();
      return after.length < 600 && after.length < all.length * 0.25 && (!after || /출처|바탕|참고|자료|기준|발표|공고|알림|인용|기자|@|메일|저작권|ⓒ|©|제보|문의/.test(after));
    })) { conds.push('preceding-sibling::hr'); found.push('구분선(<hr>) 아래 출처·기자 표기'); }
  }
  // 본문 끝 표기는 기사마다 붙었다 안 붙었다 하므로, 샘플 3건 + 추가로 받은 기사까지 보고 찾는다
  const moreTexts = (more || []).flatMap(s => xp(s.doc, sel.xpath).vals).filter(Boolean);
  for (const [name, re, cond, maxLen] of NOISE) {
    const hits = texts.concat(moreTexts).filter(t => re.test(t) && (!maxLen || t.length <= maxLen));
    const hit = hits.find(t => !covered.has(t));
    if (hit) hits.forEach(t => covered.add(t));
    if (!hit) continue;
    let c = typeof cond === 'function' ? cond(hit, hits, texts.concat(moreTexts)) : cond;
    // 단락이 &nbsp; 같은 보이지 않는 글자로 시작하면 starts-with가 안 걸림 → 앞 (토큰 길이+2)글자 안에 있는지로 판정
    c = c.replace(/starts-with\(\.,"([^"]+)"\)/g, (m, tok) => {
      const lead = Math.max(0, ...hits.map(t => { const r = rawOf.get(t); return r === undefined ? 0 : r.indexOf(tok); }));
      return lead > 0 && lead <= 10 ? `contains(substring(.,1,${lead + tok.length}),"${tok}")` : m;
    });
    // 본문 단락이 통째로 빠지지 않도록 짧은 단락에만 적용 (지침: contains는 단락 전체를 제거하므로 주의)
    if (maxLen && !/string-length/.test(c)) c = `(${c} and string-length(.)<${maxLen + 1})`;
    else if (/ and /.test(c)) c = `(${c})`;
    if (!conds.includes(c)) { conds.push(c); found.push(`${name}: "${hit.slice(0, 30)}${hit.length > 30 ? '…' : ''}"`); }
  }
  // Cloudflare로 가린 기자 이메일이 든 짧은 줄("김성원 기자 [email protected]")은 이메일 요소가 들었는지로 뺀다 (기자 이름이 바뀌어도 맞음)
  //   예) 인슈시그널: p[not(.//*[@class="__cf_email__"])]
  if (tail === 'p') {
    const cfP = samples.flatMap(s => xp(s.doc, `${cont}/p[.//*[@class="__cf_email__"]]`).nodes);
    if (cfP.length && cfP.every(n => n.textContent.replace(/\s+/g, ' ').trim().length < 80)) {
      conds.push('.//*[@class="__cf_email__"]'); found.push('기자 이메일 줄(Cloudflare 가림)');
      cfP.forEach(n => covered.add(n.textContent.replace(/\s+/g, ' ').trim()));
    }
  }
  // 기사마다 글자까지 똑같이 붙는 문단(매체 소개·고정 안내문 등)은 기사 내용이 아니다
  //   예) 팩트공감뉴스 "팩트공감뉴스는 팩트에 공감하고, 공감할 팩트를 전합니다. …" (기사 3건 모두 같은 문단)
  //   안전장치: 제목이 서로 다른 기사끼리만 비교, 본문 앞 2단락·끝 3단락에 있는 것만, 빼고 나서도 기사마다 본문이 남고 반복 분량이 절반 이하일 때만
  const titles = samples.map(s => ((s.doc.querySelector('meta[property="og:title"]') || {}).content || s.doc.title || '').trim());
  if (samples.length > 1 && new Set(titles).size === samples.length) {
    const per = refPer.map(ts => ts.filter(Boolean));
    const cnt = new Map();
    per.forEach(ts => new Set(ts.filter((t, i) => t.length >= 15 && (i < 2 || i >= ts.length - 3))).forEach(t => cnt.set(t, (cnt.get(t) || 0) + 1)));
    const rep = [...cnt].filter(([t, k]) => k >= 2 && !covered.has(t)).map(([t]) => t);
    const ok = rep.length && per.every(ts => { const all = ts.join('').length || 1, r = ts.filter(t => rep.includes(t)).join('').length; return r / all <= 0.5 && ts.some(t => !rep.includes(t) && t.length >= 30); });
    for (const t of ok ? rep : []) {
      // "[매체 = 홍길동 기자]"만 있는 줄은 기자 이름이 바뀌어도 빠지게 매체명 + "기자]"로 (예: 프랜사이트)
      const bl = t.match(/^\[\s*([^\]=]{2,20}?)\s*=\s*[가-힣A-Za-z·\s]{2,15}(기자|특파원|객원기자)\s*\]$/);
      // 크롤러는 XPath를 "|"로 나눠 읽으므로, 글자 안의 "|"는 쓰지 않는다 → "|" 없는 첫 조각(10자 이상)으로 (예: 메가포네 "… www.youtube.com | …" → Unfinished literal)
      const tok = bl ? `[${bl[1]}` : ((t.replace(/["\u201c\u201d]/g, ' ').split(LIT_BAD).map(x => x.trim()).find(x => x.length >= 10) || '').slice(0, 20).trim()); if (!bl && tok.length < 10) continue;
      const c = bl ? `(contains(.,"${tok}") and contains(.,"${bl[2]}]") and string-length(.)<40)` : `(contains(.,"${tok}") and string-length(.)<${t.length + 10})`;
      if (!conds.includes(c)) { conds.push(c); covered.add(t); found.push(`기사마다 똑같은 문단: "${t.slice(0, 30)}${t.length > 30 ? '…' : ''}"`); }
    }
  }
  // 지침(본문 마지막 xxx미디어·xxx일보 제외): 매체명이 들어간 짧은 단락(매체 소개 문구·서명 줄)
  //   예) "더 좋은 미래를 위한 콘텐츠 플랫폼 – <굿퓨처데일리>", "[○○일보]", "○○뉴스 편집국"
  const siteNm = siteNameOf(samples);
  if (siteNm) {
    const hit = texts.find(t => t.length <= 60 && t.includes(siteNm) && !covered.has(t));
    if (hit) { const c = `(contains(.,"${siteNm}") and string-length(.)<61)`; if (!conds.includes(c)) { conds.push(c); found.push(`매체명 줄: "${hit.slice(0, 30)}${hit.length > 30 ? '…' : ''}"`); } }
  }
  if (tail === 'p') {
    const imgP = allN.filter(n => n.querySelector && n.querySelector('img'));
    // 사진 설명 상자(figcaption, class에 caption)가 문단 안에 있고, 설명을 뺀 나머지에 본문 문장이 붙어 있으면(예: 링크투데이 Froala 편집기
    //   "<p><span class="fr-img-caption">…설명…</span>[링크투데이=편집국] 회야댐 상류…</p>") 문단째 빼지 않고 nocontent로 사진 설명만 뺀다
    const CAP = 'figcaption,[class*="caption"]';
    const resid = n => { const c = n.cloneNode(true); c.querySelectorAll(CAP).forEach(x => x.remove()); return c.textContent.replace(/\s+/g, ' ').trim().length; };
    const pool = allN.concat((more || []).flatMap(s => xp(s.doc, sel.xpath).nodes)).filter(n => n.querySelector && n.querySelector('img') && n.querySelector(CAP));
    const mixed = pool.filter(n => resid(n) >= 40);
    if (mixed.length) {
      const ce = mixed[0].querySelector(CAP), tag = ce.tagName.toLowerCase();
      const tok = tag === 'figcaption' ? '' : ((ce.getAttribute('class') || '').split(/\s+/).find(c => /caption/i.test(c) && !/["\[\]]/.test(c)) || '');
      const nc = tag === 'figcaption' ? `${contT}//figcaption` : tok ? `${contT}//${tag}[contains(@class,"${tok}")]` : '';
      if (nc) { sel.nocontent = [...new Set([...(sel.nocontent || []), nc])]; notes.push(`사진 설명이 본문 문단 안에 같이 들어 있어(설명 뒤에 본문 문장이 이어짐) 문단째 빼지 않고 nocontent로 사진 설명만 뺍니다 → ${nc}`); }
    } else if (imgP.length && imgP.every(n => n.textContent.trim().length < 120 || (n.querySelector(CAP) && resid(n) < 40))) { conds.push('.//img'); found.push('사진·사진설명 단락'); }
    // 사진 단락 바로 다음의 가운데 정렬된 짧은 단락 = 사진 설명 (예: 중국망 한글판 <p style="text-align: center"><span style="color…">… [신화사 천청 기자 촬영]</span></p>)
    //   그런 단락이 모두 가운데 정렬·200자 이하일 때만 (사진 다음에 바로 본문이 오는 사이트는 왼쪽 정렬이라 해당 없음)
    if (conds.includes('.//img')) {
      const ctr = n => /text-align:\s*center/i.test(n.getAttribute('style') || '');
      const after = allN.filter(n => n.tagName && !n.querySelector('img') && n.previousElementSibling && n.previousElementSibling.querySelector('img') && n.textContent.trim());
      if (after.length && after.every(n => ctr(n) && n.textContent.trim().length <= 200)) { conds.push('(preceding-sibling::*[1][.//img] and contains(@style,"center"))'); found.push(`사진 바로 아래 가운데 정렬된 사진 설명: "${after[0].textContent.trim().slice(0, 30)}…"`); }
    }
  }
  // 원본에 &nbsp;(줄바꿈 없는 공백)이 들어 있으면 화면 글자는 같아도 XPath contains("a b")가 안 맞는다
  //   예) <p>incheon&nbsp;guerilla&nbsp;news</p> → "incheon guerilla news"로는 안 잡힘 → 공백 없는 가장 긴 낱말("guerilla")로 바꾼다
  for (let i = 0; i < conds.length; i++) {
    conds[i] = conds[i].replace(/(contains|starts-with)\(\.,"([^"]*\s[^"]*)"\)/g, (m, fn, lit) => {
      const hitJs = samples.some(s => xp(s.doc, `${cont}/${tail}`).vals.some(v => fn === 'contains' ? v.includes(lit) : v.startsWith(lit)));
      const hitX = samples.some(s => xp(s.doc, `count(${cont}/${tail}[${fn}(.,"${lit}")])`).vals[0] !== '0');
      if (!hitJs || hitX) return m;
      const tok = lit.split(/\s+/).filter(w => w.length >= 3).sort((a, b) => b.length - a.length)[0];
      return tok ? `contains(.,"${tok}")` : m;
    });
  }
  let xpath = sel.xpath;
  if (conds.length) xpath = sel.xpath + '[not(' + conds.join(' or ') + ')]';
  if (tail === 'p') {
    const tn = samples.map(s => xp(s.doc, contT + '/text()').vals.filter(v => v.length > 30).length);
    if (sel.withText || tn.some(n => n > 0)) {
      const tc = conds.filter(c => c !== './/img');
      xpath = xpath + ' | ' + contT + '/text()' + (tc.length ? '[not(' + tc.join(' or ') + ')]' : '');
      (sel.withLists || []).forEach(t => { xpath += ` | ${cont}/${t}` + (tc.length ? '[not(' + tc.join(' or ') + ')]' : ''); });
      const ls = (sel.withLists || []).filter(t => t !== 'div');
      if (ls.length) notes.push('본문 일부가 목록(' + ls.join('·') + ')으로 들어 있어 함께 잡았습니다.');
      if ((sel.withLists || []).includes('div')) {
        notes.push('기사에 따라 본문이 <p> 없이 하위 상자(<div>)에 통째로 들어 있어 함께 잡았습니다.');
        // 하위 상자 안에 들어 있는 사진 표(사진 + "▲ 설명")·figcaption은 /div로 함께 들어오므로 nocontent로 뺀다 (지침: 사진 설명문 제외)
        const nc = [`${cont}//table[.//img]`, `${cont}//figcaption`].filter(x => samples.concat(more || []).some(s => xp(s.doc, x).vals.some(Boolean))); // 사진 설명이 있는 사이트면, /div형 기사에서도 같은 사진 표가 들어올 수 있음
        if (nc.length) { sel.nocontent = [...new Set([...(sel.nocontent || []), ...nc])]; notes.push(`하위 상자 안의 사진 설명을 빼기 위해 nocontent를 넣으세요 → ${nc.join(' , ')}`); }
      }
      notes.push('기사에 따라 본문 일부가 <p> 없이 줄바꿈(<br>) 텍스트로 들어 있어 /text()를 함께 잡았습니다 (공유 버튼·스타일 코드 같은 상자 안 다른 요소는 들어가지 않음).');
    }
  }
  // 샘플 3건에는 없어도, 추가로 받은 기사 중 본문이 지금 XPath로는 거의 안 나오는 기사가 있으면(기사마다 <p>·<br> 글자·<div> 구조가 다름)
  //   그 기사에서 본문이 들어 있는 갈래(/p, /text(), /div)를 함께 잡는다
  //   예) 일간경찰신문: 대부분 <br> 글자인데 일부 기사는 <p>, 일부는 <div> 안에 본문이 통째로 들어 있음
  if ((more || []).length) {
    const len = vs => vs.join('').replace(/\s/g, '').length;
    const pool2 = samples.concat(more);
    const miss = pool2.filter(s => len(xp(s.doc, xpath).vals) < 50 && len(xp(s.doc, cont).vals) > 150);
    if (miss.length) {
      const has = br => xpath.split(' | ').some(x => x === at(br) || x.startsWith(`${at(br)}[`));
      const add = ['p', 'text()', 'div'].filter(br => !has(br) && miss.some(s => len(xp(s.doc, at(br)).nodes.filter(n => n.nodeType === 3 || !fbInChrome(n)).map(n => n.textContent)) > 100));
      if (add.length) {
        // 사진 바로 다음의 짧은 줄(사진 설명 "○○○ 경찰청장")은 본문이 아니다
        //   (구조가 섞인 사이트라 샘플에 안 보여도 다른 기사에 있을 수 있어 늘 넣는다. 사진 바로 다음 + 40자 미만일 때만 빠지므로 본문 문단은 남는다)
        const capOf = () => ['(preceding-sibling::*[1][.//img] and string-length(.)<40)'];
        const tc = conds.filter(c => c !== './/img');
        for (const br of add) {
          const cc = br === 'text()' ? tc : [...(br === 'p' ? conds : tc), ...capOf(br)];
          xpath += ` | ${at(br)}` + (cc.length ? '[not(' + cc.join(' or ') + ')]' : '');
        }
        notes.push(`기사에 따라(예: ${miss[0].url}) 본문 구조가 달라(${add.map(b => b === 'text()' ? '<br> 글자' : '<' + b + '>').join('·')}) 그 부분도 함께 잡았습니다.`);
        if (add.includes('div')) {
          const nc = [`${cont}//table[.//img]`, `${cont}//figcaption`].filter(x => miss.some(s => xp(s.doc, `${cont}/div${x.slice(cont.length)}`).vals.some(Boolean)));
          if (nc.length) { sel.nocontent = [...new Set([...(sel.nocontent || []), ...nc])]; notes.push(`하위 상자 안의 사진 설명을 빼기 위해 nocontent를 넣으세요 → ${nc.join(' , ')}`); }
        }
      }
    }
  }
  if (found.length) notes.push('지침에 따라 제외: ' + found.join(' / '));
  // 남는 잡음 재검사
  const after = samples.flatMap(s => xp(s.doc, xpath).vals).filter(Boolean);
  const left = NOISE.filter(([n, re, , ml]) => after.some(t => re.test(t) && (!ml || t.length <= ml))).map(x => x[0]);
  if (left.length) notes.push('아직 남은 것으로 보이는 항목: ' + left.join(', ') + ' → 단락 안에 본문과 섞여 있으면 XPath로 분리할 수 없습니다.');
  const first = texts[0] || '';
  // 지침(본문 마지막 xxx기자 제외): "…말했다. /홍길동 기자"처럼 마지막 문단 끝에 붙은 기자명은 문단째 빼지 않고 "/" 앞 본문만 살린다
  const extras = [], pre = [], mids = [];
  // 크롤러 서버는 content 줄을 입력한 순서대로 이어 붙인다 → 문단 일부만 살리는 줄(substring-*)은 그 문단 자리에 맞게 줄 순서를 정한다
  //   첫 줄 → 본문 줄보다 위(pre), 모든 기사에서 마지막 문단 → 맨 아래(extras), 중간 문단 → 본문을 그 문단 앞·뒤 두 줄로 나눠 사이에 넣는다(mids, 끝에서 처리)
  // 마지막 문단인지는 다 만든 본문 XPath로 판단한다 (그 뒤에 남는 본문 노드가 없으면 마지막 — 뒤에 빠지는 기자명 줄만 있어도 마지막)
  const lastAll = (pred, xx) => { let any = false; const ok = samples.concat(more || []).every(s => { const h = xp(s.doc, `${cont}/p[${pred}]`).nodes[0]; if (!h) return true; any = true; return !xp(s.doc, xx).nodes.some(n => n !== h && !h.contains(n) && (h.compareDocumentPosition(n) & 4) && (n.nodeType === 3 ? n.nodeValue : n.textContent).replace(/[\s\u00a0]/g, '')); }); return any && ok; };
  const salv = [];
  const salvage = (pred, ex) => salv.push({ pred, ex });
  // "/ 커리어뉴스 문화종합", "/ ○○일보 편집국"처럼 기자명 대신 매체명·부서가 붙는 경우도 같은 방식으로 (지침: 본문 마지막 xxx기자, xxx미디어, xxx일보 제외)
  const siteName = siteNameOf(samples);
  const TAIL_ROLE = /(기자|특파원|통신원|뉴스|신문|일보|방송|종합|데스크|편집국|편집부|취재팀|취재부)$/;
  const tailRe = /\/\s?([^\/]{2,20})\s*$/;
  const tailKey = t => { const m = t.match(tailRe); if (!m) return null; const x = m[1].trim(); if (siteName && x.includes(siteName)) return siteName; const r = x.match(TAIL_ROLE); return r && /[가-힣]/.test(x) ? r[1] : null; };
  const tailHits = samples.map(s => xp(s.doc, sel.xpath).vals.find(t => t.length > 25 && t.split('/').length === 2 && tailKey(t)) || null);
  const tailNeed = tailHits.some(t => t && siteName && tailKey(t) === siteName) ? 1 : Math.max(1, Math.ceil(samples.length * 2 / 3));
  if (tailHits.filter(Boolean).length >= tailNeed) {
    const role = tailKey(tailHits.find(Boolean));
    const pred = `string-length(substring-after(.,"/"))<22 and contains(substring-after(.,"/"),"${role}")`;
    xpath = xpath.replace(new RegExp('^' + (cont + '/' + tail).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${cont}/${tail}[not(${pred})]`);
    const ex = `substring-before(${cont}/${tail}[${pred}],"/")`;
    if (tail === 'p') salvage(pred, ex); else extras.push(ex);
    const tailTxt = tailHits.find(Boolean).match(tailRe)[1].trim();
    notes.push(`마지막 문단 끝에 "/ ${tailTxt}"가 붙어 있어 content를 한 줄 더 입력하세요 → ${ex} (그 문단에서 "/" 앞 본문만)`);
  }
  // 지침(자료·출처 표기, 사진 설명 제외): 본문 단락 끝에 붙은 출처·사진 제공 표기는 단락째 빼지 않고 그 앞 본문만 살린다
  //   예) "…밝혔다.<br>뉴스출처 :[경기도 수원시]", "…예상했습니다.(사진제공=연합뉴스)", "…말했다. [사진=○○시]"
  const TAIL_SRC = [
    [/(뉴스\s?출처|기사\s?출처|보도\s?출처)\s?[:：]\s?\[?[^\]]{1,40}\]?\s*$/, m => m[1], '출처 표기'],
    [/([(\[〈<]\s?(사진\s?제공|사진\s?출처|사진|자료\s?사진|자료\s?제공|그래픽|이미지\s?출처|영상\s?제공)\s?([=:：]|(?=[)\]〉>])))[^)\]〉>]{0,30}[)\]〉>]\s*$/, m => m[1], '사진 제공 표기'],
  ];
  if (tail === 'p') {
    for (const [re, labOf, what] of TAIL_SRC) {
      const hitNodes = samples.concat(more || []).flatMap(s => xp(s.doc, cont + '/p').nodes.filter(n => { const t = n.textContent.replace(/\s+/g, ' ').trim(); const m = t.match(re); return m && m.index > 30 && t.length > 40; }));
      const hit = hitNodes.length ? hitNodes[0].textContent.replace(/\s+/g, ' ').trim() : null;
      if (!hit) continue;
      // 사진 바로 아래 단락이 통째로 "설명 …(사진=○○)"이면 본문이 아니라 사진 설명 → 단락째 뺀다 (앞 본문 살리기 줄 없음)
      const prevEl = n => { let e = n.previousElementSibling; while (e && !e.querySelector('img') && !e.textContent.replace(/[\s\u00a0]/g, '')) e = e.previousElementSibling; return e; };
      const capLike = hitNodes.every(n => { const e = prevEl(n); return e && e.querySelector('img') && n.textContent.trim().length < 200; });
      const lab = labOf(hit.match(re));
      if (/"/.test(lab)) continue;
      const esc0 = (cont + '/p').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      xpath = xpath.startsWith(cont + '/p[not(') ? xpath.replace(new RegExp('^' + esc0 + '\\[not\\('), `${cont}/p[not(contains(.,"${lab}") or `) : xpath.replace(new RegExp('^' + esc0), `${cont}/p[not(contains(.,"${lab}"))]`);
      if (capLike) { notes.push(`사진 바로 아래 "${hit.slice(0, 30)}…" 같은 사진 설명 단락(끝에 ${what})은 단락째 뺐습니다.`); continue; }
      const ex = `substring-before(${cont}/p[contains(.,"${lab}")],"${lab}")`;
      salvage(`contains(.,"${lab}")`, ex);
      notes.push(`본문 단락 끝에 ${what}("${hit.match(re)[0].trim()}")가 붙은 기사가 있어 content를 한 줄 더 입력하세요 → ${ex} (그 단락에서 "${lab}" 앞 본문만)`);
    }
  }
  // 지침(본문 마지막 xxx미디어·출처 표기 제외): 마지막 단락 끝에 붙은 "[매체명]" 출처 꼬리는 단락째 빼지 않고 그 앞 본문만 살린다
  //   예) 복음기도신문 "…응답하지 않았다. [복음기도신문]", "…요청했다”고 말했다. [연합뉴스]" (기사마다 매체가 달라 나온 이름을 모두 넣는다)
  if (tail === 'p') {
    const BR = /\s(\[[가-힣A-Za-z0-9·&\s]{1,15}(뉴스|신문|일보|통신|방송|미디어|타임즈|저널|매거진|News|TV)\])\s*$/;
    const site = siteNameOf(samples), labs = [];
    samples.concat(more || []).forEach(s => xp(s.doc, cont + '/p').nodes.forEach(n => {
      const t = n.textContent.replace(/\s+/g, ' ').trim(); if (t.length <= 40) return;
      const m = t.match(BR); const l = m ? m[1] : (site && t.endsWith(' [' + site + ']') ? '[' + site + ']' : null);
      if (l && !labs.includes(l) && !/"/.test(l) && !conds.some(c => c.includes(l))) labs.push(l);
    }));
    if (labs.length) {
      const pred = labs.map(l => `contains(.,"${l}")`).join(' or ');
      const esc0 = (cont + '/p').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      xpath = xpath.startsWith(cont + '/p[not(') ? xpath.replace(new RegExp('^' + esc0 + '\\[not\\('), `${cont}/p[not(${pred} or `) : xpath.replace(new RegExp('^' + esc0), `${cont}/p[not(${pred})]`);
      labs.forEach(l => salvage(`contains(.,"${l}")`, `substring-before(${cont}/p[contains(.,"${l}")],"${l}")`));
      notes.push(`본문 마지막 단락 끝에 출처 표기(${labs.join(', ')})가 붙은 기사가 있어 content를 ${labs.length}줄 더 입력하세요 → ${labs.map(l => `substring-before(${cont}/p[contains(.,"${l}")],"${l}")`).join(' , ')} (그 단락에서 출처 앞 본문만). 다른 매체 이름이 붙는 기사는 그 줄만 남을 수 있으니 데이터에서 확인하세요.`);
    }
  }
  // 지침: "(매체) 홍길동 기자 = 본문…"처럼 첫 줄에 기자 표기가 붙어 있으면 그 줄만 빼고, 기자 표기 뒤 본문은 substring-after로 따로 살린다
  //   "루미팩트 홍길동 기자 | 본문…"처럼 "|"로 이어 쓴 경우도 같다. 첫 줄이 <p> 없이 상자 바로 아래 글자(text())인 기사도 있어 두 갈래 모두 본다
  // "[매체명 홍길동 기자] 본문…"(기자]), "[호남미디어연합] 본문…"(매체명 꺾쇠)도 같다 — 첫 줄에서 그 표기 뒤 본문만 (지침 예: xal-body 기자])
  // "(동남권24뉴스=이정희 기자) 본문…"처럼 괄호로 닫는 표기(기자))도 같다 (예: 동남권24뉴스 esznews.com)
  const tokOf = t => { const m = t.match(/(기자|특파원|통신원)\s?[=|｜\])]/); /* '객원기자]'도 '기자]'로 — 기사마다 객원·일반이 섞여도 같은 표기로 센다 (예: 시사큐브) */ if (m && m.index < 60) return m[0]; const b = t.match(/^\s*(\[[^\[\]"]{2,30}\])/); return b && !/사진|인터뷰|단독|속보|기고|칼럼|사설|포토|영상|종합|특집|기획|오피니언|논평|해설|주장|시론|기자수첩|편집자|알림|공지|안내|정정|반론|부고|인사/.test(b[1]) ? b[1] : null; };
  const branches = [tail, ...(tail === 'p' && xpath.includes(` | ${contT}/text()`) ? ['text()'] : [])];
  // 첫 긴 단락이 사진 설명이고 기자 표기는 둘째 단락에 있는 기사도 있다 → 앞쪽 긴 단락 2개까지 본다
  const leadOf = (s, br) => { for (const v of xp(s.doc, at(br)).vals.filter(v => v && v.length > 15).slice(0, 2)) { const k = tokOf(v); if (k) return k; } return ''; };
  const perS = samples.map(s => branches.map(br => leadOf(s, br)));
  const tok = perS.flat().find(Boolean);
  let extra = null;
  const tokN = tok ? perS.filter(arr => arr.includes(tok)).length : 0;
  const xHit = br => samples.some(s => xp(s.doc, `count(${at(br)}[contains(.,"${tok}")])`).vals[0] !== '0');
  const useBr = tok ? branches.filter(br => perS.some(arr => arr[branches.indexOf(br)] === tok) && xHit(br)) : [];
  if (tok && useBr.length && tokN >= Math.max(1, Math.ceil(samples.length * 2 / 3))) {
    for (const br of useBr) {
      if (br === tail) xpath = xpath.replace(new RegExp('^' + (cont + '/' + tail).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${cont}/${tail}[not(contains(.,"${tok}"))]`);
      else xpath = xpath.replace(` | ${at(br)}`, ` | ${at(br)}[not(contains(.,"${tok}"))]`);
      const ex = `substring-after(${at(br)}[contains(.,"${tok}")],"${tok}")`;
      pre.push(ex); extra = extra || ex;
    }
    notes.push(`첫 줄의 "○○ ${tok}" 표기를 빼기 위해 content를 여러 줄로 입력합니다 → 첫 문장이 맨 앞에 오도록 ${pre.join(' , ')} (그 줄에서 "${tok}" 뒤 본문만) 줄을 본문 줄보다 위에 넣습니다`);
  } else if (!tok && tail === 'p' && xpath.startsWith(cont + '/p')) {
    // 샘플 기사에는 없지만 일부 기사만 "(청주=국제뉴스) 김민성 기자 = 본문…"으로 시작하는 매체: 추가 기사나 홈페이지 기사 요약에서 그 표기가 보이면 미리 넣는다 (예: 국제뉴스 — 짧은 사진 기사는 그 한 단락이 본문 전부)
    const pm = (more || []).map(s => leadOf(s, tail)).filter(k => /=/.test(k));
    const t2 = pm[0] || BYLINE_HINT;
    if (t2) {
      xpath = xpath.replace(new RegExp('^' + (cont + '/p').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${cont}/p[not(contains(.,"${t2}"))]`).replace(new RegExp('^' + (cont + '/p').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\[not\\(contains\\(\\.,"' + t2.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"\\)\\)\\]\\[not\\('), `${cont}/p[not(contains(.,"${t2}") or `);
      const ex = `substring-after(${cont}/p[contains(.,"${t2}")],"${t2}")`; pre.push(ex); extra = extra || ex;
      notes.push(`샘플 기사에는 없지만 ${pm[0] ? '추가로 본 기사' : '홈페이지 기사 요약'}에 "(지역=매체) ○○ ${t2}" 표기가 있어, 그 표기가 붙은 단락은 "${t2}" 뒤 본문만 가져오게 줄을 하나 더 넣었습니다 → ${ex} (본문 줄보다 위)`);
    }
  } else if (/^\[[^\]]{2,30}\]|기자\s?=|기자\]|기자\)/.test(first)) notes.push('첫 단락의 [매체/기자] 표기는 본문 첫 문장과 같은 단락이라 그대로 둡니다 (지침상 첫 문장이 있는 단락은 제외 금지).');
  // 본문 상자 바로 아래 목록(<ul>·<ol>)도 기사 내용이면 함께 잡는다 (예: K-Study Times "지금 확인할 것" 번호 목록)
  //   메뉴·관련기사·태그·공유 같은 이름의 목록은 뺀다. 같은 제외 조건(구분선 아래 등)을 그대로 붙인다
  if (tail === 'p' && !/\/(ul|ol)(\[|$| )/.test(xpath)) {
    const LBAD = /nav|menu|relat|recommend|tag|share|sns|social|breadcrumb|list-?news|popular|rank|footer|copyright|reporter|byline/i;
    const tc2 = conds.filter(c => c !== './/img');
    for (const t of ['ul', 'ol']) {
      const ok = samples.concat(more || []).some(s => xp(s.doc, `${cont}/${t}`).nodes.some(n => !LBAD.test((n.getAttribute('class') || '') + ' ' + (n.id || '')) && n.textContent.replace(/\s+/g, ' ').trim().length > 30 && !n.querySelector('a[href*="/news/"], a[href*="article"]')));
      if (ok) { xpath += ` | ${cont}/${t}` + (tc2.length ? '[not(' + tc2.join(' or ') + ')]' : ''); notes.push(`본문 상자 바로 아래 목록(<${t}>)도 기사 내용이라 함께 잡았습니다.`); }
    }
  }
  // <div> 갈래가 있으면, 본문 상자 바로 아래의 추천·투표·링크 미리보기·공유 상자는 뺀다
  //   예) 믜디일보: <div class="vote-container">"0 0"</div>, <div class="oglink-container">(관련기사 미리보기)
  {
    const CHROME_DIV = /vote|like|share|sns|relat|oglink|recommend|banner|(^|[_-])ad($|[_-])|advert|copyright|reporter|byline|journalist|comment|subscribe/i;
    const divX = `${contT}/div`, isDiv = x => x === divX || x.startsWith(divX + '[');
    if (xpath.split(' | ').some(isDiv)) {
      const cls = [...new Set(samples.concat(more || []).flatMap(s => xp(s.doc, divX).nodes.flatMap(n => (n.getAttribute('class') || '').split(/\s+/).filter(c => c && CHROME_DIV.test(c) && !/"/.test(c)))))];
      if (cls.length) {
        const pr = '[not(' + cls.map(c => `contains(@class,"${c}")`).join(' or ') + ')]';
        xpath = xpath.split(' | ').map(x => isDiv(x) ? x + pr : x).join(' | ');
        notes.push(`본문 상자 안의 ${cls.join('·')} 상자(투표·링크 미리보기 등)는 뺐습니다.`);
      }
    }
  }
  // 중간 문단 살리기: 본문 줄을 그 문단 앞(following::p[조건])·뒤로 나누고 사이에 살리는 줄 — 서버가 줄 순서대로 붙여도 글 순서 유지
  for (const z of salv) { if (lastAll(z.pred, xpath)) extras.push(z.ex); else mids.push(z); }
  if (mids.length) {
    const m0 = mids[0], brs = xpath.split(' | ');
    pre.push(brs.map(b => `${b}[following::p[${m0.pred}]]`).join(' | '), m0.ex);
    xpath = brs.map(b => `${b}[not(following::p[${m0.pred}])]`).join(' | ');
    notes.push(`본문 중간 문단 끝의 표기를 빼고 그 문단 앞부분만 살리려고 content를 그 문단 앞 · 살린 부분 · 뒤 순서로 나눴습니다 (서버가 줄 순서대로 붙이므로 글 순서 유지)`);
    if (mids.length > 1) notes.push(`중간 문단 표기가 ${mids.length}가지라 첫 번째만 살리고 나머지(${mids.slice(1).map(z => z.pred).join(' / ')}) 문단은 뺐습니다 → 데이터에서 확인하세요`);
  }
  return { xpath, notes, extra: pre[0] || extras[0] || null, extras, pre };
}
// 본문 영역 전체를 잡을 때: 단락 단위로 뺄 수 없으니 섞인 항목만 알려 준다
function containerNoise(sel, samples) {
  const notes = [];
  const allText = sel.per.flat().join(' ');
  const left = NOISE.filter(([n, re]) => n !== '끝 기자명' && n !== '해시태그' && new RegExp(re.source.replace(/^\^/, ''), re.flags).test(allText)).map(x => x[0]);
  const caps = samples.some(s => sel.xpath && xp(s.doc, sel.xpath + '//figcaption').vals.length);
  sel.nocontent = [];
  if (caps) sel.nocontent.push(`${sel.xpath}//figcaption`);
  if (caps) notes.push(`사진 설명(figcaption)이 섞여 있습니다 → nocontent: ${sel.xpath}//figcaption`);
  if (left.length) notes.push('본문 영역 안에 섞인 것으로 보이는 항목: ' + left.join(', ') + ' → 데이터에서 확인 후 필요하면 nocontent로 제외하세요.');
  // 공유·인쇄·SNS 버튼 영역, 스타일/스크립트 코드처럼 본문이 아닌 상자
  const junk = new Map();
  for (const s of samples) for (const box of xp(s.doc, sel.xpath).nodes) {
    if (!box || !box.querySelectorAll) continue;
    box.querySelectorAll('div,ul,section,aside,span,p').forEach(el => {
      const cl = (el.getAttribute('class') || '').trim(); if (!cl || /"/.test(cl)) return;
      if (!/share|sns|social|print|copy|clip|btn|button|util|toolbar|font-?size/i.test(cl) && !el.querySelector('button')) return;
      if (el.textContent.replace(/\s/g, '').length > 120) return;
      const tok = cl.split(/\s+/).find(t => /share|sns|social|print|copy|clip|btn|button|util|toolbar|font-?size/i.test(t)) || cl.split(/\s+/)[0];
      const x = `//${el.tagName.toLowerCase()}[contains(@class,"${tok}")]`;
      if (![...junk.keys()].some(k => xp(s.doc, k).nodes.some(n => n.contains(el)))) junk.set(x, el.textContent.replace(/\s+/g, ' ').trim().slice(0, 25));
    });
  }
  [...junk.keys()].slice(0, 3).forEach(x => sel.nocontent.push(x));
  if (junk.size) notes.push('본문 영역 안에 공유·인쇄 버튼 같은 영역이 있습니다 → nocontent로 제외하세요: ' + [...junk].slice(0, 3).map(([x, t]) => `${x} ("${t}")`).join(' / '));
  if (samples.some(s => xp(s.doc, sel.xpath + '/style | ' + sel.xpath + '/script').nodes.length)) notes.push('본문 영역 안에 스타일·스크립트 코드가 들어 있습니다. 데이터에 코드 글자가 섞이면 /p로 좁히거나 nocontent로 제외하세요.');
  return notes;
}

/* ---------- 보조 탐색: 알려진 위치에서 못 찾았을 때 (모든 매체 공통) ---------- */
// 순서: 기사 화면 요소 → meta 태그 전체 → ld+json → 제목 꼬리표. 그래도 없으면 못 찾은 이유를 남긴다.
const FB_META = {
  title: /(^|[:_.-])(title|headline|subject)$/i,
  author: /author|writer|byline|reporter|creator|journalist|기자|작성자/i,
  inserted: /publish|regist|creat|issued|written|pubdate|(^|[^a-z])date|time/i,
  category: /section|category|genre|분류/i,
  email: /e-?mail/i,
};
const FB_SKIP = { inserted: /modif|updat|expir|edit|refresh/i, author: /url|link|image|twitter:site|date|time/i, title: /og:site|site_name/i };
const FB_LD = { title: [['headline'], ['name']], author: [['author', 'name'], ['author'], ['creator', 'name']], inserted: [['datePublished'], ['dateCreated'], ['uploadDate']], category: [['articleSection'], ['genre']], email: [['author', 'email'], ['email']] };
const fbNorm = t => String(t || '').replace(/[+＋]\s*\d*/g, ' ').replace(/\(\d+\)|\[\d+\]/g, ' ').replace(/\s+/g, ' ').trim();
const fbQ = s => s && !/["\n]/.test(s);

// 요소 → 단순한 XPath (id/class가 있는 가장 가까운 조상까지만 올라간다)
function fbAttr(el) {
  const id = el.getAttribute('id');
  if (id && fbQ(id) && !/\s/.test(id) && !/\d{3,}/.test(id)) return `[@id="${id}"]`;
  // 기사 번호가 붙은 id(bodytextID1173)는 앞 글자로 (예: 고려일보 <td id="bodytextID1173"> → starts-with(@id,"bodytextID"))
  if (id && fbQ(id) && /^[A-Za-z_-]{4,}\d{3,}$/.test(id) && !el.getAttribute('class')) { const pre = id.replace(/\d+$/, ''), r = xp(el.ownerDocument, `//${el.tagName.toLowerCase()}[starts-with(@id,"${pre}")]`).nodes; if (r.length === 1 && r[0] === el) return `[starts-with(@id,"${pre}")]`; }
  const cl = (el.getAttribute('class') || '').trim();
  const tk = stableToks(cl);
  if (cl && fbQ(cl) && tk.length) return /\s/.test(cl) ? `[contains(@class,"${tk.sort((a, b) => b.length - a.length)[0]}")]` : `[@class="${cl}"]`;
  return '';
}
// id·class가 하나도 없는 구형 표 사이트(예: 월간 사인문화 ASP <font style="font-size:10pt;line-height:160%;">)는 style 속성으로 위치를 잡는다
//   (fbPath로 못 잡을 때만 · 짧고 따옴표 없는 style만)
function fbAttrStyle(el) {
  const a = fbAttr(el); if (a) return a;
  const st = (el.getAttribute('style') || '').trim();
  if (!st && /^(TD|TABLE)$/.test(el.tagName) && /^\d{2,4}%?$/.test(el.getAttribute('width') || '')) { const w = el.getAttribute('width'), r = xp(el.ownerDocument, `//${el.tagName.toLowerCase()}[@width="${w}"]`).nodes; if (r.length === 1) return `[@width="${w}"]`; } // 구형 표: <td width="615">
  if (!st || /["']/.test(st)) return '';
  if (st.length <= 80) return `[@style="${st}"]`;
  // 긴 style은 페이지에서 이 요소에만 있는 선언 하나로 (예: <td style="font-size:10pt;…;text-align:justify;"> → contains(@style,"text-align:justify"))
  const tag = el.tagName.toLowerCase(), doc = el.ownerDocument;
  const decl = st.split(';').map(x => x.trim()).filter(x => x && x.length >= 8).sort((x, y) => y.length - x.length)
    .find(x => { const r = xp(doc, `//${tag}[contains(@style,"${x}")]`).nodes; return r.length === 1 && r[0] === el; });
  return decl ? `[contains(@style,"${decl}")]` : '';
}
function fbPathStyle(el) { return fbPath(el, fbAttrStyle); }
function fbPath(el, attrOf) {
  attrOf = attrOf || fbAttr;
  const steps = []; let cur = el;
  for (let i = 0; i < 5 && cur && cur.nodeType === 1 && !/^(BODY|HTML)$/.test(cur.tagName); i++) {
    const tag = cur.tagName.toLowerCase(), a = attrOf(cur);
    if (a) { steps.unshift(tag + a); return '//' + steps.join('/').replace(/\/\//g, '//'); }
    if (/^(TBODY|THEAD|TFOOT)$/.test(cur.tagName)) { steps.unshift(''); cur = cur.parentElement; continue; } // tbody 자리는 '//'
    const sib = cur.parentElement ? [...cur.parentElement.children].filter(c => c.tagName === cur.tagName) : [cur];
    steps.unshift(tag + (sib.length > 1 ? `[${sib.indexOf(cur) + 1}]` : ''));
    cur = cur.parentElement;
  }
  return null;
}
const fbOwnText = el => [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.nodeValue).join(' ').replace(/\s+/g, ' ').trim();
const FB_CHROME_SEL = 'nav,footer,select,option,[id*="gnb"],[class*="gnb"],[id*="menu"],[class*="menu"],[id*="footer"],[class*="footer"],[id*="weather"],[class*="weather"]'; // 날씨 위젯(예: 커리어뉴스 weather_ico의 "서울")도 사이트 공통 영역
const fbInChrome = el => {
  // 글자 노드(text())·속성(@href)이 들어와도 그 요소로 바꿔 본다 (예: 목화뉴스 기자명 후보 …/text() → 'el.closest is not a function'으로 분석이 멈췄음)
  if (el && el.nodeType !== 1) el = el.nodeType === 2 ? el.ownerElement : el.parentElement;
  if (!el || typeof el.closest !== 'function') return false;
  // body나 페이지 전체를 감싼 상자의 class에 menu가 들어간 사이트(예: 아임웹 body.fixed-menu-on)가 있어,
  // 그런 큰 감싸개는 메뉴/푸터로 보지 않는다 (문서 요소의 40% 이상을 감싸면 감싸개)
  const all = (el.ownerDocument.body || el.ownerDocument.documentElement).getElementsByTagName('*').length || 1;
  for (let c = el.closest(FB_CHROME_SEL); c; c = c.parentElement && c.parentElement.closest(FB_CHROME_SEL)) {
    if (/^(BODY|HTML)$/.test(c.tagName) || c.getElementsByTagName('*').length / all >= 0.4) continue;
    return true;
  }
  const h = el.closest('header'); // 사이트 머리말만 제외 (기사 안 header는 제목·기자·날짜 영역)
  return !!(h && !h.closest('article,main,[id^="bo_v"],[id*="article"],[class*="article"],[id*="view"],[class*="view"],[class*="news"]'));
};
// 본문이 시작되기 전(제목·기사정보 영역)에 있는 요소인지
function fbBeforeBody(doc, el) {
  const p = [...doc.querySelectorAll('p,div')].find(x => fbOwnText(x).length > 120);
  return !p || !!(el.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function fbMetaCands(field, doc) {
  const out = [];
  doc.querySelectorAll('meta[content]').forEach(m => {
    for (const at of ['property', 'name', 'itemprop']) {
      const v = m.getAttribute(at); if (!v || !fbQ(v)) continue;
      if (!FB_META[field].test(v) || (FB_SKIP[field] && FB_SKIP[field].test(v))) continue;
      if (field === 'inserted' && !parseDate(m.getAttribute('content'))) continue;
      out.push(`//meta[@${at}="${v}"]/@content`);
    }
  });
  return out;
}

// ld+json 값 → 작은따옴표 없이 잘라내는 XPath
function fbLdCands(field, samples) {
  const out = [];
  const d0 = samples[0].doc;
  const scripts = [...d0.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent);
  for (const chain of FB_LD[field] || []) {
    const raw = scripts.find(t => t.includes('"' + chain[0] + '"')); if (!raw) continue;
    let rest = raw, expr = '//script[@type="application/ld+json"]', ok = true;
    if (scripts[0] !== raw) expr += `[contains(.,"${chain[0]}")]`;
    for (const k of chain) {
      const i = rest.indexOf(k); if (i < 0) { ok = false; break; } // XPath substring-after와 똑같이 첫 위치 기준
      rest = rest.slice(i + k.length); expr = `substring-after(${expr},"${k}")`;
    }
    if (!ok) continue;
    // rest = '"' + ': "값",...' 형태. 값 시작 위치(1부터)와 끝 구분자를 찾는다
    const m = rest.match(/^"\s*:\s*"/); if (!m) continue;
    const off = m[0].length + 1;
    const close = rest.indexOf('"', m[0].length); if (close < 0) continue;
    const val = rest.slice(m[0].length, close); if (!val) continue;
    if (field === 'inserted' || field === 'email') { out.push(`substring(${expr},${off},${val.length})`); continue; }
    const delim = rest[close + 1];
    if (delim === ',' || delim === '}' || delim === ']') {
      const e = `substring-before(substring(${expr},${off}),"${delim}")`;
      out.push(`substring(${e},1,string-length(${e})-1)`);
    }
  }
  return out;
}

// 이름(id·쓸 만한 class)이 없는 칸이 하나뿐인 제목(h1) 바로 뒤에 있으면 h1 기준으로 (예: 로봇교육신문 Next.js·Tailwind <h1>제목</h1><p><b>매체</b> | 2026.12.29 09:22</p>)
//   몇 번째 칸인지는 기사마다 다를 수 있어(부제가 끼는 기사) 자식 태그로 거른 경로도 같이 만든다 → //h1/following-sibling::p[b][1]
function fbNearH1(el) {
  const d = el.ownerDocument, h1 = [...d.querySelectorAll('h1')].filter(h => h.textContent.trim()); if (h1.length !== 1 || el.parentElement !== h1[0].parentElement) return [];
  const tag = el.tagName.toLowerCase(), after = []; for (let c = h1[0].nextElementSibling; c; c = c.nextElementSibling) if (c.tagName === el.tagName) after.push(c);
  const k = after.indexOf(el); if (k < 0) return [];
  const out = [], ch = el.children.length === 1 ? el.children[0].tagName.toLowerCase() : '';
  if (ch && /^(b|strong|span|em|a|time)$/.test(ch)) { const k2 = after.filter(c => c.children.length && c.children[0].tagName.toLowerCase() === ch).indexOf(el); if (k2 >= 0) out.push(`//h1/following-sibling::${tag}[${ch}][${k2 + 1}]`); }
  out.push(`//h1/following-sibling::${tag}[${k + 1}]`);
  return out;
}
// 직계 <p>가 3개 이상이고 그 글이 가장 많은 상자 (class·id 없는 표 레이아웃에서 한글 문서를 붙여 넣은 본문 <td style="padding:30px;"><p><span>… 예: 경기북부종합뉴스)
function fbParaBox(d) {
  let best = null, bestN = 0;
  for (const el of d.querySelectorAll('body td, body div, body article, body section')) {
    const ps = [...el.children].filter(c => c.tagName === 'P'); if (ps.length < 3) continue;
    const n = ps.reduce((a, c) => a + c.textContent.replace(/\s/g, '').length, 0);
    if (n > bestN && n >= 200 && !fbInChrome(el)) { best = el; bestN = n; }
  }
  return best;
}
function fbDomCands(field, samples) {
  const d = samples[0].doc, out = [];
  // 글자를 직접 감싼 요소만 (자식 하나가 같은 글자를 통째로 갖고 있으면 그 자식 쪽을 쓴다)
  const tx = el => el.textContent.replace(/\s+/g, ' ').trim();
  const leaves = [...d.querySelectorAll('body *')].filter(el => !/^(SCRIPT|STYLE|NOSCRIPT|A|OPTION)$/.test(el.tagName) && el.children.length <= 1 && !(el.children.length === 1 && tx(el.children[0]) === tx(el)));
  // 속성 없는 감싸개(nobr, span 등)는 글자가 같은 부모 중 id/class가 있는 쪽으로 올려서 더 단순한 XPath로
  const lift = el => { let c = el; while (!fbAttr(c) && c.parentElement && c.parentElement.children.length === 1 && tx(c.parentElement) === tx(c) && !/^(BODY|HTML)$/.test(c.parentElement.tagName)) c = c.parentElement; return c; };
  // 같은 경로가 앞쪽의 다른 요소를 먼저 가리키면(예: <td class="content">가 페이지 곳곳에 있음) 크롤러는 첫 값을 쓰므로 쓸 수 없다
  const near = e => fbNearH1(e).forEach(x => { const n = xp(d, x).nodes; if (n.length && n[0] === e) out.push(x); });
  const push = el => { const e = lift(el), p = fbPath(e) || fbPathStyle(e); if (!p) { if (field !== 'content') near(e); return; } if (field !== 'content') { const n = xp(d, p).nodes; if (n.length && n[0] !== e) { near(e); return; } } out.push(p); };
  if (field === 'inserted') {
    const DT = /(20\d\d)[-.\/년]\s?\d{1,2}[-.\/월]\s?\d{1,2}/;
    const hits = leaves.filter(el => { const t = el.textContent.replace(/\s+/g, ' ').trim(); return t.length <= 60 && DT.test(t) && parseDate(t) && !fbInChrome(el); });
    // 링크 주소가 없는 <a>에 적힌 날짜도 본다 (예: 이슈앤경남 <p class="p_info"><a>분류</a>|<a>입력 : 2026-12-26</a>)
    // 글자 칸 안에 매체명·구분선 같은 작은 태그가 여러 개 섞인 날짜 줄 (예: 로봇교육신문 <p><b>로봇교육신문</b><span>|</span>2026.12.28 09:16</p>)
    hits.push(...[...d.querySelectorAll('body p, body div, body span, body li, body dd')].filter(el => el.children.length >= 2 && el.children.length <= 4 && [...el.children].every(c => /^(B|STRONG|SPAN|EM|I|SMALL)$/.test(c.tagName) && !c.children.length) && [...el.childNodes].some(c => c.nodeType === 3 && DT.test(c.nodeValue)) && tx(el).length <= 60 && parseDate(tx(el)) && !fbInChrome(el)));
    hits.push(...[...d.querySelectorAll('a:not([href])')].filter(el => !el.children.length && tx(el).length <= 60 && DT.test(tx(el)) && parseDate(tx(el)) && !fbInChrome(el)));
    hits.sort((a, b) => (/(등록|입력|작성|게재|승인|발행|기사입력)/.test(b.textContent) - /(등록|입력|작성|게재|승인|발행|기사입력)/.test(a.textContent)));
    // id·class가 없는 칸(<td style=…>기사게재일: [2026-11-20]</td>)은 앞에 붙은 이름표 글자로 고른다 → //td[contains(text(),"기사게재일")]
    // 연도가 두 자리인 날짜(그누보드 기본 스킨 "26-12-08 15:25", 예: 기하성총회신문) → 앞에 "20"을 붙인다 concat("20", …)
    const DT2 = /^\d{2}-\d{2}-\d{2}\s\d{1,2}:\d{2}(:\d{2})?$/;
    if (!hits.length) leaves.filter(el => DT2.test(tx(el)) && !fbInChrome(el)).forEach(el => { const e = lift(el), p = fbPath(e); if (!p) return; const n = xp(d, p).nodes; if (n.length && n[0] !== e) return; out.push(`concat("20",${p})`); });
    // 이름표 뒤에 두 자리 연도 날짜 (그누보드 스킨 <strong class="text-date"><span>작성일</span> 26-12-23 12:11</strong>, 예: 상주일보) → concat("20", 그 글자)
    leaves.filter(el => !fbInChrome(el) && !DT2.test(tx(el)) && [...el.childNodes].some(c => c.nodeType === 3 && DT2.test(c.nodeValue.trim()))).forEach(el => { const p = fbPath(el); if (!p) return; const n = xp(d, p).nodes; if (n.length && n[0] !== el) return; out.push(`concat("20",normalize-space(${p}/text()[contains(.,":")]))`); });
    hits.forEach(el => { const kw = (fbOwnText(el).match(/^\s*\[?\s*((?:기사)?(?:게재|등록|입력|작성|승인|발행|송고)(?:일시|일자|날짜|일|시간)?)\s*(?:[:：]|\[\s*20\d\d)/) || [])[1]; if (kw && !fbPath(lift(el))) { const pp = el.parentElement && fbPath(el.parentElement); out.push(`${pp || '/'}/${el.tagName.toLowerCase()}[contains(text(),"${kw}")]`); } else push(el); }); // 부모 칸에 class·id가 있으면 그 안으로 좁힌다
  }
  if (field === 'title') {
    // 제목 상자: class/id에 title·subject·headline이 들어간 요소 (구형 솔루션의 <font class="read_title"> 등)
    leaves.filter(el => { const a = (el.getAttribute('class') || '') + ' ' + (el.id || ''); const t = tx(el); return /title|subject|headline|heading|tit\b/i.test(a) && t.length >= 5 && t.length <= 200 && !fbInChrome(el) && !el.closest('a'); })
      .forEach(push);
    // id·class가 없는 구형 사이트: <title>과 글자가 같은 요소를 style 속성으로 (예: 월간 사인문화 <span style="font-size:14pt;…"><b>제목</b></span>)
    const ttl = (d.title || '').replace(/\s+/g, ' ').trim();
    if (ttl.length >= 5) leaves.filter(el => tx(el) === ttl && !fbInChrome(el) && !el.closest('a') && !fbPath(lift(el))).forEach(el => {
      for (let c = el; c && c.tagName !== 'BODY' && tx(c) === ttl; c = c.parentElement) { const p = fbPathStyle(c); if (p) { const n = xp(d, p).nodes; if (n.length && n[0] === c) { out.push(p); break; } } }
    });
    // 제목 칸 이름도 <title>도 쓸 수 없는 구형 표 레이아웃: 본문(p 묶음 상자) 바로 위쪽 글자 칸 중 기자·날짜 줄이 아닌 것 (예: 경기북부종합뉴스 <td class="subbigtext"><font class="17pt_b">제목</font>)
    { const box = fbParaBox(d);
      if (box) leaves.filter(el => { const t = tx(el); return t.length >= 8 && t.length <= 200 && (el.compareDocumentPosition(box) & 4) && !box.contains(el) && !fbInChrome(el) && !el.closest('a') && !/기자|특파원|@|^(home|홈)\s*>/i.test(t) && !(/^[\s\d.:\-/년월일시분초입력수정등록]+$/.test(t)); })
        .reverse().slice(0, 4).map(el => { const e = lift(el), p = fbPath(e) || fbPathStyle(e); if (!p) return null; const n = xp(d, p).nodes; return n.length && n[0] === e ? p : null; })
        // 다른 기사에서도 같은 경로가 기자·날짜 줄이 아닌 제목 모양 글자를 가리키는 것만, 위치 번호([4]) 없는 경로 먼저
        .filter(p => p && samples.every(sm => { const v = String(xp(sm.doc, p).vals[0] || '').replace(/\s+/g, ' ').trim(); return v.length >= 8 && v.length <= 200 && !/기자|특파원|@/.test(v); }))
        .sort((x, y) => /\[\d+\]/.test(x) - /\[\d+\]/.test(y)).forEach(p => out.push(p)); }
    // class 없는 제목 태그 (예: <div class="view-head"><h2>제목</h2>)
    leaves.filter(el => /^H[1-4]$/.test(el.tagName) && tx(el).length >= 5 && tx(el).length <= 200 && !fbInChrome(el) && !el.closest('a')).forEach(push);
  }
  if (field === 'content') {
    // 본문 상자: 글자를 직접 가장 많이 갖고 있는 요소 (태그 없이 <br>로 줄을 나눈 구형 사이트의 <font id="content"> 등)
    const own = el => [...el.childNodes].reduce((n, c) => n + (c.nodeType === 3 ? c.nodeValue.replace(/\s/g, '').length : (/^(B|STRONG|SPAN|FONT|I|EM|U|A|BR)$/.test(c.nodeName) ? 0 : 0)), 0);
    [...d.querySelectorAll('body *')].filter(el => !/^(SCRIPT|STYLE|NOSCRIPT|A|TEXTAREA)$/.test(el.tagName) && own(el) > 150 && !fbInChrome(el))
      .sort((a, b) => own(b) - own(a)).slice(0, 5).forEach(el => { const p = fbPath(el) || fbPathStyle(el.parentElement && !fbPath(el) ? el.parentElement : el) || fbPathStyle(el); if (p && xp(d, p).nodes.length <= 3) out.push(p); }); // 같은 경로가 여러 곳(사이드바 목록 등)을 가리키면 본문 상자가 아님
    { const box = fbParaBox(d); if (box) { const p = fbPath(box) || fbPathStyle(box); if (p && xp(d, p).nodes.length === 1) out.push(p); } }
    // 본문이 <span>·<br>·<p>·<div>가 섞여 직접 글자가 적은 상자: class·id가 본문 상자 이름인 요소 (예: 채널Q뉴스 div.article-prose)
    [...d.querySelectorAll('[class],[id]')].filter(el => /(^|[\s_-])(article[-_]?(body|content|text|prose|view|txt)|news[-_]?(body|content|text|view|txt)|entry-content|post-content|view[-_]?(content|body|cont|txt)|prose)($|[\s_-])/i.test((el.getAttribute('class') || '') + ' ' + (el.id || '')) && el.textContent.replace(/\s/g, '').length > 200 && !fbInChrome(el))
      .forEach(el => { const tok = ((el.id && !/\d{4,}/.test(el.id)) ? null : ((el.getAttribute('class') || '').split(/\s+/).find(c => /prose|content|body|text|view|txt/i.test(c) && !/[\[\]:()&%=!@#]/.test(c))));
        const p = el.id && !/\d{4,}/.test(el.id) ? `//${el.tagName.toLowerCase()}[@id="${el.id}"]` : tok ? `//${el.tagName.toLowerCase()}[contains(@class,"${tok}")]` : null;
        if (p && xp(d, p).nodes.length === 1) out.push(p); });
  }
  if (field === 'author') {
    // class·id가 기자 칸 이름인 요소 (예: 아미나 스킨 div.pull-right.journalist "거제뉴스와이드 (이메일)")
    leaves.filter(el => /journalist|reporter|byline|writer/i.test((el.getAttribute('class') || '') + ' ' + (el.id || '')) && el.textContent.trim().length >= 2 && el.textContent.trim().length <= 60 && !fbInChrome(el)).forEach(push);
    // class에 author가 들어간 이름 칸 (예: K-Study Times <a class="article-meta_authorLink__xqok1">이찬주</a>) — "기자" 같은 직함만 있는 칸은 뺀다
    [...d.querySelectorAll('body *')].filter(el => el.children.length === 0 && /author/i.test((el.getAttribute('class') || '') + ' ' + (el.id || '')) && /^[가-힣]{2,5}(\s?(기자|특파원|에디터|객원기자))?$/.test(el.textContent.replace(/\s+/g, ' ').trim()) && !/^(기자|특파원|에디터|편집국|작성자|관리자)$/.test(el.textContent.trim()) && !fbInChrome(el)).forEach(push); // <a>도 포함
    leaves.filter(el => { const t = el.textContent.replace(/\s+/g, ' ').trim(); return t.length <= 30 && /(^|[\s\[(=|/·])[가-힣]{2,4}\s?(기자|특파원|객원기자|논설위원|에디터|통신원)(?![가-힣])/.test(t) && !/다른\s?기사|더\s?보기|구독|제보/.test(t) && !fbInChrome(el); })
      .forEach(el => { const n0 = out.length; push(el); if (out.length > n0) return;
        // class·id 없는 칸(<div class="profile_box"><div class="profile"></div><strong>김경수 기자</strong></div>)은 부모 칸 + 태그로 (예: 웹투웹 솔루션 경남25시)
        const pa = el.parentElement, pp = pa && fbPath(pa), tg = el.tagName.toLowerCase();
        if (pp && [...pa.children].filter(c => c.tagName === el.tagName).length === 1) { const x = `${pp}/${tg}`, n = xp(d, x).nodes; if (n.length && n[0] === el) out.push(x); } });
  }
  if (field === 'author') {
    // 태그 없이 글자로만 적힌 기자명 (요소로 감싼 기자명 후보 다음 순서) (예: 본문 <font id="content"> 바로 뒤 "파인뉴스 기자")
    [...d.querySelectorAll('body *')].forEach(el => {
      if (/^(SCRIPT|STYLE|NOSCRIPT|A)$/.test(el.tagName) || fbInChrome(el)) return;
      for (const n of el.childNodes) {
        if (n.nodeType !== 3) continue; const t = n.nodeValue.replace(/\s+/g, ' ').trim();
        if (!t || t.length > 30 || !/[가-힣]{2,8}\s?(기자|특파원|객원기자|통신원)(?![가-힣])/.test(t)) continue;
        let prev = n.previousSibling; while (prev && prev.nodeType === 3 && !prev.nodeValue.trim()) prev = prev.previousSibling;
        while (prev && prev.nodeName === 'BR') { prev = prev.previousSibling; while (prev && prev.nodeType === 3 && !prev.nodeValue.trim()) prev = prev.previousSibling; }
        const pp = prev && prev.nodeType === 1 && fbAttr(prev) ? fbPath(prev) : null;
        if (pp) out.push(`${pp}/following-sibling::text()[1]`);
        const ep = fbAttr(el) ? fbPath(el) : null;
        if (ep) out.push(`${ep}/text()[contains(.,"기자")]`);
      }
    });
  }
  if (field === 'email') {
    // class가 기자 칸 이름인 요소를 먼저 (예: 아미나 div.pull-right.journalist)
    leaves.filter(el => /journalist|reporter|byline|writer/i.test((el.getAttribute('class') || '') + ' ' + (el.id || '')) && /[\w.-]+@[\w-]+\.[\w.]+/.test(el.textContent) && el.textContent.trim().length <= 80 && !fbInChrome(el)).forEach(push);
    leaves.filter(el => { const t = el.textContent.trim(); return t.length <= 80 && /[\w.-]+@[\w-]+\.[\w.]+/.test(t) && !fbInChrome(el); })
      .forEach(el => { const L = lift(el), par = L.parentElement, pp = par && fbPath(par); if (pp) out.push(`${pp}/${L.tagName.toLowerCase()}[contains(.,"@")]`); push(el); });
    // 태그 없이 상자 바로 아래 글자로 적힌 이메일 (예: 본문 상자 끝 "[○○ E-mail: a@b.com Tel: …]")
    [...d.querySelectorAll('body *')].forEach(el => {
      if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName) || fbInChrome(el)) return;
      for (const n of el.childNodes) {
        if (n.nodeType !== 3) continue; const t = n.nodeValue.replace(/\s+/g, ' ').trim();
        if (t.length > 200 || !/[\w.-]+@[\w-]+\.[\w.]+/.test(t)) continue;
        const pp = fbPath(el); if (!pp) continue;
        const lab = (t.match(/E-?mail|이메일|메일/i) || [])[0];
        if (lab) out.push(`${pp}/text()[contains(.,"${lab}")]`);
        out.push(`${pp}/text()[contains(.,"@")]`);
      }
    });
  }
  if (field === 'category') {
    // ① 메뉴 이름과 똑같은 글자가 제목 근처(본문 시작 전)에 따로 표시된 요소
    const menu = new Set([...d.querySelectorAll('a')].map(a => fbNorm(a.textContent)).filter(t => t.length >= 2 && t.length <= 12));
    const mm = leaves.filter(el => { const t = fbNorm(el.textContent); return menu.has(t) && !el.closest('a,button,label,form') && !/^(BUTTON|INPUT|SELECT|LABEL|OPTION)$/.test(el.tagName) && !/로그인|로그아웃|회원가입|검색|메뉴|닫기|공유|인쇄|구독|스크랩|전체기사|홈$|^(뉴스|기사|news)$/i.test(t) && !fbInChrome(el) && fbBeforeBody(d, el); }); // 로그인 버튼 같은 조작 요소는 빼기 (예: 통영인뉴스 button.login_btn)
    mm.filter(el => !mm.some(o => o !== el && o.parentElement === el.parentElement && (el.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING)))
      .forEach(push);
    // ② 브레드크럼(현재 위치) 영역의 마지막 항목
    d.querySelectorAll('[class*="bread"],[id*="bread"],[class*="crumb"],[class*="location"],[id*="location"],[class*="locate"],[id*="locate"],[class*="navi"],[class*="path"],[id="container_title"]').forEach(box => {
      if (fbInChrome(box)) return; // 메뉴·푸터 안 상자는 브레드크럼이 아님 (예: 아임웹 #mobile_carousel_menu_0)
      const items = [...box.querySelectorAll('a,li,span,strong,em,b')].filter(x => { const t = x.textContent.trim(); return t && t.length <= 20 && x.children.length === 0; });
      if (new Set(items.map(x => x.textContent.trim())).size > 6) return; // 항목이 많으면 메뉴 목록
      const last = items[items.length - 1]; const bp = fbPath(box);
      if (last && bp) out.push(`${bp}//${last.tagName.toLowerCase()}[last()]`);
    });
    // ③ 제목 근처의 카테고리 링크 (예: <h1><a href="?category=…"><span class="category">기타</span></a>제목</h1>)
    //    ①은 링크 안 글자를 메뉴로 보고 건너뛰므로, 주소가 카테고리 목록을 가리키는 링크만 따로 본다
    const CAT_HREF = /[?&](category|cate|cat|sca|section|sc_section_code|sec)=|\/(category|categories|section)\//i;
    [...d.querySelectorAll('a[href]')].filter(a => CAT_HREF.test(a.getAttribute('href')) && fbBeforeBody(d, a) && !fbInChrome(a) && a.closest('h1,h2,h3,[class*="title"],[class*="subject"]'))
      .forEach(a => {
        const t = fbNorm(a.textContent); if (t.length < 2 || t.length > 20) return;
        const el = a.children.length === 1 && fbNorm(a.children[0].textContent) === t ? a.children[0] : a, tag = el.tagName.toLowerCase(), at = fbAttr(el);
        const h = a.closest('h1,h2,h3');
        if (h) out.push(`//${h.tagName.toLowerCase()}${fbAttr(h)}//${tag}${at}`);
        else push(el);
      });
  }
  if (field === 'category' && !out.length) { // 다른 방법으로 못 찾았을 때만
    // class에 category·section이 들어간 짧은 한글 분류 칸 (예: K-Study Times <span class="article-meta_category__yaPmh">비자</span>)
    [...d.querySelectorAll('body *')].filter(el => el.children.length === 0 && /categor|section|cate[-_]|[-_]cate\b/i.test((el.getAttribute('class') || '') + ' ' + (el.id || '')) && /^[가-힣·&\s]{2,15}$/.test(el.textContent.replace(/\s+/g, ' ').trim()) && !fbInChrome(el)).forEach(push);
  }
  return out;
}

// 제목 꼬리표: "기사제목 | 정치" → substring-after
function fbTitleTailCands(samples) {
  const out = [];
  for (const src of ['//meta[@property="og:title"]/@content', '//meta[@name="title"]/@content', '//title']) {
    for (const sep of [' | ', ' - ', ' :: ', ' > ', ' < ']) {
      const tails = samples.map(s => { const v = xp(s.doc, src).vals[0] || ''; const i = v.indexOf(sep); return i > 0 && v.indexOf(sep, i + 1) < 0 ? v.slice(i + sep.length).trim() : ''; });
      if (tails.every(Boolean) && tails.every(t => t.length <= 20) && !(samples.length > 2 && new Set(tails).size === 1)) out.push(`substring-after(${src},"${sep}")`);
    }
  }
  return out;
}

function fbExtraOk(field, sel) {
  if (!sel) return false;
  const v0 = sel.per.map(v => (v && v[0]) || '');
  if (field === 'inserted') return v0.filter(v => parseDate(v)).length >= Math.ceil(v0.length * 2 / 3);
  if (field === 'category') return v0.every(v => !v || (v.length <= 20 && !/\d{4}[-.]\d\d/.test(v)));
  if (field === 'author') return v0.every(v => !v || v.length <= 40);
  return true;
}

// 실제 기사에 돌려 처음 통과하는 후보를 고른다
function fbPick(field, cands, samples) {
  let same = null;
  for (const x of [...new Set(cands)]) {
    const s = pickField(field, [x], samples);
    if (!s || !fbExtraOk(field, s)) continue;
    // 카테고리가 기사 3건 모두 같은 값이면 사이드바 제목(예: "화제의 포토")일 수 있어 다른 후보를 먼저 본다
    if (field === 'category' && samples.length >= 3 && new Set(s.per.map(v => (v || [])[0] || '')).size === 1) { same = same || Object.assign(s, { sameAll: true }); continue; }
    // 게재시간이 서로 다른 기사 3건 이상에서 모두 같으면 옆 목록·사이트 갱신 시각이다 (예: IT포커스 옆 목록 //td[@class="smfont_main_01"]/font) → 쓰지 않음
    if (field === 'inserted' && samples.length >= 3 && new Set(samples.map(x => x.url)).size >= 3 && new Set(s.per.map(v => String((v || [])[0] || '').trim())).size === 1) continue;
    return s;
  }
  return same;
}

function fallbackField(field, samples, R) {
  const S = { dom: ['기사 화면 요소', () => fbDomCands(field, samples)], meta: ['meta 태그', () => fbMetaCands(field, samples[0].doc)], ld: ['ld+json', () => fbLdCands(field, samples)], tail: ['제목 꼬리표(| 카테고리)', () => fbTitleTailCands(samples)] };
  const order = { inserted: 'meta ld dom', category: 'dom meta ld tail', author: 'dom meta ld', title: 'meta ld dom', email: 'dom ld meta', content: 'dom' }[field] || 'dom meta ld';
  const steps = order.split(' ').map(k => S[k]);
  for (const [src, fn] of steps) {
    let cands = []; try { cands = fn(); } catch (e) { cands = []; }
    const sel = fbPick(field, cands, samples);
    if (sel) return { sel, src };
  }
  return null;
}

// 본문이 다른 언론사 기사로 가는 링크(사진·제목)뿐인 기사 → 그 링크의 도메인, 아니면 '' (링크 모음 게시판 판정)
function scrapHostOf(s) {
  const doc = s.doc, t = ((doc.querySelector('meta[property="og:title"]') || {}).content || (doc.querySelector('h1') || {}).textContent || '').replace(/\s+/g, ' ').trim(); if (t.length < 6) return '';
  let host = ''; try { host = new URL(s.url).host.replace(/^www\./, ''); } catch (e) { }
  const a = [...doc.querySelectorAll('a[href^="http"]')].find(a => { let h = ''; try { h = new URL(a.getAttribute('href')).host.replace(/^www\./, ''); } catch (e) { } const at = a.textContent.replace(/\s+/g, ' ').trim(); return h && h !== host && at.length >= 6 && (t.includes(at) || at.includes(t)); });
  try { return a ? new URL(a.getAttribute('href')).host.replace(/^www\./, '') : ''; } catch (e) { return ''; }
}
// 못 찾은 이유 (사람이 읽을 수 있게)
function whyMissing(field, samples, R) {
  const why = [], need = Math.max(1, Math.ceil(samples.length * 2 / 3)), n = samples.length;
  if (R.ajax && (field === 'content' || field === 'title')) why.push('원본 소스에 기사 내용이 거의 없습니다 → 자바스크립트로 그려지는 페이지라 AJAX 렌더링(Article) 체크가 필요합니다.');
  // 1) 알려진 위치
  let present = 0, partial = 0, badVal = '';
  for (const x of T[field] || []) {
    const per = samples.map(s => xp(s.doc, x));
    const has = per.filter(r => r.vals.some(Boolean)).length;
    if (!has) continue; present++;
    const ok = per.filter(r => r.vals.length && VALID[field](r.vals)).length;
    if (ok && ok < need) partial++;
    else if (!ok && !badVal) badVal = `${x} → "${(per.find(r => r.vals[0]) || { vals: [''] }).vals[0].slice(0, 40)}"`;
  }
  if (!present) why.push(`알려진 CMS 위치 ${(T[field] || []).length}곳이 이 사이트에 하나도 없습니다 (사이트 고유 구조).`);
  else {
    if (partial) why.push(`알려진 위치에 값이 있지만 기사 ${n}건 중 일부에만 있습니다.`);
    if (badVal) why.push(`알려진 위치에 요소는 있지만 값 형식이 맞지 않습니다: ${badVal}`);
  }
  // 2) meta
  const metas = [...samples[0].doc.querySelectorAll('meta[content]')].map(m => m.getAttribute('property') || m.getAttribute('name') || m.getAttribute('itemprop') || '').filter(v => v && FB_META[field] && FB_META[field].test(v));
  if (FB_META[field]) why.push(metas.length ? `관련 meta(${[...new Set(metas)].slice(0, 4).join(', ')})는 있지만 값이 기사마다 맞지 않습니다.` : '관련 meta 태그가 없습니다.');
  // 3) ld+json
  const lds = [...samples[0].doc.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent);
  if (FB_LD[field]) {
    const keys = FB_LD[field].map(c => c[0]);
    if (!lds.length) why.push('ld+json이 없습니다.');
    else if (!lds.some(t => keys.some(k => t.includes('"' + k + '"')))) why.push(`ld+json은 있지만 ${keys.join('/')} 값이 없습니다.`);
    else why.push(`ld+json에 ${keys.join('/')} 값은 있지만 기사마다 같은 방식으로(작은따옴표 없이) 잘라낼 수 없었습니다.`);
  }
  // 4) 원본 소스 힌트
  const raw = samples[0].raw || '', body = samples[0].doc.body ? samples[0].doc.body.textContent : '';
  if (field === 'inserted') {
    const inText = body.match(/(20\d\d)[-.\/]\d{1,2}[-.\/]\d{1,2}(\s+\d{1,2}:\d{2})?/);
    const inScript = raw.replace(/<script[^>]*type="application\/ld\+json"[\s\S]*?<\/script>/gi, '').match(/<script[\s\S]*?(20\d\d-\d\d-\d\d[ T]\d\d:\d\d)[\s\S]*?<\/script>/i);
    if (inText) why.push(`화면 글자 중 날짜로 보이는 값 "${inText[0]}"은 있지만 기사마다 같은 위치로 잡히지 않았습니다 → 기사 몇 건의 소스보기로 위치를 비교해 보세요.`);
    else if (inScript) why.push(`날짜가 스크립트 안(${inScript[1]})에만 있습니다 → XPath로 바로 뽑을 수 없어 AJAX 렌더링(Article)이 필요할 수 있습니다.`);
    else why.push('원본 소스 어디에도 날짜 형식 값이 없습니다 → 목록에만 날짜가 있으면 "날짜가 리스트에만 있음" 꼬리표 대상입니다.');
  }
  if (field === 'content') {
    // 본문 상자(워드프레스 entry-content 등)가 있는데 글이 비어 있고 한 줄 소개(og:description)만 있는 사진 갤러리 글 (예: 스타일조선)
    { const BOX = '//div[contains(@class,"entry-content") or contains(@class,"post-content") or contains(@class,"article-body") or @itemprop="articleBody"]';
      const empty = samples.filter(s => { const b = s.doc.evaluate(BOX, s.doc, null, 9, null).singleNodeValue; if (!b) return false; const c = b.cloneNode(true); c.querySelectorAll('script,style,noscript,[class*="sns"],[class*="share"]').forEach(x => x.remove());
        // 사진 밑에 "무단전재 금지"·"- 책임은 작성자에게 … -" 같은 안내 줄만 있는 기사도 글이 없는 것으로 본다 (예: koreaissuetimes.org)
        [...c.querySelectorAll('p,div,span')].forEach(x => { const t = x.textContent.replace(/\s+/g, ' ').trim(); if (!x.querySelector('p,div') && t.length < 90 && (/무단\s?전재|재배포|저작권자/.test(t) || /^-.+-$/.test(t))) x.remove(); });
        return c.textContent.replace(/\s/g, '').length < 30 && !!(b.querySelector('img') || s.doc.querySelector('meta[property="og:description"][content]')); });
      if (samples.length && empty.length * 3 >= samples.length * 2) {
        const msg = `기사 ${samples.length}건 중 ${empty.length}건의 본문 상자에 글이 없습니다 (사진·갤러리뿐, 한 줄 소개는 og:description에만) → 이미지 형식 기사입니다. 수집할 본문이 없어 "이미지 형식 기사" 장애 꼬리표 대상입니다.`;
        why.unshift(msg); if (R && R.warns && !R.warns.some(w => /이미지 형식 기사/.test(w))) R.warns.push(msg);
      } }
    // 본문이 다른 언론사 기사로 가는 링크(사진·제목)뿐인 링크 모음 게시판
    const ext = samples.map(scrapHostOf);
    const got = ext.filter(Boolean);
    if (got.length && got.length * 3 >= samples.length * 2) {
      const msg = `본문이 다른 언론사 기사로 가는 링크(사진·제목)뿐입니다 (${[...new Set(got)].slice(0, 3).join(', ')}) → 이 수집 경로(게시판)는 링크 모음이라 content로 쓸 본문이 없습니다. 같은 사이트의 다른 게시판에 자체 글이 있으면 그 게시판을 수집 경로에 넣으세요.`;
      why.unshift(msg);
      if (R && R.warns && !R.warns.some(w => /자체 기사가 없는 사이트/.test(w))) R.warns.push('자체 기사가 없는 사이트일 수 있습니다: ' + msg + ' 자체 글이 없으면 비활성 또는 24시간(작업안함)으로 두세요.');
    }
    const lds = [...samples[0].doc.querySelectorAll('script[type="application/ld+json"]')].map(x => x.textContent);
    if (lds.some(t => /"articleBody"\s*:\s*"[^"]{100}/.test(t))) why.push('ld+json의 articleBody에는 본문이 있지만, 본문 안의 따옴표 때문에 XPath로 안전하게 잘라낼 수 없습니다 → AJAX 렌더링(Article) 후 화면 구조로 잡으세요.');
    if (R.spa) why.push('자바스크립트 앱 사이트라 원본 소스와 F12 화면 구조가 다릅니다. F12에서 찾은 XPath는 AJAX 렌더링(Article)을 켜야 동작합니다.');
  }
  if (field === 'category') why.push('제목 근처에 메뉴명과 같은 글자, 브레드크럼, 제목 꼬리표(| 카테고리)도 없습니다. 기사 화면에 카테고리가 안 나오는 사이트면 비워 두세요.');
  if (field === 'author' && !/기자|특파원|에디터/.test(body)) why.push('기사 화면에 "기자" 같은 직책 표기가 없습니다. 기자명이 없는 사이트일 수 있습니다.');
  if (field === 'email') {
    const ems = [...samples[0].doc.querySelectorAll('body *')].filter(el => el.children.length <= 1 && /[\w.-]+@[\w-]+\.[\w.]+/.test(el.textContent));
    if (!ems.length && !/__cf_email__/.test(raw)) why.push('원본 소스에 이메일 주소가 없습니다.');
    else if (ems.length && ems.every(fbInChrome)) why.push(`이메일은 사이트 하단·메뉴(대표 메일 ${ems[0].textContent.match(/[\w.-]+@[\w-]+\.[\w.]+/)[0]})에만 있어 기자 이메일로 쓰지 않았습니다.`);
  }
  return why;
}

/* ---------- 태그 짝 오류 대비 (브라우저 ≠ 크롤러 lxml) ---------- */
// 브라우저(이 도구)는 <h1>…</h2> 같은 잘못된 닫는 태그를 알아서 고쳐 읽지만, 크롤러(lxml)는 무시해서 <h1>이 계속 열린 채
// 뒤의 부제·기자명·스크립트까지 h1 안으로 들어간다. 원본 소스에서 선택한 요소가 제대로 닫히는지 직접 확인한다.
const VOID_TAGS = /^(br|img|hr|input|meta|link|wbr|source|area|col|embed|param|track|base)$/;
function badClose(raw, node) {
  if (!raw || !node || node.nodeType !== 1) return null;
  const tag = node.tagName.toLowerCase();
  const n = [...node.ownerDocument.getElementsByTagName(tag)].indexOf(node); if (n < 0) return null;
  const open = new RegExp('<' + tag + '(?=[\\s>/])', 'gi'); let m, k = 0, at = -1;
  while ((m = open.exec(raw))) { if (k++ === n) { at = m.index; break; } }
  if (at < 0) return null;
  const gt = raw.indexOf('>', at); if (gt < 0) return null;
  const seg = raw.slice(gt + 1, gt + 4000).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  const re = /<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>/g, stack = [];
  while ((m = re.exec(seg))) {
    const t = m[2].toLowerCase();
    if (!m[1]) { if (!m[3] && !VOID_TAGS.test(t)) stack.push(t); continue; }
    if (stack.length && stack[stack.length - 1] === t) { stack.pop(); continue; }
    if (!stack.length) {                                  // 자기 짝이 와야 할 자리에 다른 닫는 태그
      if (t === tag) return null;
      for (let p = node.parentElement; p; p = p.parentElement) if (p.tagName.toLowerCase() === t) return null; // 바깥 상자가 닫히며 함께 닫힘(정상)
      return t;
    }
    const i = stack.lastIndexOf(t); if (i >= 0) stack.length = i; // 안쪽 태그가 덜 닫힌 경우는 넘어감
  }
  return null;
}
function lxmlGuard(out, samples) {
  const s = out.sel; if (!s || !s.nodes) return;
  const x = s.xpath;
  if (/\/@[\w:-]+$|text\(\)(\[\d+\])?$|^(substring|concat|normalize|string|translate)\(|\|/.test(x)) return;
  const bad = samples.map((sm, i) => badClose(sm.raw, (s.nodes[i] || [])[0]));
  const hit = bad.find(Boolean); if (!hit) return;
  const tag = s.nodes[bad.indexOf(hit)][0].tagName.toLowerCase();
  const why = `원본 소스에서 <${tag}>가 </${hit}>로 잘못 닫혀 있습니다. 브라우저는 고쳐 읽지만 크롤러(lxml)는 <${tag}>를 닫지 않은 채 읽어 뒤의 부제·기자명·스크립트까지 값에 섞입니다.`;
  const nx = x + '/text()[1]';
  const per = samples.map(sm => xp(sm.doc, nx).vals);
  const need = Math.max(1, Math.ceil(samples.length * 2 / 3));
  if (out.field !== 'content' && per.filter(v => v.length && v[0] && VALID[out.field](v)).length >= need) {
    out.sel = { ...s, xpath: nx, per };
    out.notes.push(why + ' → 첫 번째 텍스트만 가져오도록 /text()[1]을 붙였습니다.');
  } else out.notes.push(why + ' → 데이터에서 값이 길게 섞이지 않는지 꼭 확인하세요.');
}

/* ---------- User Agent 바꿔 보기 ---------- */
// 서버가 지금 User Agent를 401·403·406으로 거절하면, 뉴스와이어를 알 수 있는 다른 값으로 한 번씩 다시 접속해 본다 (브라우저 User Agent는 쓰지 않음)
//   예) 한국산업안전뉴스·교육희망(같은 솔루션): news_wire는 403, newswire는 통과
//   통과한 값은 이번 분석에만 쓰고, 크롤러 설정은 바꾸지 않는다 (지침: 승인 후 변경 + 관리자 메모)
const UA_ALTS = ['KoreaNewswire (+https://www.newswire.co.kr)', 'news w i r e', 'newswire', 'news wire', 'Newswire', 'korea_newswire', 'KoreaNewswire', 'news_wire'];
const UA_DENY = [401, 403, 406];
async function probeUA(url, LOGF) {
  const cur = window.__UA || 'KoreaNewswire (+https://www.newswire.co.kr)', tried = [cur];
  for (const ua of UA_ALTS) {
    if (tried.includes(ua)) continue; tried.push(ua);
    await new Promise(r => setTimeout(r, 700)); // 연달아 두드리지 않게
    const prev = window.__UA; window.__UA = ua;
    const r = await api(url);
    if (r && r.status === 200 && !/Just a moment\.\.\.|cf-chl|challenge-platform|Vercel Security Checkpoint/i.test((r.text || '').slice(0, 20000))) { if (LOGF) LOGF(`User Agent "${ua}"로 접속됨`); return { ua, from: cur, r, tried }; }
    window.__UA = prev;
    if (r && r.status === 429) break; // 너무 자주 접속했다는 뜻이면 멈춘다
  }
  return null;
}
/* ---------- 메인 분석 ---------- */
// 분석 중에 User Agent를 바꿔 접속했어도, 끝나면 원래 값으로 돌려 둔다 (다음 매체 분석에 섞이지 않게)
async function analyze(input, progress, hop) {
  const ua0 = window.__UA;
  try { const R = await analyzeMain(input, progress, hop); if (!hop) weeklyLog('분석', R.homeHost || input, weeklyFlags(R)); return R; }
  catch (e) { if (!hop) weeklyLog('분석', input, [{ type: /봇 차단/.test(e.message || '') ? 'bot' : 'fail', detail: String(e.message || e).split('\n')[0].slice(0, 120) }]); throw e; }
  finally { if (!hop) window.__UA = ua0; }
}
// ---- 주간 회의용 기록 (이 PC의 도우미 화면에만 저장, 어디로도 보내지 않음) ----
// 분석·점검 때 눈여겨볼 일(차단·접속 실패·갱신 멈춤·기사 형태 경고 등)만 남기고, [회의용 요약 복사]로 주간 기사 통계 페이지에 붙여 넣는다
const WEEKLY_K = 'woong_weekly_log';
const WEEKLY_T = { ua: 'User Agent 차단 (다른 값으로 통과 → 변경 승인 필요)', fail: '접속 실패·기사 링크 0건', bot: '도우미 접속 봇 차단(브라우저 확인 화면 · 크롤러 매핑 확인 필요)', stale: 'RSS·사이트맵 갱신 멈춤', shape: '기사 형태가 둘 이상 (추출정보 보완 필요)', repeat: '본문에 기사마다 반복되는 문구', fixed: '점검으로 고친 크롤러', xpath: 'XPath 입력값 오류', noown: '자체 기사가 없는 사이트', rate: '요청 제한(403·429)이 있는 사이트', ai: 'AI 작성 기사 안내가 있는 매체' };
function weeklyHost(u) { try { return new URL(/^https?:/.test(u) ? u : 'http://' + u).host.replace(/^www\./, ''); } catch (e) { return String(u || '').slice(0, 60); } }
function weeklyLog(kind, media, flags) {
  if (typeof localStorage === 'undefined' || !flags || !flags.length) return;
  try {
    const a = JSON.parse(localStorage.getItem(WEEKLY_K) || '[]'), cut = Date.now() - 120 * DAY;
    a.push({ ts: Date.now(), kind, host: weeklyHost(media), flags });
    localStorage.setItem(WEEKLY_K, JSON.stringify(a.filter(x => x.ts > cut).slice(-3000)));
  } catch (e) { }
}
function weeklyFlags(R) {
  const f = [], W = (R.warns || []).join('\n');
  if (R.uaSwitched) f.push({ type: 'ua', detail: `"${R.uaSwitched.from}" 거절 → "${R.uaSwitched.to}" 통과` });
  const st = (R.candidates || []).filter(c => c.stale); if (st.length) f.push({ type: 'stale', detail: st.map(c => c.startUrl).join(', ').slice(0, 160) });
  if (/WAF|챌린지|봇 확인/.test(W)) f.push({ type: 'bot', detail: '홈페이지 응답이 WAF·챌린지로 보임' });
  if (/요청을 짧은 시간에 여러 번/.test(W)) f.push({ type: 'rate', detail: '짧은 시간 여러 번 요청하면 403·429' });
  if (/자체 기사가 없는 사이트/.test(W)) f.push({ type: 'noown', detail: '' });
  if (/AI로 작성한 기사/.test(W)) f.push({ type: 'ai', detail: '' });
  const fw = R.fieldWarns || [];
  const sh = fw.filter(w => w.kind !== 'repeat'); if (sh.length) f.push({ type: 'shape', detail: sh.map(w => w.field).join('·') });
  const rp = fw.filter(w => w.kind === 'repeat'); if (rp.length) f.push({ type: 'repeat', detail: (rp[0].reps || []).join(' / ').slice(0, 120) });
  return f;
}
function weeklySummary(from, to) {
  let a = []; try { a = JSON.parse(localStorage.getItem(WEEKLY_K) || '[]'); } catch (e) { }
  a = a.filter(x => x.ts >= from && x.ts < to);
  const g = {};
  for (const x of a) for (const fl of x.flags || []) { const m = (g[fl.type] = g[fl.type] || new Map()); m.set(x.host, { host: x.host, detail: fl.detail || '', kind: x.kind, ts: x.ts }); }
  const groups = Object.keys(WEEKLY_T).filter(t => g[t]).map(t => ({ type: t, title: WEEKLY_T[t], media: [...g[t].values()] }));
  return { src: 'woong-helper-weekly', v: 1, from, to, runs: a.length, groups };
}
// 지난 회의(수요일 오전 9시 30분, 한국 시간) 이후
function lastMeeting(now) {
  const k = new Date(now + 9 * 3600000);
  let t = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), 0, 30); // 오늘 한국 시간 09:30
  for (let i = 0; i < 8; i++, t -= DAY) if (new Date(t + 9 * 3600000).getUTCDay() === 3 && t <= now) return t;
  return now - 7 * DAY;
}
async function analyzeMain(input, progress, hop) {
  LOG = progress || LOG;
  const R = { input, notes: [], warns: [], candidates: [] };
  if (!hop) { RATE_HIT = 0; RATE_OK = 0; }
  let url = input.trim(); if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  LOG('홈페이지 접속: ' + url);
  let home = await api(url);
  if (!hop && home && UA_DENY.includes(home.status)) {
    LOG(`접속 거절(${home.status}) → 뉴스와이어를 알 수 있는 다른 User Agent로 다시 시도`);
    const alt = await probeUA(url, LOG);
    if (alt) {
      home = alt.r; R.uaSwitched = { from: alt.from, to: alt.ua };
      R.warns.push(`User Agent "${alt.from}"로는 서버가 접속을 거절해(403 등) "${alt.ua}"로 바꿔 분석했습니다 → 크롤러 User Agent를 "${alt.ua}"로 바꾸려면 차단 대응 정책에 따라 승인 후 변경하고, 변경 사유와 날짜를 관리자 메모에 남기세요.`);
    }
  }
  const uaName = window.__UA || 'KoreaNewswire (+https://www.newswire.co.kr)';
  // 봇 차단(챌린지) 화면: 사람이 브라우저로 통과해야 하는 확인 페이지
  //   확인 화면은 접속한 곳(IP)·방식에 따라 다르게 뜬다 → 이 PC의 도우미는 막혀도 크롤러 서버는 들어갈 수 있다 (예: 토픽트리 — 도우미 403, 크롤러는 매핑 정상)
  const CHAL = [[/Vercel Security Checkpoint|x-vercel-mitigated|vercel-challenge/i, 'Vercel 봇 차단(Security Checkpoint)'], [/Just a moment\.\.\.|cf-chl|challenge-platform|Attention Required! \| Cloudflare|cf_chl_opt/i, 'Cloudflare 봇 확인(챌린지)'], [/captcha|recaptcha|hcaptcha|turnstile/i, '캡차(CAPTCHA) 확인'], [/확인\s?중|봇이 아닙니다|자동입력 방지|WAF|Request Rejected|Access Denied|Sucuri WebSite Firewall/i, '방화벽(WAF) 차단']];
  //   Vercel·Cloudflare 문구는 작은 페이지면 상태코드와 상관없이, 캡차·WAF 문구는 오류 응답(4xx·5xx)일 때만 (일반 페이지의 "확인 중"·로그인 캡차와 구별)
  const chal = CHAL.find(([re], i) => re.test((home.text || '').slice(0, 20000)) && (home.status >= 400 || (i < 2 && (home.status === 202 || (home.text || '').length < 30000))));
  if (chal) throw new Error(`도우미 접속이 봇 차단 화면에 막혔습니다 — ${chal[1]} (응답 ${home.status || '-'})\n\n이 PC에서 접속하면 사이트가 브라우저 확인(챌린지) 화면을 먼저 보여 줘서 도우미가 기사를 볼 수 없습니다. 확인 화면은 접속한 곳(IP)마다 다르게 떠서, 크롤러 서버는 들어갈 수도 있습니다.\n· 이미 크롤러가 있으면 '뉴스 > 데이터'에서 기사가 매핑되는지 먼저 보세요. 잘 들어오면 설정을 그대로 두면 됩니다 ('차단' 꼬리표 체크하지 않음).\n· 새로 등록하는 크롤러면 설정을 넣고 매핑을 확인하세요.\n· 크롤러도 기사가 안 들어오면 우회하지 말고 차단 대응 정책대로 보고하고, 크롤링 장애 꼬리표 '차단'을 체크한 뒤 관리자 메모에 남기세요.`);
  if (!home.ok || home.status >= 400) {
    const st = home.status;
    let why = '';
    if ([401, 403, 406, 429, 503].includes(st)) why = `\n\n서버가 접속을 거절했습니다 (User Agent: ${uaName}).` +
      (st === 429 ? '\n· 429: 짧은 시간에 너무 자주 접속했다는 뜻입니다. 잠시 후 다시 시도하고, 크롤러는 주기를 늘려 보세요.' :
       '\n· 브라우저로는 열리면 User Agent 차단일 가능성이 큽니다 → 오른쪽 위 User Agent를 바꿔 다시 분석해 보세요.' +
       '\n· 뉴스와이어를 알 수 있는 값이 모두 막히면 서버가 봇을 통째로 막는 것이라, 임의로 우회하지 말고 담당자에게 보고하세요 (차단 대응 정책).') +
      '\n· 통과한 User Agent를 실제 크롤러에 쓰려면 승인 후 변경하고 사유·날짜를 관리자 메모에 남기세요.';
    else if (st >= 500) why = `\n\n사이트 서버 오류(${st})입니다. 사이트 자체 장애일 수 있으니 브라우저로도 열어 보고, 장애라면 크롤링 주기를 24시간으로 바꾸고 메모에 남긴 뒤 다시 확인하세요 (장애 대응 순서).`;
    else if (/x509|certificate|tls|ssl|handshake/i.test(home.err || '')) why = '\n\n보안 인증서(SSL) 문제로 접속하지 못했습니다. 브라우저로는 열린다면 사이트가 중간 인증서를 빠뜨린 경우가 많습니다 → 크롤러도 같은 이유로 실패할 수 있으니 http 주소로 열리는지 확인하고, 안 되면 사이트 담당자나 개발팀에 문의하세요.';
    else if (/timeout|timed out|deadline|시간 초과/i.test(home.err || '')) why = '\n\n응답 시간이 초과됐습니다. 사이트가 느리거나 접속을 막고 있을 수 있습니다. 잠시 후 다시 시도하고, 브라우저로도 느리면 사이트 장애로 보고 주기를 늘려 주세요.';
    else if (!st) why = '\n\n응답이 없습니다. 주소(www 유무, http/https)와 사이트 장애 여부를 확인하세요.';
    throw new Error(`홈페이지 접속 실패 (${st || ''} ${home.err || ''})${why}`);
  }
  if (window.__UA) R.notes.push(`이번 분석은 User Agent "${uaName}"로 접속했습니다. 크롤러에 반영하려면 차단 대응 정책에 따라 승인 후 변경하고 관리자 메모에 남기세요.`);
  if (home.insecure) R.warns.push('SSL 인증서 오류가 있어 검증을 건너뛰고 접속했습니다.');
  const fin = new URL(home.final || url); const origin = fin.origin; const homeHost = fin.host;
  R.origin = origin; R.homeHost = homeHost;
  // 챌린지 의심 경고: 202 응답, 챌린지 화면 고유 표시, 또는 작은 페이지(3만 자 미만)의 캡차 문구일 때만
  //   일반 기사 사이트 설정값의 "RECAPTCHA_SITE_KEY"(댓글·로그인용) 같은 글자로는 경고하지 않는다 (예: 컨슈머뉴스)
  if (home.status === 202 || /cf-chl|challenge-platform|cf_chl_opt|Just a moment\.\.\.|Checking your browser/i.test(home.text.slice(0, 20000)) || ((home.text || '').length < 30000 && /challenge|captcha/i.test(home.text.slice(0, 3000)))) R.warns.push('홈페이지 응답이 WAF/챌린지로 보입니다. 차단 대응 정책을 확인하세요.');
  let homeDoc = parseHTML(home.text);
  // <meta http-equiv="refresh" content="0;URL=/main/index.html">로 넘기는 첫 화면(링크가 거의 없음) → 넘어간 페이지를 홈으로 본다
  //   예) 민정뉴스(랭크업) http://www.민정뉴스.com/ → /main/index.html
  // 첫 화면 넘기기: meta refresh(링크가 거의 없는 첫 화면)와 frame 구조를 순서와 상관없이 4단계까지 따라간다
  //   예) 고려일보 / (frameset) → start.htm (meta refresh) → 2019/main.htm
  for (let step = 0; step < 4; step++) {
    const mr = homeDoc.querySelector('meta[http-equiv="refresh" i]'), m = mr && (mr.getAttribute('content') || '').match(/url\s*=\s*['"]?([^'";\s]+)/i);
    if (m && homeDoc.querySelectorAll('a[href]').length < 10) {
    const to = abs(m[1], home.final || url); let toHost = ''; try { toHost = new URL(to).host; } catch (e) { break; }
    if (noWww(toHost) !== noWww(homeHost)) {
      // 다른 도메인으로 넘기는 첫 화면(예: gdib.kr → gdib.dkbsoft.com)은 도메인 이동으로 보고, 넘어간 주소로 한 번만 다시 분석한다
      if (hop || !/^https?:$/.test(new URL(to).protocol)) break;
      LOG('첫 화면이 다른 도메인으로 넘어감 → ' + to);
      const R2 = await analyzeMain(to, progress, 1);
      R2.warns.unshift(`홈페이지가 다른 도메인(${toHost})으로 바로 넘어갑니다 → 사이트가 정식으로 옮긴 주소인지(임시 주소·다른 사이트인지) 먼저 확인하고, 맞으면 미디어 정보의 홈페이지 URL과 허용 도메인도 함께 바꾸세요.`);
      return R2;
    }
    const r = await api(to); if (!r || !r.ok || r.status !== 200) break;
    LOG('첫 화면이 meta refresh로 넘어감 → ' + to);
    R.notes.push(`홈페이지가 ${to}로 바로 넘어가는(meta refresh) 첫 화면이라 넘어간 페이지로 분석했습니다.`);
    home.text = r.text; home.final = r.final || to; homeDoc = parseHTML(r.text); R.homePage = to;
      continue;
    }
    const frames = [...homeDoc.querySelectorAll('frame[src],iframe[src]')].map(f => abs(f.getAttribute('src'), home.final || R.homePage || fin.href)).filter(u => { try { return noWww(new URL(u).host) === noWww(homeHost); } catch (e) { return false; } });
    const linkN = homeDoc.querySelectorAll('a[href]').length;
    if (!frames.length || (linkN >= 10 && !homeDoc.querySelector('frameset'))) break;
    const got = (await pool([...new Set(frames)].slice(0, 4), 2, async u => { let r = await api(u); if (!(r.ok && r.status === 200)) return null;
      // frame 안 페이지가 다시 meta refresh로 넘기면(예: 고려일보 start.htm → 2019/main.htm) 넘어간 페이지로 센다 (아래 '바닥 frame'의 링크 수에 밀리지 않게)
      let dd = parseHTML(r.text); const mr2 = dd.querySelector('meta[http-equiv="refresh" i]'), m2 = mr2 && (mr2.getAttribute('content') || '').match(/url\s*=\s*['"]?([^'";\s]+)/i);
      if (m2 && dd.querySelectorAll('a[href]').length < 10) { const to2 = abs(m2[1], r.final || u); try { if (noWww(new URL(to2).host) === noWww(homeHost)) { const r2 = await api(to2); if (r2 && r2.ok && r2.status === 200) { u = to2; r = r2; dd = parseHTML(r2.text); } } } catch (e) { } }
      return { u, r, n: dd.querySelectorAll('a[href]').length }; })).filter(Boolean).sort((a, b) => b.n - a.n)[0];
    if (!got || got.n <= linkN) break;
    LOG('frame 구조 → 안쪽 페이지로 분석: ' + got.u);
    R.notes.push(`홈페이지가 frame 구조라 안쪽 페이지(${got.u})의 메뉴·기사 링크로 분석했습니다.`);
    home.text = got.r.text; home.final = got.r.final || got.u; homeDoc = parseHTML(got.r.text); R.homePage = got.u; // 크롤러는 frame 안을 안 따라가므로 시작 페이지도 안쪽 주소로
  }
  // 첫 화면 기사 목록이 같은 사이트의 iframe 안에만 있는 구형 사이트: iframe 안 페이지의 링크를 첫 화면 링크로 함께 본다 (예: 고려일보 2019/main.htm → main_news3.php)
  {
    const HB0 = home.final || R.homePage || fin.href;
    const artN = [...homeDoc.querySelectorAll('a[href]')].filter(a => { const u = abs(a.getAttribute('href'), HB0); return u && classifyUrl(u) === 'article'; }).length;
    const ifr = [...new Set([...homeDoc.querySelectorAll('iframe[src]')].map(f => abs(f.getAttribute('src'), HB0)).filter(u => { try { return u && noWww(new URL(u).host) === noWww(homeHost) && !/\.(jpe?g|png|gif|pdf)$/i.test(new URL(u).pathname); } catch (e) { return false; } }))].slice(0, 6);
    if (artN < 3 && ifr.length) {
      const got = await pool(ifr, 3, async u => { const r = await api(u); return r && r.ok && r.status === 200 ? { u, d: parseHTML(r.text) } : null; });
      // 크롤러는 iframe 안을 따라가지 않으므로 첫 화면에 섞지 않고, iframe 안 페이지를 목록 후보로 따로 본다 (listCandidates)
      R._ifr = got.filter(Boolean);
    }
  }
  { const hs = (home.text || '').match(/[)\]]\s?[가-힣]{2,4}\s?(기자|특파원)\s?=/g) || []; const k = hs.map(h => h.match(/(기자|특파원)\s?=/)[0]); const top = Object.entries(k.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1])[0]; BYLINE_HINT = top && top[1] >= 3 ? top[0] : ''; }
  SITE_NAME = [homeDoc.title || '', (homeDoc.querySelector('meta[property="og:site_name"]') || { getAttribute: () => '' }).getAttribute('content') || ''].join(' ');
  R.cms = detectCMS(home.text); LOG('CMS 판별: ' + (R.cms.join(', ') || '알 수 없음'));
  // netfu(넷퓨) 솔루션 매체는 User Agent를 "news w i r e"로 (프로젝트 지침) — 도우미는 UA를 바꾸지 않고 알린다
  if (/netfu|넷퓨/i.test(home.text || '')) { if (!R.cms.includes('netfu')) R.cms.push('netfu'); R.warns.push('netfu(넷퓨) 솔루션 매체입니다 → 지침대로 크롤러 User Agent를 "news w i r e"로 바꾸고, 변경 사유·날짜를 관리자 메모에 남기세요 (도우미는 User Agent를 바꾸지 않습니다).'); }
  LEARNED_ART = [];
  // 다국어 사이트: 홈페이지의 hreflang 표시로 한국어판과 외국어판 경로를 찾는다
  //   한국어 주소와 같은 페이지를 가리키면서 앞에 언어 경로만 붙은 것(https://tatata.kr/ ↔ /en/)만 외국어판으로 본다 → 한국어에 /ko-kr/ 경로가 붙은 사이트도 /ko-kr/는 남는다
  LANG_FOREIGN = [];
  {
    const alts = [...homeDoc.querySelectorAll('link[rel="alternate"][hreflang]')].map(l => ({ lang: (l.getAttribute('hreflang') || '').toLowerCase(), u: abs(l.getAttribute('href'), fin.href) })).filter(a => a.u && a.lang && a.lang !== 'x-default');
    const ko = alts.find(a => /^ko(\b|-|_)/.test(a.lang) || a.lang === 'ko');
    const segOf = p => (p.match(/^\/([a-z]{2}(?:[-_][a-z0-9]{2,4})?)(\/|$)/i) || [])[1];
    if (ko && alts.length > 1) {
      // 외국어판 경로 = 외국어 주소에서 한국어 주소와 같은 뒷부분을 뺀 앞부분 (/en, /en-us, /editions/english)
      const ku = new URL(ko.u), kp = ku.pathname.replace(/\/$/, ''), ks = segOf(kp + '/'), kseg = ks && /^ko/i.test(ks) ? ks : null, restK = kseg ? kp.slice(kseg.length + 1) : kp;
      for (const a of alts) {
        if (a === ko || /^ko/.test(a.lang)) continue;
        let au; try { au = new URL(a.u); } catch (e) { continue; }
        if (noWww(au.host) !== noWww(ku.host)) continue;
        const ap = au.pathname.replace(/\/$/, ''); if (!ap.endsWith(restK)) continue;
        const pre = ap.slice(0, ap.length - restK.length);
        if (!/^(\/[a-z][a-z0-9_-]{1,20}){1,2}$/i.test(pre) || (kseg && pre.toLowerCase() === '/' + kseg.toLowerCase())) continue;
        LANG_FOREIGN.push(pre.toLowerCase() + '/');
      }
      LANG_FOREIGN = [...new Set(LANG_FOREIGN)];
      if (LANG_FOREIGN.length) { LOG('다국어 사이트: 외국어판 ' + LANG_FOREIGN.join(' ') + ' 제외'); R.langForeign = LANG_FOREIGN; R.notes.push(`다국어 사이트입니다 (hreflang). 외국어판(${LANG_FOREIGN.join(' ')}) 주소는 빼고 한국어 기사만 잡습니다. 같은 기사가 언어별로 따로 있어서, 섞어 받으면 외국어 기사가 들어옵니다.`); }
    }
  }
  const learned = learnArticlePatterns(homeDoc, fin.href);
  if (learned.length) LOG('기사 주소 모양 학습: ' + learned.map(l => `${l.path}?${l.key}=숫자`).join(', '));
  // 홈페이지(www.jkn.co.kr)의 기사 링크가 대부분 다른 하위 도메인(news.jkn.co.kr)에 있으면 그쪽이 실제 뉴스 사이트 → 그 주소로 다시 분석
  if (!hop) {
    const cnt = {}; homeDoc.querySelectorAll('a[href]').forEach(a => { const u = abs(a.getAttribute('href'), fin.href); if (!u || classifyUrl(u) !== 'article') return; try { const h = new URL(u).host; cnt[h] = (cnt[h] || 0) + 1; } catch (e) { } });
    const base = h => noWww(h).split('.').slice(/\.(co|or|go|ne|re|pe|ac)\.kr$/.test(h) ? -3 : -2).join('.');
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
    //   뉴스 전용 하위 도메인(news.·article.)이면 홈페이지 자체 글(공지 몇 건)보다 많기만 해도 넘어간다 (예: 타이젬 www.tygem.com 공지 5건 · news.tygem.com 기사 8건)
    const own = cnt[homeHost] || cnt[noWww(homeHost)] || cnt['www.' + noWww(homeHost)] || 0;
    if (top && top[1] >= 5 && noWww(top[0]) !== noWww(homeHost) && base(top[0]) === base(homeHost) && (top[1] > 2 * own || (/^(news|article|articles)\./i.test(top[0]) && top[1] > own))) {
      LOG(`기사가 ${top[0]}에 있어 그 주소로 다시 분석`);
      const R2 = await analyze(`${fin.protocol}//${top[0]}/`, progress, 1);
      R2.warns.unshift(`홈페이지(${homeHost})의 기사 링크가 모두 ${top[0]}에 있어 ${top[0]} 기준으로 분석했습니다 → 미디어 홈페이지 URL과 허용 도메인을 ${top[0]}로 맞추세요 (다르면 크롤링이 멈춥니다).`);
      return R2;
    }
  }

  // robots
  LOG('robots.txt 확인');
  const rb = await api(origin + '/robots.txt');
  R.robots = { text: rb.ok && rb.status === 200 && !/<html/i.test(rb.text) ? rb.text : '' };
  const rp = parseRobots(R.robots.text);
  R.robots.parsed = rp;

  // 후보 탐색
  const paths = ['/rss/allArticle.xml', '/data/rss/news.xml', '/feed/', '/?feed=rss2', '/rss.xml', '/rss', '/sitemap.xml', '/news-sitemap.xml', '/sitemap_news.xml', '/sitemap-news.xml', '/sitemap_googlenews.xml', '/csitemap.xml', '/sitemap_index.xml', '/bbs/rss.php'];
  // robots.txt에 사이트맵이 많이 적혀 있으면(예: 비즈니스포스트 180여 개, 하나에 수 MB) 다 받지 않고 이름으로 8개만 고른다
  //   뉴스·최신 이름은 앞으로, 이미지·모바일·카테고리·태그 같은 이름은 뒤로
  let robotSm = rp.sitemaps.map(s => abs(s, origin)).filter(Boolean);
  if (robotSm.length > 8) {
    const smScore = u => (/news|latest|recent|today|daily|rss|feed|article/i.test(u) ? 2 : 0) - (/image|video|photo|tag|cate|mobile|amp|view|page|static|none|author|member|ko-kr\/|en\//i.test(u.replace(/^https?:\/\/[^/]+/, '')) ? 2 : 0);
    const n0 = robotSm.length;
    robotSm = robotSm.map((u, i) => ({ u, i, sc: smScore(u) })).sort((a, b) => b.sc - a.sc || a.i - b.i).slice(0, 8).sort((a, b) => a.i - b.i).map(x => x.u);
    LOG(`robots.txt 사이트맵 ${n0}개 중 ${robotSm.length}개만 확인`);
  }
  const urls = [...new Set(paths.map(p => origin + p).concat(robotSm))];
  // 홈페이지에 노출된 RSS 링크
  homeDoc.querySelectorAll('link[type*="rss"],link[type*="atom"]').forEach(l => { const u = abs(l.getAttribute('href'), origin); if (u) urls.push(u); });
  // 본문 링크로만 걸어 둔 RSS (예: <a href="/rss/">)
  homeDoc.querySelectorAll('a[href]').forEach(a => { const h = a.getAttribute('href') || ''; if (!/rss|feed|atom/i.test(h) || /^javascript|^mailto|feedly|feedburner\.google/i.test(h)) return; const u = abs(h, origin); try { if (u && new URL(u).host.replace(/^www\./, '') === homeHost.replace(/^www\./, '')) urls.push(u); } catch (e) { } });
  LOG(`RSS/사이트맵 후보 ${urls.length}곳 확인 중`);
  const feeds = [];
  const fetched = await pool([...new Set(urls)], 4, async u => ({ u, r: await api(u) }));
  const indexChildren = [];
  for (const f of fetched) {
    if (!f || !f.r || f.r.status !== 200) continue;
    const pf = parseFeed(f.r.text); if (!pf) continue;
    if (pf.kind === 'index') {
      const kids = pf.entries.map(e => e.link).filter(Boolean);
      const pick = [...kids.filter(k => /news/i.test(k)).slice(0, 2), kids[0], kids[kids.length - 1]].filter(Boolean);
      pick.forEach(k => indexChildren.push({ k, parent: f.u }));
      continue;
    }
    feeds.push({ url: f.u, ct: f.r.ct, text: f.r.text, ...pf });
  }
  const seen = new Set(feeds.map(f => f.url));
  const kidRes = await pool(indexChildren.filter(c => !seen.has(c.k)).filter((c, i, a) => a.findIndex(x => x.k === c.k) === i), 3, async c => ({ c, r: await api(c.k) }));
  for (const f of kidRes) {
    if (!f || !f.r || f.r.status !== 200) continue;
    const pf = parseFeed(f.r.text); if (!pf || pf.kind === 'index') continue;
    feeds.push({ url: f.c.k, ct: f.r.ct, text: f.r.text, fromIndex: f.c.parent, ...pf });
  }
  // 같은 내용 중복 제거
  const sig = new Set();
  for (const f of feeds) {
    const s = f.kind + f.entries.slice(0, 5).map(e => e.link).join('|');
    if (sig.has(s)) { f.dup = true; continue; } sig.add(s);
  }
  for (const f of feeds.filter(f => !f.dup)) R.candidates.push(feedCandidate(f, homeHost));
  // 워드프레스 피드(/feed/)가 이틀치도 안 담기면(한 주치 30건을 몰아서 올리는 주간지 등) /feed/?paged={page} Gate로 여러 쪽을 받는다
  //   예) 신앙신보 theweekly.co.kr: 피드 1쪽 10건이 모두 같은 날 → 1~3쪽이면 지난 호까지 들어옴
  for (const c0 of R.candidates.filter(c => c.type === 'rss' && /\/feed\/?$/.test(new URL(c.startUrl).pathname) && !new URL(c.startUrl).search && c.articleLinks.length >= 5 && (c.spanDays || 0) < 2)) {
    const base = c0.startUrl.replace(/\/?$/, '/'), pages = [{ links: c0.articleLinks, dates: c0.dates }];
    const newest = Math.max(0, ...c0.dates.filter(Boolean));
    for (let p = 2; p <= 5; p++) {
      const r = await api(`${base}?paged=${p}`); if (!r || r.status !== 200) break;
      const f = parseFeed(r.text || ''); if (!f || f.kind !== 'rss') break;
      const es = f.entries.filter(e => classifyUrl(e.link) === 'article');
      if (!es.length || es.every(e => pages[0].links.includes(e.link))) break;
      pages.push({ links: es.map(e => e.link), dates: es.map(e => e.date) });
      const last = Math.min(...es.map(e => e.date).filter(Boolean));
      if (newest && last && newest - last >= 2 * DAY) break;
    }
    if (pages.length < 2) continue;
    const c = await htmlCandidate({ label: '워드프레스 피드 여러 쪽 /feed/?paged=', type: 'gate', typeName: 'Gate(RSS 여러 쪽)', startUrl: `${base}?paged={page}`, xpath: '//*[local-name()="item"]/*[local-name()="link"]/text()', links: pages.flatMap(p => p.links), homeHost, perPage: c0.articleLinks.length, extra: `피드 한 쪽(${c0.articleLinks.length}건)이 모두 같은 날 기사라, 한 번에 몰아서 올리는 기사를 놓치지 않게 ${pages.length}쪽까지 받습니다.` });
    c.fixedPages = pages.length; c.dates = pages.flatMap(p => p.dates); stats(c);
    R.candidates.push(c);
  }

  // 목록(Gate/일반) 후보
  await listCandidates(R, home, homeDoc, origin, homeHost);

  // 점수 및 추천
  scoreCandidates(R);
  preferNewsBoard(R, homeDoc, origin);
  // 1등 목록(홈페이지·일반 목록)에 1년 넘은 옛 기사가 섞여 있고, 최근 기사만 최신순으로 모인 다른 목록이 같은 최신 기사를 담고 있으면 그 목록을 쓴다
  //   예) 그누보드 매체 홈 메인 33건(약 5.7년치) vs /bbs/new.php 최신글 13건(최근 7일, 모든 게시판)
  { const ok = R.candidates.filter(c => c.usable).sort((a, b) => b.score - a.score), b0 = ok[0];
    if (b0 && ['home', 'html'].includes(b0.type) && (b0.spanDays || 0) > 365) {
      const alt = ok.find(c => c !== b0 && (c.spanDays || 0) <= 30 && (c.articleLinks || []).length >= 7 && c.newest && b0.newest && b0.newest - c.newest < 2 * DAY);
      if (alt) { alt.score = b0.score + 1; alt.notes.push(`${b0.label}에는 약 ${Math.round(b0.spanDays / 36.5) / 10}년 전 기사까지 섞여 있어, 최근 기사만 최신순으로 모인 이 목록을 씁니다`); }
    } }
  let best = R.candidates.filter(c => c.usable).sort((a, b) => b.score - a.score)[0];
  // 지침: 전체기사·RSS·사이트맵이 없으면 사이트 검색에 %%를 넣은 결과 페이지를 전체기사 페이지로 활용
  if (!best || !R.candidates.some(c => c.usable && c.type !== 'home')) {
    LOG('전체기사·RSS·사이트맵이 없어 사이트 검색(%%) 결과 페이지 확인');
    if (await searchCandidate(R, homeDoc, origin, homeHost)) { scoreCandidates(R); best = R.candidates.filter(c => c.usable).sort((a, b) => b.score - a.score)[0]; }
  }
  if (!best) throw new Error('기사 링크를 가진 RSS/사이트맵/목록을 찾지 못했습니다. 전체기사 페이지 URL을 직접 넣어 보세요.');
  // 목록의 기사 링크를 열면 빈 페이지인 경우(옛 주소 형식만 남은 RSS·사이트맵, 예: 무비스트 /rss → /article/read.asp …) → 그 목록은 쓰지 않고 다음 후보로
  for (let k = 0; k < 3 && best; k++) {
    const u0 = (best.articleLinks || [])[0]; if (!u0) break;
    const r0 = await api(u0);
    if (r0 && r0.status === 200 && String(r0.text || '').replace(/\s/g, '').length >= 300) break;
    best.usable = false; best.score = -999; best.notes.push('기사 링크를 열면 빈 페이지 → 옛 주소라 쓰지 않음');
    R.warns.push(`${best.label}의 기사 링크를 열면 빈 페이지가 나옵니다 (예: ${u0}, 응답 ${r0 ? r0.status : '-'}). 옛 주소만 남은 목록이라 쓰지 않습니다.`);
    best = R.candidates.filter(c => c.usable).sort((a, b) => b.score - a.score)[0];
  }
  if (!best) throw new Error('RSS·사이트맵·목록의 기사 링크를 열면 모두 빈 페이지입니다 (옛 주소). 사이트의 기사 목록 페이지를 직접 확인하세요. 목록·본문을 자바스크립트로 그리는 사이트면 AJAX 렌더링(StartUrl·Article)이 필요합니다.');
  R.best = best;
  LOG('추천: ' + best.label);

  // 기사 샘플
  const arts = best.articleLinks.slice();
  if (classifyUrl(url) === 'article' && !arts.includes(url)) arts.unshift(url);
  const idxs = [...new Set([0, Math.floor(Math.min(arts.length, best.N || arts.length) / 2), Math.min(arts.length, best.N || arts.length) - 1])].filter(i => i >= 0 && i < arts.length);
  LOG(`기사 ${idxs.length + 2}건으로 검증: 먼저 ${idxs.length}건으로 추출정보 찾기`);
  // 같은 기사를 두 번 받지 않게 (본문 확인용 추가 기사·검증용 기사와 겹칠 수 있음)
  const artCache = new Map(), getArt = async u => { if (!artCache.has(u)) { const r = await api(u); artCache.set(u, { url: u, raw: r.text, status: r.status, doc: parseHTML(r.text) }); } return artCache.get(u); };
  const samples = (await pool(idxs.map(i => arts[i]), 3, getArt)).filter(s => s && s.doc && s.status === 200);
  if (!samples.length) throw new Error('기사 페이지를 열지 못했습니다.');
  // 테스트·빈 기사(옛 사이트맵에 남은 '테스트 기사' 등)는 추출정보 검증에서 빼고, 목록의 다른 기사로 바꿔 넣는다 (예: 경기경제신문 kyungkm.org)
  {
    const tl = s => { if (!s.doc.body) return 0; const c = s.doc.body.cloneNode(true); c.querySelectorAll('script,style,noscript,template,nav,header,footer,aside').forEach(e => e.remove()); return c.textContent.replace(/\s/g, '').length; };
    const ttl = s => ((s.doc.querySelector('meta[property="og:title"]') || {}).content || (s.doc.querySelector('h1') || {}).textContent || '').trim();
    const junkOf = list => { const lens = list.map(tl), med = [...lens].sort((a, b) => a - b)[Math.floor(lens.length / 2)]; return list.filter((s, i) => /테스트\s*기사|^(테스트|test|testing)$|^test\b/i.test(ttl(s)) || (lens[i] < 100 && med >= 300)); };
    let junk = junkOf(samples);
    if (junk.length) {
      const more = arts.filter(u => !samples.some(s => s.url === u)).slice(0, junk.length + 2);
      const got = (await pool(more, 3, getArt)).filter(s => s && s.doc && s.status === 200);
      const all = samples.concat(got); junk = junkOf(all);
      const good = all.filter(s => !junk.includes(s));
      R.junkUrls = junk.map(j => j.url);
      if (junk.length && good.length) { samples.length = 0; samples.push(...good.slice(0, Math.max(3, idxs.length))); /* 기사를 더 받아 다시 재면 빈 기사가 0건일 수 있다 (예: 안양희망신문) */ R.notes.push(`테스트·빈 기사 ${junk.length}건은 추출정보 확인에서 뺐습니다 (예: ${junk[0].url})`); }
    }
  }
  // 입력한 주소가 기사이고, 목록에서 고른 나머지 표본이 그보다 30일 넘게 오래됐으면(갱신 멈춘 사이트맵 등) 입력한 기사로만 추출정보를 찾는다
  //   최근 기사에만 있는 기자명 칸·꼬리 문구를 옛 기사 표본 때문에 못 찾는 문제 (예: 인천핫이슈 kyungkm.org — 최신 목록이 자바스크립트로만 그려져 옛 사이트맵 기사로 분석됨)
  if (classifyUrl(url) === 'article') {
    const inS = samples.find(x => x.url === url), di = inS && sniffDate(inS.raw || '');
    const olds = di ? samples.filter(x => x !== inS && (() => { const d = sniffDate(x.raw || ''); return d && di - d > 30 * DAY; })()) : [];
    if (inS && olds.length && olds.length === samples.length - 1) {
      samples.length = 0; samples.push(inS); R.freshInput = true;
      R.warns.push(`목록에서 고른 기사 ${olds.length}건이 입력한 기사보다 30일 넘게 오래돼, 입력한 기사(${url}) 기준으로 추출정보를 찾았습니다. 기사 1건 기준이라 다른 최근 기사 하나로 한 번 더 확인하세요.`);
    }
  }
  // 자체 기사가 없는 사이트(채널 안내·회사 소개): 고른 목록이 공지사항이고, 첫 화면 뉴스 링크는 다른 사이트로 연결 (예: YTN DMB → www.ytn.co.kr)
  {
    // 같은 회사의 다른 사이트(dmb.ytn.co.kr → www.ytn.co.kr)로 가는 뉴스 링크만 센다 (호스팅 관리자·포털 링크는 제외, 예: 기하성총회신문 admin.yesonlove.net)
    const regDom = h => { const p = String(h).replace(/:\d+$/, '').split('.'); if (p.length && /^\d+$/.test(p[p.length - 1])) return h; return p.slice(/^(co|or|go|ne|re|ac|pe|kg|es|ms|hs|sc|com|net|org)$/.test(p[p.length - 2] || '') && p.length > 2 ? -3 : -2).join('.'); };
    const noticeLike = /notice|공지|faq|qna/i.test([best.startUrl, best.xpath || '', ...samples.map(s => s.url)].join(' '));
    const ext = {}; homeDoc.querySelectorAll('a[href]').forEach(a => { const u = abs(a.getAttribute('href'), fin.href); if (!u || classifyUrl(u) !== 'article') return; try { const h = new URL(u).host; if (h && noWww(h) !== noWww(homeHost) && regDom(h) === regDom(homeHost)) ext[h] = (ext[h] || 0) + 1; } catch (e) { } });
    const extN = Object.values(ext).reduce((a, b) => a + b, 0), extTop = Object.entries(ext).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => e[0]);
    if (noticeLike || (extN >= 5 && extN > 2 * best.articleLinks.length)) R.warns.push(`자체 기사가 없는 사이트일 수 있습니다: ${noticeLike ? '고른 목록이 공지사항(notice)입니다' : ''}${noticeLike && extN >= 5 ? ', ' : ''}${extN >= 5 ? `첫 화면의 뉴스 링크 ${extN}건이 다른 사이트(${extTop.join(', ')})로 연결됩니다` : ''}. 수집 대상이 맞는지 확인하고, 아니면 비활성 또는 24시간(작업안함)으로 두세요.`);
  }
  // AI로 쓴 기사 안내문이 있으면 콘텐츠 구분 판단에 참고하도록 알린다 (예: TCG뉴스 "이 기사는 AI의 도움을 받아 … 작성했습니다")
  {
    const AIRE = /AI의?\s?도움을\s?받아[^.。]{0,40}작성|AI가\s?(작성|생성)한|인공지능\(?AI\)?(으로|이|가)\s?(작성|생성)|생성형\s?AI(를|로)\s?(활용|이용)해?\s?작성|AI\s?(작성|생성)\s?기사/;
    const hit = samples.map(s => (s.doc.body ? s.doc.body.textContent : '').replace(/\s+/g, ' ').match(AIRE)).filter(Boolean);
    if (hit.length) { R.aiWritten = true; R.warns.push(`AI로 작성한 기사라는 안내가 있습니다 (기사 ${hit.length}/${samples.length}건, 예: "…${hit[0][0].slice(0, 40)}…"). 콘텐츠 구분 판단에 참고하세요.`); }
  }
  // 고른 목록의 기사가 다른 언론사 기사 링크(사진·제목)뿐이면(링크 모음 게시판), 다른 게시판 글이 섞인 목록(그누보드 최신글·전체기사 등) 중
  //   자체 본문이 있는 기사가 나오는 목록으로 바꾼다 (예: 해피군포 뉴스 1001은 링크 모음, 정보게시판 1003에는 자체 글)
  if (samples.length && samples.filter(scrapHostOf).length * 3 >= samples.length * 2) {
    const inBest = new Set(best.articleLinks), own = s => { // 자체 본문: 문단(p) 2개 이상이 바로 들어 있거나, <br>로 나눈 글이 200자 넘게 바로 들어 있는 상자 (영상만 있는 글·메뉴 상자는 아님)
      if (!s.doc.body || scrapHostOf(s)) return false;
      return [...s.doc.body.querySelectorAll('div,td,article,section')].some(e => { if (e.closest('nav,header,footer,aside')) return false; const ps = [...e.children].filter(k => k.tagName === 'P' && k.textContent.replace(/\s/g, '').length >= 20); if (ps.length >= 2 && ps.reduce((n, k) => n + k.textContent.replace(/\s/g, '').length, 0) >= 200) return true;
        const brs = [...e.children].filter(k => k.tagName === 'BR').length, tx = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.nodeValue).join('').replace(/\s/g, '').length; return brs >= 3 && tx >= 200; }); };
    const alts = R.candidates.filter(c => c.usable && c !== best && (c.articleLinks || []).some(u => !inBest.has(u))).sort((a, b) => b.score - a.score).slice(0, 3);
    for (const c of alts) {
      const got = (await pool(c.articleLinks.filter(u => !inBest.has(u) && classifyUrl(u) === 'article').slice(0, 8), 3, getArt)).filter(s => s && s.doc && s.status === 200);
      const good = got.filter(own);
      if (good.length >= 2 || (good.length === 1 && got.length <= 2)) {
        R.warns.push(`${best.label}의 기사는 다른 언론사 기사로 가는 링크(사진·제목)뿐입니다 (${[...new Set(samples.map(scrapHostOf).filter(Boolean))].slice(0, 3).join(', ')}). 자체 글이 있는 ${c.label}로 바꿨습니다 (예: ${good[0].url}). 링크 모음 기사는 본문이 없어 수집되지 않습니다.`);
        best.notes.push('기사가 다른 언론사 링크뿐이라 쓰지 않음'); c.score = best.score + 1; best = c; R.best = c;
        samples.length = 0; samples.push(...good.slice(0, 3)); arts.length = 0; arts.push(...c.articleLinks);
        LOG('링크 모음 게시판이라 ' + c.label + '로 바꿈');
        break;
      }
    }
  }
  // 사이트맵 lastmod는 오늘인데 실제 기사는 몇 년 전인 경우(빌드 때마다 lastmod를 새로 찍고 옛 글이 앞에 있음, 예: ubiresearchnet.com) → 더 최근 기사가 나오는 목록으로 바꾼다
  if (best.type === 'urlset' && samples.length && best.newest && Date.now() - best.newest < 7 * DAY) {
    const dOf = s => sniffDate(s.raw || ''), mx = Math.max(0, ...samples.map(dOf).filter(Boolean));
    if (mx && Date.now() - mx > 180 * DAY) for (const c of R.candidates.filter(c => c.usable && c !== best && c.type !== 'urlset' && (c.articleLinks || []).length >= 5).sort((a, b) => b.score - a.score).slice(0, 3)) {
      const got = (await pool(c.articleLinks.slice(0, 3), 3, getArt)).filter(s => s && s.doc && s.status === 200);
      const good = got.filter(s => { const d = dOf(s); return d && d > mx + 30 * DAY && d < Date.now() + DAY; });
      if (good.length < 2) continue;
      R.warns.push(`사이트맵의 날짜(lastmod)는 최근이지만 앞쪽 기사는 실제로 ${fmt(mx)} 이전 글입니다 → 최근 기사가 나오는 ${c.label || c.startUrl}로 바꿨습니다.`);
      best.newest = mx; best.stale = true; best.notes.push('앞쪽 기사가 옛 글이라 쓰지 않음'); c.score = best.score + 1; best = c; R.best = c;
      samples.length = 0; samples.push(...good); arts.length = 0; arts.push(...c.articleLinks);
      break;
    }
  }
  R.samples = samples.map(s => s.url);
  R.cmsAll = [...new Set(R.cms.concat(detectCMSAll(samples.map(s => s.raw))))]; // 기사 원본까지 본 솔루션 (학습·기본 후보용, 메모는 R.cms)

  // 고유키/비교제외키
  keysFromLinks(R, arts.slice(0, 30));
  await verifyKeys(R, samples);

  // AJAX 의심
  const thin = samples.filter(s => (s.doc.body ? s.doc.body.textContent.replace(/\s+/g, '').length : 0) < 400 || /<div id="(root|__next|app)"><\/div>/.test(s.raw));
  // 메타 설명(기사 첫머리)이 원본 소스의 화면 글자에는 없고 메타·스크립트에만 있으면 → 본문을 자바스크립트로 그리는 페이지
  const descHidden = samples.filter(s => {
    const m = s.doc.querySelector('meta[property="og:description"],meta[name="description"]'); const desc = ((m && m.getAttribute('content')) || '').replace(/\s/g, '');
    if (desc.length < 30 || !s.doc.body) return false;
    const b = s.doc.body.cloneNode(true); b.querySelectorAll('script,style,noscript,template').forEach(e => e.remove());
    const txt = b.textContent.replace(/\s/g, ''); return !txt.includes(desc.slice(0, 15)) && !txt.includes(desc.slice(10, 25));
  });
  // 설명이 기사마다 달라야 함 (사이트 소개 문구가 고정으로 들어간 경우 제외). 요약문을 따로 쓰는 매체도 있어 본문을 못 찾았을 때만 판정에 쓴다.
  R.descHidden = samples.length > 1 && descHidden.length === samples.length && new Set(descHidden.map(s => (s.doc.querySelector('meta[property="og:description"],meta[name="description"]') || {}).content)).size === samples.length;
  R.ajax = thin.length === samples.length;
  if (R.ajax) R.warns.push('기사 원본 소스에 본문이 거의 없습니다. AJAX 렌더링(Article)이 필요할 수 있고, 이 도구의 추출 결과는 부정확할 수 있습니다.');
  // 자바스크립트 앱(React·Vue·Next 등) + 원본 소스에 검색엔진용 사본이 있는 경우
  R.spa = !R.ajax && samples.some(s => /<div id="(root|app|__next|__nuxt)"/.test(s.raw) && /<script[^>]+type="module"[^>]+src=|\/assets\/index-[\w-]+\.js|\/_next\/static\/|__NUXT__|data-reactroot|data-rh="true"|data-react-helmet/.test(s.raw));
  if (R.spa) R.warns.push('자바스크립트 앱(React·Vue 등)으로 화면을 그리는 사이트입니다. 원본 소스에 검색엔진용 사본이 들어 있어 그 구조 기준으로 XPath를 드립니다 → AJAX 렌더링 없이 동작합니다. 브라우저 F12(검사)에서 보이는 class는 스크립트가 새로 만든 것이라 원본 소스에 없을 수 있고, 그 XPath를 쓰려면 AJAX 렌더링(Article)을 체크해야 합니다.');

  // 추출정보
  const dyn = dynamicCandidates(samples);
  R.fields = [];
  for (const [f, label] of FIELDS) {
    const cands = [...(f === 'email' && dyn.email[0] === 'CF' ? ['CF'] : []), ...T[f], ...dyn[f].filter(x => x !== 'CF'), ...(R.cmsAll || []).flatMap(c => (CMS_DEFAULTS[c] || {})[f] || [])];
    let sel = pickField(f, [...new Set(cands)], samples);
    // 게재시간 자리가 '접속한 오늘 날짜'만 찍는 사이트: 모든 기사가 똑같이 오늘(시각 없음)인데, 시각까지 있고 오늘이 아닌 다른 날짜 칸이 있으면 그 칸을 쓴다
    let todayNote = '';
    if (sel && f === 'inserted' && samples.length > 1) {
      const v0 = (sel.per || []).map(v => String((v || [])[0] || '').trim()).filter(Boolean), kday = t => new Date(t + 9 * 3600000).toISOString().slice(0, 10);
      if (v0.length > 1 && new Set(v0).size === 1 && !/\d{1,2}:\d{2}/.test(v0[0]) && parseDate(v0[0]) && kday(parseDate(v0[0])) === kday(Date.now())) {
        for (const x of [...new Set(cands)].concat(dateCellCands(samples))) {
          if (x === sel.xpath || x === 'CF') continue;
          const s2 = pickField(f, [x], samples); if (!s2) continue;
          const v2 = s2.per.map(v => String((v || [])[0] || '')), d2 = v2.map(v => parseDate(v));
          if (d2.every(d => d && d < Date.now() + DAY) && v2.every(v => /\d{1,2}:\d{2}/.test(v)) && d2.some(d => kday(d) !== kday(Date.now()))) { todayNote = `${sel.xpath}는 기사 날짜가 아니라 접속한 날짜(${v0[0].slice(0, 20)})라서 실제 게재시간 칸으로 바꿨습니다.`; sel = s2; break; }
        }
      }
    }
    // inserted는 가능하면 년/월/일/시간/초까지 (지침): 처음 맞은 위치가 날짜만·분까지면, 같은 날짜에 시간·초까지 있는 다른 위치를 찾는다
    let insNote = '';
    if (sel && f === 'inserted') {
      const prec = v => /\d{1,2}:\d{2}:\d{2}/.test(v) ? 3 : /\d{1,2}:\d{2}/.test(v) ? 2 : 1;
      const precOf = s => Math.min(...(s.per || []).map(v => String((v || [])[0] || '')).filter(Boolean).map(prec));
      const day = s => (s.per || []).map(v => { const d = parseDate(String((v || [])[0] || '')); return d ? d : null; });
      const d0 = day(sel); let bp = precOf(sel);
      if (bp < 3) for (const x of [...new Set(cands)]) {
        if (x === sel.xpath || x === 'CF') continue;
        const s2 = pickField(f, [x], samples); if (!s2) continue;
        const p2 = precOf(s2), d2 = day(s2);
        // 화면 시각과 시:분이 같은데 GMT·UTC로 적힌 값은 시간대 표기가 틀린 것 (예: coenworks 솔루션 meta "… 14:37:56 GMT" ↔ 화면 "승인 … 14:37") → 바꾸지 않는다
        const hm = v => (String(v).match(/(\d{1,2}):(\d{2})/) || []).slice(1).map(Number).join(':');
        const tzWrong = (s2.per || []).some((v, i) => { const a = String((v || [])[0] || ''), b = String(((sel.per || [])[i] || [])[0] || ''); return /GMT|UTC|Z$|[+-]00:?00/.test(a) && hm(a) && hm(a) === hm(b); });
        if (tzWrong) continue;
        if (p2 > bp && d2.every((d, i) => !d || !d0[i] || Math.abs(d - d0[i]) <= 1.5 * DAY)) { insNote = `${sel.xpath}는 ${bp === 1 ? '날짜만' : '분까지만'} 나와서 시간${p2 === 3 ? '·초' : ''}까지 나오는 위치로 바꿨습니다.`; sel = s2; bp = p2; if (bp === 3) break; }
      }
    }
    const out = { field: f, label, sel, notes: [todayNote, insNote].filter(Boolean) };
    Object.defineProperty(out, 'cands', { value: [...new Set(cands)], enumerable: false }); // 채점기 의견용 (결과로 내보내지 않음)
    // 기자명·이메일 칸(알려진 CMS 위치)은 모든 기사에 있는데 값을 안 적은 기사가 많은 사이트: 칸이 있고 적힌 값이 모두 이름이면 그 칸을 쓴다
    //   예) 전주일보 jj1news.com ul.art_info 의 첫 칸 a — 5건 중 1건만 "오경환 ohkhwan@daum.net", 나머지는 빈 칸
    if (!sel && (f === 'author' || f === 'email')) for (const x of T[f].filter(x => !/@content$/.test(x))) {
      const per = samples.map(s => xp(s.doc, x)); if (per.some(r => !r.ok || !r.nodes.length)) continue;
      const vals = per.map(r => (r.vals[0] || '').replace(/\s+/g, ' ').trim()), named = vals.filter(v => v && VALID[f]([v]));
      if (named.length && vals.every(v => !v || VALID[f]([v]))) { sel = out.sel = { xpath: x, per: per.map(r => r.vals), pass: named.length }; out.notes.push(`${f === 'email' ? '이메일' : '기자명'} 칸은 모든 기사에 있지만 값이 적힌 기사는 ${named.length}/${samples.length}건뿐입니다 (나머지는 빈 칸).`); break; }
    }
    // 기자명 칸이 없거나 'admin'뿐인 사이트: 본문 끝 저작권 줄의 이름을 잘라 온다 (예: 아트타임즈 "[copyright.아트타임즈 | 김선곤 편집장]")
    if (!sel && f === 'author') {
      const CR = /^\s*\[?\s*(copyright|저작권자?|ⓒ|©)[^|\]]*\|\s*([가-힣]{2,4}\s?(기자|편집장|편집국장|국장|대표|에디터|특파원|논설위원|작가|발행인))\s*\]?\s*$/i;
      const hits = samples.map(s => [...s.doc.querySelectorAll('p')].find(p => CR.test(p.textContent.replace(/\s+/g, ' ').trim())));
      const h = hits.find(Boolean);
      if (h && hits.filter(Boolean).length >= Math.max(1, Math.ceil(samples.length * 2 / 3))) {
        const t = h.textContent.replace(/\s+/g, ' ').trim(), par = h.parentElement, kw = t.match(CR)[1], sep = /\|\s/.test(t) ? '| ' : '|';
        const pcl = (par.getAttribute('class') || '').trim(), pa = par.getAttribute('id') && !/"/.test(par.getAttribute('id')) ? `[@id="${par.getAttribute('id')}"]` : pcl && !/"/.test(pcl) ? `[@class="${pcl}"]` : null;
        if (pa) {
          const line = `//${par.tagName.toLowerCase()}${pa}/p[contains(.,"${kw}")]`, x = /\]\s*$/.test(t) ? `substring-before(substring-after(${line},"${sep}"),"]")` : `substring-after(${line},"${sep}")`;
          const per = samples.map(s => xp(s.doc, x).vals.map(v => String(v).trim()));
          if (per.filter(v => v[0] && VALID.author(v)).length >= Math.max(1, Math.ceil(samples.length * 2 / 3))) { sel = out.sel = { xpath: x, per }; out.notes.push(`기자명 칸이 없어 본문 끝 저작권 줄("${t.slice(0, 40)}")에서 이름을 잘라 왔습니다. 그 줄은 본문에서 뺍니다.`); }
        }
      }
    }
    if (!sel) {
      const fb = fallbackField(f, samples, R);
      if (fb) { sel = out.sel = fb.sel; out.notes.push(`알려진 위치(CMS 규칙)에는 없어서 ${fb.src}에서 찾았습니다.`); }
      else out.why = whyMissing(f, samples, R);
    }
    // 본문 상자가 굵은 글씨 태그(b·strong·font)이면 그 부모 상자로 넓히고, 끝에 붙는 '매체명·기자명·이메일' 줄은 공통 앞부분으로 뺀다
    //   예) 화순중앙신문 //div[@id="content"]/b → //div[@id="content"]//text()[not(contains(.,"화순중앙신문 "))]
    if (sel && f === 'content') {
      const m = sel.xpath.match(/^(\/\/[a-z]+\[@id="[^"]+"\])\/(b|strong|font)$/);
      if (m) {
        const tails = samples.map(s => { const box = xp(s.doc, m[1]).nodes[0]; if (!box) return ''; const el = [...box.querySelectorAll('div,p,span')].reverse().find(e => !e.children.length && /[\w.-]+@[\w-]+\.[\w.]+/.test(e.textContent) && e.textContent.trim().length <= 80); return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; });
        let pre = tails[0] || ''; for (const t of tails) { let i = 0; while (i < pre.length && i < t.length && pre[i] === t[i]) i++; pre = pre.slice(0, i); }
        pre = pre.slice(0, pre.lastIndexOf(' ') + 1);
        if (tails.every(Boolean) && pre.replace(/\s/g, '').length >= 3 && !/"/.test(pre)) {
          const x = `${m[1]}//text()[not(contains(.,"${pre}"))]`, per = samples.map(s => xp(s.doc, x).vals.filter(v => v.trim()));
          if (per.every(v => v.join('').replace(/\s/g, '').length > 100)) { sel = out.sel = { ...sel, xpath: x, per, base: sel.xpath }; out.notes.push(`본문이 굵은 글씨(<${m[2]}>) 안에 있어 바깥 상자 ${m[1]}의 글자 전체로 넓히고, 끝의 "${pre.trim()} …" 줄(매체명·기자명·이메일)은 뺐습니다.`); }
        }
      }
    }
    // 본문 상자 안의 글 표(사진 없는 table)에 든 단락도 기사 내용 → /p 대신 //p (예: 경기도 뉴스포털 div.postbody의 안내 표, 직접 단락 65개 + 표 안 단락 49개)
    if (sel && f === 'content') {
      const m2 = sel.xpath.match(/^(\/\/[a-z]+\[@(?:id|class)="[^"]+"\])\/p(?=\[|$| )/);
      if (m2) {
        const tbl = samples.map(s => { const b = xp(s.doc, m2[1]).nodes[0]; return b ? [...b.querySelectorAll('table p')].filter(p => !p.closest('figure,aside,nav') && !p.closest('table').querySelector('img,iframe,video')).map(p => p.textContent.trim()).join('').replace(/\s/g, '').length : 0; });
        if (tbl.some(n => n >= 100)) { const x = sel.xpath.split(m2[1] + '/p').join(m2[1] + '//p'), per = samples.map(s => xp(s.doc, x).vals); if (per.every((v, i) => v.length || !xp(samples[i].doc, sel.xpath).vals.length)) { sel = out.sel = { ...sel, xpath: x, per }; out.notes.push('본문 상자 안 표(table)에 든 단락도 기사 내용이라 /p 대신 //p로 잡았습니다.'); } }
      }
    }
    if (sel && f === 'content') {
      if (sel.skipped && sel.skipped.length) out.notes.push('본문 상자 안의 별도 영역은 단락(p)이 아니라 제외됩니다: ' + sel.skipped.slice(0, 3).join(' / ') + ' → 기사 내용이 맞다면 //p 대신 범위를 넓혀야 하니 데이터에서 확인하세요.');
      // 본문 끝에 가끔만 붙는 표기(사진제공·뉴스출처)는 샘플 3건에 없을 수 있어, 목록의 기사 몇 건을 더 받아 그 확인에만 쓴다
      let more = [];
      if (/\/(p|text\(\))(\[|$)/.test(sel.xpath)) {
        // 목록 앞쪽만 보면 한 게시판·한 날짜에 몰리므로 목록 전체에서 고르게 6건
        const rest0 = arts.filter(u => !samples.some(s => s.url === u)); const step = Math.max(1, Math.floor(rest0.length / 6));
        const rest = rest0.filter((u, i) => i % step === 0).slice(0, 6);
        more = (await pool(rest, 3, getArt)).filter(s => s && s.doc && s.status === 200);
      }
      const ref = refineContent(sel, samples, more);
      out.notes.push(...ref.notes);
      out.extras = ref.extras || []; out.pre = ref.pre || [];
      if (ref.xpath !== sel.xpath) { const per = samples.map(s => xp(s.doc, ref.xpath).vals); out.sel = { ...sel, xpath: ref.xpath, per, base: sel.xpath }; }
    }
    lxmlGuard(out, samples);
    fieldNotes(out, samples, R);
    R.fields.push(out);
  }
  titleWithoutSuffix(R, samples);
  // 카테고리가 기사마다 기자명과 똑같으면(예: 이볼드 entry-author를 카테고리로 잡음) 카테고리가 아니다 → 비운다
  {
    const cf = R.fields.find(f => f.field === 'category'), af = R.fields.find(f => f.field === 'author'), nv = v => String((v || [])[0] || '').replace(/\s+/g, ' ').trim();
    const tf = R.fields.find(f => f.field === 'title');
    // 제목 앞에 분류가 "[경기도의회] 제목"처럼 붙는 사이트: 제목은 "] " 뒤만, 카테고리가 없으면 괄호 안 글자를 카테고리로 (예: 경기북부종합뉴스)
    if (tf && tf.sel && !/^(substring|concat|normalize)/.test(tf.sel.xpath) && !/\|/.test(tf.sel.xpath)) {
      const P = (tf.sel.per || []).map(v => String((v || [])[0] || '').trim()), br = P.map(v => (v.match(/^\[([^\]\[]{1,15})\]\s/) || [])[1]).filter(Boolean);
      if (br.length >= Math.max(2, Math.ceil(P.length * 2 / 3)) && new Set(br).size >= 2 && !br.some(b => /단독|속보|종합|포토|영상|칼럼|사설|기고|인터뷰|기획|특집|오피니언|사진/.test(b) && br.filter(x => x === b).length === br.length)) {
        const x0 = tf.sel.xpath;
        /* v153: 사이트에 따로 카테고리 칸이 있으면 "[분류]"는 제목의 말머리 — 제목을 자르지 않는다(사람이 3곳에서 되돌림: dmb24 ND소프트·muan-senior·환경연합방송 WordPress). 자를 때도 대괄호 없는 기사는 제목이 비므로 카테고리 칸이 없을 때(괄호 안이 곧 분류)만 */
        if (cf && cf.sel) { tf.notes = [...(tf.notes || []), '제목 앞에 "[분류]"가 붙지만 카테고리 칸이 따로 있어 제목은 그대로 가져옵니다.']; }
        else {
        tf.sel = { ...tf.sel, xpath: `substring-after(${x0},"] ")`, per: P.map(v => [v.replace(/^\[[^\]]{1,15}\]\s/, '')]) };
        tf.notes = [...(tf.notes || []), '제목 앞에 붙은 "[분류]"는 빼고 그 뒤만 가져옵니다. 대괄호가 없는 기사는 제목이 비니 미리보기로 확인하세요.'];
        }
        if (cf && !cf.sel) { cf.sel = { xpath: `substring-before(substring-after(${x0},"["),"]")`, type: 'category', per: P.map(v => [(v.match(/^\[([^\]]{1,15})\]/) || [])[1] || '']), pass: br.length }; cf.why = []; cf.notes = ['제목 앞 "[분류]"의 괄호 안 글자를 카테고리로 씁니다.']; }
      }
    }
    // 카테고리 XPath가 기사마다 여러 칸을 잡는데 뒤 칸이 모든 기사에서 같은 글자(사이드 '관련 기사' 제목 등)면 첫 칸만 (예: 로봇교육신문 h2 '로봇' + '관련 기사')
    if (cf && cf.sel && cf.sel.type !== 'cfemails' && !/^\(/.test(cf.sel.xpath) && !/\|/.test(cf.sel.xpath)) {
      const P = cf.sel.per || [], multi = P.filter(v => (v || []).length > 1);
      const rest = new Set(multi.map(v => v.slice(1).map(z => String(z).trim()).join('|')));
      if (multi.length >= Math.max(2, Math.ceil(P.length * 2 / 3)) && rest.size === 1) { cf.sel = { ...cf.sel, xpath: `(${cf.sel.xpath})[1]`, per: P.map(v => (v || []).slice(0, 1)) }; cf.notes = [...(cf.notes || []), '기사마다 뒤에 같은 글자(' + [...rest][0].slice(0, 20) + ')가 붙는 칸이 함께 잡혀 첫 칸만 쓰도록 했습니다.']; }
    }
    // 카테고리가 기사마다 제목과 똑같아도(제목 칸을 카테고리로 잡음) 카테고리가 아니다 (예: 스타일조선 h1.entry-title)
    if (cf && cf.sel && tf && tf.sel) { const same = cf.sel.per.filter((v, i) => nv(v) && nv(v) === nv(tf.sel.per[i])).length; if (same >= Math.max(2, Math.ceil(cf.sel.per.length * 2 / 3))) { cf.sel = null; cf.notes = ['카테고리로 찾은 값이 기사마다 제목과 같아 비웠습니다 (제목 칸을 잘못 잡은 것).']; } }
    if (cf && cf.sel && af && af.sel) { const same = cf.sel.per.filter((v, i) => nv(v) && nv(v) === nv(af.sel.per[i])).length; if (same >= Math.max(2, Math.ceil(cf.sel.per.length * 2 / 3))) { cf.sel = null; cf.notes = ['카테고리로 찾은 값이 기사마다 기자명과 같아 비웠습니다 (기자 칸을 잘못 잡은 것).']; } }
  }
  fixCatEmail(R, samples);
  tidyFields(R, samples);
  // class 이름 뒤에 빌드 해시가 붙는 사이트(Next.js·CSS Modules, 예: article_body__W0OB2)는 다시 배포하면 해시가 바뀐다
  //   → @class="이름__해시"를 contains(@class,"이름__")로 바꾼다 (예: K-Study Times)
  {
    const UH = /@class="([A-Za-z][\w-]*?__)[A-Za-z0-9_-]{5}"/g, un = x => typeof x === 'string' ? x.replace(UH, 'contains(@class,"$1")') : x;
    let hit = false;
    for (const f of R.fields) {
      if (!f.sel) continue;
      const a = un(f.sel.xpath); if (a !== f.sel.xpath) { f.sel.xpath = a; hit = true; }
      if (f.extras) f.extras = f.extras.map(un); if (f.pre) f.pre = f.pre.map(un); if (f.extra) f.extra = un(f.extra); if (f.sel.nocontent) f.sel.nocontent = f.sel.nocontent.map(un);
    }
    if (R.best && R.best.xpath) { const a = un(R.best.xpath); if (a !== R.best.xpath) { R.best.xpath = a; hit = true; } }
    if (hit) R.notes.push('class 이름 뒤에 빌드 해시(__W0OB2 같은 글자)가 붙어 있어, 사이트를 다시 배포해도 맞도록 contains(@class,"이름__")로 바꿨습니다.');
  }
  const cf = R.fields.find(f => f.field === 'content');
  if (cf && !cf.sel) await jsonBodySim(R, cf, samples);
  if (cf && !cf.sel) hiddenSourceBody(R, cf, samples);
  if (!R.ajax && R.descHidden && cf && !cf.sel) {
    R.ajax = true;
    R.warns.push('기사 첫머리(메타 설명)가 원본 소스의 화면 글자에는 없고 메타·스크립트에만 있습니다 → 본문을 자바스크립트로 그리는 페이지라 AJAX 렌더링(Article) 체크가 필요합니다. 브라우저 F12(검사)에서 본문 위치를 찾아 넣으세요.');
    cf.notes.unshift('원본 소스에 본문이 없습니다 (자바스크립트로 그림) → AJAX 렌더링(Article) 체크 후 F12 기준 XPath를 쓰세요.');
  }
  applyRenderedRules(R, samples);
  // class·id 없는 옛 게시판(그누보드4 등): 제목은 <title>의 마지막 칸과 같은 글자 칸, 게재시간은 HTML 주석 안에만 있는 경우 (예: 경농신문 knni.co.kr)
  // 제목이 본문 상자 맨 앞 글자 칸에 들어 있는 구형 게시판 (예: 고려일보 <td id="bodytextID1173"><span style=…>제목</span><br>본문…)
  { const tf = R.fields.find(f => f.field === 'title'), cf = R.fields.find(f => f.field === 'content');
    if (tf && !tf.sel && cf && cf.sel) {
      const box = cf.sel.xpath.split(' | ')[0].replace(/\/(p|text\(\))(\[.*\])?$/, '').replace(/\/\/p(\[.*\])?$/, '');
      for (const tag of ['span', 'b', 'strong', 'font', 'h1', 'h2', 'h3', 'h4']) {
        const x = `${box}/${tag}`;
        const per = samples.map(sm => { const n = xp(sm.doc, x).nodes.find(e => e.textContent.trim()); return n ? n.textContent.replace(/\s+/g, ' ').trim() : ''; });
        const ok = per.filter(v => v.length >= 8 && v.length <= 200 && !/기자|@|^\d/.test(v)).length;
        if (ok >= Math.max(1, Math.ceil(samples.length * 2 / 3)) && new Set(per).size > 1 && xp(samples[0].doc, x).nodes.length <= 3) {
          tf.sel = { xpath: x, type: 'title', per: per.map(v => v ? [v] : []), pass: ok }; tf.why = [];
          tf.notes = [...(tf.notes || []), `제목 칸 이름이 따로 없어, 본문 상자 안 첫 ${tag} 칸(제목 글자)을 썼습니다 (기사 ${ok}/${samples.length}건).`]; break;
        }
      }
    } }
  { const tf = R.fields.find(f => f.field === 'title'); if (tf && !tf.sel) { const r = titleFromDocTitle(samples); if (r) { tf.sel = { ...r, type: 'title' }; tf.why = []; tf.notes = [...(tf.notes || []), `제목 칸에 class·id가 없어, 문서 제목(<title>)의 마지막 부분과 글자가 같은 칸을 찾았습니다 (기사 ${r.pass}/${samples.length}건).`]; } } }
  { const inf = R.fields.find(f => f.field === 'inserted'); if (inf && !inf.sel) { const r = commentDate(samples); if (r) { inf.sel = { ...r, type: 'inserted' }; inf.why = []; inf.notes = [...(inf.notes || []), `게재시간이 화면에는 안 보이고 HTML 주석(<!-- ${r.label} … -->) 안에만 있어 주석에서 잘라 옵니다. 데이터에서 시간이 맞게 들어오는지 한 번 확인하세요.`]; } } }
  applyLearned(R, samples);
  try { applyTemplates(R, samples); } catch (e) { }
  try { genFields(R, samples); } catch (e) { }
  try { fixCatEmail(R, samples); } catch (e) { }
  try { scorerOpinion(R, samples); } catch (e) { } // 1단계: 결과는 그대로, 의견·일치율만
  // 최종 기사 날짜: 수집 경로의 최신 기사 날짜와 기사 게재시간 중 가장 늦은 것
  const insF = R.fields.find(f => f.field === 'inserted' && f.sel && !f.sel.rendered);
  const sd = insF ? insF.sel.per.map(v => parseDate((v || [])[0] || '')).filter(d => d && d < Date.now() + DAY) : [];
  // 고른 경로만이 아니라 같은 사이트 기사 링크가 있는 후보 경로 전체의 최신 날짜를 본다 (사이트맵이 멈춰도 전체기사 목록의 새 기사를 놓치지 않게) · 미래 날짜는 뺌
  const cn = (R.candidates || []).filter(c => c.usable && c.hostMatch !== false && (c.articleLinks || []).length >= 3 && c.newest && c.newest < Date.now() + DAY).map(c => c.newest);
  R.lastArticle = Math.max(R.best.newest || 0, ...sd, ...cn) || null;
  // 최신 기사 목록을 자바스크립트로만 그리는 사이트는 옛 사이트맵 기사로 분석하게 된다 → 최근 기사 화면이 다를 수 있다고 알린다 (예: 인천핫이슈 — 최근 기사엔 기자명·"무단 전재" 꼬리 줄이 있음)
  if (!R.freshInput && sd.length && Date.now() - Math.max(...sd) > (R.csrStart ? 30 : 365) * DAY) R.warns.push(`분석에 쓴 기사가 모두 ${Math.round((Date.now() - Math.max(...sd)) / DAY)}일 넘게 지난 옛 기사입니다 ${R.csrStart ? '(최신 목록은 자바스크립트로만 그려져 원본 소스에 없음)' : '(고른 목록 앞쪽이 옛 기사 — 최신 기사가 앞에 오는 RSS·전체기사 목록인지, 사이트가 개편됐는지 확인하세요)'}. 최근 기사는 기자명 칸·본문 끝 저작권 줄처럼 화면이 다를 수 있으니, 최근 기사 하나를 열어 author·content를 직접 확인하세요.`);
  // 추가 확인: 다른 모양·다른 위치의 기사 2건에 같은 XPath를 돌려 본다 (기사 형태가 둘 이상인 사이트, 예: 비즈니스포스트 일반 기사/인물 기사)
  if (!R.ajax) await verifyMore(R, samples, arts, getArt);
  repeatCheck(R, samples.concat(R._exDocs || []), samples.length); delete R._exDocs;
  // 시작 페이지 주소에 세션값(PHPSESSID 등)이 붙어 있으면 뺀다 — 세션은 곧 만료되고 크롤러마다 달라야 한다 (예: IT포커스 목록 주소 …&PHPSESSID=…)
  if (R.best && R.best.startUrl && /[?&;](PHPSESSID|jsessionid|sessionid|sid)=/i.test(R.best.startUrl)) {
    const was = R.best.startUrl; R.best.startUrl = was.replace(/([?&;])(PHPSESSID|jsessionid|sessionid|sid)=[^&#]*(&|$)/ig, (m, a, k, e) => e ? a : '').replace(/[?&;]$/, '');
    if (R.best.label) R.best.label = R.best.label.replace(/([?&;])(PHPSESSID|jsessionid|sessionid|sid)=[^&#\s]*(&|$)/ig, (m, a, k, e) => e ? a : '').replace(/[?&;](?=\s|$)/, '');
    R.notes.push(`시작 페이지 주소의 세션값을 뺐습니다 (${was.length - R.best.startUrl.length}자).`);
  }
  parseLinkCheck(R);
  // 주기·메모
  cycleAndMemo(R);
  if (RATE_OK) R.warns.push(`요청을 짧은 시간에 여러 번 보내면 막는(403·429) 사이트입니다. 잠시 쉬었다 다시 받아 분석했습니다 (${RATE_OK}번). 크롤링 주기를 너무 짧게 잡지 말고, 일부 기사만 들어오면 장애 꼬리표 'IP 가끔 차단'·'일부 기사만 크롤링'을 확인하세요.`);
  if (RATE_OK && R.memo) R.memo = newCrawlerMemo(R, R.memo.slice(0, 10), R.memoExtra); // 요청 제한은 메모를 만든 뒤에 알게 되므로 다시 만든다
  if (typeof window !== 'undefined') window.__lastR = R;
  return R;
}

// ---- 추가 확인 기사 2건 ----
// 최신 3건으로 고른 XPath는 그대로 두고(결과가 흔들리지 않게), 모양·섹션·위치가 다른 기사 2건에 돌려서
//   값이 비는 항목이 있으면 경고 + 두 형태를 다 잡는 제안값을 만든다 (경고를 누르면 제안값이 보이고, 반영은 사용자가 고름)
function shapeOf(u) { try { const x = new URL(u); return x.pathname.replace(/\d+/g, 'N').replace(/[^/]{25,}/g, 'S') + '?' + [...x.searchParams.keys()].sort().join('&'); } catch (e) { return u; } }
function sectionOf(u) { try { const x = new URL(u); const q = [...x.searchParams].filter(([k, v]) => /^(sca|section|sec|cate|category|code|part|sc_section_code|bo_table|menu|kind)$/i.test(k)).map(([k, v]) => k + '=' + v).join('&'); return q || x.pathname.split('/').filter(Boolean).slice(0, 1).join('/'); } catch (e) { return ''; } }
function pickExtra(arts, samples, N) {
  const have = new Set(samples.map(s => s.url)), shapes = new Set(samples.map(s => shapeOf(s.url))), secs = new Set(samples.map(s => sectionOf(s.url)));
  const pool0 = arts.slice(0, Math.max(N || 0, 40)).filter(u => !have.has(u) && classifyUrl(u) === 'article');
  if (!pool0.length) return [];
  const sc = (u, i) => (shapes.has(shapeOf(u)) ? 0 : 4) + (secs.has(sectionOf(u)) ? 0 : 2) - Math.abs(i / pool0.length - 0.5); // 모양 다름 > 섹션 다름 > 중간쯤
  const out = [];
  for (let k = 0; k < 2 && pool0.length; k++) {
    let bi = 0, bs = -1e9; pool0.forEach((u, i) => { const v = sc(u, i) - (out.some(o => shapeOf(o) === shapeOf(u)) ? 3 : 0) - (out.some(o => sectionOf(o) === sectionOf(u)) ? 1 : 0); if (v > bs) { bs = v; bi = i; } });
    const u = pool0.splice(bi, 1)[0]; out.push(u); shapes.add(shapeOf(u)); secs.add(sectionOf(u));
  }
  return out;
}
async function verifyMore(R, samples, arts, getArt) {
  const urls = pickExtra(arts.filter(u => !(R.junkUrls || []).includes(u)), samples, R.best && R.best.N); // 테스트·빈 기사는 다시 넣지 않는다
  if (!urls.length) return;
  LOG(`나머지 ${urls.length}건(모양·섹션이 다른 기사)에 같은 XPath로 확인 → 기사 총 ${samples.length + urls.length}건`);
  const ex = (await pool(urls, 2, getArt)).filter(s => s && s.doc && s.status === 200);
  if (!ex.length) return;
  R.extraSamples = ex.map(s => s.url); R.samples = R.samples.concat(R.extraSamples); R.fieldWarns = []; R._exDocs = ex;
  const nonEmpty = v => (v || []).some(x => String(x || '').trim());
  const all = samples.concat(ex);
  // 기사 페이지가 맞는지 (제목 메타나 h1이 있는지) — 404·공지 페이지에 경고를 띄우지 않게
  const isArtPage = s => !!(s.doc.querySelector('meta[property="og:title"],meta[name="title"]') || s.doc.querySelector('h1,h2,h3'));
  for (const f of R.fields) {
    if (!f.sel || f.sel.rendered || f.sel.type === 'cfemails' || !f.sel.per) continue;
    const xs = contentRowsOf(f);
    const exVals = ex.map(s => { const v = []; xs.forEach(x => v.push(...xp(s.doc, x).vals)); return v; });
    f.sel.per = f.sel.per.concat(exVals.map(v => v)); // 결과 표에 4·5번째 기사로 보인다
    const baseOk = f.sel.per.slice(0, samples.length).every(nonEmpty);
    const must = ['title', 'inserted', 'content'].includes(f.field) || baseOk; // 기자명·분류·메일은 3건 모두 있었을 때만
    const fail = ex.filter((s, i) => !nonEmpty(exVals[i]) && isArtPage(s));
    if (!must || !fail.length || f.field === 'email') continue; // 이메일은 기사마다 없을 수 있어 경고하지 않는다
    // 실패한 기사만으로 다시 찾아 본다
    const dyn = dynamicCandidates(fail);
    let b = pickField(f.field, [...new Set([...(T[f.field] || []), ...(dyn[f.field] || []).filter(x => x !== 'CF')])], fail);
    if (!b) { const fb = fallbackField(f.field, fail, R); if (fb) b = fb.sel; }
    if (!b && f.field === 'content') { const g = contentBoxGuess(fail); if (g) b = { xpath: g }; }
    const w = { field: f.field, label: f.label, urls: fail.map(s => s.url), now: f.sel.xpath, msg: `${f.label}: 추가로 확인한 기사 ${ex.length}건 중 ${fail.length}건에서 값이 비었습니다 → 기사 형태가 두 가지 이상일 수 있습니다.` };
    if (b && b.xpath && b.xpath !== f.sel.xpath) {
      const onBase = samples.some(s => nonEmpty(xp(s.doc, b.xpath).vals));
      if (f.field === 'content') {
        // 본문은 줄을 하나 더 넣는 방식 (기존 기사에서 같이 잡히면 본문이 두 번 들어가므로 그때는 안내만)
        if (!onBase) { w.suggest = b.xpath; w.how = '추출정보 content 줄을 하나 더 추가해서 이 값을 넣으세요 (기존 줄은 그대로). 기존 기사에서는 빈 값이라 섞이지 않습니다.'; }
        else { w.suggest = b.xpath; w.how = '이 값은 기존 기사에서도 본문을 잡아 두 줄을 같이 쓰면 본문이 겹칩니다 → 두 형태를 구분하는 조건을 직접 확인하세요.'; w.risky = true; }
      } else {
        const uni = f.sel.xpath + ' | ' + b.xpath;
        const same = samples.every(s => { const a = xp(s.doc, f.sel.xpath).vals[0], u2 = xp(s.doc, uni).vals[0]; return String(a || '') === String(u2 || ''); });
        w.suggest = same ? uni : b.xpath;
        w.how = same ? '기존 값 대신 이 값을 넣으세요 (기존 기사는 같은 값, 다른 형태 기사도 값이 나옵니다).' : '두 값을 합치면 기존 기사의 값이 바뀌어서, 이 값은 다른 형태 기사 전용입니다 → 같은 항목 줄을 하나 더 추가해서 넣는 것을 검토하세요.';
        if (!same) w.risky = true;
      }
      w.check = all.map(s => ({ url: s.url, v: (xp(s.doc, f.field === 'content' ? b.xpath : w.suggest).vals.filter(x => String(x || '').trim())[0] || '').toString().slice(0, 60) }));
    } else w.how = '다른 형태 기사에서 쓸 만한 위치를 자동으로 찾지 못했습니다 → 아래 기사 주소를 열어 직접 확인하세요.';
    R.fieldWarns.push(w);
  }
}
// 본문 앞·뒤 문단 중 기사 여러 건에 똑같이 들어 있는 문장 (매체 소개·저작권·후원 안내 등, 제외 규칙 목록에 없는 새 문구도 잡힘)
// 본문 상자 추정 (다른 형태 기사용): 글자 덩어리(문단)의 70% 이상을 품은 가장 안쪽 상자(id·class 있고 문서에 하나뿐)
//   예) 비즈니스포스트 인물 기사: 섹션 div 6개(article-html-boundary)를 품은 상자 → 그 상자//p 또는 //text()
function contentBoxGuess(docs) {
  const d = docs[0].doc; if (!d || !d.body) return null;
  const len = el => el.textContent.replace(/\s+/g, '').length;
  const own = el => [...el.childNodes].reduce((n, c) => n + (c.nodeType === 3 ? c.nodeValue.replace(/\s/g, '').length : 0), 0);
  const blocks = [...d.body.querySelectorAll('p,div,section,article,td')].filter(el => !fbInChrome(el) && !el.closest('a,script,style,nav,header,footer,aside') && (el.tagName === 'P' ? len(el) >= 30 : own(el) >= 60));
  const total = blocks.reduce((n, b) => n + (b.tagName === 'P' ? len(b) : own(b)), 0); if (total < 200) return null;
  let best = null, bestLen = 1e12;
  for (const el of d.body.querySelectorAll('[id],[class]')) {
    if (fbInChrome(el)) continue;
    const cov = blocks.filter(b => el.contains(b)).reduce((n, b) => n + (b.tagName === 'P' ? len(b) : own(b)), 0);
    if (cov < total * 0.7) continue;
    const L = len(el); if (L < bestLen) { const p = fbPath(el); if (p && xp(d, p).nodes.length === 1) { best = { el, p }; bestLen = L; } }
  }
  if (!best) return null;
  const pLen = blocks.filter(b => best.el.contains(b) && b.tagName === 'P').reduce((n, b) => n + len(b), 0);
  const tail = pLen >= total * 0.6 ? '//p' : '//text()';
  const x = best.p + tail;
  return docs.every(s => xp(s.doc, x).vals.some(v => String(v || '').trim().length >= 20)) ? x : null;
}
function repeatCheck(R, docs, nBase) {
  const cf = R.fields.find(f => f.field === 'content'); if (!cf || !cf.sel || !cf.sel.per) return;
  if (docs) { try { repeatAuto(R, cf, docs, nBase); } catch (e) { } } // 자동으로 뺀 뒤 남은 반복 문장은 아래에서 경고
  const per = cf.sel.per.filter(v => (v || []).some(x => String(x || '').trim()));
  if (per.length < 3) return;
  const norm = x => String(x || '').replace(/\s+/g, ' ').trim();
  const cnt = new Map();
  // 보통은 8글자 이상 문장만 보지만, 맨 처음·맨 끝 줄은 "(끝)"처럼 짧아도 본다 (예: 레슬미디어 — 3글자라 v69~v72에서는 경고가 안 떴음)
  per.forEach(v => { const all = v.map(norm).filter(x => x.replace(/\s/g, '').length >= 2), ps = all.filter(x => x.length >= 8); new Set([...ps.slice(0, 2), ...ps.slice(-2), all[0], all[all.length - 1]].filter(Boolean)).forEach(t => cnt.set(t, (cnt.get(t) || 0) + 1)); });
  const need = Math.max(3, Math.ceil(per.length * 0.6));
  const reps = [...cnt.entries()].filter(([t, n]) => n >= need && t.length <= 300).map(([t]) => t);
  if (!reps.length) return;
  const key = t => t.replace(/["<>]/g, ' ').trim().slice(0, 15).trim();
  const conds = reps.map(t => t.length < 20 ? `(contains(.,"${key(t)}") and string-length(.)<${t.length + 5})` : `contains(.,"${key(t)}")`); // 짧은 줄은 길이 조건도 (본문 문장 속 같은 글자는 남게)
  const x = cf.sel.xpath;
  // 단순한 경로(//…/p, //…/text())면 끝에 조건을 붙인 값을 제안, 복잡한 식이면 조건만 보여 준다
  const simple = !/\||substring|concat|\[not\(/.test(x) && /\/(p|text\(\)|div|span|li)(\[[^\]]*\])?$/.test(x);
  R.fieldWarns = R.fieldWarns || [];
  R.fieldWarns.push({ field: 'content', label: '본문', kind: 'repeat', msg: `본문: 기사 ${per.length}건 중 ${need}건 이상에 똑같이 들어 있는 문장이 ${reps.length}개 있습니다 → 매체 소개·저작권·후원 안내처럼 기사 내용이 아니면 빼야 합니다.` + ((R.repeatEditorial || []).some(t => reps.includes(t)) ? ' (편집자 주·연재 소개로 보이는 문단은 기사 일부일 수 있어 자동으로 빼지 않았습니다)' : ''),
    reps: reps.slice(0, 5).map(t => t.slice(0, 120)), now: x, suggest: simple ? `${x}[not(${conds.join(' or ')})]` : `[not(${conds.join(' or ')})]`, how: simple ? '기사 내용이 아니면 content 값을 이 값으로 바꾸세요 (그 문단이 통째로 빠집니다).' : 'content 식이 복잡해서 붙일 조건만 드립니다 → 단락을 고르는 부분 끝에 붙이세요.', risky: !simple });
}
// 반복 문단 자동 빼기 (안전할 때만): 분석 기사 3건 모두의 앞 2·끝 3 문단에 글자까지 같은 문단이 있고,
//   ① 조건은 항상 문단 길이 제한까지 넣어 만들고 ② 기사마다 빼기 전·후를 비교해 정확히 그 문단만 빠지며 ③ 조건을 만들 때 안 쓴 추가 기사 2건에서도 똑같이
//   그 문단만 빠질 때만 content에 바로 넣는다. 편집자 주·연재 소개처럼 기사 일부일 수 있는 문단은 자동으로 빼지 않고 경고만 (아래 repeatCheck)
const EDITORIAL_RE = /편집자\s*주|편집자\s*註|\[\s*(연재|기획|시리즈)|연재를\s*(시작|마치)|회에\s*걸쳐|시리즈를|연재합니다|소개합니다\s*$|^\s*※\s*이\s*기사는/;
function repeatAuto(R, cf, docs, nBase) {
  const x = cf.sel.xpath;
  if (!nBase || nBase < 3 || docs.length < nBase + 2) return false;
  if (/\||substring|concat|\[not\(/.test(x) || !/\/(p|text\(\)|div|span|li)(\[[^\]]*\])?$/.test(x)) return false;
  const titles = docs.map(s => ((s.doc.querySelector('meta[property="og:title"]') || {}).content || s.doc.title || '').trim());
  if (new Set(titles).size !== docs.length) return false;
  const norm = t => String(t || '').replace(/\s+/g, ' ').trim();
  const valsOf = (d, xx) => xp(d, xx).vals.map(norm).filter(t => t.replace(/\s/g, '').length >= 2);
  const before = docs.map(s => valsOf(s.doc, x));
  const base = before.slice(0, nBase);
  if (base.some(v => v.length < 3)) return false;
  const cnt = new Map();
  base.forEach(v => new Set(v.filter((t, i) => t.length >= 8 && (i < 2 || i >= v.length - 3))).forEach(t => cnt.set(t, (cnt.get(t) || 0) + 1)));
  let reps = [...cnt].filter(([t, k]) => k === nBase && t.length <= 300).map(([t]) => t);
  if (!reps.length) return false;
  const edit = reps.filter(t => EDITORIAL_RE.test(t)); reps = reps.filter(t => !EDITORIAL_RE.test(t));
  if (edit.length) { R.repeatEditorial = edit; }
  if (!reps.length) return false;
  const conds = [];
  for (const t of reps) {
    const tok = (t.replace(/["\u201c\u201d<>]/g, ' ').split(LIT_BAD).map(z => z.trim()).find(z => z.length >= 6) || '').slice(0, 20).trim();
    if (tok.length < 6) return false;
    conds.push(`(contains(.,"${tok}") and string-length(.)<${t.length + 10})`);
  }
  const nx = `${x}[not(${conds.join(' or ')})]`;
  // 빼기 전·후 비교: 빠진 것이 정확히 반복 문단뿐이고, 나머지 문단은 순서까지 그대로
  const exact = i => { const b = before[i], a = valsOf(docs[i].doc, nx); const kept = b.filter(t => !reps.includes(t)); return a.length === kept.length && a.every((t, k) => t === kept[k]) && b.length > a.length && a.join('').length >= 50; };
  for (let i = 0; i < nBase; i++) if (!exact(i)) return false;
  const held = docs.slice(nBase).map((s, k) => nBase + k).filter(i => before[i].some(t => reps.includes(t)));
  if (held.length < 2 || !held.every(exact)) return false;
  // 추가 기사 중 반복 문단이 없는 기사는 아무것도 안 빠져야 한다
  if (!docs.slice(nBase).every((s, k) => { const i = nBase + k; return held.includes(i) || valsOf(s.doc, nx).join('\n') === before[i].join('\n'); })) return false;
  const sel = pickField('content', [nx], docs.slice(0, nBase));
  if (!sel) return false;
  const exVals = docs.slice(nBase).map(s => xp(s.doc, nx).vals);
  cf.sel = { ...cf.sel, xpath: nx, per: sel.per.concat(exVals) };
  cf.notes = [...(cf.notes || []), `기사마다 똑같이 붙는 문단 ${reps.length}개를 뺐습니다 (분석 기사 ${nBase}건 + 추가 기사 ${held.length}건에서 그 문단만 빠지는 것 확인): ${reps.slice(0, 3).map(t => '"' + t.slice(0, 30) + (t.length > 30 ? '…' : '') + '"').join(', ')}`];
  R.repeatAuto = { reps: reps.map(t => t.slice(0, 120)), from: x, to: nx, held: held.length };
  return true;
}
// 파싱 링크 확인: 허용 도메인(www 포함)과 다른 링크, 세션값이 붙은 링크
function parseLinkCheck(R) {
  const b = R.best; if (!b || !b.articleLinks || !b.articleLinks.length) return;
  const L = b.articleLinks.slice(0, b.N || 60), host = noWww(R.homeHost || '');
  const off = L.filter(u => { try { return noWww(new URL(u).host) !== host; } catch (e) { return true; } });
  if (off.length) R.warns.push(`파싱 링크로 뽑히는 기사 ${L.length}건 중 ${off.length}건의 도메인이 홈페이지와 다릅니다 (예: ${off[0]}) → 허용 도메인에 없으면 그 기사는 수집되지 않습니다.`);
  const ses = L.filter(u => /[?&;](PHPSESSID|jsessionid|sessionid|sid|sess)=/i.test(u));
  if (ses.length) R.warns.push(`파싱 링크 기사 주소에 세션값이 붙어 있습니다 (예: ${ses[0]}) → 같은 기사가 다른 주소로 중복 매핑될 수 있으니 비교 제외키를 확인하세요.`);
}
// 본문이 숨은 입력칸(<textarea style="display:none">)이나 템플릿에 들어 있고, 페이지가 열린 뒤 스크립트가 화면 상자로 옮겨 그리는 사이트
// (예: 여약사신문 netfu: textarea#news_textarea → jQuery('#news_detail').html(...))
// 크롤러(lxml)는 textarea 안을 글자로만 읽으므로 AJAX(Article)가 필요하다. 숨은 칸의 내용을 화면 상자에 넣어 XPath를 미리 확인한다.
// 메타 제목(og:title·<title>) 뒤에 " > 뉴스 | 매체명-슬로건"처럼 게시판·사이트 이름이 붙어 있으면, 기사 화면의 제목 요소를 쓴다
//   예) 파이브틸뉴스: og:title "집행유예 제도는 … > 뉴스 | 파이브틸뉴스-세상을 향한 따뜻한 잔소리" → //div[@class="rb_bbs_wrap"]/h2
function titleWithoutSuffix(R, samples) {
  const norm0 = t => String(t || '').replace(/\s+/g, '').toLowerCase();
  const out = R.fields.find(f => f.field === 'title');
  if (!out || !out.sel || !/\/\/(meta|title)\b/.test(out.sel.xpath) || samples.length < 1) return;
  const vals = out.sel.per.map(v => String((v || [])[0] || '').replace(/\s+/g, ' ').trim());
  if (vals.some(v => !v)) return;
  // 기사마다 같은 꼬리 (구분자 " > ", " | ", " - ", " :: " 뒤, 또는 붙여 쓴 ":매체명" "|매체명")
  let suf = '';
  if (vals.length > 1) { let k = 0; const a = vals[0]; while (k < a.length && vals.every(v => v.length > k && v[v.length - 1 - k] === a[a.length - 1 - k])) k++; suf = a.slice(a.length - k); const m = suf.match(/(\s(>|\||-|::|·|–)\s|\s?(::|:|\|)\s?)\S.*$/); suf = m && m[0].length >= 4 ? m[0] : ''; }
  const site = siteNameOf(samples);
  const cut = v => { if (suf && v.endsWith(suf)) return v.slice(0, -suf.length).trim(); if (site) { const i = v.search(new RegExp('(\\s(>|\\||-|::|·|–)\\s|\\s?(::|:|\\|)\\s?)[^>|]*' + site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); if (i > 10) return v.slice(0, i).trim(); } return null; };
  // 앞머리 "[매체명] "도 같다 (예: sj상주시대 og:title "[sj 상주시대] 상주시 신흥동 목요회, …") — 모든 기사에 똑같이 붙은 괄호 머리만
  const pm = vals[0].match(/^\s*[\[［【(]([^\]］】)]{2,20})[\]］】)]\s*/), pre = pm && vals.every(v => v.startsWith(pm[0])) && (!site || norm0(pm[1]).includes(norm0(site).slice(0, 4)) || vals.length > 1) ? pm[0] : '';
  const heads = vals.map(v => { const c = cut(v); const b = c || (pre ? v : ''); return pre && b.startsWith(pre) ? b.slice(pre.length).trim() : c; });
  if (heads.filter(Boolean).length < Math.max(1, Math.ceil(samples.length * 2 / 3))) return;
  const norm = t => String(t || '').replace(/\s+/g, ' ').trim();
  const cands = [];
  samples.forEach((s, i) => {
    const h = heads[i]; if (!h) return;
    s.doc.querySelectorAll('h1,h2,h3,h4,strong,div,p,span,td,b').forEach(el => { if (el.children.length > 2 || fbInChrome(el)) return; if (norm(el.textContent) === h) { const x = fbPath(el); if (x) cands.push(x); } });
  });
  const tried = [...new Set(cands)].sort((a, b) => cands.filter(x => x === b).length - cands.filter(x => x === a).length);
  if (pre) tried.push('//meta[@itemprop="name"]/@content', '//meta[@name="title"]/@content'); /* 화면 제목이 스크립트로 그려지는 사이트는 머리 없는 메타 제목 */
  for (const x of tried) {
    const sel = pickField('title', [x], samples);
    if (!sel) continue;
    const okN = sel.per.filter((v, i) => heads[i] && norm((v || [])[0]) === heads[i]).length;
    if (okN < Math.max(1, Math.ceil(samples.length * 2 / 3))) continue;
    const tail = pre && !suf ? pre : (suf || vals[0].slice(heads[0] ? heads[0].length : 0));
    out.sel = sel; out.notes = [`메타 제목 ${pre && !suf ? '앞' : '뒤'}에 "${tail.trim()}"가 붙어 있어 ${/^\/\/meta/.test(x) ? '그 머리가 없는 제목' : '기사 화면의 제목'}(${x})을 씁니다.`];
    lxmlGuard(out, samples);
    return;
  }
}

// 마무리 손질
//  · title이 //h1처럼 태그만이면, 그 요소의 class로 좁힌다 (페이지에 h1이 더 생겨도 안전) 예) //h1 → //h1[@class="art-title"]
//  · email이 문서 전체에서 잡은 Cloudflare 이메일이면 본문 상자 안의 것으로 좁힌다 (하단 대표 메일 대신 기자 메일)
function tidyFields(R, samples) {
  const F = f => R.fields.find(o => o.field === f && o.sel);
  // author: meta 저자 태그가 모든 기사에 하나씩 있고, 값이 기자 이름이거나 매체명(기자 없는 기사)뿐이면 meta를 쓴다 (지침: meta 값이 있으면 활용)
  //   기사 화면 요소에서 매체명을 빼는 조건을 붙인 것보다 단순하다. 화면 요소로 이미 잡았으면 이름이 서로 맞을 때만 바꾼다.
  //   예) 경남여성신문: //p[@class="info_copy"][not(contains(.,"여성신문"))] → //meta[@property="article:author"]/@content ("김미향리포터" / 기자 없는 기사는 "여성신문")
  { const au = R.fields.find(o => o.field === 'author');
  if (au && !(au.sel && /^\/\/meta\[/.test(au.sel.xpath))) {
    const site = siteNameOf(samples) + ' ' + samples.map(s => s.doc.title || '').join(' ');
    const isMedia = n => /(신문|뉴스|일보|미디어|방송|타임즈|저널|매거진|편집|관리자|admin|news|media|times|press)/i.test(n) || (site.trim() && site.includes(n));
    for (const mx of ['//meta[@property="article:author"]/@content', '//meta[@name="author"]/@content']) {
      const mv = samples.map(s => xp(s.doc, mx).vals.map(v => String(v).trim()).filter(Boolean));
      if (mv.some(v => v.length !== 1)) continue; // 없는 기사가 있거나 여러 개(중복)면 쓰지 않는다
      const names = mv.map(v => v[0]), real = names.map((n, i) => isMedia(n) ? null : i).filter(i => i !== null);
      if (!real.length || names.some(n => n.length > 20 || /[\/@:.]|https?/.test(n) || !VALID.author([n]))) continue;
      if (au.sel) { const dv = samples.map(s => xp(s.doc, au.sel.xpath).vals.join(' ').replace(/\s+/g, ' ')); if (!real.every(i => !dv[i] || dv[i].includes(names[i].replace(/\s*기자$/, '')))) continue; }
      au.notes = [...(au.notes || []), au.sel ? `기사 화면(${au.sel.xpath}) 대신 meta 저자 태그를 씁니다 (기자 이름이 같고, 기자 없는 기사는 매체명).` : 'meta 저자 태그에 기자 이름이 있어 씁니다 (기자 없는 기사는 매체명).'];
      au.sel = { ...(au.sel || {}), xpath: mx, type: 'author', per: mv }; au.why = []; break;
    }
  } }
  const t = F('title');
  if (t && /^\/\/h[1-4]$/.test(t.sel.xpath)) {
    const cls = samples.map(s => { const n = xp(s.doc, t.sel.xpath).nodes[0]; return n && n.getAttribute && (n.getAttribute('class') || '').trim(); });
    if (cls[0] && cls.every(c => c === cls[0]) && !/["\[\]:()&%=!@#]/.test(cls[0])) {
      const x = `${t.sel.xpath}[@class="${cls[0]}"]`;
      if (samples.every(s => xp(s.doc, x).vals[0] === xp(s.doc, t.sel.xpath).vals[0])) t.sel = { ...t.sel, xpath: x };
    }
  }
  // inserted가 //time/@datetime인데 페이지에 <time>이 여러 개면(옆 최신기사 목록 등) 첫 <time>이 기사 날짜라는 보장이 없다
  //   → 첫 <time>을 감싼 칸 기준으로 좁힌다 (예: K-Study Times //div[contains(@class,"article-meta_row")]/time[1]/@datetime)
  const tm = F('inserted');
  if (tm && /^\/\/time(\/@datetime)?$/.test(tm.sel.xpath) && samples.some(s => s.doc.querySelectorAll('time').length > 1)) {
    const t0 = samples[0].doc.querySelector('time'), par = t0 && t0.parentElement, pp = par && (fbPath(par) || fbPathStyle(par));
    if (pp) {
      const x = `${pp}/time[1]${/@datetime$/.test(tm.sel.xpath) ? '/@datetime' : ''}`;
      const per = samples.map(s => xp(s.doc, x).vals.slice(0, 1));
      if (per.every((v, i) => v.length && v[0] === (xp(samples[i].doc, tm.sel.xpath).vals[0] || ''))) { tm.sel = { ...tm.sel, xpath: x, per }; tm.notes = [...(tm.notes || []), '페이지에 <time>이 여러 개(옆 기사 목록 등)라, 기사 정보 칸의 첫 <time>으로 좁혔습니다.']; }
    }
  }
  // 화면의 날짜가 실제 게시 시각(ld+json datePublished)보다 하루 이상 늦으면 지면 발행일(예정일)이다 → 실제 게시 시각을 쓴다
  //   (예: 신앙신보 화면 "발행일 2026-12-20" / 실제 업로드 2026-12-18T14:27:06+09:00)
  const pd = F('inserted');
  if (pd && !/ld\+json/.test(pd.sel.xpath)) {
    const lx = (dynamicCandidates(samples).inserted || []).find(x => /ld\+json/.test(x));
    if (lx) {
      const cur = samples.map(s => parseDate(xp(s.doc, pd.sel.xpath).vals[0] || '')), ldv = samples.map(s => parseDate(xp(s.doc, lx).vals[0] || ''));
      if (cur.every(Boolean) && ldv.every(Boolean) && cur.some((c, i) => c - ldv[i] >= DAY) && cur.every((c, i) => c - ldv[i] > -3600e3)) {
        const old = pd.sel.xpath; pd.sel = { ...pd.sel, xpath: lx, per: samples.map(s => xp(s.doc, lx).vals.slice(0, 1)) };
        pd.notes = [`화면 날짜(${old} → ${xp(samples[0].doc, old).vals[0]})가 실제 게시 시각(${xp(samples[0].doc, lx).vals[0]})보다 하루 이상 늦어(지면 발행일) ld+json의 게시 시각을 씁니다.`];
      }
    }
  }
  // 게재시간이 "2026-12-10 오후 3:49:28 | 지면 발행 …"처럼 오전/오후 12시간 표기면 크롤러가 오후를 못 읽어 새벽 시간으로 들어갈 수 있다
  //   → " 오" 앞의 날짜만 쓴다 (예: 월간 사인문화) substring-before(…," 오")
  const ampm = F('inserted');
  if (ampm && !/^(substring|concat)/.test(ampm.sel.xpath)) {
    const vs = samples.map(s => xp(s.doc, ampm.sel.xpath).vals[0] || '');
    if (vs.filter(Boolean).length && vs.filter(Boolean).every(v => /\d{4}[-.\/]\d{1,2}[-.\/]\d{1,2}\s*오[전후]\s?\d/.test(v))) {
      const x = `substring-before(${ampm.sel.xpath}," 오")`;
      if (samples.every(s => !vs[samples.indexOf(s)] || /^\d{4}[-.\/]\d{1,2}[-.\/]\d{1,2}$/.test(xp(s.doc, x).vals[0] || ''))) { ampm.sel = { ...ampm.sel, xpath: x, per: samples.map(s => xp(s.doc, x).vals) }; ampm.notes = [...(ampm.notes || []), '오전/오후 12시간 표기라 시간이 잘못 들어갈 수 있어 날짜만 씁니다 (" 오" 앞까지).']; }
    }
  }
  // 이메일이 하단(footer) 대표 메일뿐이면 넣지 않는다 (지침: 기자 이메일이 아님) 예) TCG뉴스 news@tcgnews.kr
  const e0 = F('email');
  if (e0 && samples.length > 1) {
    const nodes = samples.map(s => xp(s.doc, e0.sel.xpath).nodes.map(n => n.nodeType === 2 ? n.ownerElement : n.nodeType === 3 ? n.parentElement : n).filter(Boolean));
    const vals = samples.map(s => xp(s.doc, e0.sel.xpath).vals.join(' '));
    // 모든 기사에서 같은 주소이고, 그 주소가 사이트 하단(footer)에도 있으면 매체 대표 메일 (기사 아래·옆 상자에 같은 주소가 또 있어도)
    const addr = (vals[0].match(/[\w.-]+@[\w-]+\.[\w.]+/) || [''])[0];
    const inFoot = addr && samples.every(s => [...s.doc.querySelectorAll('footer, [class*="footer"], [id*="footer"]')].some(f => f.textContent.includes(addr) || f.innerHTML.includes('mailto:' + addr)));
    // 본문 상자 안에 있는 이메일은 기자 이메일로 본다 (예: 인슈시그널 본문 끝 "김성원 기자 [이메일]")
    const cs = F('content'), cm = cs && (cs.sel.base || cs.sel.xpath).match(/^(\/\/[^|]*?)\/{1,2}(p|text\(\)|div)(\[|$| )/);
    // 이메일 칸에 기자 이름이 같이 적혀 있으면("안종두 기자 (ginews@naver.com)") 기자 이메일로 본다 — 1인 매체라 대표 메일과 같아도 (예: 거제인터넷뉴스 p.info_copy)
    const au0 = F('author'), aName = au0 ? ((xp(samples[0].doc, au0.sel.xpath).vals[0] || '').replace(/\s*(기자|특파원|에디터|편집국장|국장)\s*$/, '').trim()) : '';
    const withName = aName.length >= 2 && /^[가-힣]{2,5}$/.test(aName) && nodes.every(ns => ns.some(n => (n.textContent || '').includes(aName) && (n.textContent || '').length <= 80 && !(n.closest && n.closest('footer,[class*="footer" i],[id*="footer" i]'))));
    const inBody = withName || (cm && samples.some((s, i) => { const box = xp(s.doc, cm[1]).nodes[0]; return box && nodes[i].some(n => box.contains(n)); }))
      || nodes.some(ns => ns.some(n => n.closest && n.closest('[class*="journalist" i],[class*="reporter" i],[class*="byline" i],[class*="writer" i],[class*="author" i],[id*="reporter" i],[id*="writer" i]'))); // 기자 칸 안의 이메일도 기사 이메일로 본다 (대소문자 무시: article_pressByline__tGe27)
    // 같은 주소가 기사 쪽(기자명과 함께·기자 칸·기사 영역)에도 게재돼 있으면 그 위치로 바꾼다 (예: 뉴스업미디어 div.art_more "정재동 기자(newsupmedia@naver.com)")
    const nearArt = (() => {
      if (!addr) return null;
      const foot = el => el.closest('footer,[class*="footer" i],[id*="footer" i]');
      const els = [...samples[0].doc.querySelectorAll('a,span,div,p,li,em,strong,dd,b')].filter(el => !foot(el) && el.textContent.includes(addr) && el.textContent.replace(/\s+/g, ' ').trim().length <= 120
        && ((aName.length >= 2 && el.textContent.includes(aName)) || el.closest('[class*="journalist" i],[class*="reporter" i],[class*="byline" i],[class*="writer" i],[class*="author" i],[id*="reporter" i],[id*="writer" i],article,[class*="article" i],[id*="article" i]')));
      const depth = e => { let n = 0; while (e.parentElement) { n++; e = e.parentElement; } return n; };
      for (const el of els.sort((a, b) => depth(b) - depth(a))) {
        const tag = el.tagName.toLowerCase(), id = el.getAttribute('id'), cl = (el.getAttribute('class') || '').trim(), par = el.parentElement, pcl = par && (par.getAttribute('class') || '').trim();
        const x = id && !/"|\d{4,}/.test(id) ? `//${tag}[@id="${id}"]` : cl && !/"/.test(cl) ? `//${tag}[@class="${cl}"]` : pcl && !/"/.test(pcl) ? `//${par.tagName.toLowerCase()}[@class="${pcl}"]/${tag}` : null;
        if (!x) continue;
        const per = samples.map(s => xp(s.doc, x)); if (per.some(r => !r.ok || r.nodes.length !== 1) || !per.every(r => /@[\w-]+\./.test(r.vals.join(' ')))) continue;
        if (per.some((r, i) => r.nodes.some(n => foot(n.nodeType === 1 ? n : n.parentElement)))) continue;
        return { x, per: per.map(r => r.vals) };
      }
      return null;
    })();
    const footOnly = !inBody && new Set(vals).size === 1 && nodes.every(ns => ns.length) && (inFoot || nodes.every(ns => ns.every(n => fbInChrome(n))));
    if (footOnly && nearArt) { e0.sel = { ...e0.sel, xpath: nearArt.x, per: nearArt.per }; e0.notes = [`하단(푸터) 대표 메일과 같은 주소지만 기사 쪽(${nearArt.x})에도 게재돼 있어 그 위치로 넣었습니다.`]; }
    else if (footOnly) {
      e0.notes = [`대표 메일만 있어 email 비움 → 하단(푸터)의 ${((vals.find(Boolean) || '').match(/[\w.-]+@[\w-]+\.[\w.]+/) || [''])[0] || '대표 메일'}뿐이라 넣지 않았습니다 (기자 이메일 아님).`]; e0.sel = null; e0.why = ['기사 본문·기자 영역에 이메일이 없습니다.'];
    }
  }
  // 제보·광고·구독 안내 상자의 메일(예: 담양매일신문 "제보받습니다 … dymnews@naver.com")과
  //   매체 이름으로 된 공용 메일(예: 넥스트인사이트뉴스 nextinsight.news@gmail.com — 모든 기사가 같은 주소)은 기자 이메일이 아니다
  const e1 = F('email');
  if (e1) {
    const nodes = samples.map(s => xp(s.doc, e1.sel.xpath).nodes.map(n => n.nodeType === 2 ? n.ownerElement : n.nodeType === 3 ? n.parentElement : n).filter(Boolean));
    const vals = samples.map(s => xp(s.doc, e1.sel.xpath).vals.join(' '));
    const addr = ((vals.find(Boolean) || '').match(/[\w.-]+@[\w-]+\.[\w.]+/) || [''])[0].toLowerCase();
    const reporterBox = n => n.closest && n.closest('[class*="journalist" i],[class*="reporter" i],[class*="byline" i],[class*="writer" i],[class*="author" i],[id*="reporter" i],[id*="writer" i]'); // 대소문자 무시 (예: article_pressByline__tGe27)
    const notice = n => { let c = n; for (let i = 0; i < 4 && c; i++, c = c.parentElement) { const t = c.textContent.replace(/\s+/g, ' '); if (t.length > 300) break; if (/제보|광고\s?문의|광고\s?안내|구독\s?(신청|안내|문의)|후원\s?(안내|계좌)/.test(t) || (c.tagName === 'A' && /report|jebo|contact/i.test(c.getAttribute('href') || ''))) return true; } return false; };
    const flat = nodes.flat();
    let why = '';
    if (flat.length && flat.every(n => !reporterBox(n) && notice(n))) why = `제보·광고 안내 상자의 메일(${addr})이라 넣지 않았습니다 (기자 이메일 아님).`;
    // 매체 이름 메일이라도 기사와 같이(기자 칸·기사 본문 영역 안에) 게재돼 있으면 그 기사의 이메일로 넣는다 (예: 남북경제신문 article.writer의 nknewsgroup@nknewsgroup.com)
    // 같은 주소가 하단과 기사 쪽에 둘 다 잡혔으면(페이지의 mailto 전부) 기사 쪽 하나로 좁히는 아래 단계에 맡긴다 (예: 헤일메리뉴스 기자명 옆 hailmary@hailmarynews.co.kr)
    else if (addr && samples.length > 1 && new Set(vals).size === 1 && !(flat.length && flat.some(n => n.closest && !n.closest('footer,[class*="footer" i],[id*="footer" i]') && (reporterBox(n) || n.closest('article,[class*="article-body" i],[class*="article-view" i],[id*="article-view" i],[class*="news-body" i]')))) && !(flat.length && flat.every(n => n.closest && !n.closest('footer,[class*="footer" i],[id*="footer" i]') && (reporterBox(n) || n.closest('article,[class*="article-body" i],[class*="article-view" i],[id*="article-view" i],[class*="news-body" i]'))))) {
      let host = ''; try { host = new URL(samples[0].url).host.replace(/^www\./, ''); } catch (e) { }
      const label = host.split('.')[0].toLowerCase(), local = addr.split('@')[0].replace(/[._-]/g, '');
      if (label.length >= 4 && (local === label || (local.length >= 6 && label.startsWith(local)) || (label.length >= 6 && local.startsWith(label)))) why = `모든 기사가 같은 매체 이름 메일(${addr})이라 넣지 않았습니다 (매체 공용 메일, 기자 이메일 아님).`;
    }
    if (why) { e1.notes = [`대표 메일만 있어 email 비움 → ${why}`]; e1.sel = null; e1.why = ['기사 본문·기자 영역에 기자 개인 이메일이 없습니다.']; }
  }
  // 이메일 XPath가 페이지의 mailto를 모두 잡아(제목 아래·기자 칸·하단 대표 메일) 주소가 여러 개 들어오면, 기자 이메일 한 곳만 가리키는 경로로 좁힌다
  //   예) 프랜사이트: //a[starts-with(@href,"mailto:")…]/@href → //span[@class="wmail"]/a/@href
  const em = F('email');
  if (em && /mailto/.test(em.sel.xpath) && !/^\/\/[a-z]+\[@(class|id)=/.test(em.sel.xpath)) {
    const addrs = x => samples.map(s => [...new Set(xp(s.doc, x).vals.map(v => v.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase()).filter(Boolean))]);
    // 주소가 여러 개이거나, 같은 주소라도 페이지 여러 곳(기자 칸 + 하단)에서 잡히면 기자 칸 한 곳으로 좁힌다 (예: K-Study Times p.article_pressByline)
    if (addrs(em.sel.xpath).some(a => a.length > 1) || samples.some(s => xp(s.doc, em.sel.xpath).vals.length > 1)) {
      const cands = new Set();
      samples.forEach(s => s.doc.querySelectorAll('a[href^="mailto:"]').forEach(a => { if ((fbInChrome(a) && !a.closest('[class*="byline" i],[class*="reporter" i],[class*="journalist" i],[class*="writer" i]')) || /\?/.test(a.getAttribute('href'))) return; const pp = a.parentElement && fbPath(a.parentElement); if (pp) cands.add(`${pp}/a/@href`); }));
      // 기사 아래 <footer> 안의 기자 칸(예: K-Study Times p.article_pressByline)도 후보로 보고, 기자 칸 이름인 후보를 먼저 고른다
      const BY = /byline|reporter|journalist|writer|author|wmail|email/i;
      const ok = [...cands].sort((a, b) => (BY.test(b) - BY.test(a)) || a.length - b.length).find(x => addrs(x).every(a => a.length === 1) && samples.every(s => xp(s.doc, x).vals.length === 1));
      if (ok) { em.sel = { ...em.sel, xpath: ok, per: samples.map(s => xp(s.doc, ok).vals) }; em.notes = [...(em.notes || []).filter(n => !/대표 메일로 보입니다/.test(n)), '페이지의 이메일 링크를 모두 잡으면 하단 대표 메일 등 여러 곳이 들어와, 기자 이메일 칸 한 곳으로 좁혔습니다.']; }
    }
  }
  // ld+json에서 잘라낸 긴 식보다 화면 요소가 같은 값을 주면 화면 요소를 쓴다 (짧고 읽기 쉬움)
  //   category가 ld+json에서 영문 슬러그("visa")로만 나오면 화면의 한글 분류("비자")를 쓴다 (예: K-Study Times)
  for (const fn of ['author', 'category']) {
    const f = F(fn); if (!f || !/ld\+json/.test(f.sel.xpath)) continue;
    const lv = samples.map(s => (xp(s.doc, f.sel.xpath).vals[0] || '').trim());
    const slug = fn === 'category' && lv.every(v => /^[a-z0-9-]+$/.test(v));
    for (const x of fbDomCands(fn, samples)) {
      const dv = samples.map(s => { const n = xp(s.doc, x).nodes[0]; return n && !fbInChrome(n) ? n.textContent.replace(/\s+/g, ' ').trim() : ''; });
      if (!dv.every(Boolean) || !VALID[fn](dv)) continue;
      if (dv.every((v, i) => v.replace(/\s?기자$/, '') === lv[i]) || (slug && dv.every(v => /[가-힣]/.test(v) && v.length <= 20))) {
        const old = f.sel.xpath; f.sel = { ...f.sel, xpath: x, per: samples.map(s => xp(s.doc, x).vals.slice(0, 1)) };
        f.notes = [slug ? `ld+json 분류가 영문 주소 이름("${lv[0]}")이라 화면의 한글 분류("${dv[0]}")를 씁니다.` : 'ld+json에서 잘라내는 긴 식 대신, 같은 값이 나오는 화면 요소를 씁니다.', ...(f.notes || []).filter(n => !/ld\+json에서 찾았습니다/.test(n))];
        break;
      }
    }
  }
  // 기자명이 워드프레스 계정 이름(소문자 영문 "lordlove", "gospel &#038; prayer")뿐이면 기자명이 아니다 (예: 복음기도신문) → 비운다
  const aw = F('author');
  if (aw) {
    const v = samples.map(s => (xp(s.doc, aw.sel.xpath).vals[0] || '').trim()).filter(Boolean);
    if (v.length && v.every(x => /&#0?\d+;/.test(x) || (/^[a-z0-9._\s-]+$/.test(x) && !/[가-힣A-Z]/.test(x)))) { aw.notes = [`기자명 비움 → ${aw.sel.xpath.length > 80 ? 'ld+json author' : aw.sel.xpath}가 "${v[0]}"처럼 사이트 계정 이름(소문자 영문)이라 기자명이 아닙니다.`]; aw.sel = null; aw.why = ['기사 화면에 기자명이 없습니다.']; }
  }
  // 카테고리로 이전/다음 글 이동 링크("Prev", "Next", "이전글")를 잡았으면 카테고리가 아니다 (예: 복음기도신문 elementor-post-navigation__prev) → 비운다
  const cn = F('category');
  if (cn) {
    const v = samples.map(s => (xp(s.doc, cn.sel.xpath).vals[0] || '').trim());
    if (/navigation|[_-]prev|[_-]next|pager|paging/i.test(cn.sel.xpath) || (v.filter(Boolean).length && v.filter(Boolean).every(x => /^(prev|next|previous|이전\s?글?|다음\s?글?)$/i.test(x)))) { cn.notes = [`카테고리 비움 → ${cn.sel.xpath}는 이전/다음 글 이동 링크("${v[0]}")라 카테고리가 아닙니다.`]; cn.sel = null; cn.why = ['기사 화면에 카테고리가 없습니다.']; }
  }
  // 기자명이 모든 기사에서 같은 고정값(편집국·편집부·매체명, meta author의 제작사 표기 "이병석, neue interactive, neu.kr")이면
  //   기사마다 실제 작성자가 나오는 곳(작성자 링크 rel=author·/author/ 주소, 기자 칸)을 찾는다 (예: 팩토스미디어 meta "팩토스미디어 편집국" → 작성자 링크 "박서연")
  const a0 = F('author');
  if (a0 && samples.length > 1) {
    const v = samples.map(s => (xp(s.doc, a0.sel.xpath).vals[0] || '').trim());
    const site = siteNameOf(samples);
    const credit = x => /,/.test(x) && /\b[\w-]+\.(kr|com|net|co|io)\b|interactive|design|studio|웹에이전시|제작/i.test(x);
    const desk = x => /편집국|편집부|편집팀|데스크|뉴스룸|관리자|운영자|admin|webmaster/i.test(x) || (site && x.replace(/\s/g, '').includes(site.replace(/\s/g, ''))) || credit(x);
    if (v[0] && v.every(x => x === v[0]) && desk(v[0])) {
      const tx = n => n.textContent.replace(/\s+/g, ' ').trim();
      const xs = ['//a[@rel="author"]', '//a[contains(@href,"/author/")]', ...fbDomCands('author', samples)];
      const pick = xs.find(x => { if (x === a0.sel.xpath) return false; const per = samples.map(s => { const n = xp(s.doc, x).nodes[0]; return n && !fbInChrome(n) ? tx(n) : ''; }); return per.filter(t => t && t.length <= 30 && VALID.author([t]) && !desk(t)).length >= Math.ceil(samples.length / 2); });
      if (pick) { const old = a0.sel.xpath; a0.sel = { ...a0.sel, xpath: pick, per: samples.map(s => xp(s.doc, pick).vals.slice(0, 1)) }; a0.notes = [`${old}는 모든 기사가 "${v[0]}"(고정값)이라, 기사마다 작성자가 나오는 곳으로 바꿨습니다.`]; }
      else if (credit(v[0])) { a0.notes = [`기자명 비움 → ${a0.sel.xpath}는 모든 기사가 "${v[0]}"(사이트 제작사 표기)이라 기자명이 아닙니다.`]; a0.sel = null; a0.why = ['기사 화면에 기자명이 없습니다.']; }
      else a0.notes = [...(a0.notes || []).filter(n => !/모든 기사가 같은 값/.test(n)), `모든 기사가 "${v[0]}"(편집국·매체명)입니다. 실제 기자명이 본문 끝 바이라인에만 있으면 직접 확인하세요.`];
    }
  }
  // 카테고리로 잡은 칸 바로 뒤가 "편집국 기자"·"○○ 전문기자"처럼 직함이면, 그 칸은 카테고리가 아니라 기자 이름 (예: 타타타 저널 <span>홍춘봉</span><span>편집국 기자</span>)
  //   author가 그 직함 칸을 잡고 있었다면 이름 칸으로 바꾼다
  const ca = F('category'), au = F('author');
  if (ca && /^\/\//.test(ca.sel.xpath)) {
    const pairs = samples.map(s => { const n = xp(s.doc, ca.sel.xpath).nodes[0]; const sib = n && n.nextElementSibling; return n && sib ? [n.textContent.trim(), sib.textContent.trim(), sib] : null; });
    if (pairs.every(p => p && /^[가-힣]{2,4}$/.test(p[0]) && /(기자|특파원|에디터|논설위원|통신원)$/.test(p[1]) && p[1].length <= 20)) {
      const roleX = au && au.sel.xpath;
      if (!au || samples.every((s, i) => (xp(s.doc, roleX).vals[0] || '').trim() === pairs[i][1])) {
        const fo = R.fields.find(o => o.field === 'author');
        if (fo) { fo.sel = { ...ca.sel, per: samples.map(s => xp(s.doc, ca.sel.xpath).vals) }; delete fo.why; fo.notes = ['기자 이름 칸입니다 (바로 뒤 칸은 "' + pairs[0][1] + '" 같은 직함). 직함이 따로 있어 "직책 없는 언론인 맵핑 허용"을 체크하세요.']; }
        ca.notes = ['기자 이름 칸이라 카테고리에서 뺐습니다.']; ca.sel = null; ca.why = ['기사 화면에서 카테고리를 찾지 못했습니다.'];
      }
    }
  }
  // 카테고리: meta 분류("경북뉴스")가 화면 위치 표시(홈 > 경북뉴스 > 경상북도) 안에 있고 그 뒤에 더 구체적인 분류가 있으면 그쪽을 쓴다 (예: 팩트코어뉴스)
  const cg = F('category');
  if (cg && /^\/\/meta/.test(cg.sel.xpath)) {
    const navs = new Map();
    samples.forEach((s, i) => {
      const mv = (xp(s.doc, cg.sel.xpath).vals[0] || '').trim(); if (!mv) return;
      s.doc.querySelectorAll('[class],[id]').forEach(el => {
        const nm = (el.getAttribute('class') || '') + ' ' + (el.id || ''); if (!/section|location|breadcrumb|crumb|navi|path|loc_|_loc|cate/i.test(nm) || fbInChrome(el)) return;
        const as = [...el.querySelectorAll(':scope > a, :scope > span > a, :scope > li > a')].map(a => a.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
        const k = as.indexOf(mv); if (k < 0 || k === as.length - 1 || as[as.length - 1].length > 20) return;
        const p = fbPath(el); if (!p) return; const x = `${p}/a[last()]`;
        if (!navs.has(x)) navs.set(x, 0); navs.set(x, navs.get(x) + 1);
      });
    });
    const best2 = [...navs].sort((a, b) => b[1] - a[1])[0];
    if (best2 && best2[1] >= Math.ceil(samples.length / 2)) {
      const x = best2[0], per = samples.map(s => xp(s.doc, x).vals.slice(0, 1));
      if (per.filter(v => v.length && VALID.category(v)).length >= Math.ceil(samples.length / 2)) { const old = cg.sel.xpath; cg.sel = { ...cg.sel, xpath: x, per }; cg.notes = [...(cg.notes || []), `화면 위치 표시의 마지막 분류라 meta 분류(${old})보다 구체적입니다.`]; }
    }
  }
  // 게재시간 값 가운데 "KST"가 끼어 있으면(2026-12-18KST13:34:09) 공백으로 바꿔 준다 (예: 아미나 스킨 itemprop datePublished)
  const ins = F('inserted');
  if (ins && !/^(concat|substring)/.test(ins.sel.xpath) && samples.every(s => /^\d{4}-\d\d-\d\dKST\d\d:\d\d/.test(xp(s.doc, ins.sel.xpath).vals[0] || ''))) {
    const X = ins.sel.xpath; const nx = `concat(substring-before(${X},"KST")," ",substring-after(${X},"KST"))`; ins.sel = { ...ins.sel, xpath: nx, per: samples.map(s => xp(s.doc, nx).vals) };
    ins.notes = [...(ins.notes || []), '원래 값이 2026-12-18KST13:34:09처럼 날짜와 시간 사이에 KST가 끼어 있어 공백으로 바꿨습니다.'];
  }
  // 제목 값이 어느 기사에서도 문서 <title>에 없는데(예: 분류 칸 "경남 NOW"), <title>에 들어 있는 다른 제목 칸이 있으면 그 칸으로
  //   예) 이슈앤경남 //p[contains(@class,"c_title")](분류) → //p[contains(@class,"p_title")] (<title>이슈앤경남 :: 기사 제목</title>)
  const tt = F('title');
  if (tt && samples.every(s => (s.doc.title || '').trim().length >= 10)) {
    const nz = v => String(v || '').replace(/\s+/g, ' ').trim();
    const inT = (s, v) => { const t = nz(v); return t.length >= 5 && nz(s.doc.title).includes(t.slice(0, 20)); };
    if (samples.every(s => !inT(s, xp(s.doc, tt.sel.xpath).vals[0]))) {
      const x = [...new Set(fbDomCands('title', samples))].find(x => x !== tt.sel.xpath && samples.every(s => inT(s, xp(s.doc, x).vals[0])));
      if (x) { const old = tt.sel.xpath; tt.sel = { ...tt.sel, xpath: x, per: samples.map(s => xp(s.doc, x).vals.slice(0, 1)) }; tt.notes = [...(tt.notes || []), `${old} 값이 문서 제목(<title>)에 없어, <title>에 들어 있는 칸으로 바꿨습니다.`]; }
    }
  }
  // 본문이 상자 통째(//div[@id="bo_v_con"])인데 상자 안 맨 끝에 저작권·기자 줄 칸(<div id="copyright">윤수연 (메일) 기자 ⓒ 상주일보 - 무단전재…)이 들어 있으면 그 칸만 뺀다
  { const c = F('content'), X = c && c.sel.xpath, m = X && X.match(/^\/\/(\w+)\[@(id|class)="([^"]+)"\]$/);
    if (m) {
      const kid = s => { const box = xp(s.doc, X).nodes[0]; if (!box || !box.children) return null; const k = [...box.children].reverse().find(e => e.textContent.trim()); if (!k) return null; const t = k.textContent.replace(/\s+/g, ' ').trim(); const at = k.id ? ['id', k.id] : (k.getAttribute('class') || '').trim() ? ['class', k.getAttribute('class').trim()] : null; return at && t.length <= 200 && /무단|재배포|ⓒ|©|copyright|저작권/i.test(t) ? at : null; };
      const ks = samples.map(kid), k0 = ks[0];
      if (k0 && ks.every(k => k && k[0] === k0[0] && k[1] === k0[1]) && !/"/.test(k0[1])) {
        const nx = `${X}/*[not(@${k0[0]}="${k0[1]}")] | ${X}/text()`;
        if (samples.every(s => xp(s.doc, nx).vals.join('').length >= 100)) { c.sel = { ...c.sel, xpath: nx, per: samples.map(s => xp(s.doc, nx).vals), base: X }; c.notes = [...(c.notes || []), `본문 상자 끝의 저작권·기자 줄 칸(@${k0[0]}="${k0[1]}")을 뺐습니다.`]; }
      }
    } }
  // 게재시간에 시각이 없으면(meta publishdate "2026-12-28" 등) 같은 날짜에 시각까지 있는 화면 칸이 있는지 본다 (지침: 가능하면 년월일 시분초)
  //   예) 중국망 한글판 //meta[@name="publishdate"]/@content → //span[@id="pubtime_baidu"] "송고시간：2026-12-28 10:06:47"
  const it = F('inserted'), HM = /\d{1,2}:\d{2}/;
  if (it && !/^(substring|concat)/.test(it.sel.xpath) && samples.every(s => !HM.test(xp(s.doc, it.sel.xpath).vals[0] || ''))) { // 일부러 날짜만 잘라 낸 값(오전/오후 표기 등)은 그대로
    const cur = samples.map(s => parseDate(xp(s.doc, it.sel.xpath).vals[0] || '')); // 날짜만 있는 값 = 그날 0시
    const cands = [...new Set([...fbDomCands('inserted', samples), ...((dynamicCandidates(samples).inserted) || [])])].filter(x => x !== it.sel.xpath);
    const x = cur.every(Boolean) && cands.find(x => samples.every((s, i) => { const v = (xp(s.doc, x).vals[0] || '').replace(/\s+/g, ' '), t = parseDate(v); return v.length <= 60 && HM.test(v) && t && t - cur[i] >= 0 && t - cur[i] < DAY; })); // 같은 날짜 안의 시각
    if (x) { const old = it.sel.xpath; it.sel = { ...it.sel, xpath: x, per: samples.map(s => xp(s.doc, x).vals.slice(0, 1)) }; it.notes = [...(it.notes || []), `${old}에는 날짜만 있어, 같은 날짜에 시각까지 있는 칸을 씁니다.`]; }
  }
  const e = F('email'), c = F('content');
  const m = c && (c.sel.base || c.sel.xpath).match(/^(\/\/[^|]*?)\/{1,2}(p|text\(\)|div)(\[|$| )/);
  if (e && m && /^\/\/(a|span)\[@class="__cf_email__"\]$/.test(e.sel.xpath)) {
    const x = `${m[1]}//${e.sel.xpath.slice(2)}`;
    if (samples.every(s => xp(s.doc, x).nodes.length)) { e.sel = { ...e.sel, xpath: x, per: samples.map(s => xp(s.doc, x).vals) }; e.notes = e.notes.filter(n => !/대표 메일/.test(n)); e.notes.push('본문 상자 안의 기자 이메일로 좁혔습니다 (하단 대표 메일 제외).'); }
  }
  // 기자명·이메일을 못 찾았는데 본문 상자 안에 "이름(기자) 이메일" 한 줄이 기사마다 딱 하나 있으면 그 줄을 쓴다 (본문에서는 빠지는 줄)
  //   예) 경북시대 <p><b><span>윤봉금기자</span><span>bgyun3937@naver.com</span></b></p> → //div[@class="view-content"]/p[contains(.,"@")]
  { const ct = F('content'), au = R.fields.find(o => o.field === 'author'), em = R.fields.find(o => o.field === 'email');
    const m = ct && (ct.sel.base || ct.sel.xpath).match(/^(\/\/[a-z]+(?:\[[^\]]*\])?)\/{1,2}p(\[|$| )/);
    if (m && ((au && !au.sel) || (em && !em.sel))) {
      const x = `${m[1]}/p[contains(.,"@")]`, per = samples.map(s => xp(s.doc, x).vals.map(v => v.replace(/\s+/g, ' ').trim()).filter(Boolean));
      if (per.every(v => v.length === 1 && v[0].length <= 80 && /[\w.+-]+@[\w-]+\.[\w.]+/.test(v[0]))) {
        if (em && !em.sel) { em.sel = { xpath: x, type: 'email', per }; em.why = []; em.notes = ['본문 끝의 "기자명 이메일" 줄입니다.']; }
        if (au && !au.sel && per.every(v => /[가-힣]{2,}/.test(v[0].replace(/[\w.+-]+@[\w.-]+/g, ''))) && VALID.author(per.map(v => v[0]))) { au.sel = { xpath: x, type: 'author', per }; au.why = []; au.notes = ['본문 끝의 "기자명 이메일" 줄에서 기자명을 씁니다.']; }
      }
    }
  }
  // author를 못 찾았는데 email 칸 글자에 "이름 기자"가 같이 있으면 그 칸을 기자명으로도 쓴다 (예: 통영인뉴스 tr "김상현 기자 <tyinnews@naver.com>")
  { const au = R.fields.find(o => o.field === 'author'), em = R.fields.find(o => o.field === 'email' && o.sel);
    if (au && !au.sel && em && /^\/\//.test(em.sel.xpath)) {
      const per = samples.map(s => xp(s.doc, em.sel.xpath).vals.join(' ').replace(/\s+/g, ' '));
      if (per.every(v => /[가-힣]{2,4}\s?(기자|특파원|에디터|논설위원)/.test(v) && v.length <= 80)) {
        au.sel = { xpath: em.sel.xpath, type: 'author', per: samples.map(s => xp(s.doc, em.sel.xpath).vals) }; au.why = [];
        au.notes = [`이메일 칸(${em.sel.xpath})에 기자명이 같이 적혀 있어 기자명으로도 씁니다.`];
      }
    } }
}

// 숨은 입력칸의 본문을 화면 상자로 옮겨 그린 문서 (AJAX 렌더링(Article) 후 화면 흉내)
function hiddenSimDoc(f, s) {
  const d = parseHTML(s.raw || ''); if (!f) return d;
  const tgt = d.getElementById(f.tid), src = d.getElementById(f.sid);
  if (tgt && src) { const old = tgt.innerHTML; tgt.innerHTML = (src.value || src.textContent || '') + (f.keepOld ? `<${f.keepOld}>${old}</${f.keepOld}>` : ''); }
  return d;
}
// 숨은 입력칸(textarea 등)에 본문이 있고 스크립트가 화면 상자로 옮겨 그리는지 → {src, sid, tid, tag, keepOld} 또는 null
function hiddenPick(s) {
  {
    const srcs = [...s.doc.querySelectorAll('textarea,script[type="text/template"],script[type="text/html"]')].filter(e => (e.value || e.textContent || '').length > 200 && /<(p|br|div)\b/i.test(e.value || e.textContent || ''));
    for (const src of srcs) {
      const sid = src.id; if (!sid) continue;
      const re = /['"]#([\w-]+)['"]\s*\)\s*\.html\(|getElementById\(\s*['"]([\w-]+)['"]\s*\)\.innerHTML\s*=/g;
      const scripts = [...s.doc.querySelectorAll('script:not([src])')].map(x => x.textContent).filter(t => t.includes(sid));
      for (const t of scripts) for (const m of t.matchAll(re)) { const tid = m[1] || m[2]; const tgt = tid && s.doc.getElementById(tid); if (tgt && tid !== sid) return { src, sid, tid, tag: tgt.tagName.toLowerCase() }; }
      // 랭크업 솔루션: var news = { content: $('article_text'), source: $('__tmp_content__'), copyright: … }; news.content.update(news.source.value)
      //   → 원래 #article_text 안의 글(편집인 이름·이메일)은 <font>로 감싸 본문 뒤에 붙는다
      for (const t of scripts) {
        const ids = [...t.matchAll(/(?:\$|getElementById)\(\s*['"]#?([\w-]+)['"]\s*\)/g)].map(m => m[1]).filter(id => id !== sid && s.doc.getElementById(id));
        const tid = ids.find(id => /content|article|body|text|view/i.test(id)) || ids[0];
        if (tid && /\.(update|innerHTML)\b/.test(t)) return { src, sid, tid, tag: s.doc.getElementById(tid).tagName.toLowerCase(), keepOld: /createElement\(\s*['"](font|span|div)['"]\s*\)[\s\S]*appendChild/.test(t) ? (t.match(/createElement\(\s*['"](font|span|div)['"]/) || [])[1] : '' };
      }
    }
    return null;
  }
}
// 본문을 기사마다 JSON 파일로 따로 받아 그리는 사이트: $.ajax({url:"…/12450.json"}) → $("#view_content_body").html(data.view_content_body)
//   JSON을 받아 화면 상자에 넣은 문서로 추출정보를 찾는다 (크롤러는 AJAX 렌더링(Article)으로 같은 화면을 읽음) 예) sj상주시대 sjgen.com
async function jsonBodySim(R, out, samples) {
  const pickJ = s => {
    const raw = s.raw || '', u = (raw.match(/url\s*:\s*["']([^"'\s]+?\.json)["']/) || [])[1]; if (!u) return null;
    const map = [...raw.matchAll(/\$\(\s*["']#([\w-]+)["']\s*\)\.html\(\s*data\.(\w+)\s*\)/g)].map(m => ({ id: m[1], key: m[2] })).filter(m => s.doc.getElementById(m.id));
    return map.length ? { u: abs(u, s.url), map } : null;
  };
  const found = samples.map(pickJ); if (found.filter(Boolean).length < Math.max(1, Math.ceil(samples.length * 2 / 3))) return;
  const sim = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i], f = found[i], d = parseHTML(s.raw || '');
    if (f) { try { const r = await api(f.u), j = r && r.status === 200 ? JSON.parse(r.text || 'null') : null; if (j) for (const m of f.map) { const el = d.getElementById(m.id); if (el && typeof j[m.key] === 'string') el.innerHTML = j[m.key]; } } catch (e) { } }
    sim.push({ ...s, doc: d });
  }
  const ids = found.find(Boolean).map.filter(m => !/title|subject|head|copy|right|footer|comment/i.test(m.id + ' ' + m.key)).sort((a, b) => /body|content|article|text/i.test(b.id + b.key) - /body|content|article|text/i.test(a.id + a.key)).map(m => m.id); // 제목·저작권·오른쪽 칸은 본문 후보에서 뺀다
  const cands = [...ids.flatMap(id => [`//*[@id="${id}"]//p`, `//*[@id="${id}"]`]), ...fbDomCands('content', sim)].map(x => x.replace(/^\/\/\*\[@id="([\w-]+)"\]/, (m0, id) => { const el = sim[0].doc.getElementById(id); return el ? `//${el.tagName.toLowerCase()}[@id="${id}"]` : m0; }));
  const sel = pickField('content', [...new Set(cands)], sim); if (!sel) return;
  const ref = refineContent(sel, sim);
  out.sel = ref.xpath !== sel.xpath ? { ...sel, xpath: ref.xpath, per: sim.map(s => xp(s.doc, ref.xpath).vals), base: sel.xpath } : sel;
  out.extras = ref.extras || []; out.pre = ref.pre || []; delete out.why;
  out.notes = [`본문을 기사마다 JSON 파일(${found.find(Boolean).u.replace(/^https?:\/\/[^/]+/, '')} 등)로 받아 화면에 그립니다 → AJAX 렌더링(Article) 체크가 필요합니다. 아래 XPath는 JSON 내용을 화면 상자에 넣어 미리 확인한 값입니다.`];
  for (const fo of R.fields) {
    if (!['author', 'email', 'inserted'].includes(fo.field) || fo.sel) continue;
    const s2 = fbPick(fo.field, fbDomCands(fo.field, sim), sim); if (!s2) continue;
    fo.sel = s2; delete fo.why; fo.notes = ['AJAX 렌더링(Article) 후 화면(JSON에서 그린 칸) 기준 값입니다.'];
  }
  R.ajax = true; R.hiddenSim = null;
  if (!R.warns.some(w => /AJAX/.test(w))) R.warns.push('본문을 기사마다 JSON 파일로 받아 그리는 사이트입니다 → AJAX 렌더링(Article) 체크가 필요합니다.');
}
function hiddenSourceBody(R, out, samples) {
  const pick = hiddenPick;
  const found = samples.map(pick);
  const f0 = found.find(Boolean); if (!f0 || found.filter(Boolean).length < Math.max(1, Math.ceil(samples.length * 2 / 3))) return;
  const sim = samples.map((s, i) => ({ ...s, doc: hiddenSimDoc(found[i], s) }));
  R.hiddenSim = { sid: f0.sid, tid: f0.tid, keepOld: f0.keepOld }; // 점검에서 같은 방식으로 옮겨 그린 화면 기준으로 확인하려고
  const base = `//${f0.tag}[@id="${f0.tid}"]`;
  const sel = pickField('content', [`${base}//p`, `${base}/p`, ...(f0.keepOld ? [`${base}/text()`] : []), base], sim); // 옮겨 붙인 <font>(기자명·이메일)가 본문에 섞이지 않게 /text()를 상자 통째보다 먼저 (예: 민정뉴스 줄바꿈 없는 글)
  if (!sel) return;
  const ref = refineContent(sel, sim);
  out.sel = ref.xpath !== sel.xpath ? { ...sel, xpath: ref.xpath, per: sim.map(s => xp(s.doc, ref.xpath).vals), base: sel.xpath } : sel;
  out.extras = ref.extras || []; out.pre = ref.pre || [];
  delete out.why;
  out.notes = [`본문이 원본 소스의 숨은 입력칸(<${f0.src.tagName.toLowerCase()} id="${f0.sid}">)에 들어 있고, 페이지가 열린 뒤 스크립트가 #${f0.tid}로 옮겨 그립니다 → AJAX 렌더링(Article) 체크가 필요합니다. 아래 XPath는 숨은 칸의 내용을 #${f0.tid}에 넣어 미리 확인한 값입니다.`, ...ref.notes];
  // 기자명·이메일도 옮겨 그린 화면 기준으로 못 찾은 것만 다시 찾는다 (예: 랭크업 <font>편집인 차화숙 이메일</font>)
  for (const fo of R.fields) {
    if (!['author', 'email'].includes(fo.field)) continue;
    // 원본 소스에서 찾은 값도 옮겨 그린 화면에서 안 나오면 다시 찾는다 (예: 원본 #article_text/text() "기자명"은 렌더링 후 <font> 안으로 옮겨져 크롤러에서 빔)
    if (fo.sel) { const okN = sim.filter(s => { const v = xp(s.doc, fo.sel.xpath).vals.filter(Boolean); return v.length && (!VALID[fo.field] || VALID[fo.field](v)); }).length; if (okN >= Math.ceil(sim.length * 2 / 3)) continue; fo.sel = null; }
    const cands = [...(f0.keepOld ? [`${base}/${f0.keepOld}`] : []), ...fbDomCands(fo.field, sim)];
    const s2 = fbPick(fo.field, cands, sim); if (!s2) continue;
    fo.sel = s2; delete fo.why; fo.notes = [`AJAX 렌더링(Article) 후 화면(#${f0.tid}) 기준 값입니다.`];
  }
  R.ajax = true;
  if (!R.warns.some(w => /AJAX/.test(w))) R.warns.push(`본문이 숨은 입력칸(#${f0.sid})에 있고 스크립트가 #${f0.tid}로 옮겨 그립니다 → AJAX 렌더링(Article) 체크가 필요합니다.`);
}

// 수정기록에서 배운 XPath: 사람이 📌 결과를 고쳐 저장한 추출정보를 도우미가 기억해 두었다가(이 PC의 도우미 화면 저장소),
//   규칙으로 못 찾은 항목에만 넣어 본다. 이번 매체 기사 모두에서 값이 맞을 때만 쓴다 (같은 솔루션·템플릿 매체에서 효과)
function learnedList() { try { return JSON.parse(localStorage.getItem('woong_learned')) || []; } catch (e) { return []; } }
function learnedMerge(add) {
  if (!Array.isArray(add) || !add.length) return;
  try {
    const cur = learnedList(), key = l => l.f + '\t' + l.x, m = new Map(cur.map(l => [key(l), l]));
    for (const l of add) {
      if (!l || !l.f || !l.x || String(l.x).length > 400) continue; const k = key(l), o = m.get(k), cms = { ...((o && o.cms) || {}) };
      for (const [c, n] of Object.entries(l.cms || {})) cms[c] = Math.max(cms[c] || 0, n); // 솔루션별로 고친 매체 수
      m.set(k, { f: l.f, x: l.x, n: Math.max(o ? o.n || 1 : 0, l.n || 1), cms });
    }
    localStorage.setItem('woong_learned', JSON.stringify([...m.values()].slice(-600)));
  } catch (e) { }
}
function applyLearned(R, samples) {
  const L = learnedList(); if (!L.length || !samples.length) return;
  for (const f of R.fields) {
    if (f.sel || !FIELD_CODE[f.field]) continue;
    // 같은 솔루션에서 2곳 이상 똑같이 고친 XPath를 먼저, 그다음 전체 목록 (예전 기록은 솔루션 정보가 없어 전체 목록에서 쓰임)
    const cms = R.cmsAll || R.cms || [], same = l => Math.max(0, ...cms.map(c => (l.cms || {})[c] || 0));
    const mine = L.filter(l => l.f === f.field);
    const xs = [...new Set([...mine.filter(l => same(l) >= 2).sort((a, b) => same(b) - same(a)), ...mine.sort((a, b) => (b.n || 1) - (a.n || 1))].map(l => l.x))].slice(0, 80);
    for (const x of xs) {
      const per = samples.map(s => xp(s.doc, x).vals.filter(Boolean));
      if (!per.every(v => v.length && (!VALID[f.field] || VALID[f.field](v)))) continue;
      if (samples.some(s => xp(s.doc, x).nodes.some(n => n.nodeType === 1 && fbInChrome(n)))) continue; // 메뉴·머리말·꼬리말 안 칸은 쓰지 않음
      if (f.field === 'email' && samples.length > 1 && new Set(per.map(v => v.join(' '))).size === 1) continue; // 모든 기사에 같은 메일 = 대표 메일일 수 있음
      f.sel = { xpath: x, type: f.field, per, learned: true }; f.why = [];
      const hitL = mine.find(l => l.x === x), sc = hitL ? cms.filter(c => ((hitL.cms || {})[c] || 0) >= 2) : [];
      f.notes = [...(f.notes || []), `수정기록에서 배운 XPath(사람이 다른 매체에 저장한 값${sc.length ? ', 같은 ' + sc.join('·') + ' 솔루션 ' + Math.max(...sc.map(c => hitL.cms[c])) + '곳' : ''})가 기사 ${samples.length}건 모두에서 맞아 넣었습니다. 데이터에서 한 번 확인하세요.`];
      break;
    }
  }
}
// 문서 제목 "게시판 > 매체 > 기사 제목"의 마지막 칸과 글자가 같은 칸 (class·id가 없으면 style 속성으로 지정)
function titleFromDocTitle(samples) {
  const tailOf = s => { const t = ((s.doc.querySelector('title') || {}).textContent || '').replace(/\s+/g, ' ').trim(); const parts = t.split(/\s+[>|:\-–—]\s+/).map(x => x.trim()).filter(Boolean); return parts.length > 1 ? parts[parts.length - 1] : ''; };
  const xs = new Map();
  for (const s of samples) {
    const t = tailOf(s); if (t.length < 6 || !s.doc.body) continue;
    for (const e of s.doc.body.querySelectorAll('*')) {
      if (e.children.length > 2 || /^(TITLE|SCRIPT|STYLE|A|OPTION|TEXTAREA)$/.test(e.tagName) || e.closest('a,nav,header,footer')) continue;
      if ((e.textContent || '').replace(/\s+/g, ' ').trim() !== t) continue;
      const tag = e.tagName.toLowerCase(), id = e.getAttribute('id'), cl = e.getAttribute('class'), st = e.getAttribute('style');
      const x = id && !/"/.test(id) ? `//${tag}[@id="${id}"]` : cl && !/"/.test(cl) ? `//${tag}[@class="${cl}"]` : st && !/"/.test(st) ? `//${tag}[@style="${st}"]` : null;
      if (x) xs.set(x, (xs.get(x) || 0) + 1);
    }
  }
  const need = Math.max(1, Math.ceil(samples.length * 2 / 3));
  for (const [x] of [...xs].sort((a, b) => b[1] - a[1])) {
    const per = samples.map(s => xp(s.doc, x).vals.map(v => String(v).replace(/\s+/g, ' ').trim()));
    const pass = per.filter((v, i) => v.length && v[0] === tailOf(samples[i])).length;
    if (pass >= need && (samples.length < 2 || new Set(per.map(v => v[0])).size > 1)) return { xpath: x, per, pass };
  }
  return null;
}
// HTML 주석 안에만 있는 게재시간 (<!-- … 작성일 : 26-12-25 11:40 … -->) → comment()에서 날짜 글자 수만큼 잘라 온다 (두 자리 연도는 "20"을 붙임)
function commentDate(samples) {
  const RE = /(작성일|등록일|입력일?|게재일|송고|일시)(\s*[:：]\s*)((?:19|20)?\d{2}[-.\/]\d{1,2}[-.\/]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)/;
  const found = samples.map(s => { try { const it = s.doc.createNodeIterator(s.doc, 128); let n; while ((n = it.nextNode())) { const m = String(n.nodeValue || '').match(RE); if (m) return m; } } catch (e) { } return null; });
  const need = Math.max(1, Math.ceil(samples.length * 2 / 3)), m0 = found.find(Boolean);
  if (!m0 || found.filter(Boolean).length < need) return null;
  const lab = m0[1] + m0[2], key = lab.trimEnd(); if (/"/.test(lab)) return null;
  let x = `substring(substring-after(//comment()[contains(.,"${key}")],"${lab}"),1,${m0[3].length})`;
  if (/^\d{2}[-.\/]/.test(m0[3])) x = `concat("20",${x})`;
  const per = samples.map(s => xp(s.doc, x).vals.map(v => String(v).trim()));
  const ok = per.filter(v => v[0] && parseDate(v[0])).length;
  return ok >= need ? { xpath: x, per, pass: ok, label: key } : null;
}
// ---- 후보 채점기 (1단계: 결과는 바꾸지 않고 '채점기 의견'과 규칙과의 일치율만) ----
//   후보 XPath마다 숫자 21개(값이 나온 기사 비율, 기사마다 다른 값인지, 글자 수, class·id 단어, 메뉴·머리말 안인지, 링크 비율, 태그, 날짜·시간·메일 모양, 위치 …)를 뽑아
//   항목별 로지스틱 회귀로 점수를 매긴다. 기본 가중치는 회귀 허브(공개 뉴스 사이트 41곳)의 정답으로 학습한 값,
//   사람이 📌 값을 고쳐 저장한 기록(이 PC)으로 도우미 화면 저장소 'woong_scorer'에서 조금씩 더 배운다 (공개 저장소에는 올리지 않음)
const SC_WORDS = { title: /title|subject|headline|tit\b|tit_|_tit|head/, author: /writer|author|byline|reporter|journalist|name/, inserted: /date|time|regist|publish|day|wdate/, content: /content|body|article|text|view|detail|cont/, category: /cate|section|location|breadcrumb|path|tit/, email: /mail|writer|byline|reporter|author/ };
const SC_BAD = /menu|nav|gnb|lnb|snb|footer|header|banner|\bad\b|login|search|rank|popular|best|side|aside|copy|sns|share|related/;
function scorerFeat(f, x, samples) {
  const n = samples.length, avg = a => a.length ? a.reduce((p, q) => p + q, 0) / a.length : 0;
  const per = samples.map(s => xp(s.doc, x)), vals = per.map(r => String((r.vals || [])[0] ?? '').replace(/\s+/g, ' ').trim());
  const els = per.map(r => { const k = (r.nodes || []).find(z => z && (z.nodeType === 1 || z.nodeType === 2)); return k ? (k.nodeType === 2 ? k.ownerElement : k) : null; });
  const nv = vals.filter(Boolean), words = e => e && e.getAttribute ? [e.getAttribute('class'), e.getAttribute('id'), e.getAttribute('itemprop'), e.getAttribute('property'), e.getAttribute('name')].filter(Boolean).join(' ').toLowerCase() : '';
  const near = e => words(e) + ' ' + (e && e.parentElement ? words(e.parentElement) : '');
  const tag = (...t) => avg(els.map(e => e && e.tagName && t.includes(e.tagName.toLowerCase()) ? 1 : 0));
  const link = avg(els.map(e => { if (!e || !e.querySelectorAll) return 0; const t = (e.textContent || '').length || 1; let a = e.tagName === 'A' ? t : 0; e.querySelectorAll('a').forEach(k => { a += (k.textContent || '').length; }); return Math.min(1, a / t); }));
  const pos = avg(samples.map((s, i) => { const v = vals[i]; if (!v || !s.raw) return 0.5; const k = s.raw.indexOf(v.slice(0, 30)); return k < 0 ? 0.5 : k / s.raw.length; }));
  return [1, nv.length / n, nv.length ? new Set(nv).size / nv.length : 0, Math.log1p(avg(nv.map(v => v.length))) / 8, /\/\/meta\[/.test(x) ? 1 : 0, /ld\+json|substring|concat|translate/.test(x) ? 1 : 0,
    avg(els.map(e => SC_WORDS[f].test(near(e)) ? 1 : 0)), avg(els.map(e => SC_BAD.test(near(e)) ? 1 : 0)), avg(els.map(e => e && e.nodeType === 1 && fbInChrome(e) ? 1 : 0)), link,
    tag('h1', 'h2', 'h3', 'h4'), tag('p'), tag('span', 'li', 'dd', 'em', 'strong', 'b'), avg(nv.map(v => parseDate(v) ? 1 : 0)), avg(nv.map(v => /\d{1,2}:\d{2}/.test(v) ? 1 : 0)), avg(nv.map(v => /@/.test(v) ? 1 : 0)),
    avg(nv.map(v => /기자|특파원|에디터|통신원/.test(v) ? 1 : 0)), avg(per.map(r => Math.min(1, Math.max(0, (r.vals || []).length - 1) / 10))), 1 / (1 + x.length / 60), avg(per.map(r => (r.vals || []).length && VALID[f](r.vals) ? 1 : 0)), pos];
}
const SC_N = 21;
// 기본 가중치: 회귀 허브 41곳 후보 348개로 학습 (2026.12.29) → 새 회귀 허브 45곳(2026.12.30, 사람 판정으로 틀린 항목 뺌) 후보 378개로 다시 학습.
//   새 허브에서 한 곳씩 빼고 맞혀 본 규칙 일치율: 예전 가중치 102/118 (86.4%) → 다시 학습 103/118 (87.3%)
const SCORER_BASE = {"author": [-0.113, 0.174, 0.711, -0.523, -0.689, 0.297, 0.012, 0.0, 0.0, 0.188, 0.0, 0.298, -2.15, 0.0, 0.0, 0.072, -0.243, 0.0, -0.93, 1.207, 0.974], "category": [0.635, 0.261, -1.282, 0.284, 1.154, 0.0, -0.777, -1.23, 0.329, -0.648, 0.116, 0.162, 0.63, 0.0, -0.395, 0.0, -0.136, 0.055, 0.043, 0.777, 0.63], "content": [-1.356, 0.884, 0.792, -0.56, 0.0, 0.0, -0.569, -0.11, -0.771, -0.06, 0.0, -0.035, 0.0, -1.347, -0.191, -0.908, -0.615, 1.73, -0.013, 0.109, -1.346], "email": [-0.129, -0.349, 0.669, -0.262, 0.0, 0.703, -1.466, -0.81, -0.993, -0.128, 0.0, -0.512, 0.547, 0.0, 0.0, 1.004, 0.892, -0.369, 0.872, 1.225, -1.815], "inserted": [-0.392, -0.097, 0.205, 0.096, 1.419, -1.278, 0.8, -0.391, -0.603, 0.0, 0.0, 0.443, 0.57, -0.055, 0.143, 0.0, 0.0, -0.799, 0.021, -0.097, 1.779], "title": [-0.315, 0.067, 1.332, 0.179, -0.984, 0.0, -1.208, -0.392, -0.996, -0.896, 1.164, 0.0, -0.113, -0.136, -0.086, 0.0, -0.072, -0.063, -0.829, 0.33, 0.164]};
function scorerW(f) { try { const o = JSON.parse(localStorage.getItem('woong_scorer') || '{}'); if (Array.isArray(o[f]) && o[f].length === SC_N) return o[f]; } catch (e) { } return SCORER_BASE[f] || null; }
const scSig = z => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const scP = (w, v) => scSig(w.reduce((a, b, i) => a + b * v[i], 0));
function scorerOpinion(R, samples) {
  if (!samples.length) return;
  const lab = scLabels(), upd = {}; let agree = 0, total = 0;
  for (const out of R.fields) {
    const f = out.field; if (!SC_WORDS[f]) continue; const w0 = scorerW(f); if (!w0) continue; const w = w0.slice();
    const cands = (out.cands || []).filter(x => x !== 'CF').slice(0, 40); if (!cands.length) continue;
    const rows = cands.map(x => { try { return { x, v: scorerFeat(f, x, samples) }; } catch (e) { return null; } }).filter(r => r && r.v[1] > 0);
    // 사람이 고쳐 저장한 기록과 같은 후보가 이번 기사 모두에서 값이 나오면 조금 배운다 (이 PC에만 저장)
    for (const r of rows) { const L = lab[f + '\t' + r.x]; if (L === undefined || r.v[1] < 1) continue; const p = scP(w, r.v), g = L - p; for (let i = 0; i < SC_N; i++) w[i] += 0.1 * g * r.v[i]; upd[f] = w; }
    if (!rows.length) continue;
    rows.forEach(r => { r.p = scP(w, r.v); }); rows.sort((a, b) => b.p - a.p);
    const top = rows[0], sel = out.sel && !out.sel.learned && !out.sel.rendered ? out.sel.xpath : null;
    out.scorer = { x: top.x, p: Math.round(top.p * 100) / 100, agree: sel ? top.x === sel : null };
    if (sel) { total++; if (top.x === sel) agree++; else if (top.p >= 0.3) out.notes = [...(out.notes || []), `채점기 의견(참고, 결과는 그대로): ${top.x} 를 더 높게 봤습니다 (${Math.round(top.p * 100)}점).`]; }
    else if (!out.sel && top.p >= 0.5) out.notes = [...(out.notes || []), `채점기 의견(참고): 규칙은 못 찾았지만 ${top.x} 가 가장 그럴듯합니다 (${Math.round(top.p * 100)}점, 2/3 기준은 통과 못 함).`];
  }
  R.scorer = { agree, total };
  if (Object.keys(upd).length) { try { const o = JSON.parse(localStorage.getItem('woong_scorer') || '{}'); Object.assign(o, upd); localStorage.setItem('woong_scorer', JSON.stringify(o)); } catch (e) { } }
}
// 📌 수정기록에서 받은 '사람이 저장한 값(1)·그때 바꿔 버린 도우미 값(0)' 꼬리표 (도우미 화면 저장소 'woong_sc_labels')
function scLabels() { try { return JSON.parse(localStorage.getItem('woong_sc_labels') || '{}'); } catch (e) { return {}; } }
function scLabelsMerge(add) {
  if (!Array.isArray(add) || !add.length) return;
  try { const o = scLabels(); for (const l of add) { if (!l || !l.f || !l.x || String(l.x).length > 400) continue; o[l.f + '\t' + l.x] = l.y ? 1 : 0; } const k = Object.keys(o); k.slice(0, Math.max(0, k.length - 1500)).forEach(z => delete o[z]); localStorage.setItem('woong_sc_labels', JSON.stringify(o)); } catch (e) { }
}
// ---- 같은 솔루션 '정답 사례' 템플릿: 사람이 고쳐 저장하고 서버까지 확인한 매체(📌 정답 사례)의 설정을 같은 솔루션 매체에 써 본다 ----
//   제목을 포함해 2개 이상 항목이 이번 기사 모두에서 맞으면 같은 구조로 보고, 규칙이 못 찾은 항목만 그 설정으로 채운다 (도우미 화면 저장소 'woong_golden_h')
const CODE_FIELD = { 1: 'title', 2: 'author', 3: 'inserted', 5: 'content', 6: 'email', 7: 'category' };
function goldenList() { try { return JSON.parse(localStorage.getItem('woong_golden_h')) || []; } catch (e) { return []; } }
function goldenMerge(add) {
  if (!Array.isArray(add) || !add.length) return;
  try { const m = new Map(goldenList().map(g => [g.cid, g])); for (const g of add) if (g && g.cid && Array.isArray(g.fields)) m.set(g.cid, { cid: g.cid, media: g.media || '', cms: g.cms || [], fields: g.fields.slice(0, 20) }); localStorage.setItem('woong_golden_h', JSON.stringify([...m.values()].slice(-300))); } catch (e) { }
}
// ---- ③ 기사끼리 맞대어 XPath 만들기 (규칙·학습·정답 사례가 모두 못 찾은 항목에만) ----
//   같은 매체 기사들에서 '위치(태그·class 경로)는 같은데 글자는 기사마다 다른 칸'을 모아, 항목 검사(VALID)와 채점기로 고른다.
//   만든 값은 '(추정)'으로 표시하고, 일괄 자동 저장에는 쓰지 않는다(trustOf). 이미 찾은 항목은 건드리지 않으므로 기존 결과는 그대로.
const GEN_FIELDS = ['title', 'author', 'inserted', 'category', 'email'];
function genStep(el) { // 이 요소를 가리키는 한 칸: 이름(id·class)이 있으면 그것, 없으면 같은 태그 형제 중 순번
  const tag = el.tagName.toLowerCase(), a = fbAttr(el); if (a) return { s: tag + a, anchor: true };
  const sib = el.parentElement ? [...el.parentElement.children].filter(c => c.tagName === el.tagName) : [el];
  return { s: sib.length > 1 ? tag + '[' + (sib.indexOf(el) + 1) + ']' : tag, anchor: false };
}
function genPath(el) { // 가장 가까운 이름 있는 조상에서 이 요소까지 (최대 4단계)
  const parts = []; let e = el;
  for (let i = 0; i < 5 && e && e.tagName && !/^(BODY|HTML)$/.test(e.tagName); i++, e = e.parentElement) { const st = genStep(e); parts.unshift(st.s); if (st.anchor) return '//' + parts.join('/'); }
  return null; // 이름 있는 조상이 가까이 없으면 만들지 않음 (긴 위치 경로는 깨지기 쉬움)
}
const GEN_BAD = /relat|recom|popular|rank|best|most|list|tag|keyword|hash|sns|share|comment|reply|banner|ad[_-]|ads|footer|copyright|menu|gnb|lnb|side|widget|prev|next|paging/i;
function genBadNear(doc, x) { // 관련 기사·태그·순위·메뉴 같은 이름이 칸이나 조상(4단계)에 있으면 버린다
  try { let el = (xp(doc, x).nodes || []).find(z => z && z.nodeType === 1); for (let i = 0; el && el.tagName && i < 5; i++, el = el.parentElement) { if (GEN_BAD.test((el.getAttribute('class') || '') + ' ' + (el.getAttribute('id') || ''))) return true; } } catch (e) { }
  return false;
}
const GEN_CATS = /^(정치|경제|사회|문화|스포츠|연예|국제|세계|지역|전국|교육|IT|과학|생활|건강|의료|오피니언|칼럼|사설|기고|산업|기업|금융|증권|부동산|환경|농업|행정|의회|종합|라이프|여행|인물|포토|영상|방송|자치|복지|노동|법률|사건사고|사건|날씨|미디어|종교|군사|외교|북한|피플|맛집|레저|자동차|게임|과학기술|정책)(\s?·\s?\S+)?$/;
function genHint(doc, x, re) { try { let el = (xp(doc, x).nodes || []).find(z => z && z.nodeType === 1); for (let i = 0; el && el.tagName && i < 3; i++, el = el.parentElement) if (re.test((el.getAttribute('class') || '') + ' ' + (el.getAttribute('id') || '') + ' ' + (el.getAttribute('itemprop') || ''))) return true; } catch (e) { } return false; }
function genInBody(doc, x, cbox) {
  try { const el = (xp(doc, x).nodes || []).find(z => z && z.nodeType === 1); if (!el) return false; if (el.closest('p')) return true; return cbox.some(b => b === el || b.contains(el) || el.contains(b)); } catch (e) { return false; }
}
function genFields(R, samples) {
  const miss = R.fields.filter(f => !f.sel && GEN_FIELDS.includes(f.field)), docs = samples.filter(s => s.doc && s.doc.body);
  if (!miss.length || docs.length < 2) return;
  const norm = t => String(t || '').replace(/\s+/g, ' ').trim();
  // 첫 기사에서 후보 칸 경로 만들기 (글자가 짧은 칸만, 메뉴·머리말·꼬리말·스크립트 제외)
  const paths = new Set();
  for (const el of docs[0].doc.body.querySelectorAll('*')) {
    if (el.children.length > 2 || /^(SCRIPT|STYLE|NOSCRIPT|OPTION|SELECT|TEXTAREA|BUTTON|INPUT|IFRAME|SVG|IMG|BR)$/.test(el.tagName)) continue;
    const t = norm(el.textContent); if (t.length < 2 || t.length > 150) continue;
    if (el.closest('nav,header,footer,aside') || fbInChrome(el)) continue;
    const x = genPath(el); if (x && x.length <= 120) paths.add(x);
    if (paths.size > 1500) break;
  }
  const cf = R.fields.find(f => f.field === 'content' && f.sel), cbox = cf ? (xp(docs[0].doc, cf.sel.xpath).nodes || []).filter(n => n && n.nodeType === 1) : [];
  const used = new Set(R.fields.filter(f => f.sel).map(f => f.sel.xpath)), taken = new Set();
  const usedVals = new Set(R.fields.filter(f => f.sel && f.sel.per).flatMap(f => f.sel.per.map(v => norm((v || [])[0])).filter(Boolean)));
  for (const f of miss) {
    const w = scorerW(f.field); let best = null;
    for (const x of paths) {
      if (used.has(x) || taken.has(x)) continue;
      let per; try { per = docs.map(s => xp(s.doc, x).vals.map(norm).filter(Boolean)); } catch (e) { continue; }
      if (!per.every(v => v.length >= 1 && v.length <= 3)) continue; // 모든 기사에 있고, 한 칸(많아야 3개)만 가리켜야 함
      const firsts = per.map(v => v[0]);
      if (new Set(firsts).size < 2) continue; // 기사마다 같은 글자 = 틀(머리말·메뉴·고정 문구)
      if (firsts.some(v => usedVals.has(v))) continue; // 이미 다른 항목(제목 등)으로 쓴 글자
      if (VALID[f.field] && !per.every(v => VALID[f.field](v))) continue;
      if (f.field === 'inserted' && !firsts.every(v => v.length <= 40 && parseDate(v))) continue;
      // 항목 모양을 엄격하게: 날짜·숫자 섞인 줄, 관련 기사·태그·순위 목록 칸은 버린다 (처음 시험에서 '등록 12월 30'·'입력 : 2026'이 기자명으로, '○○ 기자의 다른기사 보기'가 카테고리로 잡힘)
      if (f.field === 'author' && !firsts.every(v => !/\d/.test(v) && (/^[가-힣]{2,4}(\s?(기자|특파원|에디터|객원기자|통신원|리포터|칼럼니스트))?$/.test(v) || /^[가-힣]{2,4}\s?(기자|특파원|에디터|객원기자|통신원|리포터)\b/.test(v) && v.length <= 20))) continue;
      if (f.field === 'category' && !firsts.every(v => v.length <= 12 && !/\d/.test(v) && v.split(/\s+/).length <= 2 && !/기사|보기|더보기|기자|목록|이전|다음|댓글|공유/.test(v))) continue;
      if (f.field === 'email' && !firsts.every(v => v.length <= 60 && /^[^@\s]{0,30}[\w.-]+@[\w-]+\.[\w.]+/.test(v))) continue;
      if (genBadNear(docs[0].doc, x)) continue;
      // 이름만 보고 기자명·카테고리를 구분하기 어려우므로(예: '정치'도 두 글자 한글) 직책 글자나 칸 이름(class·id)으로 한 번 더 확인
      if (f.field === 'author' && !(firsts.filter(v => /기자|특파원|에디터|통신원|리포터/.test(v)).length >= Math.ceil(docs.length * 2 / 3) || (genHint(docs[0].doc, x, /writer|author|reporter|byline|journalist|name|기자/i) && !firsts.some(v => GEN_CATS.test(v))))) continue;
      if (f.field === 'category' && !(firsts.every(v => GEN_CATS.test(v)) || genHint(docs[0].doc, x, /cate|section|sect|depth|location|breadcrumb|kind|part|분류/i))) continue;
      if (f.field === 'category' && genInBody(docs[0].doc, x, cbox)) continue; // 본문 문단 안 글자는 카테고리가 아님
      let p = 0.5; if (w) { try { p = scP(w, scorerFeat(f.field, x, docs)); } catch (e) { } }
      if (!best || p > best.p || (p === best.p && x.length < best.x.length)) best = { x, p, per };
    }
    if (!best || best.p < 0.2) continue; // 모양 검사가 엄격해서 채점기는 순서 정하기에 주로 씀
    taken.add(best.x);
    f.sel = { xpath: best.x, type: f.field, per: best.per, gen: true }; f.why = [];
    f.notes = [...(f.notes || []), `(추정) 미리 아는 위치에서 못 찾아, 기사 ${docs.length}건을 맞대어 만든 XPath예요. 값이 맞는지 한 번 보세요 — 일괄 자동 저장에는 쓰지 않아요.`];
    (R.genFields = R.genFields || []).push(f.field);
  }
  if (R.genFields && R.genFields.length) R.notes.push(`(추정) ${R.genFields.join(', ')}은(는) 기사끼리 맞대어 새로 만든 XPath예요. 저장 전에 값을 한 번 확인하세요.`);
}
// ---- ⑤ 구조 지문: 저장된 XPath가 가리키는 칸의 조상 모양(태그·class 4단계). 다음 점검에서 달라지면 '🔄 구조 바뀜' ----
function fpChain(doc, x) {
  try {
    const r = xp(doc, x).nodes || []; let el = r.find(z => z && z.nodeType === 1) || null;
    if (!el && r[0]) el = r[0].nodeType === 2 ? r[0].ownerElement : r[0].parentElement;
    const parts = [];
    for (let i = 0; el && el.tagName && i < 4 && !/^(BODY|HTML)$/.test(el.tagName); i++, el = el.parentElement) {
      const id = el.getAttribute('id'), tk = stableToks(el.getAttribute('class')).sort();
      parts.unshift(el.tagName.toLowerCase() + (id && fbQ(id) && !/\d{3,}/.test(id) ? '#' + id : '') + (tk.length ? '.' + tk.slice(0, 3).join('.') : ''));
    }
    return parts.join('>').slice(0, 200);
  } catch (e) { return ''; }
}
// 카테고리 경로 표시("뉴스 > 군위뉴스") → 마지막 칸, 가짜 이메일(1@s.com)만 나오면 비움 — 필드를 다 고른 뒤와 뒤늦게 채운 뒤(학습·추정 값) 두 번 부른다
function fixCatEmail(R, samples) {
  const cf = R.fields.find(f => f.field === 'category'), nv = v => String((v || [])[0] || '').replace(/\s+/g, ' ').trim();
  // 카테고리가 "뉴스 > 군위뉴스"처럼 경로 표시(한 번 꺾임)면 마지막 칸만 (예: 군위의성인터넷뉴스 location_area) — 원본에서 실제로 잘리는지 확인
  if (cf && cf.sel && cf.sel.type !== 'cfemails' && !/^(substring|concat|normalize)/.test(cf.sel.xpath) && !/\|/.test(cf.sel.xpath)) {
    const P = (cf.sel.per || []).map(nv), ix = P.map((v, k) => v ? k : -1).filter(k => k >= 0), m = P.map(v => v ? v.match(/^(.{1,15}?)\s([>›»])\s(.{1,20})$/) : null);
    if (ix.length >= 2 && ix.every(k => m[k]) && new Set(ix.map(k => m[k][2])).size === 1) {
      const nx = `substring-after(${cf.sel.xpath},"${m[ix[0]][2]} ")`, per2 = samples.map(s => xp(s.doc, nx).vals.map(z => String(z).replace(/\s+/g, ' ').trim()));
      if (ix.every(k => per2[k] && per2[k][0] === m[k][3])) { cf.sel = { ...cf.sel, xpath: nx, per: per2 }; cf.notes = [...(cf.notes || []), `카테고리가 "${P[ix[0]]}"처럼 경로로 나와 마지막 칸만 가져옵니다.`]; }
    }
  }
  // 이메일이 기사마다 가짜 주소(1@s.com·test@test.com 같은 자리 채움)뿐이면 넣지 않는다 (예: 군위의성인터넷뉴스 기자 줄 "(1@s.com)")
  { const ef = R.fields.find(f => f.field === 'email');
    if (ef && ef.sel && ef.sel.type !== 'cfemails') {
      const ems = (ef.sel.per || []).map(v => String((v || []).join(' ')).match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || []);
      const fake = e => { const [l, d] = e.toLowerCase().split('@'); return l.length <= 1 || /^(test|email|mail|abc|aaa|xxx|sample|example|id|user)$/.test(l) || /^(s|a|b|x|test|example|email|mail|domain|abc|aaa)\.(com|net|co\.kr|kr)$/.test(d); };
      if (ems.some(a => a.length) && ems.every(a => !a.length || a.every(fake))) { const ex = ems.flat()[0]; ef.sel = null; ef.why = []; ef.notes = [`기사에 나오는 이메일이 가짜 주소(${ex})뿐이라 넣지 않습니다.`]; }
    }
  }
}
function applyTemplates(R, samples) {
  const G = goldenList(), cms = R.cmsAll || R.cms || []; if (!G.length || !samples.length || !R.fields.some(f => !f.sel && FIELD_CODE[f.field])) return;
  const okAll = (f, x) => { const per = samples.map(s => xp(s.doc, x).vals.filter(Boolean)); return per.every(v => v.length && (!VALID[f] || VALID[f](v))) ? per : null; };
  let best = null;
  for (const g of G.filter(g => (g.cms || []).some(c => cms.includes(c)))) {
    const by = {}; g.fields.forEach(f => { const n = CODE_FIELD[String(f.type)]; if (n && !by[n]) by[n] = f.val; });
    if (!by.title || !okAll('title', by.title)) continue;
    const hits = Object.keys(by).filter(n => okAll(n, by[n]));
    if (hits.length >= 2 && (!best || hits.length > best.hits.length)) best = { g, by, hits };
  }
  if (!best) return;
  const filled = [];
  for (const f of R.fields) { if (f.sel || !best.by[f.field] || !best.hits.includes(f.field)) continue; const per = okAll(f.field, best.by[f.field]); if (!per) continue;
    f.sel = { xpath: best.by[f.field], type: f.field, per, template: true }; f.why = []; filled.push(f.field);
    f.notes = [...(f.notes || []), `같은 솔루션(${(best.g.cms || []).filter(c => cms.includes(c)).join('·')}) 정답 사례 ${best.g.media || best.g.cid}의 설정이 기사 ${samples.length}건 모두에서 맞아 그대로 썼습니다.`]; }
  if (filled.length) R.notes.push(`같은 솔루션 정답 사례(${best.g.media || best.g.cid})와 구조가 같아 ${filled.join(', ')}을(를) 그 설정으로 채웠습니다.`);
}
function applyRenderedRules(R, samples) {
  for (const cms of R.cms) {
    const rule = RENDERED_RULES[cms]; if (!rule || !samples.every(s => rule.url.test(s.url))) continue;
    R.ajax = true;
    if (!R.warns.some(w => /AJAX/.test(w))) R.warns.push(`${cms} 사이트는 기사 본문을 자바스크립트로 그립니다 → AJAX 렌더링(Article) 체크가 필요합니다.`);
    for (const out of R.fields) {
      const x = rule.fields[out.field]; if (!x) continue;
      // 원본 소스에서 이미 확인된 값(예: og:title)은 그대로 두고, 못 찾은 항목만 채운다 (content·email·author는 원본에 없으므로 항상 규칙 사용)
      if (out.sel && !['content', 'email', 'author', 'inserted'].includes(out.field)) continue;
      const ph = samples.map(() => ['(원본 소스에 없음 · AJAX 렌더링 후 값)']);
      out.sel = { xpath: x, type: out.field === 'email' ? 'emails' : out.field, per: ph, rendered: true };
      delete out.why;
      out.notes = [`${cms} 공통 위치입니다 (자바스크립트로 그린 화면 기준). 원본 소스로는 값을 확인할 수 없어, AJAX 렌더링(Article)을 체크하고 저장한 뒤 '뉴스 > 데이터'에서 확인하세요.`];
      if (rule.notes[out.field]) out.notes.push(rule.notes[out.field]);
      if (out.field === 'author') out.notes.push('직책이 붙어 있지만, 기자명이 없는 기사(매체명만)도 있으니 "직책 없는 언론인 맵핑 허용"도 확인하세요.');
    }
    R.notes.push(`${cms}: title은 원본 소스의 og:title로 확인됐고, 나머지는 렌더링 화면 기준 공통 위치입니다. 같은 빌더의 다른 매체도 같은 위치를 씁니다.`);
  }
}

function feedCandidate(f, homeHost) {
  const typeName = { rss: 'RSS', atom: 'Atom', urlset: /news|google/i.test(f.url) ? '뉴스 사이트맵' : '사이트맵' }[f.kind];
  const c = { label: `${typeName} ${new URL(f.url).pathname}${new URL(f.url).search}`, type: f.kind, typeName, startUrl: f.url, ct: f.ct, notes: [], good: [], fromIndex: f.fromIndex, dblEsc: f.dblEsc };
  c.total = f.entries.length;
  const cls = f.entries.map(e => classifyUrl(e.link));
  // RSS·Atom 항목은 글(기사)이다: 짧은 한 단어 주소(/강물/, /부사관-9/)라도 분류·태그·고정 페이지 주소가 아니면 기사로 본다 (예: 부사관저널 워드프레스 /feed/)
  if (f.kind === 'rss' || f.kind === 'atom') f.entries.forEach((e, i) => { if (cls[i] === 'list' && e.link && !LIST_RE.test(e.link) && (() => { try { const x = new URL(e.link); return x.pathname.replace(/\/$/, '').split('/').length === 2 && x.pathname.length > 2 && noWww(x.host) === noWww(homeHost); } catch (er) { return false; } })()) cls[i] = 'article'; });
  // 사이트맵 앞쪽의 섹션 주소(예: 미디어비 /media-news/journalist → 아래에 /media-news/journalist/496 같은 기사가 있음)는 기사가 아니다
  //   같은 목록 안에서 "이 주소 + /" 로 시작하는 주소가 2개 이상이면 섹션(목록) 주소로 본다
  if (f.kind === 'urlset') {
    const L = f.entries.map(e => String(e.link || '').replace(/\/$/, ''));
    L.slice(0, 50).forEach((u, i) => { if (cls[i] !== 'article' || !u) return; let k = 0; for (const v of L) if (v.startsWith(u + '/') && ++k >= 2) break; if (k >= 2) cls[i] = 'list'; });
    // 기사 주소 대부분이 번호 붙은 같은 모양(예: /rt/news/2490)이면, 번호 없는 다른 모양 주소(/rt/s/people 같은 분류 페이지)는 기사가 아님 (예: 로봇교육신문)
    { const tpl = u => { try { return new URL(u).pathname.replace(/\d+/g, '#'); } catch (e) { return ''; } };
      const arts = L.map((u, i) => cls[i] === 'article' ? tpl(u) : null).filter(Boolean), cnt = {}; arts.forEach(t => cnt[t] = (cnt[t] || 0) + 1);
      const top = Object.entries(cnt).sort((x, y) => y[1] - x[1])[0];
      if (top && /#/.test(top[0]) && top[1] >= 5 && top[1] >= arts.length * 0.7) L.forEach((u, i) => { const t = tpl(u); if (cls[i] === 'article' && t !== top[0] && !/#/.test(t)) cls[i] = 'list'; }); }
  }
  c.articleIdx = cls.map((k, i) => k === 'article' ? i : -1).filter(i => i >= 0);
  c.articleLinks = c.articleIdx.map(i => f.entries[i].link);
  c.dates = c.articleIdx.map(i => f.entries[i].date);
  c.hosts = [...new Set(c.articleLinks.map(l => { try { return new URL(l).host; } catch (e) { return ''; } }))];
  c.hostMatch = c.hosts.length > 0 && c.hosts.every(h => noWww(h) === noWww(homeHost)); // www 유무는 허용 도메인에 둘 다 넣으므로 같은 도메인
  // 외국어판 주소는 아래 XPath 조건으로 따로 빼므로, 섞여 있음·앞쪽 건너뛰기 계산에서 제외 (한국어 주소끼리의 순서로 센다)
  const clsK = cls.filter(k => k !== 'foreign'); c.langFilter = clsK.length < cls.length;
  const nonArt = clsK.map((k, i) => k !== 'article' ? i : -1).filter(i => i >= 0);
  c.prefix = nonArt.length && nonArt.every((v, i) => v === i) ? nonArt.length : 0;
  c.mixed = nonArt.length > 0 && !c.prefix;
  c.xmlOk = !!parseXML(f.text);
  c.xmlText = f.text;
  c.isXmlCt = /xml|rss|atom/i.test(f.ct || '');
  stats(c);
  return c;
}
function stats(c) {
  const ds = c.dates.filter(Boolean);
  c.newest = ds.length ? Math.max(...ds) : null;
  c.oldest = ds.length ? Math.min(...ds) : null;
  let span = c.newest && c.oldest ? (c.newest - c.oldest) / DAY : 0, cnt = ds.length;
  // 아주 옛날 기사 몇 건이 섞이면(예: 비즈니스포스트 RSS 640건 중 1건이 2014년) 기간이 12년으로 잡혀 '하루 1건 미만'이 된다
  //   → 가장 오래된 5%를 빼고 잰 기간이 전체 기간보다 훨씬 짧으면 그 기간으로 센다
  if (ds.length >= 20) {
    const sd = [...ds].sort((a, b) => b - a), k = Math.floor(0.95 * (sd.length - 1)), sp = (sd[0] - sd[k]) / DAY;
    if (sp > 0 && span > 3 * sp + 1) { span = sp; cnt = k + 1; c.outliers = sd.length - cnt; }
  }
  c.spanDays = span;
  c.rate = cnt > 1 && span > 0 ? cnt / Math.max(span, 0.1) : null;
  c.usable = c.articleLinks.length > 0;
}

const noWww = h => String(h || '').replace(/^www\./, '');
async function listCandidates(R, home, homeDoc, origin, homeHost) {
  const cms = R.cms;
  // 첫 화면 링크는 그 화면 주소 기준으로 푼다 (입력이 /gnuboard4/bbs/board.php 같은 하위 경로면 ../bbs/… 가 /gnuboard4/bbs/… 가 돼야 함, <base href>도 따름)
  const HB = (() => { const b0 = R.homePage || home.final || origin + '/', bt = homeDoc.querySelector('base[href]'); return (bt && abs(bt.getAttribute('href'), b0)) || b0; })();
  // list.php 전체기사 itid 스캔
  if (cms.includes('list.php 계열')) {
    const ids = new Set([...home.text.matchAll(/itid=(\d+)/g)].map(m => m[1]));
    for (let i = 1; i <= 25; i++) ids.add(String(i));
    LOG(`list.php 전체기사 탐색 (itid ${ids.size}개)`);
    const res = await pool([...ids], 5, async id => {
      const u = `${origin}/news/list.php?mcode=more&itid=${id}`; const r = await api(u);
      const d = parseHTML(r.text); const v = xp(d, '//div[@class="basicList"]//dt[@class="title"]/a/@href').vals;
      const nums = v.map(h => +(h.match(/(\d+)$/) || [])[1]).filter(Boolean);
      return { id, u, v, nums };
    });
    const good = res.filter(r => r && r.nums && r.nums.length >= 5).map(r => {
      const con = r.nums.slice(0, 10).filter((n, i, a) => i === 0 || a[i - 1] - n === 1).length;
      return { ...r, top: Math.max(...r.nums), con };
    }).sort((a, b) => b.top - a.top || b.con - a.con);
    if (good.length) {
      const g = good[0];
      const links = g.v.map(h => abs(h, g.u));
      R.candidates.push(await htmlCandidate({ label: `전체기사 목록 itid=${g.id}`, type: 'gate', typeName: 'Gate(전체기사)', startUrl: `${origin}/news/list.php?mcode=more&itid=${g.id}&page={page}`, xpath: '//div[@class="basicList"]//dt[@class="title"]/a/@href', links, homeHost, perPage: links.length, extra: `itid ${good.length}개 중 최신 번호가 가장 크고 연속적인 목록 (최대 ${g.top}, 연속 ${g.con}/10)` }));
    }
  }
  // 그누보드: 전체기사(all.php, NETPRO 스킨) → 최신글(new.php)
  if (cms.includes('그누보드')) {
    const ua = origin + '/bbs/all.php?type=web'; const ar = await api(ua);
    if (ar.status === 200) { const b = buildListXPath(parseHTML(ar.text), ua, homeHost); if (b) {
      const boards = [...new Set(b.links.map(l => (l.match(/[?&]bo_table=([^&#]+)/) || [])[1]).filter(Boolean))];
      const boardNote = boards.length > 1 ? ` 여러 게시판(${boards.join(', ')})이 섞여 있습니다 → 기사 게시판만 받으려면 시작 페이지를 /bbs/all.php?bo_table=게시판명&type=web&page={page} 로 좁히세요.` : '';
      R.candidates.push(await htmlCandidate({ label: '그누보드 전체기사 /bbs/all.php', type: 'gate', typeName: 'Gate(전체기사)', startUrl: origin + '/bbs/all.php?type=web&page={page}', xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length, extra: '게시판별 wr_id라 고유키는 비우고, 링크에 붙는 me_id·me_code·type은 비교 제외키로 둡니다.' + boardNote }));
    } }
  }
  if (cms.includes('그누보드')) {
    const u = origin + '/bbs/new.php?view=w'; const r = await api(u);
    if (r.status === 200) { const d = parseHTML(r.text);
      // 최신글 표(기본 스킨 div.tbl_head01 · #fnewlist)만 잡는다 → 사이드바·상단의 인기글 링크(…&page=1)가 섞이지 않고, 여러 게시판 글이 모두 들어온다 (예: 기하성총회신문)
      let b = null;
      for (const x of ['//div[contains(@class,"tbl_head01")]//td[not(@class)]/a[contains(@href,"wr_id=")]/@href', '//div[contains(@class,"tbl_head01")]//a[contains(@href,"wr_id=")]/@href', '//*[@id="fnewlist"]//a[contains(@href,"wr_id=")]/@href']) {
        const ls = xp(d, x).vals.map(v => abs(v, u)).filter(Boolean); const arts = ls.filter(l => classifyUrl(l) === 'article');
        if (arts.length >= 5 && arts.length / ls.length >= 0.8) { b = { xpath: x, links: [...new Set(arts)], raw: ls.length }; break; }
      }
      if (!b) b = buildListXPath(d, u, homeHost); if (b) {
      const boards = [...new Set(b.links.map(l => (l.match(/[?&]bo_table=([^&#]+)/) || [])[1]).filter(Boolean))];
      R.candidates.push(await htmlCandidate({ label: '그누보드 최신글 /bbs/new.php', type: 'gate', typeName: 'Gate(최신글)', startUrl: origin + '/bbs/new.php?view=w&page={page}', xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length,
        extra: '게시판별 wr_id라 고유키는 비웁니다. view=w로 댓글 없이 글만 받습니다.' + (boards.length > 1 ? ` 여러 게시판(${boards.join(', ')})의 글이 섞여 있습니다 → 기사 게시판 그룹만 받으려면 주소에 gr_id=그룹ID를 넣으세요 (예: /bbs/new.php?gr_id=…&view=w&page={page}).` : '') }));
    } }
  }
  // 전체기사/최신기사 링크
  const allLinks = [...homeDoc.querySelectorAll('a[href]')].filter(a => /전체\s?기사|최신\s?기사|최신\s?뉴스|전체\s?뉴스/.test(a.textContent)).map(a => abs(a.getAttribute('href'), HB)).filter(Boolean);
  const listUrls = [...new Set(allLinks)].slice(0, 2);
  if (cms.includes('ND소프트')) listUrls.push(origin + '/news/articleList.html?view_type=sm');
  for (const u of [...new Set(listUrls)]) {
    const r = await api(u); if (r.status !== 200) continue;
    const b = buildListXPath(parseHTML(r.text), u, homeHost);
    if (b && R.candidates.some(c => c.articleLinks && c.articleLinks.slice(0, 5).join() === b.links.slice(0, 5).join())) continue;
    const lc = b ? await htmlCandidate({ label: '목록 페이지 ' + new URL(u).pathname + new URL(u).search, type: 'html', typeName: '일반(목록)', startUrl: u, xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length }) : null;
    if (lc) R.candidates.push(lc);
    // 목록 한 쪽이 하루치도 안 되고 아래에 쪽 번호 링크(…?page=2)가 있으면 {page}로 여러 쪽을 도는 Gate 후보도 (예: 호남미디어연합 /articles.php?total_record=73705&page=2 — 한 쪽 15건이 모두 오늘 기사)
    if (b && b.links.length >= 5 && lc && lc.dates.filter(Boolean).length >= 2 && lc.spanDays < 1) {
      const pd = parseHTML(r.text), path0 = new URL(u).pathname;
      const pg = [...pd.querySelectorAll('a[href]')].map(a => abs(a.getAttribute('href'), u)).find(h => { try { const x = new URL(h); return x.pathname === path0 && /[?&](page|pg|p|cpage|nPage)=2(&|$)/.test(x.search); } catch (e) { return false; } });
      if (pg) {
        const pat = pg.replace(/([?&](?:page|pg|p|cpage|nPage)=)2(?=&|$)/, '$1{page}');
        const c = await htmlCandidate({ label: '목록 페이지 여러 쪽 ' + path0, type: 'gate', typeName: 'Gate(목록 여러 쪽)', startUrl: pat, xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length, extra: `목록 한 쪽에 ${b.links.length}건뿐이라 쪽 번호({page})로 여러 쪽을 받습니다.` });
        c.pages = 3; R.candidates.push(c);
      }
    }
  }
  // 첫 화면 기사 목록이 iframe 안에만 있는 사이트: iframe 안 페이지 + 그 기사 주소에서 번호를 뺀 게시판 목록 (예: 고려일보 main_news3.php · board.php?board=mainnews)
  if ((R._ifr || []).length) {
    const seenU = new Set(), arts = [];
    for (const g of R._ifr) {
      const b = buildListXPath(g.d, g.u, homeHost); if (b) arts.push(...b.links);
      if (b && b.links.length >= 3 && !seenU.has(g.u)) { seenU.add(g.u); const c = await htmlCandidate({ label: '첫 화면 iframe 목록 ' + new URL(g.u).pathname, type: 'html', typeName: '일반(목록)', startUrl: g.u, xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length, extra: '첫 화면은 iframe으로 이 페이지를 불러옵니다 (크롤러는 iframe 안을 따라가지 않아 이 주소를 시작 페이지로).' }); if (c) R.candidates.push(c); }
    }
    // 기사 주소(board.php?board=X&command=body&no=N)에서 번호·보기 명령을 빼면 그 게시판 목록 (게시판마다 하나, 많이 나온 순으로 3개)
    const grp = {};
    for (const u of new Set(arts)) { try { const x = new URL(u); const q = [...x.searchParams].filter(([k, v]) => !/^\d+$/.test(v) && !/^(command|mode|act|action|cmd|page|s|sca)$/i.test(k)); if (!q.length || q.length === [...x.searchParams].length) continue; const lu = x.origin + x.pathname + '?' + q.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'); grp[lu] = (grp[lu] || 0) + 1; } catch (e) { } }
    for (const [lu] of Object.entries(grp).sort((a, b) => b[1] - a[1]).slice(0, 3)) {
      if (seenU.has(lu)) continue; seenU.add(lu);
      const r = await api(lu); if (!r || r.status !== 200) continue;
      const b = buildListXPath(parseHTML(r.text), lu, homeHost); if (!b || b.links.length < 3) continue;
      const c = await htmlCandidate({ label: '기사 주소의 게시판 목록 ' + new URL(lu).search, type: 'html', typeName: '일반(게시판 목록)', startUrl: lu, xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length }); if (c) R.candidates.push(c);
    }
  }
  // 분야 메뉴만 있고 전체기사 메뉴가 없는 사이트: 분야 값(section=10·20…)만 다른 메뉴 링크가 4개 이상이면 분야 값을 비운 주소가 전체 목록인 경우가 많다 (예: 경기북부종합뉴스 ?doc=news/main.htm&section=)
  {
    const grp = {};
    for (const a of homeDoc.querySelectorAll('a[href]')) { const u = abs(a.getAttribute('href'), HB); if (!u) continue; let x; try { x = new URL(u); if (x.host.replace(/^www\./, '') !== homeHost.replace(/^www\./, '')) continue; } catch (e) { continue; }
      for (const [k, v] of x.searchParams) { if (!/^(section|sec|sect|cate|category|categ|cat|code|sc|part|kind|gubun)$/i.test(k) || !v) continue; const key = x.href.replace(new RegExp('([?&]' + k + '=)[^&#]*'), '$1'); /* searchParams.set은 doc=news/main.htm의 /를 %2F로 바꿔서 글자로 바꾼다 */ (grp[key] = grp[key] || new Set()).add(v); } }
    for (const [lu] of Object.entries(grp).filter(([, v]) => v.size >= 4).sort((a, b) => b[1].size - a[1].size).slice(0, 1)) {
      if (R.candidates.some(c => c.startUrl === lu)) continue;
      LOG('분야를 비운 전체 목록 확인: ' + lu);
      const r = await api(lu); if (!r || r.status !== 200) continue;
      const b = buildListXPath(parseHTML(r.text), lu, homeHost); if (!b || b.links.length < 5) { LOG('  → 기사 링크 묶음 없음'); continue; }
      const c = await htmlCandidate({ label: '분야를 비운 전체 목록 ' + new URL(lu).search, type: 'html', typeName: '일반(전체 목록)', startUrl: lu, xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length, extra: '메뉴의 분야 링크에서 분야 값을 비운 주소입니다 (모든 분야 기사가 나오는지 확인하세요).' });
      if (c) R.candidates.push(c);
    }
  }
  // 기사 게시판 메뉴 (예: 아임웹 /magazine "매거진") — RSS에 채용·행사 같은 다른 게시판이 섞일 때 기사 게시판만 받기 위한 후보
  const sameHost = u => { try { return new URL(u).host.replace(/^www\./, '') === homeHost.replace(/^www\./, ''); } catch (e) { return false; } };
  // 언어 경로가 앞에 붙은 사이트(/ko-kr/articles)와, 메뉴에 분야 링크(/ko-kr/articles?category=…)만 있는 경우도 기본 목록(/ko-kr/articles)을 후보로 본다
  const boardMenu = [...homeDoc.querySelectorAll('a[href]')].map(a => ({ t: fbNorm(a.textContent), u: abs(a.getAttribute('href'), HB) }))
    .map(x => { if (!x.u || !sameHost(x.u)) return null; const p = new URL(x.u); const m = p.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?([^\/]+)\/?$/i); if (!m) return null;
      const seg = m[1]; const named = /^(news|article|articles|magazine)$/i.test(seg);
      if (p.search && !(named && /^\?(category|cat|section|sc)=/i.test(p.search))) return null;
      if (!(named || (!p.search && x.t.length <= 8 && /^(뉴스|기사|매거진|전체\s?기사|전체\s?뉴스)$/.test(x.t)))) return null; // 칼럼·사설 같은 일부 분야는 제외
      return { t: p.search ? seg : x.t, u: origin + p.pathname }; }).filter(Boolean);
  const seenBoard = new Set();
  for (const m of boardMenu) {
    const seg = new URL(m.u).pathname.replace(/^\/|\/$/g, ''); if (seenBoard.has(seg) || seenBoard.size >= 2) continue; seenBoard.add(seg);
    const r = await api(m.u); if (r.status !== 200) continue;
    const b = buildListXPath(parseHTML(r.text), m.u, homeHost); if (!b || b.links.length < 3) continue;
    const c = await htmlCandidate({ label: `기사 게시판 /${seg} (${m.t || seg})`, type: 'html', typeName: '일반(기사 게시판)', startUrl: m.u, xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length });
    c.board = seg; c.boardLabel = m.t || seg; R.candidates.push(c);
  }
  // 그누보드 기사 게시판 메뉴 (예: "뉴스" → /bbs/board.php?bo_table=sub03_01) — 최신글(new.php)에 지난방송·공지 같은 다른 게시판이 섞일 때 쓰는 후보
  if (cms.includes('그누보드')) {
    const gb = new Map();
    homeDoc.querySelectorAll('a[href*="bo_table="]').forEach(a => {
      const u = abs(a.getAttribute('href'), HB); if (!u || !sameHost(u)) return;
      const q = new URL(u).searchParams; const bt = q.get('bo_table'); if (!bt || q.get('wr_id') || gb.has(bt)) return;
      const t = fbNorm(a.textContent); if (t && t.length <= 12 && /뉴스|기사|보도/.test(t) && !/제보|구독|공지/.test(t)) gb.set(bt, t);
    });
    for (const [bt, t] of [...gb].slice(0, 2)) {
      const su = `${origin}/bbs/board.php?bo_table=${bt}`; const r = await api(su); if (r.status !== 200) continue;
      const b = buildListXPath(parseHTML(r.text), su, homeHost); if (!b || b.links.length < 3) continue;
      const c = await htmlCandidate({ label: `기사 게시판 ${bt} (${t})`, type: 'gate', typeName: 'Gate(기사 게시판)', startUrl: `${su}&page={page}`, xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length, extra: '게시판별 wr_id라 고유키는 비웁니다.' });
      c.board = bt; c.boardLabel = t; R.candidates.push(c);
    }
  }
  // 게시판이 여러 개로 나뉘고 전체기사·RSS·사이트맵이 없는 사이트: 메뉴의 게시판 목록(같은 주소에 class=…만 다름)을 {categ}로 묶어 Gate 하나로 돈다
  //   예) 일간경찰신문 /cgi/board.html?class=news_total·news_case·… (기사 주소도 같은 class 값을 가짐)
  // RSS·사이트맵이 멈춘 사이트: 홈페이지에 걸린 최신 기사(번호가 더 큰 기사)가 3건 이상 목록에 없으면 '갱신 멈춤'
  //   예) 인천사이다뉴스 사이트맵은 83094번(12/20)에서 멈췄고 홈페이지에는 83284번까지 있음 → 메뉴 분류 목록 Gate로
  {
    // 기사 번호: 4자리 이상 숫자 중 연도(2026)·분류 코드(03070000처럼 뒤가 0000)는 빼고 마지막 것
    const idOf = u => { const ns = (String(u).match(/\d{4,}/g) || []).filter(x => !/^(19|20)\d\d$/.test(x) && !/0000$/.test(x)); return ns.length ? +ns[ns.length - 1] : null; };
    const homeIds = [...new Set([...homeDoc.querySelectorAll('a[href]')].map(a => abs(a.getAttribute('href'), HB)).filter(u => u && sameHost(u) && classifyUrl(u) === 'article').map(idOf).filter(Boolean))];
    // 몇 분 늦게 갱신되는 RSS(예: 재경일보)는 멈춘 게 아니므로, 마지막 기사가 하루 넘게 지났을 때만 (날짜가 없으면 5건 이상 빠졌을 때)
    if (homeIds.length >= 5) for (const c of R.candidates.filter(c => ['rss', 'atom', 'urlset'].includes(c.type) && (c.articleLinks || []).length >= 5)) {
      const ids = c.articleLinks.map(idOf).filter(Boolean); if (ids.length < c.articleLinks.length * 0.8) continue;
      const mx = Math.max(...ids), newer = homeIds.filter(i => i > mx);
      if (newer.length >= 2 && (c.newest ? Date.now() - c.newest > DAY : newer.length >= 5)) { c.stale = true; c.notes.push(`홈페이지에 걸린 최신 기사 ${newer.length}건(예: ${Math.max(...newer)}번)이 이 목록에 없음 → 목록 갱신이 멈춘 것 같음 (마지막 ${mx}번)`); }
    }
  }
  // 홈페이지 기사 목록을 자바스크립트로 그리는 사이트(Next.js 등): 원본 소스에 기사 링크가 거의 없다 → 크롤러는 AJAX(StartUrl)로 홈을 그려서 링크를 얻어야 한다 (예: 경기경제신문 kyungkm.org)
  {
    const homeArts = [...homeDoc.querySelectorAll('a[href]')].map(a => abs(a.getAttribute('href'), HB)).filter(u => u && sameHost(u) && classifyUrl(u) === 'article');
    const jsApp = /\/_next\/static\/|__NUXT__|<div id="(root|app|__next|__nuxt)"|\/assets\/index-[\w-]+\.js/.test(home.text || '');
    if (jsApp && new Set(homeArts).size < 3) {
      // 옛 사이트맵·RSS만 남은 경우(최신 기사가 60일 넘게 전) → 갱신 멈춤으로 보고 홈(AJAX)을 시작 페이지로
      for (const c of R.candidates.filter(c => ['rss', 'atom', 'urlset'].includes(c.type) && !c.stale && c.newest && Date.now() - c.newest > 60 * DAY)) { c.stale = true; c.notes.push(`목록의 최신 기사가 ${Math.round((Date.now() - c.newest) / DAY)}일 전 → 갱신이 멈춘 옛 목록 (홈페이지는 자바스크립트로 최신 기사를 그림)`); }
      const known = R.candidates.flatMap(c => c.articleLinks || []).filter(u => sameHost(u));
      const seg = Object.entries(known.reduce((m, u) => { const p = new URL(u).pathname.split('/').filter(Boolean); if (p.length >= 2) { const k = '/' + p[0] + '/'; m[k] = (m[k] || 0) + 1; } return m; }, {})).sort((a, b) => b[1] - a[1])[0];
      if (seg && seg[1] >= 2 && !R.candidates.some(c => c.usable && !c.stale && (c.articleLinks || []).length >= 5)) {
        R.csrStart = { url: (R.homePage || origin + '/'), xpath: `//a[contains(@href,"${seg[0]}")]/@href` };
        R.warns.push(`홈페이지 기사 목록을 자바스크립트로 그리는 사이트이고, RSS·사이트맵은 갱신이 멈췄거나 없습니다 → 시작 페이지 ${R.csrStart.url} + AJAX 렌더링(StartUrl) 체크 + 파싱 링크 ${R.csrStart.xpath} 로 설정합니다. 원본 소스로는 링크를 확인할 수 없으니 저장 후 서버에서 링크가 들어오는지 확인하세요.`);
      }
    }
  }
  if (!R.candidates.some(c => (c.articleLinks || []).length >= 5 && !c.stale)) {
    const arts = [...homeDoc.querySelectorAll('a[href]')].map(a => abs(a.getAttribute('href'), HB)).filter(u => u && sameHost(u) && classifyUrl(u) === 'article');
    // 같은 기사를 사진·제목으로 두 번 거는 경우가 많아 중복 제거
    const byPath = {}; [...new Set(arts)].forEach(u => { const x = new URL(u); (byPath[x.pathname] = byPath[x.pathname] || []).push(x); });
    const main = Object.entries(byPath).sort((a, b) => b[1].length - a[1].length)[0];
    if (main && main[1].length >= 3) {
      const path = main[0], au = main[1];
      // 기사 번호: 숫자(12345) 또는 글자+숫자(ARTICLE_00018764, 예: 거제인터넷뉴스 view.do?articleId=)
      const ID_V = v => /^\d+$/.test(v) || /^[A-Za-z]{1,12}[_-]?\d{4,}$/.test(v);
      const idKeys = new Set(Object.keys(Object.fromEntries(au[0].searchParams)).filter(k => au.every(x => x.searchParams.has(k) && ID_V(x.searchParams.get(k))) && new Set(au.map(x => x.searchParams.get(k))).size > au.length / 2)); // 기사 번호만
      const allMenu = [...homeDoc.querySelectorAll('a[href]')].map(a => ({ t: fbNorm(a.textContent).replace(/\s*>$/, ''), u: abs(a.getAttribute('href'), HB) })).filter(m => m.u && sameHost(m.u));
      let menu = allMenu.filter(m => new URL(m.u).pathname === path && ![...idKeys].some(k => new URL(m.u).searchParams.has(k)));
      let listPath = path;
      // 목록 파일이 기사 파일과 다른 사이트: 같은 폴더의 …list… 파일이 기사 주소와 같은 분류 파라미터를 쓰면 그 목록으로 (예: 인천사이다뉴스 gisa_view.htm ↔ gisa_list.htm?gisa_category=)
      if (menu.length < 2) {
        const dir = path.replace(/[^/]*$/, ''), keys0 = Object.keys(Object.fromEntries(au[0].searchParams)).filter(k => !idKeys.has(k));
        const lp = {}; allMenu.forEach(m => { const x = new URL(m.u); if (x.pathname !== path && x.pathname.startsWith(dir) && /list/i.test(x.pathname.split('/').pop()) && keys0.some(k => x.searchParams.has(k))) (lp[x.pathname] = lp[x.pathname] || []).push(m); });
        const top = Object.entries(lp).sort((a, b) => b[1].length - a[1].length)[0];
        if (top && top[1].length >= 2) { listPath = top[0]; menu = top[1]; }
      }
      // 기사마다 다른 숫자 값이면 게시판이 아니라 기사 번호 (예: KBoard ?uid=29694&mod=document&page_id=71 의 uid)
      for (const P of Object.keys(Object.fromEntries(au[0].searchParams)).filter(k => !idKeys.has(k) && au.every(x => x.searchParams.has(k)) && !(au.every(x => ID_V(x.searchParams.get(k))) && new Set(au.map(x => x.searchParams.get(k))).size > Math.max(2, au.length / 2)))) {
        const vals = new Map();
        menu.forEach(m => { const v = (new URL(m.u).searchParams.get(P) || '').trim(); if (v && /^[\w-]+$/.test(v) && !vals.has(v)) vals.set(v, m.t); });
        let news = [...vals].filter(([v, t]) => !NON_NEWS_STRONG.test(t) && !/채용|구인|구직|쇼핑|이벤트/.test(t) && !/연혁|회사\s?소개|인사말|오시는\s?길|광고|구독|개인정보|약관|윤리|강령|\bads?\b|advertis/i.test(t)); // 영문 'Ads'(광고) 메뉴도 뺀다 (예: 인천사이다뉴스 사이다 Ads)
        // 분류 코드가 계층형 숫자(01000000·01010000…)면 큰 분류(뒤쪽 0이 가장 많은 값)만 돈다 (큰 분류 목록에 하위 분류 기사가 다 나옴)
        if (listPath !== path && news.length > 4 && news.every(([v]) => /^\d{4,}$/.test(v)) && new Set(news.map(([v]) => v.length)).size === 1) {
          news = news.filter(([v]) => !/^0+$/.test(v)); // 00000000(전체·기타)은 분류가 아님
          const z = v => (v.match(/0+$/) || [''])[0].length, mz = Math.max(...news.map(([v]) => z(v)));
          const big = news.filter(([v]) => z(v) === mz); if (big.length >= 2) news = big;
        }
        if (news.length < 2) continue;
        const got = (await pool(news.slice(0, 12), 3, async ([v, t]) => { const u = `${origin}${listPath}?${P}=${v}`; const r = await api(u); if (r.status !== 200) return null; const own = x => { try { return new URL(x).searchParams.get(P) === v; } catch (e) { return false; } }; const b = buildListXPath(parseHTML(r.text), u, homeHost, own) || buildListXPath(parseHTML(r.text), u, homeHost); return b && b.links.length ? { v, t, b, doc: parseHTML(r.text), u } : null; })).filter(Boolean);
        if (got.length < 2) continue;
        // 주소 모양으로 고른 파싱 링크(…bo_table=B11&wr_id=)는 게시판 값이 들어 있어 게시판마다 다르다 → 기사 번호 이름(wr_id=)으로만 고른다
        got.forEach(g => { if (/^\/\/a\[contains\(@href,/.test(g.b.xpath) && g.b.xpath.includes(`${P}=${g.v}`) && idKeys.size) g.b.xpath = `//a[contains(@href,"${[...idKeys][0]}=")]/@href`; });
        // 게시판마다 같은 파싱 링크가 통하는 것만
        const cnt = {}; got.forEach(g => cnt[g.b.xpath] = (cnt[g.b.xpath] || 0) + 1);
        const xp0 = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
        const ok = got.map(g => ({ ...g, links: xp(g.doc, xp0).vals.map(h => abs(h, g.u)).filter(u => u && classifyUrl(u) === 'article') })).filter(g => g.links.length);
        if (ok.length < 2) continue;
        const links = [...new Set(ok.flatMap(g => g.links))];
        const c = await htmlCandidate({ label: `게시판 ${ok.length}개 ({categ}: ${ok.map(g => g.t || g.v).join('·')})`, type: 'gate', typeName: 'Gate(게시판별 {categ})', startUrl: `${origin}${listPath}?${P}={categ}`, xpath: xp0, links, homeHost, perPage: Math.max(...ok.map(g => g.links.length)),
          extra: `전체기사·RSS·사이트맵이 없어 메뉴의 게시판 ${ok.length}개를 {categ}로 돕니다: ${ok.map(g => g.v).join(', ')}` });
        c.categs = ok.map(g => g.v); c.noPage = true;
        R.candidates.push(c);
        break;
      }
      // 메뉴 게시판 주소가 기사 주소와 아예 다른 사이트: 메뉴 링크 중 '같은 주소 + 값만 다른 파라미터 하나'(3개 이상)를 게시판으로 보고,
      //   기사 목록이 나오는 게시판 중 최근 기사가 올라오는 게시판만 {categ}로 돈다 (몇 달째 멈춘 게시판은 뺌, 다른 게시판으로 넘어가는 메뉴도 뺌)
      //   예) 군위의성인터넷뉴스(JSP) 기사 /front/news/view.do?articleId=ARTICLE_00029339 ↔ 게시판 /index.do?menu_id=00000012·00000021·00000031
      if (!R.candidates.some(c => c.categs)) {
        const groups = {}, idOf = u => { const ns = (String(u).match(/\d{4,}/g) || []).filter(x => !/^(19|20)\d\d$/.test(x) && !/0000$/.test(x)); return ns.length ? +ns[ns.length - 1] : null; };
        allMenu.forEach(m => { let x; try { x = new URL(m.u); } catch (e) { return; } if (x.pathname === path) return; const ks = [...x.searchParams.keys()]; if (ks.length !== 1) return; const k = ks[0], v = (x.searchParams.get(k) || '').trim(); if (!/^[\w-]{1,24}$/.test(v)) return;
          const g = groups[x.pathname + '?' + k] || (groups[x.pathname + '?' + k] = { lp: x.pathname, P: k, vals: new Map() }); if (!g.vals.has(v)) g.vals.set(v, m.t); });
        const g0 = Object.values(groups).filter(g => g.vals.size >= 3).sort((a, b) => b.vals.size - a.vals.size)[0];
        if (g0) {
          const news = [...g0.vals].filter(([v, t]) => !NON_NEWS_STRONG.test(t) && !/채용|구인|구직|쇼핑|이벤트|연혁|회사\s?소개|인사말|오시는\s?길|광고|구독|개인정보|약관|윤리|강령|로그인|회원/i.test(t)).slice(0, 16);
          const keepArt = x => { try { return new URL(x).pathname === path; } catch (e) { return false; } };
          const got = (await pool(news, 1, async ([v, t]) => { /* 한 번에 하나씩 — 동시에 여러 페이지를 열면 오류 화면을 주는 사이트가 있음(군위의성인터넷뉴스 eGovFrame) */ const u = `${origin}${g0.lp}?${g0.P}=${v}`; const r = await api(u); if (r.status !== 200) return null; try { const fv = new URL(r.final || u).searchParams.get(g0.P); if (fv && fv !== v) return null; } catch (e) { } /* 다른 게시판으로 넘어가는 메뉴(뉴스 → 군위뉴스)는 뺌 */ const doc = parseHTML(r.text); const b = buildListXPath(doc, u, homeHost, keepArt); return b && b.links.length >= 3 ? { v, t, b, doc, u } : null; })).filter(Boolean);
          if (got.length) {
            const cnt = {}; got.forEach(g => cnt[g.b.xpath] = (cnt[g.b.xpath] || 0) + 1);
            const xp0 = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
            const ok = got.map(g => ({ ...g, links: xp(g.doc, xp0).vals.map(h => abs(h, g.u)).filter(u => u && keepArt(u)) })).filter(g => g.links.length >= 3);
            // 모든 게시판을 합친 최신 기사(번호 큰 순으로 목록 한 화면의 3배)에 목록의 1/4 이상(최소 2건) 든 게시판만 — 몇 달째 멈춘 게시판·가끔 한두 건 겹쳐 올리는 게시판은 뺌
            const per = Math.max(...ok.map(g => g.links.length)), allIds = [...new Set(ok.flatMap(g => g.links.map(idOf)).filter(Boolean))].sort((x, y) => y - x), top = new Set(allIds.slice(0, per * 3));
            const act = allIds.length >= 5 ? ok.filter(g => new Set(g.links.map(idOf).filter(i => top.has(i))).size >= Math.max(2, Math.ceil(g.links.length / 4))) : [];
            if (act.length) {
              const links = [...new Set(act.flatMap(g => g.links))];
              const c = await htmlCandidate({ label: `게시판 ${act.length}개 ({categ}: ${act.map(g => g.t || g.v).join('·')})`, type: 'gate', typeName: 'Gate(게시판별 {categ})', startUrl: `${origin}${g0.lp}?${g0.P}={categ}`, xpath: xp0, links, homeHost, perPage: Math.max(...act.map(g => g.links.length)),
                extra: `전체기사·RSS·사이트맵이 없어 메뉴 게시판 ${ok.length}개 중 최근 기사가 올라오는 ${act.length}개를 {categ}로 돕니다: ${act.map(g => g.v).join(', ')}` + (ok.length > act.length ? ` (최근 기사 없는 ${ok.length - act.length}개는 뺌)` : '') });
              c.categs = act.map(g => g.v); c.noPage = true;
              R.candidates.push(c);
            }
          }
        }
      }
    }
  }
  // 홈페이지 자체 (최후 수단)
  const hp = HB; // 입력한 화면(목록 페이지 포함) 그대로 — 예전에는 홈('/')으로 잡아 하위 경로의 상대 링크가 틀렸음 (예: 경농신문 /gnuboard4/bbs/board.php)
  const hb0 = buildListXPath(homeDoc, hp, homeHost), hb = (hb0 && latestBox(homeDoc, hp, homeHost, null, hb0)) || hb0; // 메인에서만: 최신 기사 상자 우선
  if (hb) { const hc = await htmlCandidate({ label: hp === (R.homePage || origin + '/') ? '홈페이지 기사 목록' : '입력한 목록 페이지 ' + (() => { try { const x = new URL(hp); return x.pathname + x.search; } catch (e) { return hp; } })(), type: 'home', typeName: '일반(홈페이지)', startUrl: hp, xpath: hb.xpath, links: hb.links, homeHost, perPage: hb.links.length }); if (hb.latestNote && hc.notes) hc.notes.push(hb.latestNote + ' → 메인에 최신 기사가 이만큼만 보이므로 주기를 너무 길게 잡지 마세요'); R.candidates.push(hc); }
}
async function searchCandidate(R, homeDoc, origin, homeHost) {
  const urls = [];
  for (const f of [...homeDoc.querySelectorAll('form')].slice(0, 5)) {
    if ((f.getAttribute('method') || 'get').toLowerCase() === 'post') continue;
    const inp = f.querySelector('input[type="search"],input[type="text"],input:not([type])'); const name = inp && inp.getAttribute('name'); if (!name) continue;
    const act = abs(f.getAttribute('action') || '', origin); if (!act) continue;
    try { const u = new URL(act); if (u.host.replace(/^www\./, '') !== homeHost.replace(/^www\./, '')) continue; f.querySelectorAll('input[type="hidden"][name]').forEach(h => u.searchParams.set(h.getAttribute('name'), h.getAttribute('value') || '')); u.searchParams.set(name, '%%'); urls.push(u.href); } catch (e) { }
  }
  urls.push(origin + '/?s=%25%25'); // 워드프레스 기본 검색
  const homeArts = new Set([...homeDoc.querySelectorAll('a[href]')].map(a => abs(a.getAttribute('href'), origin)).filter(u => u && classifyUrl(u) === 'article'));
  for (const u of [...new Set(urls)]) {
    const r = await api(u); if (!r.ok || r.status !== 200) continue;
    const b = buildListXPath(parseHTML(r.text), u, homeHost); if (!b || b.links.length < 5) continue;
    const same = b.links.filter(l => homeArts.has(l)).length / b.links.length;
    if (same >= 0.9) { R.notes.push(`검색 주소(${new URL(u).pathname + new URL(u).search})가 검색 결과 대신 홈페이지와 같은 내용을 돌려줘서 쓰지 않았습니다.`); continue; }
    R.candidates.push(await htmlCandidate({ label: '사이트 검색(%%) 결과 ' + new URL(u).pathname + new URL(u).search, type: 'html', typeName: '일반(검색 %%)', startUrl: u, xpath: b.xpath, links: b.links, homeHost, perPage: b.links.length, extra: '전체기사·RSS·사이트맵이 없어 사이트 검색에 %%를 넣은 결과 페이지를 전체기사 페이지로 씁니다 (지침).' }));
    return true;
  }
  return false;
}
async function htmlCandidate(o) {
  const c = { label: o.label, type: o.type, typeName: o.typeName, startUrl: o.startUrl, xpath: o.xpath, notes: [], good: [], perPage: o.perPage, extra: o.extra };
  c.articleLinks = [...new Set(o.links)]; c.total = c.articleLinks.length; c.prefix = 0; c.mixed = false; c.isXmlCt = true; c.xmlOk = true;
  c.hosts = [...new Set(c.articleLinks.map(l => new URL(l).host))]; c.hostMatch = c.hosts.every(h => noWww(h) === noWww(o.homeHost));
  // 첫/중간/마지막 기사 날짜 추정
  const pick = [...new Set([0, Math.floor(c.articleLinks.length / 2), c.articleLinks.length - 1])];
  const ds = await pool(pick.map(i => c.articleLinks[i]), 3, async u => sniffDate((await api(u)).text));
  c.dates = ds; stats(c);
  if (c.dates.filter(Boolean).length >= 2 && c.spanDays > 0) c.rate = c.articleLinks.length / Math.max(c.spanDays, 0.1);
  return c;
}

// RSS·사이트맵 등에 기사 외 게시판(채용·행사·교육 등)이 섞여 있고, 기사 게시판 목록이 따로 있으면 그 목록을 추천
const boardOf = u => { try { const x = new URL(u); return x.searchParams.get('bo_table') || x.pathname.split('/')[1] || ''; } catch (e) { return ''; } };
const NON_NEWS_BOARD = /채용|알바|아르바이트|구인|구직|모집|공고|행사|축제|이벤트|교육|강좌|쇼핑|상품|공지|지난\s?방송|방송\s?듣기|다시\s?(듣기|보기)|선곡|자유\s?게시판|갤러리|Q&A|열린\s?마당|아카데미|제보하기|parttime|part_time|job|recruit|permanent|event|edu|shop|notice|support|activity|program/i;
// 기사가 아닌 게 확실한 게시판 (한 건만 섞여도 기사 게시판을 추천)
const NON_NEWS_STRONG = /지난\s?방송|방송\s?듣기|다시\s?(듣기|보기)|선곡|자유\s?게시판|갤러리|Q&A|제보하기|공지\s?사항/i;
function preferNewsBoard(R, homeDoc, origin) {
  const nb = R.candidates.filter(c => c.usable && c.board);
  const top = R.candidates.filter(c => c.usable).sort((a, b) => b.score - a.score)[0];
  if (!nb.length || !top || top.board) return;
  const boards = [...new Set((top.articleLinks || []).map(boardOf).filter(Boolean))];
  if (boards.length < 2) return;
  const label = {};
  homeDoc.querySelectorAll('a[href]').forEach(a => { const u = abs(a.getAttribute('href'), origin); if (!u) return; const b = boardOf(u), t = fbNorm(a.textContent); if (b && t && t.length <= 12 && !label[b]) label[b] = t; });
  const non = boards.filter(b => NON_NEWS_BOARD.test(b) || NON_NEWS_BOARD.test(label[b] || ''));
  // 기사 외 게시판 글이 30% 이상일 때만 (뉴스 분야 이름이 '교육'처럼 걸리는 경우 방지)
  const nonShare = (top.articleLinks || []).filter(u => non.includes(boardOf(u))).length / Math.max((top.articleLinks || []).length, 1);
  const strong = non.some(b => NON_NEWS_STRONG.test(label[b] || ''));
  if (!non.length || (nonShare < 0.3 && !strong)) return;
  const n = nb.find(c => boards.includes(c.board)) || nb[0];
  n.score = top.score + 1;
  n.good.push(`기사 게시판만 수집 (${top.typeName}에는 채용·행사 등 다른 게시판이 섞여 있음)`);
  top.notes.push(`기사 외 게시판이 섞여 있음: ${non.map(b => label[b] ? `${label[b]}(${b})` : b).join(', ')}`);
  R.notes.push(`${top.label}에는 기사 외 게시판(${non.map(b => label[b] ? `${label[b]}(${b})` : b).join(', ')})이 섞여 있어, 기사 게시판 "${n.boardLabel}"(/${n.board}) 목록을 추천합니다. 모든 게시판 글을 받으려면 ${top.label}을 쓰세요.`);
}

function scoreCandidates(R) {
  const now = Date.now();
  const bestNewest = Math.max(...R.candidates.filter(c => c.usable && c.newest).map(c => c.newest), 0);
  for (const c of R.candidates) {
    if (c.dblEsc && (c.articleLinks || []).some(l => /&amp;/.test(l))) {
      c.usable = false; c.score = -999;
      c.notes.push('링크가 &amp;amp;로 이중 인코딩돼 있어 크롤러가 받는 주소가 "…&amp;wr_id=…"처럼 깨집니다. 이 주소로 접속하면 기사 대신 다른 페이지(목록 등)가 열려서 사용할 수 없습니다 → 전체기사 페이지 등 다른 수집 경로를 쓰세요.');
      continue;
    }
    if (!c.usable) { c.score = -999; c.notes.push('기사 링크 없음'); continue; }
    // 워드프레스 댓글 피드(/comments/feed/)는 새 댓글이 달린 기사 목록 → 같은 기사가 여러 번(#comment-번호) 나오고 새 기사가 빠진다 (예: 토픽트리)
    if (/\/comments\/feed\/?$|[?&]feed=comments/i.test(c.startUrl) || ((c.articleLinks || []).length && c.articleLinks.filter(u => /#comment-\d+/.test(u)).length >= c.articleLinks.length / 2)) { c.usable = false; c.score = -999; c.notes.push('댓글 피드(새 댓글이 달린 기사 목록) → 기사 목록이 아님'); continue; }
    let s = { rss: 50, atom: 45, urlset: /뉴스/.test(c.typeName) ? 42 : 36, gate: 34, html: 30, home: 20 }[c.type] || 20;
    c.good.push(`${c.typeName} 형식`);
    if (c.stale) s -= 35; // 홈페이지의 최신 기사가 이 목록에 없음 (갱신 멈춤)
    if (['rss', 'atom', 'urlset'].includes(c.type)) {
      if (!c.isXmlCt) { s -= 25; c.notes.push(`Content-Type이 ${c.ct} → 크롤러가 HTML로 읽으면 link가 비는 문제 가능`); }
      if (!c.xmlOk) { s -= 15; c.notes.push('XML 파싱 오류 (특수문자 등)'); }
      if (c.dblEsc) { s -= 10; c.notes.push('&amp;amp; 이중 이스케이프 → 링크가 깨질 수 있음'); }
    }
    if (!c.hostMatch) { s -= 40; c.notes.push(`기사 링크 도메인(${c.hosts.join(', ')})이 홈페이지(${R.homeHost})와 다름`); } else c.good.push('링크 도메인 = 홈페이지 도메인');
    if (c.newest && bestNewest && bestNewest - c.newest > DAY) { s -= 30; c.notes.push(`최신 기사 반영이 ${Math.round((bestNewest - c.newest) / DAY)}일 늦음`); }
    if (c.newest && now - c.newest > 90 * DAY) c.notes.push('최종 기사가 3개월 이상 지남');
    if (c.mixed) { s -= 20; c.notes.push('기사 외 주소(목록·카테고리)가 중간에 섞여 있음'); }
    if (c.prefix) { s -= 5; c.notes.push(`앞쪽 ${c.prefix}건은 기사 외 주소 → position()으로 건너뜀`); }
    if (c.type !== 'gate' && c.type !== 'html' && c.type !== 'home') {
      if (c.spanDays < 1 && c.total >= 10) { s -= 8; c.notes.push('담긴 범위가 하루 미만 → 주기를 짧게 해야 누락 없음'); }
      if (c.spanDays >= 2) c.good.push(`약 ${Math.round(c.spanDays)}일치 기사 수록`);
    }
    if (c.newest && now - c.newest < 3 * DAY) c.good.push('최신 기사 반영됨 (' + fmt(c.newest) + ')');
    // 월별·날짜별 사이트맵(sitemap-2026-12-1.xml)은 달이 바뀌면 주소가 바뀌어 수집이 멈춘다
    if (['urlset', 'rss', 'atom'].includes(c.type) && /(19|20)\d{2}[-_]?(0[1-9]|1[0-2])(?!\d)/.test(new URL(c.startUrl).pathname)) { s -= 30; c.weak = true; c.notes.push('월별(날짜별) 사이트맵이라 달이 바뀌면 주소가 바뀜'); }
    // 기자·고정 페이지·분류용 사이트맵(reporter-sitemap.xml, sitemap-static.xml)은 기사 목록이 아니다
    if (['urlset', 'rss', 'atom'].includes(c.type) && /(static|pages?|reporters?|authors?|writers?|categor(y|ies)|tags?|members?|compan(y|ies)|video|image|issues?|editions?|volumes?)[-_.]?(sitemap|\d|\.xml)|sitemap[-_](static|pages?|reporters?|authors?|categor(y|ies)|tags?|compan(y|ies)|video|image|issues?|editions?)/i.test(new URL(c.startUrl).pathname)) { s -= 40; c.weak = true; c.notes.push('기자·고정 페이지·분류·호(issue)별 사이트맵이라 기사 목록이 아님'); }
    // 여러 쪽으로 나뉜 사이트맵의 2쪽 이후(news-sitemap.xml?page=2)는 옛 기사만 담긴다
    if (['urlset', 'rss', 'atom'].includes(c.type) && /[?&](page|p|pg|paged)=([2-9]|\d{2,})(&|$)/i.test(new URL(c.startUrl).search)) { s -= 25; c.weak = true; c.notes.push('여러 쪽으로 나뉜 목록의 2쪽 이후라 최신 기사가 아님'); }
    // 번호가 계속 바뀌는 조각 사이트맵(news-sitemap-ko-1313.xml)은 새 기사가 다음 번호 파일로 넘어가 수집이 멈춘다
    else if (['urlset', 'rss', 'atom'].includes(c.type) && /[-_]\d{3,}\.xml$/i.test(new URL(c.startUrl).pathname)) { s -= 25; c.weak = true; c.notes.push('번호가 바뀌는 조각 사이트맵(…-1313.xml)이라 새 기사가 다음 번호 파일로 넘어가면 수집이 멈춤'); }
    c.score = s;
    planRange(c);
  }
  preferMore(R);
}
// 기사가 훨씬 많은 후보가 있으면 적은 후보를 내린다 (예: 최근 RSS 1건 vs 목록 10건, RSS 10건 vs 전체기사 30건)
function preferMore(R) {
  const ok = R.candidates.filter(c => c.usable && c.hostMatch !== false && c.score > -100);
  // 사이트맵이 최신순이 아니면(고정 페이지·태그·오래된 글이 앞에 있음) 앞에서 N건을 잘라도 새 기사가 안 들어온다
  //   RSS·목록의 최신 기사가 사이트맵에는 있는데 잘라 쓰는 N건 밖에 있으면 내린다 (예: 타타타 저널 RSS 최신 기사가 사이트맵 91번째, 잘라 쓰는 건 40건)
  const fresh = ok.filter(c => (c.type === 'rss' || c.type === 'atom') && (c.articleLinks || []).length).map(c => c.articleLinks[0]); // RSS의 첫 기사 = 최신 (홈페이지 첫 링크는 고정 기사일 수 있어 안 씀)
  for (const c of ok.filter(c => c.type === 'urlset' && !c.asc && c.N)) {
    const idx = fresh.map(u => c.articleLinks.indexOf(u)).filter(i => i >= 0);
    if (idx.length && Math.min(...idx) >= c.N) { c.score -= 30; c.notes.push(`최신 기사가 사이트맵 ${Math.min(...idx) + 1}번째에 있어, 앞에서 ${c.N}건만 받으면 새 기사가 빠짐 (사이트맵이 최신순이 아님)`); }
  }
  // 전체 기사가 다 들어 있는 사이트맵(수천 건)과 비교하면 RSS 50건도 적어 보이므로, 한 번에 받을 만한 양(60건)까지만 비교
  // Gate(페이지 넘김) 후보는 한 번 수집에 여러 페이지를 돌므로 페이지당 기사 수 × 페이지 수로 센다 (예: 세종25시 all.php 20건 × 5페이지 vs RSS 24건)
  const eff = c => c.type === 'gate' && !c.noPage ? Math.max((c.articleLinks || []).length, (c.perPage || 0) * (c.pages || 1)) : (c.articleLinks || []).length;
  //   단, 이렇게 센 수는 이 후보가 하루치도 못 담을 때만 비교에 쓴다 (RSS가 며칠치를 담으면 굳이 바꾸지 않음)
  const raw = c => (c.articleLinks || []).length;
  for (const c of ok) {
    const short = c.coverDays != null && c.coverDays < 1, cnt = short ? eff : raw;
    const real = Math.max(0, ...ok.filter(o => !o.weak).map(cnt)), max = Math.min(60, real);
    const n = cnt(c);
    if (max >= 10 && n < 5) { c.score -= 30; c.notes.push(`기사 링크가 ${n}건뿐 (다른 후보는 ${real}건)`); }
    else if (max >= 10 && n * 2 <= max) { c.score -= 15; c.notes.push(`기사 링크 ${n}건 (다른 후보 ${real}건보다 적음)`); }
    // 기사가 아주 많은 매체: 담긴 기간이 하루도 안 되면, 기간이 두 배 이상 긴 후보(전체 뉴스 사이트맵 등)를 먼저 (예: 재경일보 RSS 100건 ≈ 2시간 vs news-sitemap 1000건 ≈ 6시간)
    else if (c.coverDays != null && c.coverDays < 1) {
      const longer = ok.filter(o => o !== c && !o.weak && o.coverDays != null && o.coverDays >= Math.max(c.coverDays * 2, 0.1) && eff(o) > n && !(c.newest && o.newest && o.newest < c.newest - 2 * 3600000)); // 더 긴 후보도 최신 기사까지 담고 있어야 (사이트맵 ?page=2처럼 옛 기사만 긴 건 제외)
      if (longer.length) { c.score -= 12; c.notes.push(`담긴 기간이 짧음 (약 ${Math.max(1, Math.round(c.coverDays * 24))}시간 · 다른 후보는 약 ${Math.round(Math.max(...longer.map(o => o.coverDays)) * 24)}시간)`); }
    }
  }
}
function planRange(c) {
  const rate = c.rate || 0;
  // 최소 크롤링 분량이 모든 크롤러 2일이라, 기사가 많은 매체도 2일 넘게 담기게 2.5일치 (수정기록: 사람이 20·30건을 50건으로 늘린 사례 — 점검의 범위 검사와 같은 기준)
  const target = rate >= 50 && !['rss', 'atom'].includes(c.type) ? 1.5 : rate >= 15 ? 2.5 : 6; /* 사이트맵은 하루 수백 건이라 예전대로 */
  if (['rss', 'atom', 'urlset'].includes(c.type)) {
    // 오래된 기사가 위, 최신 기사가 아래인 목록(예: 채널Q뉴스 sitemap-articles-1.xml)은 앞에서 N건을 자르면 옛날 기사만 온다
    //   기사 주소의 번호로 판단 (사이트맵 lastmod는 수정일이라 순서 판단에 못 씀) → 뒤에서 N건 position()>last()-N
    if (c.asc === undefined) {
      const idOf = u => { const m = String(u).match(/(\d{4,})(?!.*\d{4,})/); return m ? Number(m[1]) : null; };
      const L = c.articleLinks || [], a = L.slice(0, 5).map(idOf).filter(x => x != null), b = L.slice(-5).map(idOf).filter(x => x != null);
      c.asc = L.length >= 20 && a.length >= 3 && b.length >= 3 && Math.min(...b) > Math.max(...a);
      if (c.asc) {
        c.articleLinks = [...L].reverse(); c.dates = [...(c.dates || [])].reverse();
        c.notes.push('최신 기사가 맨 아래에 쌓이는 목록이라 뒤에서부터 잘라 씁니다 (position()>last()-N)');
        if (/[-_]\d+\.xml$/i.test(new URL(c.startUrl).pathname)) { c.score -= 10; c.notes.push('번호가 붙은 사이트맵(…-1.xml)이라 가득 차면 다음 번호 파일로 넘어가 수집이 멈출 수 있음 → 주기적으로 확인 필요'); }
      }
    }
    const ds = c.dates; let n = c.articleLinks.length;
    if (c.newest) {
      let mn = Infinity;
      for (let i = 0; i < ds.length; i++) { if (ds[i]) mn = Math.min(mn, ds[i]); if (c.newest - mn >= target * DAY) { n = i + 1; break; } }
    }
    const nice = [10, 20, 30, 40, 50, 60, 80, 100, 150, 200, 300];
    let N = nice.find(x => x >= n) || n; N = Math.min(N, c.articleLinks.length);
    if (c.articleLinks.length <= 12) N = c.articleLinks.length;
    // RSS·Atom은 들어 있는 건수가 적어(보통 10~60건) 주기가 길어지면 놓치므로, 전체 건수를 10단위로 내린 값까지 받는다
    //   (수정기록: 20→50, 40→50, 20→30, 34→30으로 직접 고침) 예) 34건 → 30, 59건 → 50. 100건이 넘는 큰 RSS는 100건까지 (기사량으로 계산한 값이 100보다 크면 그 값)
    else if (c.type === 'rss' || c.type === 'atom') { const fl = Math.floor(c.articleLinks.length / 10) * 10; N = N > 100 ? N : Math.min(fl, 100); }
    c.N = N;
    // 파싱 링크 상한은 넉넉히 (수정기록: 짧은 피드 7·8건 → 30, 사이트맵 10 → 20으로 사람이 늘림). 더 적게 들어 있으면 있는 만큼만 나오므로 손해 없음
    let NX = N;
    if ((c.type === 'rss' || c.type === 'atom') && c.articleLinks.length <= 12) NX = 30;
    else if (c.type === 'urlset' && N < 20 && c.articleLinks.length >= 20) NX = 20;
    const covDs = ds.slice(0, N).filter(Boolean);
    c.coverDays = covDs.length ? (c.newest - Math.min(...covDs)) / DAY : null;
    const K = c.prefix;
    const pos = c.asc ? `position()>last()-${NX}` : `position()<=${NX}`;
    // 다국어 사이트: 외국어판 항목을 먼저 빼고(not(…)) 그 다음에 순서(position)를 센다 → N건이 모두 한국어 기사
    let lhost = ''; try { lhost = new URL(c.articleLinks[0]).host; } catch (e) { }
    const LF = (c.langFilter && LANG_FOREIGN.length && lhost) ? E => `[not(${LANG_FOREIGN.map(x => `contains(${E},"${lhost}${x}")`).join(' or ')})]` : () => '';
    if (c.type === 'rss') c.xpath = `//*[local-name()="item"]${LF('*[local-name()="link"]')}[${pos}]/*[local-name()="link"]/text()`;
    else if (c.type === 'atom') c.xpath = `//*[local-name()="entry"]${LF('*[local-name()="link"]/@href')}[${pos}]/*[local-name()="link"]/@href`;
    else if (c.asc) c.xpath = `//*[local-name()="url"]${LF('*[local-name()="loc"]')}[${pos}]/*[local-name()="loc"]/text()`;
    else c.xpath = K ? `//*[local-name()="url"]${LF('*[local-name()="loc"]')}[position()>${K} and position()<=${K + NX}]/*[local-name()="loc"]/text()` : `//*[local-name()="url"]${LF('*[local-name()="loc"]')}[position()<=${NX}]/*[local-name()="loc"]/text()`;
    if (LF('x')) c.notes.push('외국어판(' + LANG_FOREIGN.join(' ') + ') 항목은 파싱 링크 조건으로 뺍니다');
    const doc = parseXML(c.xmlText);
    // RSS의 <link>는 HTML 방식으로 읽으면 빈 태그(<link>는 HTML에서 내용 없는 태그)라 0건이 될 수 있다
    //   guid가 모든 항목에서 기사 주소와 같으면 guid를 쓴다 (XML·HTML 어느 쪽으로 읽어도 나옴) 예) 인슈시그널, TCG뉴스
    if (doc && c.type === 'rss') {
      const gx = `//*[local-name()="item"]${LF('*[local-name()="guid"]')}[${pos}]/*[local-name()="guid"]/text()`;
      const lv = xp(doc, c.xpath).vals, gv = xp(doc, gx).vals;
      if (lv.length && gv.length === lv.length && gv.every((g, i) => g.trim() === lv[i].trim())) { c.xpath = gx; c.notes.push('RSS <link> 대신 같은 주소가 들어 있는 <guid>를 씁니다 (크롤러가 HTML 방식으로 읽으면 <link>가 비어 0건이 됨)'); }
    }
    if (doc) { const r = xp(doc, c.xpath); const v = c.asc ? [...r.vals].reverse() : r.vals; c.verify = v.length; c.verifyFirst = v[0]; c.verifyLast = v[v.length - 1]; }
    delete c.xmlText;
  } else {
    c.N = c.articleLinks.length;
    if (c.type === 'gate') {
      const per = c.perPage || 20; const need = rate ? Math.ceil(rate * 3 / per) : 2;
      c.pages = c.noPage ? 1 : c.fixedPages || Math.min(Math.max(need, 1), 5);
    }
    c.coverDays = c.spanDays || null;
    c.verify = c.articleLinks.length; c.verifyFirst = c.articleLinks[0]; c.verifyLast = c.articleLinks[c.articleLinks.length - 1];
  }
}

function keysFromLinks(R, links) {
  const params = {};
  for (const l of links) { let u; try { u = new URL(l); } catch (e) { continue; } for (const [k, v] of u.searchParams) (params[k] = params[k] || []).push(v); }
  const known = ['idxno', 'no', 'idx', 'No', 'ncd', 'articleId', 'nid', 'aid', 'news_id', 'newsid'];
  let key = null;
  for (const k of Object.keys(params)) { const vs = params[k]; if (new Set(vs).size > 1 && vs.every(v => /^[\w-]+$/.test(v)) && (known.includes(k) || vs.every(v => /^\d+$/.test(v)) || vs.every(v => /^(19|20)\d\d[01]\d[0-3]\d\w{6,}$/.test(v)))) { if (!key || known.includes(k) || (!known.includes(key) && new Set(vs).size > new Set(params[key]).size)) key = k; } } // 숫자 값이 여럿이면 값 종류가 가장 많은 것이 기사 번호 (예: 인천사이다뉴스 gisa_category 몇 종류 < gisa_idx 기사마다 다름)
  if (params.bo_table) { key = null; R.notes.push('그누보드는 wr_id가 게시판별 번호라 고유키를 비워 둡니다.'); }
  R.uniqueKey = key;
  // 언어판 값(lang=ko 등)은 빼면 같은 기사의 다른 언어판(영어판 등)과 구분이 안 되므로 비교 제외키에 넣지 않는다 (예: K-Study Times ?lang=ko)
  const LANGK = /^(lang|hl|locale|language|lng|ln)$/i;
  if (Object.keys(params).some(k => LANGK.test(k))) R.notes.push(`언어판 값(${Object.keys(params).filter(k => LANGK.test(k)).join('·')})은 같은 기사의 언어판을 구분하는 값이라 비교 제외키에 넣지 않았습니다.`);
  R.excludeKeys = Object.keys(params).filter(k => k !== key && k !== 'bo_table' && k !== 'wr_id' && !LANGK.test(k));
}

// 고유키·비교 제외키를 실제로 검증: 크롤러가 고유키만 남기거나 제외키를 빼고 접속해도 같은 기사가 열리는지
// (예: 아임웹 ?idx=1&bmode=view → ?idx=1 만 남기면 기사 대신 게시판 목록이 열림)
function pageSig(doc) {
  if (!doc) return '';
  const og = doc.querySelector('meta[property="og:title"]'), h = doc.querySelector('h1,h2');
  return ((og && og.getAttribute('content')) || (h && h.textContent) || doc.title || '').replace(/\s+/g, ' ').trim();
}
async function verifyKeys(R, samples) {
  const s0 = samples.find(s => { try { return new URL(s.url).search; } catch (e) { return false; } });
  if (!s0) return;
  const base = new URL(s0.url), want = pageSig(s0.doc);
  if (!want) return;
  // 접속 자체가 실패하면(차단·오류) 판단하지 않고 그대로 둔다 → null
  const same = async u => { try { const r = await api(u); if (!r || !r.status || r.status >= 500 || r.status === 403 || r.status === 429) return null; if (r.status !== 200) return false; return pageSig(parseHTML(r.text)) === want; } catch (e) { return null; } };
  if (R.uniqueKey && base.searchParams.has(R.uniqueKey) && [...base.searchParams.keys()].length > 1) {
    const u = new URL(base.origin + base.pathname); u.searchParams.set(R.uniqueKey, base.searchParams.get(R.uniqueKey));
    if ((await same(u.href)) === false) {
      const rest = [...base.searchParams.keys()].filter(k => k !== R.uniqueKey);
      R.notes.push(`고유키를 비웁니다: ${R.uniqueKey}만 남긴 주소(${u.pathname}${u.search})로 열면 기사가 아니라 다른 화면(목록 등)이 나옵니다. 고유키를 넣으면 크롤러가 ${rest.join('·')} 값을 떼고 접속해 기사를 못 가져올 수 있습니다.`);
      R.keyNote = `고유키 미입력(${R.uniqueKey}만 남기면 ${rest.join('·')} 빠져 기사 대신 목록이 열림)`;
      R.uniqueKey = null;
    }
  }
  const keep = [];
  for (const k of R.excludeKeys || []) {
    if (!base.searchParams.has(k)) { keep.push(k); continue; }
    const u = new URL(base.href); u.searchParams.delete(k);
    if ((await same(u.href)) !== false) keep.push(k);
    else R.notes.push(`비교 제외키에서 ${k}를 뺐습니다: ${k}=${base.searchParams.get(k)} 없이 열면 기사가 나오지 않는 필수 값입니다.`);
  }
  R.excludeKeys = keep;
}

function fieldNotes(out, samples, R) {
  const s = out.sel; if (!s && out.why && out.why.length) { out.notes.push('못 찾은 이유: ' + out.why.shift(), ...out.why); return; }
  if (!s) { out.notes.push(out.field === 'category' ? '기사 페이지에서 카테고리 표시를 찾지 못했습니다. 상단 게시판명·브레드크럼이 비어 있는 사이트면 비워 두세요.' : '자동으로 찾지 못했습니다. 직접 확인이 필요합니다.'); return; }
  const v0 = s.per.map(v => (v && v[0]) || '');
  if (out.field === 'inserted') {
    if (v0.some(v => /Z$|\+00:00$|GMT/.test(v))) {
      if (R.cms.includes('coenworks')) out.notes.push('coenworks는 메타 시간이 GMT로 잘못 표기됩니다.');
      else out.notes.push('UTC 기준 시간입니다 (한국 시각 +9시간).');
    }
    if (/^substring/.test(s.xpath)) out.notes.push('JSON-LD에서 잘라 쓰는 값입니다 (작은따옴표 없는 형태).');
  }
  if (out.field === 'author') {
    if (v0.every(v => v && !/기자|특파원|위원|에디터|칼럼|대표|교수|변호사/.test(v))) out.notes.push('직책 없이 이름만 나옵니다 → "직책 없는 언론인 맵핑 허용" 필요');
    if (new Set(v0).size === 1 && samples.length > 1 && !/기자/.test(v0[0])) out.notes.push('모든 기사가 같은 값입니다 (매체명/편집국일 수 있음).');
  }
  if (out.field === 'email') {
    const all = s.per.flat().join(' ');
    const ems = [...new Set(all.match(/[\w.-]+@[\w-]+\.[\w.]+/g) || [])];
    const perEm = s.per.map(v => ((v || []).join(' ').match(/[\w.-]+@[\w-]+\.[\w.]+/g) || []).join(',')).filter(Boolean);
    if (ems.length && (ems.every(e => /^(webmaster|admin|help|info|editor|news|press|contact|master)@/i.test(e)) || (perEm.length > 1 && new Set(perEm).size === 1))) out.notes.push(`대표 메일로 보입니다 (모든 기사에 같은 ${ems[0]}). 기사와 같이 게재돼 있어 넣었습니다.`);
    if (s.type === 'cfemails') out.notes.push('Cloudflare 이메일 난독화 → XPath 타입을 cfemails로 지정 (속성 /@data-cfemail 붙이지 말 것).');
  }
  if (out.field === 'content' && !/\/(p|text\(\))(\[.*\])?$/.test(s.xpath) && !/\|/.test(s.xpath)) out.notes.push('기사마다 본문 구조가 달라 본문 영역 전체를 잡았습니다. 사진 설명·기자명 등이 섞이는지 데이터에서 확인하세요.');
  if (out.field === 'category' && s.sameAll) out.notes.push(`기사 ${samples.length}건 모두 "${(s.per[0] || [''])[0]}"(으)로 같습니다 → 실제 카테고리가 맞는지 기사 화면에서 확인하세요. 아니면 비워 두세요.`);
  if (out.field === 'category' && /section1/.test(s.xpath)) out.notes.push('article:section은 상위 섹션이라 세부 섹션(section1)을 썼습니다.');
  if (out.field === 'title' && /og:title|name="title"/.test(s.xpath)) {
    const pre = v0.map(v => (v.match(/^\s*\[[^\]]{2,20}\]/) || [''])[0].trim());
    if (pre[0] && pre.every(p => p === pre[0])) out.notes.push(`meta 제목 앞에 "${pre[0]}"가 붙어 있습니다 → 기사 화면의 제목 요소를 쓰는 편이 좋습니다.`);
  }
  if (out.field === 'title' && R.cms.includes('list.php 계열') && /div\[@class="article-head-title"\]/.test(s.xpath)) out.notes.push('이 스킨은 제목이 h1이 아니라 div입니다.');
}

// 관리자 메모 (고정 양식)
//   신규: 날짜 신규 크롤러 등록 / 일 평균 기사량 / 사용 솔루션 / 특이사항
//   수정: 날짜 핵심 항목만 ("도우미 점검 수정" 같은 말머리 없이) (title값 수정, 파싱링크 변경, URL 수정 …) + 특이사항이 있으면 한 줄
function memoNotes(R, rep) {
  const n = [], W = ((R && R.warns) || []).join('\n');
  if (R && R.uaSwitched) n.push(`User Agent "${R.uaSwitched.from}" 접속 거절 → "${R.uaSwitched.to}"로만 접속됨 (변경은 승인 후)`);
  else { const ua = (rep || []).find(r => r.item === 'User Agent' && /접속을 거절/.test(r.detail || '')); if (ua) n.push('User Agent 접속 거절 (변경은 승인 후)'); }
  if (/자체 기사가 없는 사이트/.test(W)) n.push('자체 기사 없음 의심');
  if (/AI로 작성한 기사/.test(W) || (R && R.aiWritten)) n.push('AI 작성 기사 안내 있음');
  if (/요청을 짧은 시간에 여러 번/.test(W)) n.push('요청 제한(403·429) 있음');
  if (/WAF|챌린지/.test(W)) n.push('방화벽·챌린지 응답');
  if (R && R.robotsOk === false) n.push('robots.txt 기사 경로 Disallow (담당자 확인)');
  return n;
}
function newCrawlerMemo(R, today, extra) {
  const rate = (R.best && R.best.rate) || 0;
  const notes = [...memoNotes(R), ...(R.ajax ? ['AJAX(Article) 필요'] : []), ...(extra || [])].filter((v, i, a) => v && a.indexOf(v) === i);
  return `${today} 신규 크롤러 등록 / 일 평균 기사량: ${R.csrStart ? '확인 필요(목록을 자바스크립트로 그림)' : rate ? (rate < 1 ? '1건 미만' : `약 ${Math.round(rate)}건`) : '계산 못 함'} / 사용 솔루션: ${R.cms[0] || '자체 CMS'} / 특이사항: ${notes.length ? notes.join(', ') : '없음'}`;
}
function shortFix(n) {
  let m;
  if ((m = n.match(/^(.+)\(추가\)$/))) return m[1] + ' 추가';
  if ((m = n.match(/^(.+)\((?:본문 누락 보완|본문 정리|꼬리 정리)\)$/))) return m[1] + '값 수정';
  if (/^(기사 고유키|비교 제외키|URL 수정|파싱링크 변경|nocontent 추가|허용 도메인 추가|AJAX\(Article\) 체크|직책 없는 언론인 맵핑 체크|최소 크롤링 분량 2일 변경|파싱링크 범위 증가|content 순서 수정|POST 시작 해제|AJAX 해제)$/.test(n)) return n === '기사 고유키' || n === '비교 제외키' ? n + ' 수정' : n;
  return n + '값 수정';
}

function cycleAndMemo(R) {
  const c = R.best; const rate = c.rate || 0; const age = c.newest ? (Date.now() - c.newest) / DAY : null;
  let cyc, why;
  if (age !== null && age > 90) { cyc = '3시간 이상'; why = '최종 기사가 3개월 넘음'; }
  else if (!rate) { cyc = '1시간'; why = '기사량을 계산하지 못해 신규 기본값'; }
  else if (rate < 1) { cyc = '3시간'; why = '하루 1건 미만'; }
  else if (rate < 10) { cyc = '1시간 → 안정 후 2시간'; why = `하루 약 ${Math.round(rate)}건`; }
  else { cyc = '1시간 → 안정 후 30분'; why = `하루 약 ${Math.round(rate)}건 (기사량 많음)`; }
  if (c.coverDays !== null && c.coverDays < 0.5 && rate >= 10) why += ', 수집 범위가 짧아 주기를 늦추면 누락 위험';
  R.cycle = { cyc, why };
  R.notes.push('최소 크롤링 분량은 2일 이상을 권장합니다 (신규 등록 체크리스트).' + (c.coverDays !== null && c.coverDays !== undefined && c.coverDays < 2 && c.type !== 'gate' ? ` 이 수집 경로는 약 ${Math.max(0.1, Math.round(c.coverDays * 10) / 10)}일치만 담고 있어 2일보다 짧으니 주기를 너무 늦추지 마세요.` : ''));
  const rb = R.robots.parsed;
  let path = '/'; try { const u = new URL(c.articleLinks[0]); path = u.pathname + u.search; } catch (e) { }
  R.robotsOk = robotsAllows(rb.star, path);
  const generic = rb.blockedAll.filter(a => /^(bot|crawler|spider|scrapy|python|curl|wget)$/i.test(a));
  R.robotsMsg = !R.robots.text ? 'robots.txt 없음' : (R.robotsOk ? '`*` 기준 기사 경로 허용' : '`*` 기준 기사 경로가 Disallow → 담당자 확인 필요') + (generic.length ? ` / UA에 "${generic.join('", "')}" 단어가 들어가면 전면 차단` : '') + (rb.blockedAll.length ? ` / 전면 차단 UA: ${rb.blockedAll.slice(0, 6).join(', ')}${rb.blockedAll.length > 6 ? ' 외' : ''}` : '');
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, '.');
  const src = c.type === 'gate' ? `${c.startUrl.replace(R.origin, '')} Gate ${c.categs ? `{categ} ${c.categs.length}개(${c.categs.join(', ')})` : `1~${c.pages}페이지`}` : `${c.startUrl.replace(R.origin, '')} ${c.N}건${c.coverDays ? `(약 ${Math.max(1, Math.round(c.coverDays))}일치)` : ''}`;
  const extra = R.fields.flatMap(f => f.notes.filter(n => /직책 없는|cfemails|UTC|GMT|대표 메일|div입니다/.test(n)).map(n => n.split(/[.(→]/)[0].trim())).filter((v, i, a) => a.indexOf(v) === i);
  R.memoExtra = extra; R.memo = newCrawlerMemo(R, today, extra);
}

/* ---------- 오류 로그 분석 (규칙) ---------- */
const LOG_RULES = [
  { re: /'str' object has no attribute 'attrib'[\s\S]{0,300}|data-cfemail[\s\S]{0,200}'str' object/, t: 'cfemails에 속성(@data-cfemail)을 지정함', d: 'cfemails는 요소를 받아 속성을 직접 읽습니다. XPath 끝의 /@data-cfemail 을 지우고 //a[@class="__cf_email__"] 처럼 요소를 지정하세요.' },
  { re: /Skip Old News[\s\S]{0,80}inserted: None/, t: 'inserted(게재시간)를 못 읽음', d: '날짜 XPath가 비었거나 형식을 인식하지 못했습니다. 같은 블록의 URL이 목록 주소(List, list.php, category)라면 파싱 링크에 기사 외 주소가 섞인 것입니다.' },
  { re: /Skip Old News(?![\s\S]{0,80}inserted: None)/, t: '오래된 기사로 건너뜀', d: '게재시간이 최소 크롤링 분량(기간) 밖입니다. 정상일 수 있습니다. 최신 기사도 이렇게 나오면 inserted 값과 시간대(UTC 여부)를 확인하세요.' },
  { re: /Please check following fields: ([\w, ]+)/, t: '필드 추출 실패', d: m => `비어 있는 필드: ${m[1]}. 모든 필드가 비면 기사 페이지가 아니거나(목록 주소) AJAX가 필요한 경우가 많습니다.` },
  { re: /Crawled \(202\)/, t: '202 응답 (WAF/봇 챌린지)', d: '방화벽이 챌린지 페이지를 돌려줍니다. 범위·주기를 줄여 보고, 우회는 승인 후에만 진행하세요.' },
  { re: /Crawled \(403\)|HTTP status code is not handled[\s\S]{0,40}403/, t: '403 접근 거부', d: '차단이 의심됩니다. 사이트 장애 여부 → 주기 늘리기 → (승인 시) 뉴스와이어 식별 UA 변경 순서로 대응하세요.' },
  { re: /Crawled \(503\)|Crawled \(429\)/, t: '503/429 과부하·빈도 제한', d: '접속 빈도 초과로 보입니다. 크롤링 주기와 범위를 줄이세요.' },
  { re: /Crawled \(404\)/, t: '404 페이지 없음', d: '시작 URL이나 기사 링크가 틀렸습니다. 사이트 주소 변경(www 유무 포함)을 확인하세요.' },
  { re: /Filtered offsite request to '([^']+)'/, t: '허용 도메인 밖 링크', d: m => `${m[1]} 링크가 허용 도메인과 달라 버려졌습니다. www 유무를 맞추거나 링크 도메인이 같은 수집 경로를 쓰세요.` },
  { re: /XPathEvalError|Invalid expression|Invalid predicate|Unfinished literal/i, t: 'XPath 문법 오류', d: '따옴표 짝, 괄호, 작은따옴표 사용, 맨 앞 "(" 시작 여부를 확인하세요. 끝 공백이 필요한 경우도 있습니다.' },
  { re: /playwright[\s\S]{0,200}(Timeout|TimeoutError)|TimeoutError[\s\S]{0,200}playwright/i, t: 'AJAX(playwright) 타임아웃', d: '사이트맵/RSS 방식에서는 Article 외 AJAX를 체크하면 타임아웃이 납니다. 원본 소스에 본문이 있으면 AJAX를 모두 해제하세요.' },
  { re: /DNSLookupError|ConnectionRefusedError|TCPTimedOutError|Gave up retrying/i, t: '사이트 접속 불가', d: '사이트 장애 또는 IP 차단입니다. 브라우저로 직접 접속해 보고, 일시 장애면 24시간 주기로 바꾼 뒤 재확인하세요.' },
  { re: /UnicodeDecodeError|codec can't decode/i, t: '인코딩 오류', d: 'EUC-KR 등 인코딩 문제입니다. "인코딩 오류" 장애 꼬리표 및 개발팀 문의가 필요할 수 있습니다.' },
  { re: /SSLError|CERTIFICATE_VERIFY_FAILED/i, t: 'SSL 인증서 오류', d: '사이트 인증서 문제입니다. http 주소 사용 여부를 검토하거나 개발팀에 문의하세요.' },
  { re: /(List\.aspx|list\.php|\/category\/)[^>]*> \(referer: [^)]*(sitemap|rss|feed)/i, t: '사이트맵에 목록 주소가 섞임', d: '파싱 링크가 기사 외 주소까지 가져옵니다. 기사만 담긴 뉴스 사이트맵(sitemap_googlenews.xml 등)이나 position() 범위로 바꾸세요.' },
  { re: /\['playwright'\]/, t: 'AJAX 렌더링이 켜져 있음', d: '원본 소스에 본문이 있는 사이트라면 AJAX를 끄는 것이 빠르고 안정적입니다.' },
];
function analyzeLog(text) {
  const hits = [];
  for (const r of LOG_RULES) { const m = text.match(r.re); if (m) hits.push({ title: r.t, detail: typeof r.d === 'function' ? r.d(m) : r.d }); }
  const spider = (text.match(/\bsp(\d{3,})\b/) || [])[1];
  const urls = [...new Set((text.match(/<GET (https?:\/\/[^>\s]+)>/g) || []).map(s => s.slice(5, -1)))].slice(0, 8);
  const refs = [...new Set((text.match(/referer: (https?:\/\/[^)\s]+)/g) || []).map(s => s.slice(9)))].slice(0, 3);
  // 한 번 돌린 결과 요약 → 맨 위에 한 줄 판정 (서버에서 scrapy crawl 결과를 붙여 넣었을 때)
  const cnt = re => (text.match(re) || []).length;
  const st = { scraped: +((text.match(/'item_scraped_count':\s*(\d+)/) || [])[1] || 0), old: cnt(/Skip Old News/g), dup: cnt(/Skip Already Gathered/g), nolink: cnt(/Available Link Not Found/g), fail: cnt(/Please check following fields/g), codes: {}, failField: {} };
  for (const m of text.matchAll(/Crawled \((\d{3})\)/g)) st.codes[m[1]] = (st.codes[m[1]] || 0) + 1;
  for (const m of text.matchAll(/Please check following fields: ([\w, ]+)/g)) m[1].split(/,\s*/).filter(Boolean).forEach(f => { st.failField[f] = (st.failField[f] || 0) + 1; });
  const bad = Object.keys(st.codes).filter(c => !/^(200|301|302)$/.test(c)), ff = Object.entries(st.failField).sort((a, b) => b[1] - a[1]).map(([f, n]) => `${f} ${n}건`).join(', ');
  let verdict = '';
  if (st.scraped > 0 && !st.fail) verdict = `✅ 정상: 새 기사 ${st.scraped}건 수집`;
  else if (st.nolink && !st.scraped) verdict = '❌ 기사 링크를 못 찾음 (Available Link Not Found) → 시작 페이지·파싱 링크를 사이트와 다시 대조하세요 (구조·주소 변경, 차단)';
  else if (st.fail) verdict = `❌ 추출 실패 ${st.fail}건 (${ff}) → 그 항목 XPath를 기사 원본 소스 기준으로 다시 확인하세요`;
  else if (st.old && !st.scraped) verdict = `⚠️ 모두 오래된 기사로 건너뜀 ${st.old}건 → 목록이 최신인지, inserted 날짜를 제대로 읽는지(최소 크롤링 분량) 확인하세요`;
  else if (st.dup && !st.scraped) verdict = `✅ 새 기사 없음: 이미 수집한 기사 ${st.dup}건 (정상)`;
  else if (bad.length) verdict = `❌ 응답 오류 ${bad.map(c => c + '×' + st.codes[c]).join(', ')}`;
  if (verdict) hits.unshift({ title: verdict, detail: `요약 · 수집 ${st.scraped} · 오래된 기사 ${st.old} · 이미 수집 ${st.dup} · 링크 없음 ${st.nolink} · 추출 실패 ${st.fail}` + (Object.keys(st.codes).length ? ' · 응답 ' + Object.entries(st.codes).map(([c, n]) => c + '×' + n).join(' ') : '') });
  // 수집된 기사 값 확인: 저자를 못 뽑은 기사(authors 'unknown')·제목 없는 기사
  { const items = (text.match(/Scraped from <\d{3} [^>]+>/g) || []).length, unk = cnt(/'authors': 'unknown'/g), noT = cnt(/'title': ''/g);
    if (items && unk) hits.push({ title: `author를 못 뽑은 기사 ${unk}/${items}건`, detail: '저자명 XPath가 일부 기사에서만 맞습니다. authors가 unknown인 기사의 원본에서 기자명 위치를 확인하세요 (📌 매핑 미리보기의 [서버 결과 붙여 넣기]로 기사별 대조 가능).' });
    if (items && noT) hits.push({ title: `title이 빈 기사 ${noT}/${items}건`, detail: 'title XPath가 일부 기사에서 비어 있습니다.' }); }
  if (st.nolink && !hits.some(h => /Available Link/.test(h.title))) hits.push({ title: '기사 링크 없음 (Available Link Not Found)', detail: '시작 페이지에서 파싱 링크로 뽑힌 기사 링크가 없습니다. 사이트 장애·차단·구조 변경 중 하나입니다. 도우미 점검으로 시작 페이지·파싱 링크를 다시 찾아 보세요.' });
  return { hits, spider, urls, refs, stats: st, verdict };
}

/* ---------- 크롤러 설정 자동 입력 (미디어패스 크롤러 설정 페이지용) ---------- */
// 도우미 결과 → JSON으로 복사 → 크롤러 설정 페이지에서 북마클릿이 칸을 채움 (저장은 사람이 직접)
const FIELD_CODE = { title: 1, author: 2, inserted: 3, content: 5, category: 7, email: 6 };
function cycleValue(txt) {
  const m = String(txt || '').match(/(\d+(?:\.\d+)?)\s*(시간|분)/); if (!m) return '';
  const h = m[2] === '분' ? +m[1] / 60 : +m[1];
  const opts = [24, 12, 8, 6, 4, 3, 2, 1.5, 1, 0.5, 0.2];
  return String(opts.reduce((a, b) => Math.abs(b - h) < Math.abs(a - h) ? b : a));
}
// 안전장치: XPath 글자("…") 안에 "|"가 있으면 크롤러가 거기서 XPath를 잘라 "Unfinished literal" 오류가 난다
//   → contains(…,"…|…")는 "|" 없는 가장 긴 조각으로 바꾼다 (조각이 없으면 그대로 두고 경고는 점검에서)
//   "|"뿐 아니라 "/@"(유튜브 채널 주소 youtube.com/@이름 등)·"//"(https://)도 크롤러가 XPath 구분으로 보고 잘라 같은 오류가 난다 (메가포네 16926: "…www.youtube.com/@…")
const LIT_BAD = /[|｜]|\/@|\/\//;
function pipeSafe(x) {
  return String(x || '').replace(/contains\(([^,()]*(?:\([^()]*\))?[^,()]*),\s*"([^"]*)"\)/g, (m, a, lit) => {
    if (!LIT_BAD.test(lit)) return m;
    const seg = lit.split(new RegExp(LIT_BAD.source, 'g')).map(v => v.trim()).sort((p, q) => q.length - p.length)[0] || '';
    return seg.length >= 4 ? `contains(${a},"${seg}")` : m;
  });
}
function crawlerSettings(R) {
  const cs = R.csrStart, b = cs ? Object.assign({}, R.best, { type: 'home', startUrl: cs.url, xpath: cs.xpath }) : R.best, gate = b.type === 'gate';
  const host = R.homeHost || '';
  const alt = host.startsWith('www.') ? host.slice(4) : 'www.' + host;
  const fields = [];
  for (const f of R.fields || []) {
    if (!f.sel) continue;
    if (f.field === 'content') (f.pre || []).forEach(x => fields.push({ type: 5, name: 'content(앞 줄)', val: pipeSafe(x) }));
    fields.push({ type: f.sel.type === 'cfemails' ? 14 : FIELD_CODE[f.field], name: f.field, val: pipeSafe(f.sel.xpath) });
    if (f.field === 'content') {
      (f.extras || []).forEach(x => fields.push({ type: 5, name: 'content(추가 줄)', val: pipeSafe(x) }));
      (f.sel.nocontent || []).forEach(x => fields.push({ type: 10, name: 'nocontent', val: pipeSafe(x) }));
    }
  }
  const author = (R.fields || []).find(f => f.field === 'author');
  return {
    src: 'woong-helper', v: 1, kind: 'full', ts: Date.now(), media: host, lastArticle: R.lastArticle || null, lastArticleText: lastArticleText(R.lastArticle), repeatCut: R.repeatAuto ? R.repeatAuto.reps : null,
    // 경고(자체 기사 없음·AI 작성·봇 차단 등)를 📌 결과 창에도 보이게 report 줄로 보낸다 (📌 v53은 report 줄을 그대로 보여 줌 → 다시 끌어다 놓을 필요 없음)
    report: (R.warns || []).map(w => ({ item: '🚨 주의', status: 'alert', now: '', detail: w, key: 'warn' })).concat((R.fieldWarns || []).map(w => ({ item: '⚠️ ' + w.label, status: 'warn', now: w.now || '', detail: w.msg + (w.suggest ? ' 제안값: ' + w.suggest + ' (' + w.how + ')' : ' ' + (w.how || '')), key: 'fwarn' }))), // 사이트 경고는 빨간 줄(alert)로 — 추출정보 '⚠️ 확인'과 구분
    spiderTypeID: gate ? '2' : '1',
    startUrl: gate ? '' : b.startUrl,
    urlPattern: gate ? b.startUrl : '', startNo: gate ? '1' : '', endNo: gate ? String(b.pages || 1) : '', categs: gate && b.categs ? b.categs : [],
    parsed: { type: 'article', via: 'xpath', val: b.xpath },
    domains: [host, alt].filter(Boolean),
    uniq: R.uniqueKey || '', ignore: R.excludeKeys || [],
    cycle: '1', minCrawlDays: '2', // 신규 크롤러는 무조건 1시간 (안정 확인 후 R.cycle 권장 주기로 조정)
    ajaxArticle: !!R.ajax, ajaxStartUrl: !!cs,
    allowNoTitleAuthor: true, /* 사용자 기본값(2026.12.29): 모든 신규·수정에 직책 없는 언론인 맵핑 허용 */ // 기자명을 넣으면 항상 체크 (수정기록: 직접 체크한 경우가 7건 중 6건 — 직책이 붙은 사이트도 일부 기사는 이름만 나옴)
    fields, memo: R.memo || '', samples: (R.samples || []).slice(0, 3), cms: R.cmsAll || R.cms || [], scorer: R.scorer || null
  };
}

// 크롤러 설정 페이지에서 실행되는 코드 (북마클릿 본문). 📌 한 번으로: 홈페이지 주소를 읽어 도우미 창을 열고 → 분석/점검 결과를 받아 채운다.
// 페이지의 jQuery와 "+" 버튼을 그대로 사용하고, 저장은 누르지 않는다.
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
const FILLER_BOOKMARKLET = 'javascript:(' + encodeURIComponent(FILLER_SRC.replace('__VER__', FILLER_VER)) + ')()';
// 자동 최신 📌: 누를 때마다 GitHub의 최신 core.js에서 📌 코드만 꺼내 실행 → 한 번만 등록하면 다시 끌어다 놓을 필요 없음
//   (GitHub에 못 닿으면 알림만 띄움 → 그럴 땐 예전 방식 📌를 쓴다)
// 자동 최신 📌: 📌 코드만 든 filler.js(약 130KB)를 먼저 받고, 없거나 형식이 다르면 예전처럼 core.js(약 520KB)에서 잘라 쓴다
const FILLER_LOADER = 'javascript:' + encodeURIComponent("(async()=>{const G='https://raw.githubusercontent.com/gunwoong1996/woong-s-helper/main/',get=async f=>{const r=await fetch(G+f+'?t='+Date.now(),{cache:'no-store'});if(!r.ok)throw Error(f+' '+r.status);return r.text()},cut=t=>{const a=t.indexOf('const FILLER_SRC = String('),b=t.indexOf('const FILLER_BOOKMARKLET');if(a<0||b<0)throw Error('코드 형식이 달라요');return new Function(t.slice(a,b)+';return FILLER_SRC.replace(\"__VER__\",FILLER_VER)')()};try{let s;try{s=cut(await get('filler.js'))}catch(e){s=cut(await get('core.js'))}(0,eval)('('+s+')()')}catch(e){alert('도우미 📌를 불러오지 못했어요 ('+e.message+'). 예전 방식 📌를 쓰세요.')}})()");

// 결과 화면 위에 "크롤러 설정 복사" + 북마클릿 링크를 붙인다 (exe 교체 없이 core.js만으로)
(function attachAutofillPanel() {
  if (typeof document === 'undefined') return;
  const out = document.getElementById('out'); if (!out) return;
  new MutationObserver(() => {
    const R = window.__lastR; if (!R || !R.best || out.querySelector('#autofill-panel')) return;
    if (!out.querySelector('.card')) return;
    const box = document.createElement('div');
    box.id = 'autofill-panel'; box.className = 'card';
    box.innerHTML = '<h2>⚡ 크롤러 설정에 자동 입력</h2>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">' +
      '<button class="btn" id="af-copy" type="button">📋 크롤러 설정 복사</button>' +
      '<a id="af-bm" title="즐겨찾기 바로 끌어다 놓으세요" style="padding:8px 12px;border:1px dashed #8aa;border-radius:8px;text-decoration:none;font-weight:700;cursor:grab">📌 크롤러 도우미 ' + FILLER_VER + '</a>' +
      '<a id="af-bm2" title="즐겨찾기 바로 끌어다 놓으세요 (한 번만)" style="padding:8px 12px;border:1px dashed #4ade80;border-radius:8px;text-decoration:none;font-weight:700;cursor:grab">📌 도우미 (자동 최신)</a>' +
      '<span style="font-size:12px;opacity:.8">자동 최신 📌는 누를 때마다 최신 버전을 받아 와서, 업데이트 때 다시 끌어다 놓지 않아도 돼요.</span>' +
      '<span style="font-size:13px;opacity:.8">처음 한 번: 📌를 크롬 즐겨찾기 바로 끌어다 놓기 (예전 📌는 지우기).<br>그다음부터는 <b>미디어패스 크롤러 설정 페이지에서 📌만 누르면</b> 이 도우미가 열려 분석·점검하고 결과를 바로 채웁니다 → 초록 테두리 칸 확인 후 직접 [저장]</span></div>' +
      '<div id="af-msg" style="font-size:13px;margin-top:8px"></div>';
    if (R.lastArticle) box.insertAdjacentHTML('afterbegin', `<div class="alert ${Date.now() - R.lastArticle > 90 * DAY ? 'warn' : 'ok'}" style="margin-bottom:10px">📅 <b>사이트 최종 기사</b>: ${lastArticleText(R.lastArticle).replace(/</g, '&lt;')}</div>`);
    out.insertBefore(box, out.firstChild);
    box.querySelector('#af-bm').setAttribute('href', FILLER_BOOKMARKLET);
    box.querySelector('#af-bm2').setAttribute('href', FILLER_LOADER);
    box.querySelector('#af-bm2').addEventListener('click', e => { e.preventDefault(); box.querySelector('#af-msg').textContent = '이 버튼은 누르는 게 아니라 즐겨찾기 바로 끌어다 놓는 거예요 (한 번만).'; });
    box.querySelector('#af-bm').addEventListener('click', e => { e.preventDefault(); box.querySelector('#af-msg').textContent = '이 버튼은 누르는 게 아니라 즐겨찾기 바로 끌어다 놓는 거예요.'; });
    box.querySelector('#af-copy').onclick = async () => {
      const s = crawlerSettings(R), txt = JSON.stringify(s);
      try { await navigator.clipboard.writeText(txt); } catch (e) { const ta = document.createElement('textarea'); ta.value = txt; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
      box.querySelector('#af-msg').textContent = `복사했어요: ${s.spiderTypeID === '2' ? 'Gate' : '일반'} · 파싱 링크 · 추출정보 ${s.fields.length}줄${s.cycle ? ' · 주기' : ''} · 관리자 메모`;
    };
  }).observe(out, { childList: true });
})();

// 추가 확인 기사에서 나온 경고(기사 형태 차이·반복 문장): 누르면 제안값과 기사별 결과, [결과에 반영]
(function attachFieldWarns() {
  if (typeof document === 'undefined') return;
  const out = document.getElementById('out'); if (!out) return;
  const h = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  new MutationObserver(() => {
    const R = window.__lastR; if (!R || !R.best || out.querySelector('#fw-panel') || !out.querySelector('.card')) return;
    if (R.repeatAuto && !out.querySelector('#rc-line')) { const ln = document.createElement('div'); ln.id = 'rc-line'; ln.title = R.repeatAuto.reps.join('\n'); ln.style.cssText = 'margin:0 0 8px;padding:3px 8px;border-left:3px solid #22c55e;font-size:12px;opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'; ln.textContent = '✂️ 반복 문단 ' + R.repeatAuto.reps.length + '개 뺌 (추가 기사 ' + R.repeatAuto.held + '건까지 확인): ' + R.repeatAuto.reps.map(t => '"' + (t.length > 28 ? t.slice(0, 28) + '…' : t) + '"').join(', '); const c = out.querySelector('.card'); c.parentNode.insertBefore(ln, c); }
    if (!(R.fieldWarns || []).length) return;
    const box = document.createElement('div'); box.id = 'fw-panel';
    box.innerHTML = R.fieldWarns.map((w, i) => `<div class="alert warn" style="margin-bottom:8px">
      <div style="display:flex;gap:8px;align-items:flex-start;justify-content:space-between"><div>⚠️ ${h(w.msg)}${w.applied ? ' <b style="color:#16a34a">✅ 결과에 반영함</b>' : ''}</div>
      <button type="button" class="btn fw-tg" data-i="${i}" style="white-space:nowrap;padding:4px 10px">${w.suggest ? '제안값 보기 ▾' : '자세히 ▾'}</button></div>
      <div class="fw-body" data-i="${i}" style="display:none;margin-top:8px">
        ${w.reps ? '<div style="font-size:13px">반복되는 문장:</div>' + w.reps.map(t => `<div style="font-size:13px;opacity:.85">· ${h(t)}</div>`).join('') : ''}
        ${w.suggest ? `<div style="font-size:13px;margin-top:6px">지금 값: <code>${h(w.now)}</code></div><div style="font-size:13px;margin-top:4px">제안값:</div><div class="code"><code id="fw-c${i}">${h(w.suggest)}</code><button onclick="copyIt('fw-c${i}',this)">복사</button></div>` : ''}
        <div style="font-size:13px;margin-top:6px">${h(w.how || '')}</div>
        ${w.check ? '<div style="font-size:13px;margin-top:6px">제안값을 기사별로 돌린 결과:</div>' + w.check.map((c, k) => `<div style="font-size:12px;opacity:.85">기사 ${k + 1}: ${c.v ? h(c.v) : '(빈 값)'}</div>`).join('') : ''}
        ${w.urls ? '<div style="font-size:12px;margin-top:6px">값이 빈 기사: ' + w.urls.map(u => `<a href="${h(u)}" target="_blank">${h(u)}</a>`).join(' · ') + '</div>' : ''}
        ${w.suggest && !w.risky && !w.applied ? `<button type="button" class="btn fw-ap" data-i="${i}" style="margin-top:8px">결과에 반영하고 설정 복사</button>` : ''}
        ${w.risky ? '<div style="font-size:12px;margin-top:6px;color:#b45309">자동 반영은 하지 않습니다 (기존 기사 값이 바뀌거나 겹칠 수 있음) → 확인 후 직접 넣어 주세요.</div>' : ''}
        <div class="fw-msg" style="font-size:13px;margin-top:6px"></div>
      </div></div>`).join('');
    const af = out.querySelector('#autofill-panel');
    if (af) af.after(box); else out.insertBefore(box, out.firstChild);
    box.querySelectorAll('.fw-tg').forEach(b => b.onclick = () => { const bd = box.querySelector(`.fw-body[data-i="${b.dataset.i}"]`); const on = bd.style.display === 'none'; bd.style.display = on ? '' : 'none'; b.textContent = (R.fieldWarns[b.dataset.i].suggest ? '제안값 보기 ' : '자세히 ') + (on ? '▴' : '▾'); });
    box.querySelectorAll('.fw-ap').forEach(b => b.onclick = async () => {
      const w = R.fieldWarns[b.dataset.i], f = R.fields.find(x => x.field === w.field); if (!f || !f.sel) return;
      if (w.field === 'content' && w.kind !== 'repeat') { f.extras = (f.extras || []).concat([w.suggest]); f.notes.push('추가 확인 기사(다른 형태)용 content 줄을 더했습니다: ' + w.suggest); }
      else { f.notes.push('추가 확인 기사 결과로 바꿨습니다 (이전: ' + f.sel.xpath + ')'); f.sel = { ...f.sel, xpath: w.suggest }; }
      w.applied = true;
      const st = crawlerSettings(R), txt = JSON.stringify(st);
      try { await navigator.clipboard.writeText(txt); } catch (e) { const ta = document.createElement('textarea'); ta.value = txt; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
      window.render(R);
      await new Promise(r => setTimeout(r, 0)); // 다시 그린 화면에 경고 칸이 붙은 다음
      const top = out.querySelector('#fw-panel'); if (top) top.insertAdjacentHTML('afterbegin', '<div class="alert ok" style="margin-bottom:8px">✅ 제안값을 결과에 반영하고 크롤러 설정을 복사했어요 → 크롤러 설정 화면에서 📌를 다시 누르고 <b>[📋 복사한 결과 적용]</b>을 누르세요.</div>');
    });
  }).observe(out, { childList: true });
})();

// 도우미 화면 오른쪽 아래 [회의용 요약 복사]: 지난 회의(수요일 09:30) 이후 기록을 복사 → 주간 기사 통계 페이지의 [도우미 기록 붙여넣기]에 붙여 넣는다
(function attachWeeklyButton() {
  if (typeof document === 'undefined' || !document.getElementById('out') || document.getElementById('woong-weekly')) return;
  const b = document.createElement('button'); b.id = 'woong-weekly'; b.type = 'button'; b.textContent = '📋 회의용 요약 복사';
  b.title = '지난 회의(수요일 오전 9시 30분) 이후 도우미가 본 차단·접속 실패·갱신 멈춤·기사 형태 경고 등을 복사합니다. 주간 기사 통계 페이지의 [도우미 기록 붙여넣기]에 붙여 넣으세요.';
  b.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:9999;padding:10px 14px;border-radius:10px;border:0;cursor:pointer;font-weight:700;font-size:14px;background:#00463c;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.25)';
  b.onclick = async () => {
    const now = Date.now(), from = lastMeeting(now), sm = weeklySummary(from, now), txt = JSON.stringify(sm);
    try { await navigator.clipboard.writeText(txt); } catch (e) { const ta = document.createElement('textarea'); ta.value = txt; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    const d = x => new Date(x + 9 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
    b.textContent = `✅ 복사됨: ${d(from)} 이후 ${sm.runs}건 기록, 안건 후보 ${sm.groups.length}종`;
    setTimeout(() => { b.textContent = '📋 회의용 요약 복사'; }, 6000);
  };
  document.body.appendChild(b);
})();

/* ---------- 📌 크롤러 설정 페이지 ↔ 도우미 연결 (한 번 클릭으로 분석·점검) ---------- */
// 크롤러 설정 페이지의 📌가 도우미를 http://127.0.0.1:51888/#woong={작업} 으로 연다.
// 도우미는 작업을 실행하고, 결과를 그 페이지(미디어패스)로만 보낸다. 다른 사이트에는 보내지 않는다.
const BRIDGE_PAGE = 'https://adm.mediapass.kr';
const FIELD_NAME = { 1: 'title', 2: 'author', 3: 'inserted', 4: 'updated', 5: 'content', 6: 'email', 7: 'category', 14: 'email' };
const FIELD_LABEL = { 1: 'title', 2: 'author', 3: 'inserted', 4: 'updated', 5: 'content', 6: 'email', 7: 'category', 14: 'email(cfemails)' };
const DEFAULT_UA = 'KoreaNewswire (+https://www.newswire.co.kr)';
const shortX = x => { x = String(x || ''); return x.length > 90 ? x.slice(0, 87) + '…' : x; };
function docOf(r) {
  const t = r.text || '';
  // 크롤러는 Content-Type이 html이면 RSS도 HTML로 읽는다 → 같은 기준으로 확인
  if (/xml|rss|atom/i.test(r.ct || '') || (!r.ct && /^\s*(<\?xml|<(rss|urlset|feed|sitemapindex)\b)/i.test(t))) return parseXML(t) || parseHTML(t);
  return parseHTML(t);
}

// 현재 크롤러 설정을 최신 기사에 돌려 보고, 깨진 항목 + 본문에 섞인 불필요한 문구를 새 값으로 바꾸는 패치를 만든다
// ---- 매핑 미리보기: 저장된 설정 그대로 최신 기사 3건을 열어 크롤러가 뽑을 값을 미리 본다 (서버 매핑 전 확인용) ----
//   고칠 값을 찾지 않고(새 분석 없음), 설정에 든 시작 페이지·파싱 링크·추출정보 XPath만 돌린다. 브라우저 결과라 서버(lxml·IP·AJAX)와 다를 수 있다.
async function previewCrawler(job, progress) {
  const C = job.current || {}, P = m => { try { progress && progress(m); } catch (e) { } };
  const out = { src: 'woong-helper', kind: 'preview', media: '', links: 0, firstLink: '', arts: [], flags: [], status: 'ok', note: '', proof: [], server: [] };
  try { out.media = new URL(job.url).host; } catch (e) { }
  if (!['1', '2'].includes(String(C.spiderTypeID))) { out.status = 'skip'; out.note = '포털 연동 방식이라 미리보기를 하지 않습니다'; return out; }
  const ua0 = window.__UA; if (C.userAgent && C.userAgent.trim()) window.__UA = C.userAgent.trim();
  try {
    let starts = [];
    if (String(C.spiderTypeID) === '2') { const pat = C.urlPattern || ''; if (/\{(categ|subcateg|date|prevdate|year|month|day)\}/.test(pat)) out.note = '{page} 외 변동값이 있어 시작 페이지 미리보기를 건너뜁니다'; else if (pat) starts = [pat.replace(/\{page\}/g, C.startNo || '1')]; }
    else starts = (C.startUrls || []).slice(0, 2);
    const artRows = (C.parsed || []).filter(p => p.type === 'article' && p.via === 'xpath'), gateRows = (C.parsed || []).filter(p => p.type === 'gate' && p.via === 'xpath');
    let links = []; const errs = [];
    for (const su of starts) {
      P('시작 페이지 ' + su);
      const r = await api(su);
      if (!r.ok || r.status !== 200) { errs.push(`${su} 접속 실패 (${r.status || r.err || '응답 없음'})`); continue; }
      let pages = [{ doc: docOf(r), base: r.final || su }];
      if (gateRows.length) { const g = [...new Set(gateRows.flatMap(gr => xp(pages[0].doc, gr.val).vals.map(v => abs(String(v).trim(), pages[0].base)).filter(Boolean)))].slice(0, 1); const gp = await pool(g, 1, async u => { const rr = await api(u); return rr.ok && rr.status === 200 ? { doc: docOf(rr), base: rr.final || u } : null; }); pages = pages.concat(gp.filter(Boolean)); }
      for (const pg of pages) for (const ar of artRows) links.push(...xp(pg.doc, ar.val).vals.map(v => abs(String(v).trim(), pg.base)).filter(Boolean));
    }
    links = [...new Set(links)]; out.links = links.length; out.firstLink = links[0] || '';
    if (!links.length) { out.status = 'fail'; if (errs.length) out.server.push('이 PC에서 접속 실패 (서버 IP에서는 될 수 있음)'); out.flags.push(errs.length ? errs.join(' / ') : (C.ajaxStartUrl || C.ajaxGate) ? '파싱 링크 0건 (AJAX StartUrl·Gate 사용 중이라 원본으로는 확인 불가 → 서버 매핑으로 확인)' : '파싱 링크 0건'); return out; }
    const allowed = (C.domains || []).map(d => d.replace(/^www\./, '')), off = allowed.length ? links.filter(l => { try { return !allowed.includes(new URL(l).host.replace(/^www\./, '')); } catch (e) { return true; } }) : [];
    if (off.length > links.length / 2) out.flags.push(`링크 ${links.length}건 중 ${off.length}건이 허용 도메인과 다름`);
    const pick = links.slice(0, 3);
    P(`기사 ${pick.length}건 미리보기`);
    const samples = (await pool(pick, 3, async u => { const r = await api(u); return { url: u, raw: r.text || '', status: r.status, doc: r.ok && r.status === 200 ? parseHTML(r.text) : null }; })).filter(Boolean);
    const rowsOf = code => (C.fields || []).filter(f => String(f.type) === String(code) && f.via === 'xpath');
    const site = siteNameOf(samples.filter(x => x.doc)) || '';
    const short = v => String(v || '').replace(/\s+/g, ' ').trim();
    for (const smp of samples) {
      const a = { url: smp.url, status: smp.status, v: {}, flags: [] };
      if (!smp.doc) { a.flags.push(`기사 접속 실패 (${smp.status || '응답 없음'})`); out.arts.push(a); continue; }
      const get = code => rowsOf(code).flatMap(r => xp(smp.doc, r.val).vals).map(short).filter(Boolean);
      const title = get(1), author = get(2), ins = get(3), cont = get(5), cat = get(7), em = get(6);
      const cf = rowsOf(14).length ? (/__cf_email__|data-cfemail/.test(smp.raw) ? ['(Cloudflare 이메일 있음)'] : []) : [];
      const body = cont.join(' ');
      a.v = { title: title[0] || '', author: author.join(' / ').slice(0, 80), inserted: ins[0] || '', category: cat.join(' / ').slice(0, 60), email: [...new Set((em.join(' ').match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []))].join(', ') || (em[0] || '').slice(0, 60) || cf[0] || '', len: body.length, head: body.slice(0, 120), tail: body.length > 120 ? body.slice(-120) : '' };
      if (!a.v.title) a.flags.push('title 없음');
      if (!body) a.flags.push('content 없음'); else if (body.length < 150) a.flags.push(`content가 짧음 (${body.length}자)`);
      if (!a.v.inserted) a.flags.push('inserted 없음');
      else { const t = parseDate(a.v.inserted); if (!t) a.flags.push('inserted 날짜를 읽을 수 없음'); else if (!/\d{1,2}:\d{2}/.test(a.v.inserted)) a.flags.push('inserted에 시간 없음'); }
      if (rowsOf(2).length && !a.v.author) a.flags.push('author 없음');
      if (a.v.author && site && (a.v.author === site || (site.includes(a.v.author) && a.v.author.length >= 3))) a.flags.push('author가 매체명');
      if (rowsOf(6).length && !/@/.test(a.v.email)) a.flags.push('email 없음');
      if (rowsOf(7).length && !a.v.category) a.flags.push('category 없음');
      // 본문에 남은 군더더기 (도우미 NOISE 규칙과 같은 기준: 저작권·재배포 문구, 기자 이메일 줄, 사진 출처, 제보 안내 등)
      const hits = new Set();
      cont.forEach(t => NOISE.forEach(n => { if (n[1].test(t) && (!n[3] || t.length < n[3])) hits.add(n[0]); }));
      if (site && cont.slice(0, 1).concat(cont.slice(-2)).some(t => t.length < 60 && t.includes(site) && !/저작권|무단|재배포|ⓒ|©|copyright/i.test(t))) hits.add('매체명 줄');
      if (/^\s*\[[^\]]{2,30}\]/.test(cont[0] || '')) hits.add('첫 줄 [매체] 표기');
      if (hits.size) a.flags.push('본문에 남음: ' + [...hits].join(', '));
      out.arts.push(a);
    }
    const okArts = out.arts.filter(a => a.v && a.v.title && a.v.len);
    // 항목별 근거: 기사 몇 건에서 값이 나왔고 형식이 맞는지 (근거가 다 맞으면 미리보기에서 접어 둔다)
    { const g = out.arts.filter(a => a.v && Object.keys(a.v).length), n = g.length, vals = k => g.map(a => a.v[k]).filter(Boolean), fl = re => g.filter(a => (a.flags || []).some(x => re.test(x))).length;
      const pf = (f, ok, t) => out.proof.push({ f, ok, t });
      if (n) {
        const t = vals('title'); pf('title', t.length === n && (n < 2 || new Set(t).size === t.length), `${t.length}/${n}건` + (t.length > 1 ? (new Set(t).size === t.length ? ' · 모두 다름' : ' · 같은 값 있음') : ''));
        const ins = vals('inserted'), it = ins.filter(v => parseDate(v) && /\d{1,2}:\d{2}/.test(v)).length; pf('inserted', it === n, `${ins.length}/${n}건 · 시간까지 ${it}건`);
        const lens = g.map(a => a.v.len || 0), dirty = fl(/본문에 남음|첫 줄/); pf('content', lens.every(l => l >= 150) && !dirty, `${lens.filter(Boolean).length}/${n}건 · 평균 ${Math.round(lens.reduce((x, y) => x + y, 0) / n)}자 · ${dirty ? '군더더기 ' + dirty + '건' : '군더더기 없음'}`);
        if (rowsOf(2).length) { const au = vals('author'); pf('author', au.length === n && !fl(/author가 매체명/), `${au.length}/${n}건` + (fl(/author가 매체명/) ? ' · 매체명 있음' : '')); }
        if (rowsOf(7).length) { const c = vals('category'); pf('category', c.length === n, `${c.length}/${n}건`); }
        if (rowsOf(6).length || rowsOf(14).length) { const e = g.filter(a => /@|Cloudflare/.test(a.v.email || '')).length; pf('email', e === n, `${e}/${n}건`); }
      } }
    // 브라우저(이 PC) 결과가 서버와 다를 수 있는 경우 → 이것만 서버 명령어로 확인
    if (C.ajaxArticle) out.server.push('AJAX(Article) 사용');
    if (C.ajaxStartUrl || C.ajaxGate) out.server.push('AJAX(StartUrl·Gate) 사용');
    if ((C.fields || []).concat(C.parsed || []).some(f => /\/tbody\b/.test(f.val || ''))) out.server.push('XPath에 tbody (브라우저가 넣는 태그일 수 있음)');
    if ((C.fields || []).concat(C.parsed || []).some(f => /\b(matches|lower-case|upper-case|replace|ends-with|tokenize)\(/.test(f.val || ''))) out.server.push('XPath 2.0 함수 (서버 lxml 미지원)');
    if (errs.length || out.arts.some(a => !a.doc && a.status !== 200 && (a.flags || []).some(x => /접속 실패/.test(x)))) out.server.push('접속 실패가 있음 (서버 IP에서는 다를 수 있음)');
    if (!okArts.length) out.status = 'fail';
    else if (out.flags.length || out.arts.some(a => a.flags.length)) out.status = 'warn';
    if (C.ajaxArticle) out.note = (out.note ? out.note + ' · ' : '') + 'AJAX(Article) 사용 중 — 원본 기준 결과라 서버와 다를 수 있음';
    return out;
  } finally { window.__UA = ua0; }
}
async function checkCrawler(job, progress) {
  const ua0 = window.__UA;
  try {
    const out = await checkCrawlerMain(job, progress);
    try {
      const rep = out.report || [], f = [];
      const bad = rep.filter(r => r.status === 'bad' && (r.key === 'start' || r.item === '기사 확인' || r.item === '새 분석'));
      if (bad.length) f.push({ type: /봇 차단/.test(bad.map(r => r.detail).join(' ')) ? 'bot' : 'fail', detail: `${bad[0].item}: ${(bad[0].detail || '').split('\n')[0].slice(0, 110)}` });
      const ua = rep.find(r => r.item === 'User Agent' && /접속을 거절/.test(r.detail || '')); if (ua) f.push({ type: 'ua', detail: (ua.detail || '').split('→')[0].slice(0, 120) });
      if (rep.some(r => r.key === 'xinput')) f.push({ type: 'xpath', detail: '' });
      const ch = Object.keys(out.changes || {}); if (ch.length) f.push({ type: 'fixed', detail: ch.join('·') });
      if (out.R) weeklyFlags(out.R).filter(x => !f.some(y => y.type === x.type)).forEach(x => f.push(x));
      weeklyLog('점검', job.url, f);
    } catch (e) { }
    return out;
  } finally { window.__UA = ua0; }
}
async function checkCrawlerMain(job, progress) {
  RATE_HIT = 0; RATE_OK = 0;
  const C = job.current || {}, url = job.url;
  const P = m => { try { progress && progress(m); } catch (e) { } };
  const rep = [], add = (item, status, now, detail, key) => { const r = { item, status, now: now || '', detail: detail || '', key }; rep.push(r); return r; };
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, '.');
  const out = { src: 'woong-helper', v: 1, kind: 'patch', media: '', changes: {}, report: rep, memo: '' };
  try { out.media = new URL(url).host; } catch (e) { }
  if (!['1', '2'].includes(String(C.spiderTypeID))) {
    add('필드 입력방식', 'unknown', '', '포털 연동 방식(네이버·다음 등)이라 이 화면 설정만으로는 점검할 수 없습니다.');
    return out;
  }
  if (C.userAgent && C.userAgent.trim() && C.userAgent.trim() !== DEFAULT_UA) { window.__UA = C.userAgent.trim(); P(`크롤러에 설정된 User Agent "${window.__UA}"로 접속합니다`); }
  // 입력값 오타 검사: 주소 앞에 한글·공백이 붙거나("ㅁhttps://…") 주소가 두 번 들어간 경우, 지침에 맞지 않는 User Agent
  {
    const bad = [];
    [...(C.startUrls || []), C.urlPattern || ''].filter(Boolean).forEach(u => {
      if (/^\s|\s$/.test(u)) bad.push(`"${u.trim()}" 앞뒤에 공백`);
      else if (!/^https?:\/\//i.test(u)) bad.push(`"${u}"가 http로 시작하지 않음${/^[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(u) ? ' (한/영 전환 오타로 한글이 붙은 것 같음)' : ''}`);
      else if (/https?:\/\/.*https?:\/\//i.test(u)) bad.push(`"${u}"에 주소가 두 번 들어감`);
      else if (/\s/.test(u)) bad.push(`"${u}" 중간에 공백`);
    });
    if (bad.length) add('시작 페이지 입력값', 'bad', '', bad.join(' / ') + ' → 칸을 비우고 주소를 다시 붙여 넣으세요.', 'input');
    // 파싱 링크·추출정보 칸: XPath 대신 주소가 들어갔거나(예: 이볼드 https://kr.imboldn.com/feed/), 다른 XPath가 중간에 끼어 깨진 값(예: 월간 사인문화
    //   //font[@style="font-size:10pt;line-//*[local-name()="item"]…height:160%;"]) → 크롤러가 "XPath error"로 멈춘다
    const dummy = parseHTML('<html><body></body></html>'), xbad = [];
    const LBL = { 1: 'title', 2: 'author', 3: 'inserted', 4: 'updated', 5: 'content', 6: 'email', 7: 'category', 10: 'nocontent', 14: 'cfemails' };
    [...(C.parsed || []).map(r => ['파싱 링크', r]), ...(C.fields || []).map(r => [LBL[r.type] || '추출정보', r])].forEach(([nm, r]) => {
      const v = String(r.val || '').trim(); if (!v || (r.via && r.via !== 'xpath')) return;
      if (/^https?:\/\//i.test(v)) xbad.push(`${nm}: XPath 대신 주소 "${v.slice(0, 60)}"가 들어 있음 (주소는 시작 페이지 칸에)`);
      else if (/\b[a-z]+:[a-z-]+\(/i.test(v)) return; // re:test() 같은 확장 함수는 브라우저로 검사할 수 없음
      else if (!xp(dummy, v).ok) xbad.push(`${nm}: XPath 문법 오류 "${v.slice(0, 90)}${v.length > 90 ? '…' : ''}"${/"[^"]*\/\/\*?\[?[^"]*"[^"]*"/.test(v) && (v.match(/\/\//g) || []).length > 1 ? ' (다른 XPath가 중간에 끼어 들어간 것 같음)' : ''}`);
    });
    if (xbad.length) add('XPath 입력값', 'bad', '', xbad.join(' / ') + ' → 그 칸을 지우고 올바른 XPath를 다시 넣으세요 (크롤러가 XPath error로 멈춥니다).', 'xinput');
    const ua = (C.userAgent || '').trim();
    if (ua && /Mozilla|Chrome\/|Safari\/|Edg\/|Firefox\//i.test(ua)) add('User Agent', 'bad', ua, '브라우저 User Agent는 지침상 쓰지 않습니다. 뉴스와이어를 알 수 있는 값(기본값 KoreaNewswire (+https://www.newswire.co.kr), news_wire, korea_newswire)으로 바꾸세요.', 'ua');
    else if (ua && !/newswire|뉴스와이어/i.test(ua.replace(/[\s_-]/g, ''))) add('User Agent', 'warn', ua, '뉴스와이어를 알 수 있는 값이 아닙니다. 지침의 허용 값으로 바꾸세요.', 'ua');
    else if (ua && ua !== DEFAULT_UA) add('User Agent', 'warn', ua, '기본값이 아닙니다. 차단 때문에 바꿨다면 변경 사유와 날짜를 관리자 메모에 남기세요. 차단이 없는 사이트면 기본값으로 돌리세요.', 'ua');
  }

  // 1) 시작 페이지 → 파싱 링크
  P('시작 페이지 접속');
  let starts = [], startNote = '';
  if (String(C.spiderTypeID) === '2') {
    const pat = C.urlPattern || '';
    if (/\{(categ|subcateg|date|prevdate|year|month|day)\}/.test(pat)) startNote = '{page} 외 변동값({categ} 등)이 있어 시작 페이지는 자동 점검을 건너뜁니다';
    else if (pat) starts = [pat.replace(/\{page\}/g, C.startNo || '1')];
  } else starts = (C.startUrls || []).slice(0, 3);
  const artRows = (C.parsed || []).filter(p => p.type === 'article' && p.via === 'xpath');
  const gateRows = (C.parsed || []).filter(p => p.type === 'gate' && p.via === 'xpath');
  let links = [], fpList = ''; const startErr = [];
  let uaAlt = null, startXml = false, startText = '', startFull = '';
  for (const su of starts) {
    let r = await api(su);
    if (r && UA_DENY.includes(r.status) && !uaAlt) {
      P(`시작 페이지 접속 거절(${r.status}) → 뉴스와이어를 알 수 있는 다른 User Agent로 다시 시도`);
      const alt = await probeUA(su, P);
      if (alt) { uaAlt = alt; r = alt.r; add('User Agent', 'bad', alt.from, `"${alt.from}"로는 서버가 접속을 거절(${UA_DENY.join('·')})하고 "${alt.ua}"로는 접속됩니다 → 이번 점검은 "${alt.ua}"로 했습니다. 크롤러 User Agent를 "${alt.ua}"로 바꾸려면 차단 대응 정책에 따라 승인 후 변경하고, 변경 사유와 날짜를 관리자 메모에 남기세요 (자동으로 바꾸지 않습니다).`, 'ua2'); }
    }
    if (/Vercel Security Checkpoint|Just a moment\.\.\.|cf-chl|challenge-platform|Attention Required! \| Cloudflare/i.test((r.text || '').slice(0, 20000)) && (r.status >= 400 || r.status === 202 || (r.text || '').length < 30000)) { startErr.push(`${su} 도우미 접속이 봇 차단 화면에 막혀 점검할 수 없습니다 (브라우저 확인 화면·응답 ${r.status || '-'}). 크롤러 서버는 들어갈 수도 있으니 '뉴스 > 데이터'에서 매핑을 먼저 보세요 → 잘 들어오면 그대로 두고, 크롤러도 안 들어오면 우회하지 말고 차단 대응 정책대로 보고·'차단' 꼬리표`); continue; }
    if (!r.ok || r.status !== 200) { startErr.push(`${su} 접속 실패 (${r.status || r.err || '응답 없음'})`); continue; }
    if (/xml|rss|atom/i.test(r.ct || '') || /^\s*(<\?xml|<rss[\s>]|<urlset[\s>]|<feed[\s>]|<sitemapindex[\s>])/i.test((r.text || '').slice(0, 400))) startXml = true;
    if (!startText) { startText = (r.text || '').slice(0, 300000); startFull = r.text || ''; }
    let pages = [{ doc: docOf(r), base: r.final || su }];
    if (gateRows.length) {
      const g = [...new Set(gateRows.flatMap(gr => xp(pages[0].doc, gr.val).vals.map(v => abs(String(v).trim(), pages[0].base)).filter(Boolean)))].slice(0, 2);
      const gp = await pool(g, 2, async u => { const rr = await api(u); return rr.ok && rr.status === 200 ? { doc: docOf(rr), base: rr.final || u } : null; });
      pages = pages.concat(gp.filter(Boolean));
    }
    for (const pg of pages) for (const ar of artRows) { links.push(...xp(pg.doc, ar.val).vals.map(v => abs(String(v).trim(), pg.base)).filter(Boolean)); if (!fpList && !startXml) fpList = fpChain(pg.doc, ar.val); }
  }
  links = [...new Set(links)];
  const startNow = String(C.spiderTypeID) === '2' ? C.urlPattern : (C.startUrls || []).join(' , ');
  const parsedNow = artRows.map(r => r.val).join(' | ');
  const allowed = (C.domains || []).map(d => d.replace(/^www\./, ''));
  const offHost = allowed.length ? links.filter(l => { try { return !allowed.includes(new URL(l).host.replace(/^www\./, '')); } catch (e) { return true; } }) : [];
  let startBad = false;
  if (startNote) add('시작 페이지·파싱 링크', 'unknown', startNow, startNote, 'start');
  else if (!starts.length) { startBad = true; add('시작 페이지·파싱 링크', 'bad', '', '시작 페이지가 비어 있습니다', 'start'); }
  else if (!links.length) {
    if (C.ajaxStartUrl || C.ajaxGate) add('시작 페이지·파싱 링크', 'unknown', parsedNow, 'AJAX(StartUrl/Gate) 사용 중이라 원본 소스로는 링크를 확인할 수 없습니다', 'start');
    else { startBad = true; add('시작 페이지·파싱 링크', 'bad', `${startNow} + ${parsedNow}`, startErr.length ? startErr.join(' / ') : '기사 링크가 0건 나옵니다 (사이트 구조·주소 변경 의심)', 'start'); }
  } else if (offHost.length > links.length / 2) { startBad = true; add('시작 페이지·파싱 링크', 'bad', `${startNow} + ${parsedNow}`, `링크 ${links.length}건 중 ${offHost.length}건이 허용 도메인(${C.domains.join(', ')})과 다릅니다 (예: ${offHost[0]})`, 'start'); }
  else add('시작 페이지·파싱 링크', 'ok', `${startNow} + ${parsedNow}`, `링크 ${links.length}건 · 첫 링크 ${links[0]}`, 'start');
  // 파싱 링크 범위 검사 (RSS·Atom·사이트맵): 뽑힌 링크들의 게재일로 지금 범위가 며칠치인지 계산 → 크롤링 주기 2회분·최소 크롤링 분량(2일)보다 짧으면
  //   피드에 더 있는 경우 저장된 XPath의 position() 숫자만 바꿔 제안 (누락기사 댓글의 '파싱링크 범위 증가')
  let rangeFix = null;
  if (!startBad && startXml && startFull && artRows.length === 1 && starts.length === 1) {
    const f = parseFeed(startFull);
    if (f && f.kind !== 'index') {
      const dmap = new Map(f.entries.map(e => [String(e.link || '').trim(), e.date]));
      const sel = links.map(l => dmap.get(l)).filter(Boolean), all = f.entries.map(e => e.date).filter(Boolean);
      const cyc = parseFloat(C.cycle) || 1, need = Math.max(2 * cyc / 24, 2);
      if (sel.length >= 3) {
        const cover = (Math.max(...sel) - Math.min(...sel)) / DAY, row = rep.find(x => x.key === 'start');
        const show = d => d >= 1 ? '약 ' + (Math.round(d * 10) / 10) + '일' : '약 ' + Math.max(1, Math.round(d * 24)) + '시간';
        if (cover < need) {
          const cur = artRows[0].val, m = cur.match(/position\(\)\s*<=\s*(\d+)|position\(\)\s*>\s*last\(\)\s*-\s*(\d+)/);
          // 피드 전체를 최신순으로 놓고 need일이 담기는 건수 (오래된 게 위인 피드는 뒤집어서 셈)
          const ds = f.entries.map(e => e.date), asc = /last\(\)/.test(cur), od = asc ? [...ds].reverse() : ds, newest = Math.max(...all);
          let n = od.length, mn = Infinity; for (let i = 0; i < od.length; i++) { if (od[i]) mn = Math.min(mn, od[i]); if (newest - mn >= need * DAY) { n = i + 1; break; } }
          const nice = [10, 20, 30, 40, 50, 60, 80, 100, 150, 200, 300], cn = m ? +(m[1] || m[2]) : null;
          let N = nice.find(x => x >= n) || n; N = Math.min(N, Math.max(od.length, n));
          const feedCover = all.length >= 2 ? (newest - Math.min(...all)) / DAY : 0;
          if (cn && N > cn) {
            const to = m[1] ? cur.replace(/position\(\)\s*<=\s*\d+/, `position()<=${N}`).replace(/position\(\)\s*>\s*(\d+)\s+and\s+position\(\)\s*<=\s*(\d+)/, (z, k) => `position()>${k} and position()<=${+k + N}`) : cur.replace(/position\(\)\s*>\s*last\(\)\s*-\s*\d+/, `position()>last()-${N}`);
            if (to !== cur) rangeFix = { from: cur, to, why: `지금 범위가 ${show(cover)}치(${links.length}건)라 크롤링 주기 2회분·최소 크롤링 분량 ${need >= 2.01 ? show(need) : '2일'}보다 짧아 누락될 수 있습니다 → ${cn}건을 ${N}건으로 (피드 전체는 ${show(feedCover)}치)` };
          }
          if (!rangeFix && row) { row.status = row.status === 'ok' ? 'warn' : row.status; row.detail += ` · 범위가 ${show(cover)}치로 짧습니다 (권장 ${need >= 2.01 ? show(need) : '2일'} 이상)${cn ? '' : ''}${feedCover < need ? ` · 피드 자체에 ${show(feedCover)}치뿐이라 더 늘릴 수 없음 → 크롤링 주기를 짧게 하거나 다른 목록 검토` : ''}`; }
        } else if (row) row.detail += ` · 범위 ${show(cover)}치`;
      }
    }
  }

  // 2) 기사 샘플 (링크가 없으면 새 분석의 기사로 확인)
  let R = null;
  const runAnalyze = async () => { if (!R) { P('새로 분석해서 고칠 값을 찾는 중'); R = await analyze(url, P); } return R; };
  let artUrls = links.length ? [...new Set([0, Math.floor(links.length / 2), links.length - 1].map(i => links[i]))] : [];
  if (!artUrls.length) { try { artUrls = (await runAnalyze()).samples.slice(0, 3); } catch (e) { add('기사 확인', 'bad', '', '기사 주소를 얻지 못했습니다: ' + (e.message || e)); } }
  P(`기사 ${artUrls.length}건으로 추출정보 확인`);
  const samples = (await pool(artUrls, 3, async u => { const r = await api(u); return { url: u, raw: r.text, status: r.status, doc: parseHTML(r.text) }; })).filter(s => s && s.doc && s.status === 200);
  out.samples = samples.map(s => s.url).slice(0, 3); // Claude 요청 꾸러미용 확인 기사 주소
  out.cms = detectCMSAll([startText, ...samples.map(s => s.raw)]); // 📌 수정기록에 솔루션을 남겨 학습에 씀
  { // ⑤ 구조 지문 (📌가 크롤러별로 기억해 다음 점검과 비교)
    const xOf = c => ((C.fields || []).find(f => String(f.type) === c && f.via !== 'regex' && f.val) || {}).val, most = a => { const m = {}; a.filter(Boolean).forEach(k => { m[k] = (m[k] || 0) + 1; }); return Object.keys(m).sort((p, q) => m[q] - m[p])[0] || ''; };
    const tx = xOf('1'), cx = xOf('5');
    out.fp = { l: fpList, t: tx ? most(samples.map(s => fpChain(s.doc, tx))) : '', c: cx ? most(samples.map(s => fpChain(s.doc, cx))) : '' };
  }
  const need = Math.max(1, Math.ceil(samples.length * 2 / 3));
  // AJAX(Article)를 쓰는 숨은 입력칸 사이트(랭크업 #__tmp_content__ → #article_text)는 옮겨 그린 화면을 흉내 내서 추출정보를 확인한다
  //   (원본 소스로는 본문이 안 나오고, 원본의 기자명 칸은 렌더링 후 <font> 안으로 옮겨져 크롤러에서 비기 때문)
  const hsP = samples.map(s => hiddenPick(s)), hsOn = !!C.ajaxArticle && hsP.filter(Boolean).length >= need;
  const fdoc = s => { const i = samples.indexOf(s); return hsOn && hsP[i] ? (s.__sim || (s.__sim = hiddenSimDoc(hsP[i], s))) : s.doc; };

  // 3) 추출정보
  const badFields = [], partial = [], optMissing = [];
  for (const code of [1, 2, 3, 5, 7, 6, 14]) {
    const rows = (C.fields || []).filter(f => String(f.type) === String(code) && f.via === 'xpath');
    const name = FIELD_NAME[code], label = FIELD_LABEL[code];
    if (!rows.length) { if ([1, 3, 5].includes(code)) { badFields.push({ code, name, label, rows, missing: true }); add(label, 'bad', '', '필수 항목이 비어 있습니다', 'f' + code); } else if ([2, 6, 7].includes(code) && !(code === 6 && (C.fields || []).some(f => String(f.type) === '14' && f.via === 'xpath'))) optMissing.push({ code, name, label }); continue; }
    if (!samples.length) { add(label, 'unknown', rows.map(r => r.val).join(' | '), '확인할 기사가 없습니다', 'f' + code); continue; }
    if (code === 14) { // cfemails: data-cfemail이 있는지만 확인
      const has = samples.filter(s => rows.some(r => xp(s.doc, r.val + '/@data-cfemail').vals.length || /__cf_email__/.test(s.raw))).length;
      add(label, has >= need ? 'ok' : 'unknown', rows.map(r => r.val).join(' | '), has >= need ? `기사 ${samples.length}건 중 ${has}건에 Cloudflare 이메일` : 'Cloudflare 이메일을 찾지 못했습니다 (확인 필요)', 'f' + code);
      continue;
    }
    const per = samples.map(s => rows.flatMap(r => xp(fdoc(s), r.val).vals));
    const pass = per.filter(v => v.length && VALID[name] && VALID[name](v)).length;
    const v0 = (per.find(v => v.length && v.some(Boolean)) || [''])[0];
    const nowTxt = rows.map(r => r.val).join(' | ');
    if (pass >= need && code !== 14) partial.push({ code, name, label, rows, per: per.map(v => v.filter(Boolean)), pass });
    if (pass >= need) { add(label, 'ok', nowTxt, `기사 ${samples.length}건 중 ${pass}건 정상` + (name !== 'content' && v0 ? ` (예: ${String(v0).slice(0, 40)})` : '')); continue; }
    if (C.ajaxArticle && code !== 1 && !hsOn) { add(label, 'unknown', nowTxt, `AJAX(Article) 사용 중이라 원본 소스로는 확인할 수 없습니다 (원본 기준 ${pass}/${samples.length}건)`, 'f' + code); continue; }
    const why = pass === 0 ? (per.every(v => !v.length) ? '기사에서 값이 하나도 안 나옵니다' : '값 형식이 맞지 않습니다 (예: ' + String(v0 || '').slice(0, 30) + ')') : `기사 ${samples.length}건 중 ${pass}건만 정상`;
    badFields.push({ code, name, label, rows, why });
    add(label, 'bad', nowTxt, why, 'f' + code);
  }

  // 최종 기사 날짜: 지금 설정의 inserted 값(없으면 원본 소스의 날짜)으로
  const insRows = (C.fields || []).filter(f => String(f.type) === '3' && f.via === 'xpath');
  const dates = samples.map(s => { for (const r of insRows) { const v = xp(s.doc, r.val).vals.find(Boolean); const d = v && parseDate(v); if (d) return d; } return sniffDate(s.raw || ''); }).filter(d => d && d < Date.now() + DAY);
  if (dates.length) { const last = Math.max(...dates); out.lastArticle = last; out.lastArticleText = lastArticleText(last); add('최종 기사', Date.now() - last > 90 * DAY ? 'warn' : 'ok', '', out.lastArticleText, 'last'); }
  else add('최종 기사', 'unknown', '', '기사 날짜를 읽지 못했습니다', 'last');
  // 기존 크롤러의 시작 페이지·파싱 링크도 고칠 때: ① 링크를 열면 빈 페이지(옛 주소) ② 지금 목록의 최신 기사가 2주 넘게 오래됨 → 새로 분석해서 더 최신 목록이 있으면 바꾼다
  const startRow = () => rep.find(x => x.key === 'start') || add('시작 페이지·파싱 링크', 'bad', `${startNow} + ${parsedNow}`, '', 'start');
  if (!startBad && artUrls.length && samples.length && samples.every(s => String(s.raw || '').replace(/\s/g, '').length < 300)) {
    startBad = true; const r = startRow(); r.status = 'bad'; r.detail = `기사 링크를 열면 빈 페이지가 나옵니다 (옛 주소 형식, 예: ${artUrls[0]})`;
  }
  const curNewest = dates.length ? Math.max(...dates) : 0, startStale = !startBad && curNewest && Date.now() - curNewest > 14 * DAY;

  // 4) 기사 고유키
  let uniqBad = false;
  if (C.uniq && samples[0]) {
    try {
      const base = new URL(samples[0].url), want = pageSig(samples[0].doc);
      if (base.searchParams.has(C.uniq) && [...base.searchParams.keys()].length > 1 && want) {
        const u = new URL(base.origin + base.pathname); u.searchParams.set(C.uniq, base.searchParams.get(C.uniq));
        const r = await api(u.href);
        if (r.ok && r.status === 200 && pageSig(parseHTML(r.text)) !== want) { uniqBad = true; add('기사 고유키', 'bad', C.uniq, `${C.uniq}만 남긴 주소로 열면 기사가 아니라 다른 화면이 나옵니다 → 고유키를 비워야 합니다`, 'uniq'); }
        else add('기사 고유키', 'ok', C.uniq, '고유키만 남겨도 같은 기사가 열립니다', 'uniq');
      }
    } catch (e) { }
  }

  // 5) 깨진 항목만 새 값으로
  const ch = out.changes, memoLines = [], fixedNames = [];
  // 사용자 기본값(2026.12.29): '직책 없는 언론인 맵핑 허용'은 항상 체크, 최소 크롤링 분량은 항상 2일 (다시 분석하지 않아도)
  if (!C.allowNoTitleAuthor) {
    ch.allowNoTitleAuthor = true; add('직책 없는 언론인 맵핑', 'fixed', '', '기본값으로 체크합니다 (직책 없이 이름만 나오는 기사도 기자로 인식).', 'notitle');
    memoLines.push('- 직책 없는 언론인 맵핑 허용 체크'); fixedNames.push('직책 없는 언론인 맵핑 체크');
  }
  if (C.minCrawlDays !== undefined && String(C.minCrawlDays) !== '2') {
    ch.minCrawlDays = '2'; add('최소 크롤링 분량', 'fixed', String(C.minCrawlDays || '비어 있음'), '기본값 2일로 맞춥니다.', 'mindays');
    fixedNames.push('최소 크롤링 분량 2일 변경'); memoLines.push('- 최소 크롤링 분량 2일');
  }
  const contentRows = (C.fields || []).filter(f => String(f.type) === '5' && f.via === 'xpath');
  const cleanCand = samples.length && contentRows.length && (!C.ajaxArticle || hsOn) && (rep.find(x => x.key === undefined && x.item === 'content') || {}).status === 'ok';
  const titleRows = (C.fields || []).filter(f => String(f.type) === '1' && f.via === 'xpath');
  const titleCand = samples.length && titleRows.length && (rep.find(x => x.key === undefined && x.item === 'title') || {}).status === 'ok';
  const partialCand = samples.length && (partial.length || optMissing.length);
  if (startBad || startStale || badFields.length || uniqBad || cleanCand || titleCand || partialCand) {
    try { await runAnalyze(); } catch (e) { add('새 분석', 'bad', '', '새로 분석하지 못했습니다: ' + (e.message || e)); }
  }
  if (R && R.best) {
    const s = crawlerSettings(R);
    if (startStale && !startBad && R.lastArticle && R.lastArticle - curNewest > 7 * DAY && (s.startUrl || s.urlPattern) !== startNow) {
      startBad = true; const r = startRow(); r.status = 'bad'; r.detail = `지금 목록의 최신 기사가 ${lastArticleText(curNewest)}인데 사이트에는 ${lastArticleText(R.lastArticle)} 기사가 있습니다 (목록 갱신 멈춤·다른 게시판)`;
    }
    if (startBad) {
      ch.start = { spiderTypeID: s.spiderTypeID, startUrl: s.startUrl, urlPattern: s.urlPattern, startNo: s.startNo, endNo: s.endNo, parsed: s.parsed, domains: s.domains, ajaxStartUrl: s.ajaxStartUrl };
      const newStart = s.spiderTypeID === '2' ? s.urlPattern : s.startUrl;
      const r = rep.find(x => x.key === 'start'); r.status = 'fixed'; r.detail += ` → ${newStart} + ${s.parsed.val}`;
      memoLines.push(`- 시작 페이지·파싱 링크: ${shortX(startNow)} + ${shortX(parsedNow)} → ${shortX(newStart)} + ${shortX(s.parsed.val)} (${r.detail.split(' → ')[0]})`);
      if (String(newStart).trim() !== String(startNow || '').trim()) fixedNames.push('URL 수정');
      if (String(s.parsed.val).trim() !== String(parsedNow || '').trim()) fixedNames.push('파싱링크 변경');
    }
    for (const b of badFields) {
      const nf = R.fields.find(f => f.field === b.name && f.sel);
      const r = rep.find(x => x.key === 'f' + b.code);
      if (!nf) { if (r) r.detail += ' → 새 분석에서도 찾지 못했습니다 (직접 확인)'; continue; }
      const newCode = nf.sel.type === 'cfemails' ? 14 : FIELD_CODE[b.name];
      const vals = b.name === 'content' ? contentRowsOf(nf) : [nf.sel.xpath];
      const oldTxt = b.rows.map(x => x.val).join(' | ');
      if (!b.missing && vals[0] === b.rows[0].val) { if (r) r.detail += ' → 새 분석도 같은 값이라 바꾸지 않습니다 (사이트 일시 오류일 수 있음)'; continue; }
      (ch.fields = ch.fields || []).push({ code: newCode, name: FIELD_LABEL[newCode], vals });
      if (newCode !== b.code && b.rows.length) ch.fields.push({ code: b.code, name: FIELD_LABEL[b.code], vals: [] }); // 타입이 바뀌면(emails→cfemails) 옛 줄 삭제
      if (r) { r.status = 'fixed'; r.detail += ` → ${vals[0]}` + (nf.sel.gen ? ' (추정 · 기사끼리 맞대어 만든 값)' : ''); }
      memoLines.push(`- ${FIELD_LABEL[newCode]}: ${b.missing ? '(비어 있음)' : shortX(oldTxt)} → ${shortX(vals.join(' | '))} (${b.missing ? '필수 항목 추가' : b.why})`);
      fixedNames.push(FIELD_LABEL[newCode] + (b.missing ? '(추가)' : ''));
      if (b.name === 'content' && R.ajax && !C.ajaxArticle) { ch.ajaxArticle = true; memoLines.push('- AJAX(Article) 체크 (본문이 자바스크립트로 그려짐)'); }
      if (b.name === 'author' && !C.allowNoTitleAuthor) ch.allowNoTitleAuthor = true;
    }
    // '정상'이어도 일부 기사에서 값이 안 나오거나(예: 3건 중 2건), 본문이 일부만 나오면 → 새 값이 모든 기사에서 나올 때 바꾼다
    const recovered = new Set();
    // 새 본문 값에 딸린 nocontent(사진 설명 등)도 같이 넣는다
    const addNocontent = nf => {
      const want = (nf.sel.nocontent || []), have = (C.fields || []).filter(f => String(f.type) === '10').map(f => f.val);
      const add = want.filter(x => !have.includes(x)); if (!add.length) return;
      (ch.fields = ch.fields || []).push({ code: 10, name: 'nocontent', vals: [...have, ...add] });
      memoLines.push(`- nocontent 추가: ${add.join(' , ')} (사진 설명 제외)`); fixedNames.push('nocontent 추가');
    };
    const tlen = v => v.join('').replace(/\s/g, '').length;
    const vdoc = hsOn ? fdoc : R.hiddenSim ? (s => s.__sim || (s.__sim = hiddenSimDoc(R.hiddenSim, s))) : (s => s.doc);
    for (const pt of partial) {
      const nf = R.fields.find(f => f.field === pt.name && f.sel); if (!nf || nf.sel.type === 'cfemails') continue;
      const newX = pt.name === 'content' ? contentRowsOf(nf) : [nf.sel.xpath];
      const oldX = pt.rows.map(r => r.val);
      if (newX.join(' | ') === oldX.join(' | ')) continue;
      const newPer = samples.map(s => newX.flatMap(x => xp(vdoc(s), x).vals).filter(Boolean));
      const okv = v => v.length && VALID[pt.name] && VALID[pt.name](v);
      // 본문은 새 값의 60%도 안 나오면 '일부만 나옴'으로 본다
      // 옛 공통 author XPath(/html/head/meta[contains(@name, 'author') or …])는 값이 나와도 새로 찾은 화면·meta 칸이 3건 모두 정상이면 바꾼다
      //   (수정기록: klan → //meta[@property="og:article:author"]/@content, newsworker → //li[@class="info-name"]로 사람이 바꿈)
      const genAuth = pt.name === 'author' && /^\/html\/head\/meta\[contains\(@name,\s*'author'\)/.test(oldX[0] || '');
      const oldBad = pt.per.map((v, i) => genAuth || !okv(v) || (pt.name === 'content' && okv(newPer[i]) && tlen(v) < tlen(newPer[i]) * 0.6));
      const newOk = newPer.filter(okv).length;
      if (!oldBad.some(Boolean) || newOk < samples.length) continue;
      const short = oldBad.filter(Boolean).length;
      const why = pt.name === 'content'
        ? `기사 ${samples.length}건 중 ${short}건에서 본문이 안 나오거나 일부만 나옴 (` + pt.per.map((v, i) => oldBad[i] ? `${tlen(v)}자→${tlen(newPer[i])}자` : '').filter(Boolean).join(', ') + ')'
        : genAuth ? `옛 공통 author XPath(meta 아무거나) → 기사 칸 기준 새 값 ${newOk}건 모두 정상` : `기사 ${samples.length}건 중 ${short}건에서 값이 안 나옴 → 새 값은 ${newOk}건 모두 정상`;
      (ch.fields = ch.fields || []).push({ code: pt.code, name: pt.label, vals: newX });
      const r = rep.find(x => x.item === pt.label && x.status === 'ok');
      if (r) { r.status = 'fixed'; r.detail = `${why} → ${newX[0]}` + (nf.sel.gen ? ' (추정 · 기사끼리 맞대어 만든 값)' : ''); }
      memoLines.push(`- ${pt.label}: ${shortX(oldX.join(' | '))} → ${shortX(newX.join(' | '))} (${why})`);
      fixedNames.push(pt.label + (pt.name === 'content' ? '(본문 누락 보완)' : ''));
      recovered.add(pt.name);
      if (pt.name === 'content') addNocontent(nf);
      if (pt.name === 'content' && R.ajax && !C.ajaxArticle) { ch.ajaxArticle = true; memoLines.push('- AJAX(Article) 체크 (본문이 자바스크립트로 그려짐)'); }
    }
    // 비어 있던 추출정보(author·category·email)를 새 분석이 찾았으면 추가한다 (기사에서 실제로 나오는지 확인한 값만)
    //   본문을 숨은 입력칸에서 옮겨 그리는 사이트(랭크업 #__tmp_content__ → #article_text)는 옮겨 그린 화면 기준으로 확인 (예: 거제뉴스피플 //div[@id="article_text"]/font)
    for (const om of optMissing) {
      const nf = R.fields.find(f => f.field === om.name && f.sel); if (!nf) continue;
      const newCode = nf.sel.type === 'cfemails' ? 14 : om.code;
      const ok = newCode === 14
        ? samples.filter(s => xp(s.doc, nf.sel.xpath + '/@data-cfemail').vals.length || /__cf_email__/.test(s.raw || '')).length
        : samples.filter(s => { const v = xp(vdoc(s), nf.sel.xpath).vals.filter(Boolean); return v.length && VALID[om.name] && VALID[om.name](v); }).length;
      if (ok < need) continue;
      const v0 = newCode === 14 ? '' : ((samples.map(s => xp(vdoc(s), nf.sel.xpath).vals.find(Boolean)).find(Boolean)) || '');
      (ch.fields = ch.fields || []).push({ code: newCode, name: FIELD_LABEL[newCode], vals: [nf.sel.xpath] });
      add(FIELD_LABEL[newCode], 'fixed', '', `비어 있던 항목 → 새로 찾음 (기사 ${samples.length}건 중 ${ok}건${v0 ? ', 예: ' + String(v0).slice(0, 40) : ''}) → ${nf.sel.xpath}` + (nf.sel.gen ? ' (추정 · 기사끼리 맞대어 만든 값)' : ''), 'f' + newCode);
      memoLines.push(`- ${FIELD_LABEL[newCode]}: (비어 있음) → ${shortX(nf.sel.xpath)} (추출정보 추가, 기사 ${samples.length}건 중 ${ok}건에서 확인)`);
      fixedNames.push(FIELD_LABEL[newCode] + '(추가)');
      if (om.name === 'author' && !C.allowNoTitleAuthor) ch.allowNoTitleAuthor = true;
    }
    // 새 값으로도 모든 기사에서 나오지 않으면 바꾸지 않고 '확인' 표시 (사이트에 그 값이 없는 기사일 수 있음)
    for (const pt of partial) {
      if (recovered.has(pt.name) || pt.pass >= samples.length) continue;
      const r = rep.find(x => x.item === pt.label && x.status === 'ok');
      if (r) { r.status = 'warn'; r.detail += ` → ${samples.length - pt.pass}건은 값이 안 나옴 (새 분석으로도 모든 기사에서 나오는 값을 못 찾음, 그 기사에 값이 없는지 확인)`; }
    }
    // 본문은 정상이어도, 지금 값에 기자명·후원 문구·저작권 문구 같은 본문 외 문구가 섞여 있으면 정리된 값으로 바꾼다
    if (cleanCand && !recovered.has('content')) {
      const nf = R.fields.find(f => f.field === 'content' && f.sel);
      const cl = nf && contentCleanup(hsOn ? samples.map(s => ({ ...s, doc: fdoc(s) })) : samples, contentRows.map(r => r.val), contentRowsOf(nf), nf.notes);
      if (cl) {
        (ch.fields = ch.fields || []).push({ code: 5, name: 'content', vals: cl.vals });
        const r = rep.find(x => x.item === 'content' && x.status === 'ok');
        if (r) { r.status = 'fixed'; r.detail += ` → ${cl.reason} → ${cl.vals[0]}`; }
        memoLines.push(`- content: ${shortX(contentRows.map(x => x.val).join(' | '))} → ${shortX(cl.vals.join(' | '))} (${cl.reason})`);
        fixedNames.push('content(본문 정리)');
        addNocontent(nf);
      }
    }
    // 제목도 정상이지만 뒤에 매체명 꼬리(":이그린뉴스", " | ○○뉴스")가 붙어 있으면 기사 화면 제목으로
    if (titleCand && !recovered.has('title')) {
      const nf = R.fields.find(f => f.field === 'title' && f.sel);
      const tl = nf && titleCleanup(samples, titleRows.map(r => r.val), nf.sel.xpath);
      if (tl) {
        (ch.fields = ch.fields || []).push({ code: 1, name: 'title', vals: [nf.sel.xpath] });
        const r = rep.find(x => x.item === 'title' && x.status === 'ok');
        if (r) { r.status = 'fixed'; r.detail += ` → ${tl.reason} → ${nf.sel.xpath}`; }
        memoLines.push(`- title: ${shortX(titleRows.map(x => x.val).join(' | '))} → ${shortX(nf.sel.xpath)} (${tl.reason})`);
        fixedNames.push('title(꼬리 정리)');
      }
    }
    if (uniqBad) {
      ch.uniq = R.uniqueKey || '';
      const r = rep.find(x => x.key === 'uniq'); if (r) { r.status = 'fixed'; r.detail += ` → ${ch.uniq || '(비움)'}`; }
      memoLines.push(`- 기사 고유키: ${C.uniq} → ${ch.uniq || '(비움)'} (${C.uniq}만 남기면 기사 대신 다른 화면이 열림)`);
      fixedNames.push('기사 고유키');
      if (R.excludeKeys && (C.ignore || '') !== R.excludeKeys.join(',')) { ch.ignore = R.excludeKeys; memoLines.push(`- 비교 제외키: ${C.ignore || '(없음)'} → ${R.excludeKeys.join(',') || '(없음)'}`); }
    }
  }
  // POST 시작이 켜져 있는데 일반 접속(GET)으로 기사 링크가 나오면 해제 (지침: 새 시작 URL이 GET으로 열리면 해제 — 증평신문·IBS중앙방송)
  if (C.startWithPost && ((links.length && !startBad) || ch.start)) { ch.startWithPost = false; memoLines.push('- POST 방식 시작 해제'); fixedNames.push('POST 시작 해제'); }
  // RSS·사이트맵 시작 페이지에 AJAX(StartUrl·Gate)가 켜져 있으면 timeout → 해제 (지침·특이사항)
  if ((C.ajaxStartUrl || C.ajaxGate) && ((startXml && !ch.start) || (ch.start && /xml|rss|feed|sitemap/i.test(ch.start.startUrl || ch.start.urlPattern || '') && !ch.start.ajaxStartUrl))) { ch.ajaxStartUrl = false; ch.ajaxGate = false; memoLines.push('- AJAX(StartUrl·Gate) 해제 (RSS·사이트맵은 timeout)'); fixedNames.push('AJAX 해제'); }
  // netfu(넷퓨) 솔루션이면 User Agent "news w i r e" (프로젝트 지침) — 바꾸지 않고 알린다
  if ((/netfu|넷퓨/i.test(startText) || samples.some(x => /netfu|넷퓨/i.test(String(x.raw || '').slice(0, 400000)))) && (C.userAgent || '').trim() !== 'news w i r e') add('User Agent', 'bad', C.userAgent || DEFAULT_UA, 'netfu(넷퓨) 솔루션 매체입니다 → 지침대로 User Agent를 "news w i r e"로 바꾸고 변경 사유·날짜를 관리자 메모에 남기세요 (도우미는 User Agent를 바꾸지 않습니다).');
  // 허용 도메인은 www 있는 주소·없는 주소를 둘 다 (수정기록: 점검 뒤 사람이 직접 추가한 경우가 8건 — almondpaper·kksm·traveli 등)
  if ((C.domains || []).length) {
    let h0 = ''; try { h0 = noWww(new URL(url).host); } catch (e) { }
    const miss = h0 && !/^\d+\.\d+\.\d+\.\d+$/.test(h0) ? [h0, 'www.' + h0].filter(d => !C.domains.map(x => x.trim().toLowerCase()).includes(d.toLowerCase())) : [];
    if (miss.length) { ch.domains = miss; memoLines.push(`- 허용 도메인 추가: ${miss.join(', ')}`); fixedNames.push('허용 도메인 추가'); }
  }
  // 비어 있던 크롤러를 새로 채우면 신규 크롤러 → 크롤링 주기 1시간 고정 (일괄 등록 포함, 화면 기본값 3시간이 남지 않게)
  if (rangeFix && !ch.start) {
    ch.parsedVal = { from: rangeFix.from, to: rangeFix.to };
    const r = rep.find(x => x.key === 'start'); if (r) { r.status = 'fixed'; r.detail += ' · ' + rangeFix.why; }
    memoLines.push('- 파싱 링크 범위: ' + rangeFix.why); fixedNames.push('파싱링크 범위 증가');
  }
  // content 줄 순서: 서버는 입력 순서대로 이어 붙이므로 첫 줄 살리기(substring-after) 줄이 본문 줄 뒤에 있으면 기사 첫 문장이 본문 맨 끝으로 간다 → 맨 위로
  if (!(ch.fields || []).some(f => String(f.code) === '5')) {
    const cr = (C.fields || []).filter(f => String(f.type) === '5' && f.via === 'xpath').map(f => f.val || ''), isHead = v => /^\s*substring-after\(/.test(v);
    const late = cr.findIndex((v, i) => isHead(v) && cr.slice(0, i).some(x => !isHead(x)));
    if (late > 0) {
      const vals = cr.filter(isHead).concat(cr.filter(v => !isHead(v)));
      ch.fields = ch.fields || []; ch.fields.push({ code: 5, name: FIELD_LABEL[5] || 'content', vals });
      add('content 줄 순서', 'fixed', cr[late].slice(0, 120), '첫 줄에서 기자 표기 뒤 본문만 살리는 줄(substring-after)이 본문 줄보다 아래에 있어 서버에서 기사 첫 문장이 본문 맨 끝에 붙습니다 → 그 줄을 맨 위로 옮깁니다', 'corder');
      memoLines.push('- content 줄 순서: 첫 줄 살리기 줄을 맨 위로'); fixedNames.push('content 순서 수정');
    }
  }
  if (memoLines.length && !(C.startUrls || []).length && !String(C.urlPattern || '').trim() && !(C.fields || []).length && String(C.cycle || '') !== '1') ch.cycle = '1';
  if (memoLines.length) {
    // 비어 있던 크롤러를 채운 것이면 신규 등록 양식, 아니면 고친 핵심 항목만 (XPath 값은 적지 않음)
    const wasEmpty = !(C.startUrls || []).length && !String(C.urlPattern || '').trim() && !(C.fields || []).length;
    if (ch.ignore) fixedNames.push('비교 제외키');
    if (ch.ajaxArticle) fixedNames.push('AJAX(Article) 체크');
    if (wasEmpty && R && R.best) { out.memo = R.memo || `${today} 신규 크롤러 등록`; }
    else {
      const names = fixedNames.map(shortFix).filter((v, i, a) => a.indexOf(v) === i), notes = memoNotes(R, rep);
      out.memo = `${today} ${names.join(', ')}` + (notes.length ? `\n- 특이사항: ${notes.join(', ')}` : '');
    }
  }
  if (R) { out.media = R.homeHost || out.media; if (R.lastArticle && (!out.lastArticle || R.lastArticle > out.lastArticle)) { out.lastArticle = R.lastArticle; out.lastArticleText = lastArticleText(R.lastArticle); const r = rep.find(x => x.key === 'last'); if (r) { r.status = Date.now() - R.lastArticle > 90 * DAY ? 'warn' : 'ok'; r.detail = out.lastArticleText; } } }
  // 다시 분석했을 때 나온 경고(자체 기사 없음·AI 작성 등)도 📌 결과 창에 보이게
  if (R && R.warns) R.warns.forEach(w => { if (!rep.some(x => x.detail === w)) add('🚨 주의', 'alert', '', w, 'warn'); });
  // 🧭 수집 경로 문제: 지금 경로로는 필수값을 못 찾는데, 새로 분석하면 다른 수집 경로에서 title·inserted·content를 모두 찾는 경우 → '새로 분석해서 전체 채우기'를 권한다
  //   (점검은 수집 경로를 바꾸지 않으므로 사람이 알아채야 했음. 예: 해피군포 링크 모음 게시판, 경농신문 하위 경로)
  if (R && R.best && R.fields) {
    const has = n => R.fields.some(f => f.field === n && f.sel);
    const curStart = String(C.urlPattern || (C.startUrls || [])[0] || '').replace(/\/$/, ''), newStart = String(R.best.startUrl || '').replace(/\/$/, '');
    const curMiss = ['title', 'inserted', 'content'].filter(n => !(C.fields || []).some(f => String(f.type) === String({ title: 1, inserted: 3, content: 5 }[n])) || rep.some(r => r.item === n && r.status === 'bad'));
    if (newStart && curStart && newStart !== curStart && has('title') && has('inserted') && has('content') && curMiss.length) {
      const why = (R.warns || []).find(w => /링크 모음|빈 페이지|다른 언론사|접속 실패|바꿨습니다/.test(w));
      out.pathSuggest = { label: R.best.label, start: R.best.startUrl, parsed: R.best.xpath || '', why: why ? why.slice(0, 200) : '' };
      add('🧭 수집 경로', 'alert', curStart.slice(0, 120), `지금 수집 경로로는 ${curMiss.join('·')}을(를) 못 찾는데, 새로 분석하면 "${R.best.label}"(${R.best.startUrl})에서 모두 찾습니다${why ? ' — ' + why.slice(0, 120) : ''}. 점검은 수집 경로를 바꾸지 않으니 [🧭 새로 분석해서 전체 채우기]로 다시 채우세요.`);
    }
  }
  ((out.changes || {}).fields || []).forEach(f => { if (Array.isArray(f.vals)) f.vals = f.vals.map(pipeSafe); }); // 글자 안 "|" 안전장치
  // 지금 저장된 추출정보에 글자 안 "|"가 있으면 서버에서 "Unfinished literal" 오류 → 고친 값을 제안 (브라우저에서는 정상이라 다른 점검으로는 안 보임)
  { const by = {}; (C.fields || []).forEach(f => { (by[f.type] = by[f.type] || []).push(f.val || ''); });
    for (const [code, vals] of Object.entries(by)) {
      const fixed = vals.map(pipeSafe); if (fixed.every((v, i) => v === vals[i])) continue;
      const ch = out.changes = out.changes || {}; ch.fields = ch.fields || [];
      if (!ch.fields.some(f => String(f.code) === String(code))) ch.fields.push({ code: +code, name: FIELD_LABEL[code] || ('추출정보 ' + code), vals: fixed });
      add(FIELD_LABEL[code] || ('추출정보 ' + code), 'bad', vals.find((v, i) => v !== fixed[i]).slice(0, 120), 'XPath 글자("…") 안에 "|"·"/@"·"//"가 있어 크롤러 서버에서 "XPath error: Unfinished literal"이 납니다 (크롤러가 그 자리에서 XPath를 잘라 읽음). 그 앞뒤 중 긴 조각만 남긴 값으로 고쳤습니다.');
    } }
  if (R && R.repeatAuto && out.changes && (out.changes.fields || []).some(f => (f.vals || []).includes(R.repeatAuto.to))) out.repeatCut = R.repeatAuto.reps;
  out.R = R;
  return out;
}

// 점검: 지금 본문 값과 새 본문 값을 같은 기사에 돌려 비교.
//   새 값이 지금 값의 '부분집합'이고(새로 끼어드는 내용 없음), 빠지는 건 짧은 본문 외 문구일 때만 바꾸자고 제안한다.
function contentCleanup(samples, oldX, newX, notes) {
  const sq = s => String(s || '').replace(/\s+/g, '');
  if (sq(oldX.join('|')) === sq(newX.join('|'))) return null;
  const removed = [], seen = new Set(); let changed = 0, okN = 0;
  for (const s of samples) {
    const ov = oldX.flatMap(x => xp(s.doc, x).vals).filter(Boolean), nv = newX.flatMap(x => xp(s.doc, x).vals).filter(Boolean);
    if (!ov.length) continue;
    if (!nv.length || !VALID.content(nv)) return null; // 새 값이 이 기사에서 본문이 안 나오면 바꾸지 않음
    let A = sq(ov.join('\u0001'));
    const B = nv.map(sq).filter(Boolean).sort((a, b) => b.length - a.length);
    let added = 0;
    for (const b of B) { const i = A.indexOf(b); if (i < 0) { added += b.length; continue; } A = A.slice(0, i) + '\u0001' + A.slice(i + b.length); }
    const blen = B.reduce((n, b) => n + b.length, 0), alen = sq(ov.join('')).length;
    if (added > Math.max(20, blen * 0.05)) return null;        // 새 값에 지금 값에 없던 내용이 끼어듦 → 다른 영역
    const left = A.split('\u0001').filter(t => t.replace(/[^가-힣A-Za-z0-9]/g, '').length >= 4);
    const lostLen = left.reduce((n, t) => n + t.length, 0);
    if (lostLen > alen * 0.3) return null;                      // 많이 빠지면 본문이 잘리는 것일 수 있음 → 바꾸지 않음
    okN++;
    if (left.length) { changed++; left.forEach(t => { const o = ov.find(v => sq(v).includes(t) && sq(v).length < t.length + 40) || t; if (!seen.has(t)) { seen.add(t); removed.push(o); } }); }
  }
  // 확인한 기사에는 없지만 일부 기사 첫 줄의 "(지역=매체) ○○ 기자 =" 표기를 빼는 줄이 새로 생긴 경우 (예: 국제뉴스 714) — 확인한 기사 본문은 그대로여야 함
  const byl = newX.find(x => /^substring-after\(.*"(기자|특파원)\s?="\)$/.test(x) && !oldX.some(o => sq(o) === sq(x)));
  if (!changed && byl && okN >= Math.max(1, Math.ceil(samples.length * 2 / 3))) return { vals: newX, reason: `본문 정리: 일부 기사 첫 줄의 "(지역=매체) ○○ ${byl.match(/"((?:기자|특파원)\s?=)"\)$/)[1]}" 표기 빼기 (확인한 기사 본문은 그대로)`, removed: [] };
  if (!changed || okN < Math.max(1, Math.ceil(samples.length * 2 / 3))) return null;
  const why = ((notes || []).find(n => n.startsWith('지침에 따라 제외: ')) || '').replace('지침에 따라 제외: ', '').split(' / ').map(t => t.split(':')[0].trim()).filter(Boolean);
  const ex = removed[0].length > 30 ? removed[0].slice(0, 30) + '…' : removed[0];
  return { vals: newX, reason: `본문 정리: ${why.length ? [...new Set(why)].join('·') + ' ' : '본문 외 문구 '}제외 (예: "${ex}")`, removed };
}

// 점검: 지금 제목 = 새 제목 + 꼬리(매체명 등)인 경우만 바꾸자고 제안
function titleCleanup(samples, oldX, newX) {
  if (oldX.length === 1 && oldX[0] === newX) return null;
  let ok = 0, tail = '';
  for (const s of samples) {
    const o = (oldX.flatMap(x => xp(s.doc, x).vals).find(Boolean) || ''), n = (xp(s.doc, newX).vals.find(Boolean) || '');
    if (!o || !n) continue;
    if (o !== n && n.length >= 5 && o.startsWith(n) && o.length - n.length <= 40) { ok++; tail = tail || o.slice(n.length).trim(); }
  }
  if (ok < Math.max(1, Math.ceil(samples.length * 2 / 3))) return null;
  return { reason: `제목 정리: 뒤에 붙은 "${tail}" 제외` };
}

// 점검 결과를 도우미 화면 맨 위에 표로
function renderCheck(res) {
  const out = document.getElementById('out'); if (!out) return;
  const icon = { ok: '✅ 정상', bad: '❌ 깨짐', unknown: '❔ 확인 불가', fixed: '🔧 수정', warn: '⚠️ 확인', alert: '🚨 주의' };
  const pill = { ok: 'ok', bad: 'bad', unknown: 'warn', fixed: 'info', warn: 'warn', alert: 'bad' };
  const e = typeof esc === 'function' ? esc : (s => String(s));
  const h = `<div class="card" id="check-card"><h2>🔍 지금 크롤러 설정 점검 결과</h2><table><tr><th>항목</th><th>상태</th><th>지금 값 / 결과</th></tr>` +
    res.report.map(r => `<tr><td><b>${e(r.item)}</b></td><td><span class="pill ${pill[r.status] || 'warn'}">${icon[r.status] || r.status}</span></td><td><div class="muted" style="word-break:break-all">${e(r.now)}</div><div>${e(r.detail)}</div></td></tr>`).join('') +
    `</table>${res.memo ? `<div style="margin-top:10px"><b>관리자 메모에 추가될 내용</b><pre class="raw" style="white-space:pre-wrap">${e(res.memo)}</pre></div>` : (res.report.some(r => r.status === 'bad') ? '<p style="margin-top:8px;color:#ef4444"><b>자동으로 고칠 값은 없지만 ❌ 항목을 확인해 주세요.</b></p>' : '<p class="muted" style="margin-top:8px">바꿀 항목이 없습니다.</p>')}</div>`;
  out.insertAdjacentHTML('afterbegin', h);
}

function lastArticleText(ms) {
  if (!ms) return '';
  const days = Math.floor((Date.now() - ms) / DAY);
  return `${fmt(ms)} (${days <= 0 ? '오늘' : days + '일 전'})` + (days > 90 ? ' · 3개월 넘음 → 크롤링 주기 3시간 이상 검토' : '');
}
function bridgeBanner(sent, d) {
  const out = document.getElementById('out'); if (!out) return;
  const old = document.getElementById('bridge-banner'); if (old) old.remove();
  const box = document.createElement('div'); box.id = 'bridge-banner';
  box.className = 'alert ' + (sent ? 'ok' : 'warn');
  const none = d.kind === 'patch' && !Object.keys(d.changes || {}).length, bad = (d.report || []).some(r => r.status === 'bad');
  box.innerHTML = (sent ? (none ? '📨 <b>점검 결과를 크롤러 설정 페이지로 보냈어요.</b> ' + (bad ? '자동으로 고칠 값은 없지만 ❌ 항목을 확인해 주세요.' : '바꿀 항목이 없습니다.') : '📨 <b>크롤러 설정 페이지로 결과를 보냈어요.</b> 그 페이지에서 초록 테두리 칸을 확인하고 직접 [저장]을 눌러 주세요.') :
    '⚠️ <b>크롤러 설정 페이지로 자동 전달이 안 됐어요.</b> 아래 [📋 결과 복사]를 누른 뒤, 크롤러 설정 페이지에서 📌를 다시 눌러 [복사한 결과 적용]을 고르세요.') +
    ' <button class="btn" type="button" id="bridge-copy" style="margin-left:8px">📋 결과 복사</button>';
  out.insertBefore(box, out.firstChild);
  box.querySelector('#bridge-copy').onclick = async () => {
    const txt = JSON.stringify(d);
    try { await navigator.clipboard.writeText(txt); } catch (e) { const ta = document.createElement('textarea'); ta.value = txt; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    box.querySelector('#bridge-copy').textContent = '복사됨 ✓';
  };
}

(function autoBridge() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.getElementById('out')) return;
  async function handle() {
    const m = location.hash.match(/^#woong=(.+)$/); if (!m) return;
    let job; try { job = JSON.parse(decodeURIComponent(m[1])); } catch (e) { return; }
    history.replaceState(null, '', location.pathname + location.search);
    if (job && job.learned) { learnedMerge(job.learned); delete job.learned; }
    if (job && job.scl) { scLabelsMerge(job.scl); delete job.scl; }
    if (job && job.golden) { goldenMerge(job.golden); delete job.golden; }
    if (!job || !/^https?:\/\/[^\s]+$/.test(job.url || '') || !['new', 'check', 'preview'].includes(job.mode)) return;
    const send = msg => { try { if (window.opener && !window.opener.closed) { window.opener.postMessage(Object.assign({ src: 'woong-helper', job: job.id }, msg), BRIDGE_PAGE); return true; } } catch (e) { } return false; };
    for (let i = 0; i < 50 && (typeof window.run !== 'function' || typeof window.render !== 'function'); i++) await new Promise(r => setTimeout(r, 100));
    const tab = document.querySelector('.tab[data-tab="site"]'); if (tab) tab.click();
    const urlBox = document.getElementById('url'); if (urlBox) urlBox.value = job.url;
    const prog = document.getElementById('prog'), list = document.getElementById('progList');
    const progress = msg => { send({ type: 'progress', message: msg }); if (list) list.insertAdjacentHTML('beforeend', `<div>• ${String(msg).replace(/</g, '&lt;')}</div>`); };
    try {
      let d;
      if (job.mode === 'preview') {
        if (prog) prog.classList.remove('hidden'); if (list) list.innerHTML = '';
        d = await previewCrawler(job, progress);
        document.getElementById('out').innerHTML = `<div class="alert ${d.status === 'ok' ? 'ok' : 'warn'}"><b>매핑 미리보기</b> ${String(d.media).replace(/</g, '&lt;')} · 링크 ${d.links}건 · 기사 ${d.arts.length}건 (결과는 관리자 화면의 미리보기 탭에 표시)</div>`;
      } else if (job.mode === 'check') {
        if (prog) prog.classList.remove('hidden'); if (list) list.innerHTML = ''; document.getElementById('out').innerHTML = '';
        const res = await checkCrawler(job, progress);
        if (res.R) { window.__lastR = res.R; window.render(res.R); }
        delete res.R; d = res;
        renderCheck(d);
      } else {
        await window.run();
        const R = window.__lastR;
        if (!R || !R.best || R.input !== job.url) { const bad = document.querySelector('#out .alert.bad'); throw new Error(bad ? bad.textContent.trim() : '분석에 실패했습니다'); }
        d = crawlerSettings(R);
      }
      d.job = job.id; d.ts = Date.now();
      const sent = send(Object.assign({ type: 'result' }, d));
      if (job.mode !== 'preview') bridgeBanner(sent, d);
    } catch (e) {
      send({ type: 'error', message: String(e.message || e).slice(0, 500) });
      const out = document.getElementById('out'); if (out && !out.querySelector('.alert.bad')) out.insertAdjacentHTML('afterbegin', `<div class="alert bad"><b>실패</b><br>${String(e.message || e).replace(/</g, '&lt;')}</div>`);
    }
  }
  window.addEventListener('hashchange', handle);
  if (document.readyState === 'complete') handle(); else window.addEventListener('load', handle);
})();
