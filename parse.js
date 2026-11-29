/*
 * 音声・メール本文から「決済日・金額・購入品目・カード」を読み取る処理。
 * ブラウザでは window.CardParse、Node では require('./parse.js') で使える。
 */
(function (root) {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const startOfDay = (d) => { const x = new Date(d || Date.now()); x.setHours(0, 0, 0, 0); return x; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const toInt = (s) => parseInt(String(s).replace(/,/g, ''), 10) || 0;

  // 全角英数記号 → 半角、全角スペース → 半角、全角￥ → ¥
  const normalizeWidth = (s) => String(s || '')
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/　/g, ' ')
    .replace(/[￥\\]/g, '¥');

  // 「1万2千800」「三千二百八十」などを数値に
  const KD = { '〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  const KU = { '十': 10, '百': 100, '千': 1000 };
  function mixedNum(s) {
    let total = 0, section = 0, num = 0;
    for (const ch of s) {
      if (ch === ',') continue;
      if (ch >= '0' && ch <= '9') num = num * 10 + Number(ch);
      else if (ch in KD) num = num * 10 + KD[ch];
      else if (ch in KU) { section += (num || 1) * KU[ch]; num = 0; }
      else if (ch === '万') { total += (section + num || 1) * 10000; section = 0; num = 0; }
    }
    return total + section + num;
  }
  // 音声認識の結果用：漢数字・「万」を含む数をアラビア数字に
  const normalizeNums = (s) => normalizeWidth(s)
    .replace(/一昨日/g, 'おととい')
    .replace(/[0-9〇零一二三四五六七八九十百千万][0-9〇零一二三四五六七八九十百千万,]*/g,
      (run) => (/^[\d,]+$/.test(run) ? run : String(mixedNum(run))));

  // ---------- 日付 ----------
  function mkDate(y, mo, d) {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, mo - 1, d);
    return dt.getMonth() === mo - 1 ? dt : null;
  }
  // 年がない日付は「今日より未来なら去年」とみなす
  function guessYear(mo, d, today) {
    let dt = mkDate(today.getFullYear(), mo, d);
    if (dt && dt > today) dt = mkDate(today.getFullYear() - 1, mo, d);
    return dt;
  }
  // 「28日」だけなら今月、今日より未来なら先月
  function guessMonth(d, today) {
    let dt = mkDate(today.getFullYear(), today.getMonth() + 1, d);
    if (!dt || dt > today) {
      const p = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      dt = mkDate(p.getFullYear(), p.getMonth() + 1, d);
    }
    return dt;
  }
  // m[1] が「直前の1文字」用のグループのときは、その分を除いた位置を返す
  const hit = (m, d, lead) => {
    const off = lead ? m[1].length : 0;
    return { index: m.index + off, len: m[0].length - off, value: ymd(d) };
  };

  function findDate(t, opts) {
    const o = opts || {};
    const today = startOfDay(o.today);
    let m, d;
    if (o.relative) {
      if ((m = /今日|きょう|本日/.exec(t))) return hit(m, today);
      if ((m = /おととい/.exec(t))) return hit(m, addDays(today, -2));
      if ((m = /昨日|きのう/.exec(t))) return hit(m, addDays(today, -1));
      if ((m = /(\d{1,2})日前/.exec(t))) return hit(m, addDays(today, -Number(m[1])));
    }
    if ((m = /(\d{4})\s*[\/年.\-]\s*(\d{1,2})\s*[\/月.\-]\s*(\d{1,2})\s*日?/.exec(t)) && (d = mkDate(+m[1], +m[2], +m[3]))) return hit(m, d);
    if ((m = /(\d{1,2})\s*月\s*(\d{1,2})\s*日?/.exec(t)) && (d = guessYear(+m[1], +m[2], today))) return hit(m, d);
    if ((m = /(^|[^\d,.\/])(\d{1,2})\/(\d{1,2})(?![\d\/])/.exec(t)) && (d = guessYear(+m[2], +m[3], today))) return hit(m, d, true);
    if ((m = /(^|[^\d,月])(\d{1,2})\s*日(?!前)/.exec(t)) && (d = guessMonth(+m[2], today))) return hit(m, d, true);
    return null;
  }

  // ---------- 金額 ----------
  // 金額らしい表記のうち「最後」のものを採用（「100円ショップで550円」→ 550）
  function findAmount(t, loose) {
    const re = /¥\s*([\d,]*\d)|([\d,]*\d)\s*(?:円|えん)/g;
    let m, last = null;
    while ((m = re.exec(t))) last = m;
    if (last) return { index: last.index, len: last[0].length, value: toInt(last[1] || last[2]) };
    if (loose) {
      const re2 = /\d[\d,]*/g;
      while ((m = re2.exec(t))) last = m;
      if (last) return { index: last.index, len: last[0].length, value: toInt(last[0]) };
    }
    return null;
  }

  // ---------- カード ----------
  // 判定に使う言葉：カード名、「カード」を除いた名前、初期名のままなら別名も
  function cardTerms(c) {
    const terms = [c.name];
    const short = String(c.name || '').replace(/\s*カード$/, '');
    if (short.length >= 2 && short !== c.name) terms.push(short);
    if (c.aliases && (!c.defaultName || c.name === c.defaultName)) terms.push(...c.aliases);
    return terms.filter(Boolean);
  }
  function detectCard(s, cards) {
    let best = null;
    const low = String(s).toLowerCase();
    for (const c of cards || []) {
      for (const term of cardTerms(c)) {
        const i = low.indexOf(term.toLowerCase());
        if (i >= 0 && (!best || i < best.index || (i === best.index && term.length > best.len))) {
          best = { card: c, index: i, len: term.length };
        }
      }
    }
    return best;
  }

  // ---------- 音声 ----------
  // 「で」「の」などの助詞を一緒に取り除く
  function withParticle(t, m) {
    if (m && /^(で|の|は|に|を)/.test(t.slice(m.index + m.len))) m.len++;
    return m;
  }
  const cut = (t, m) => t.slice(0, m.index) + ' ' + t.slice(m.index + m.len);

  function cleanItem(t) {
    return t
      .replace(/(?:を|で)?(?:支払った|払った|使った|買った|購入した|決済した)(?:よ|です)?/g, ' ')
      .replace(/[、。!?！？]/g, ' ')
      .replace(/\s+(?:で|の|を|に|は)(?=\s|$)/g, ' ')
      .replace(/^\s*(?:で|の|を|に|は)\s+/, '')
      .replace(/(?:で|を)\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // field: 'all' | 'date' | 'amount' | 'item'
  function parseVoice(field, raw, opts) {
    const o = opts || {};
    if (field === 'item') {
      const it = cleanItem(normalizeWidth(raw));
      return it ? { item: it } : {};
    }
    let t = normalizeNums(raw);
    const out = {};
    if (field === 'date' || field === 'all') {
      const d = withParticle(t, findDate(t, { relative: true, today: o.today }));
      if (d) { out.date = d.value; t = cut(t, d); }
      if (field === 'date') return out;
    }
    const a = withParticle(t, findAmount(t, true));
    if (a) { out.amount = a.value; t = cut(t, a); }
    if (field === 'amount') return out;
    const c = withParticle(t, detectCard(t, o.cards));
    if (c) { out.cardId = c.card.id; t = cut(t, c); }
    const it = cleanItem(t);
    if (it) out.item = it;
    return out;
  }

  // ---------- メール ----------
  // 項目名のあとの区切り（：】） など）と「(日本時間)」のような注記を読み飛ばす
  const SEP = '(?:\\s*[(（][^)）\\n]{0,12}[)）])?[\\s:：】\\]）)」』>＝=]*';
  const RE_DATE_LINE = new RegExp('利用(?:日時|年月日|日)' + SEP + '([^\\n]*)');
  const RE_AMOUNT = new RegExp('(?:利用金額|請求金額|支払金額|金額)' + SEP + '¥?\\s*([\\d,]*\\d)');
  const RE_SHOP = new RegExp('(?:利用(?:先|店舗名?|店名?|内容)|加盟店名?|店舗名|店名)' + SEP + '([^\\n]+)');
  const RE_CARD_LINE = new RegExp('利用カード' + SEP + '([^\\n]+)');

  function parseMail(raw, opts) {
    const o = opts || {};
    const t = normalizeWidth(raw).replace(/\r/g, '');
    const cardLine = RE_CARD_LINE.exec(t);
    const found = (cardLine && detectCard(cardLine[1], o.cards)) || detectCard(t, o.cards);

    // 1通に複数の決済がある場合は「利用日」ごとに分割
    const starts = [];
    const re = /(?:ご)?利用(?:日時|年月日|日)/g;
    let m;
    while ((m = re.exec(t))) starts.push(m.index);
    const blocks = starts.length > 1
      ? starts.map((s, i) => t.slice(s, i + 1 < starts.length ? starts[i + 1] : t.length))
      : [t];

    const res = [];
    for (const b of blocks) {
      const dl = RE_DATE_LINE.exec(b);
      const dd = (dl && findDate(dl[1], { today: o.today })) || findDate(b, { today: o.today });
      const am = RE_AMOUNT.exec(b) || /¥\s*([\d,]*\d)/.exec(b) || /([\d,]*\d)\s*円/.exec(b);
      const sm = RE_SHOP.exec(b);
      if (!am && !(dd && sm)) continue;
      res.push({
        cardId: found ? found.card.id : null,
        date: dd ? dd.value : null,
        amount: am ? toInt(am[1]) : 0,
        item: sm ? sm[1].replace(/^[\s■◆◇●・:]+|[\s■◆◇●]+$/g, '').trim() : '',
      });
    }
    return res;
  }

  const api = { ymd, startOfDay, addDays, toInt, normalizeWidth, normalizeNums, mixedNum, findDate, findAmount, cardTerms, detectCard, cleanItem, parseVoice, parseMail };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CardParse = api;
})(typeof window !== 'undefined' ? window : this);
