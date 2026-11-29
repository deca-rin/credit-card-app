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
    // 令和（R8.11.28 / 令和8年11月28日）
    if ((m = /(?:令和|R)\s*(\d{1,2})\s*[年.\/]\s*(\d{1,2})\s*[月.\/]\s*(\d{1,2})\s*日?/.exec(t)) && (d = mkDate(2018 + Number(m[1]), +m[2], +m[3]))) return hit(m, d);
    // 年が2桁（26/11/28）
    if ((m = /(^|[^\d])(\d{2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})(?!\d)/.exec(t)) && (d = mkDate(2000 + Number(m[2]), +m[3], +m[4]))) return hit(m, d, true);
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

  // ---------- 写真（レシート・カード利用明細書）の文字認識結果 ----------
  // 半角カナ→全角、全角英数→半角などをまとめて整える
  const ocrNormalize = (s) => normalizeWidth(String(s || '').normalize('NFKC'))
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ');
  const ocrLines = (t) => t.split('\n').map((s) => s.trim()).filter(Boolean);
  const LETTERS = /[ぁ-んァ-ヶー一-龥A-Za-z]/g;
  const letterCount = (s) => (s.match(LETTERS) || []).length;

  // 行の中の「金額らしい数字」を前から順に返す（日付・時刻・電話番号・個数は除く）
  function moneyTokens(s) {
    const re = /(¥\s*\*?\s*)?(\d{1,3}(?:,\d{3})+|\d+)(\s*(?:円|点|個|回|%|件|枚|本|g|kg|ml|L))?/g;
    const out = [];
    let m;
    while ((m = re.exec(s))) {
      const yenMark = !!m[1];
      const unit = (m[3] || '').trim();
      if (unit && unit !== '円') continue;
      const end = m.index + m[0].length;
      const prev = s[m.index - 1] || '';
      const prev2 = s[m.index - 2] || '';
      const next2 = s.slice(end, end + 2);
      if (!yenMark) {
        if (/[\/:]/.test(prev) || /\d/.test(prev)) continue;
        if (/[-.]/.test(prev) && /\d/.test(prev2)) continue;
        if (/^[\/:]/.test(next2) || /^[-.]\d/.test(next2)) continue;
      }
      out.push({
        index: m.index,
        len: m[0].length,
        value: toInt(m[2]),
        marked: yenMark || unit === '円' || m[2].includes(','),
        digits: m[2].replace(/,/g, '').length,
      });
    }
    return out;
  }
  const onlyMoney = (line) => /^[¥*\s]*(\d{1,3}(?:,\d{3})+|\d+)\s*円?\s*-?$/.test(line);

  // 合計金額：優先度の高い見出しから順に探す
  const TOTAL_KEYS = [
    /合\s*計|総\s*計/,
    /(?:利用|請求|支払い?|買上げ?|会計)\s*(?:金額|額|計|合計)|お会計|クレジット|カード\s*(?:支払|決済|売上)/,
  ];
  // 「合計(税込)」は対象のまま、消費税の内訳行などは除外
  const TOTAL_EXCLUDE = /小\s*計|預|釣|対象|消費税|内税|外税|税額|税率|課税|ポイント|残高|点数|割引|値引|差引/;
  function findReceiptTotal(lines) {
    for (const key of TOTAL_KEYS) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!key.test(line) || TOTAL_EXCLUDE.test(line)) continue;
        const toks = moneyTokens(line).filter((x) => x.value > 0);
        if (toks.length) return toks[toks.length - 1].value;
        // 金額が次の行に分かれている場合
        for (let j = i + 1; j <= i + 2 && j < lines.length; j++) {
          if (onlyMoney(lines[j])) return moneyTokens(lines[j])[0].value;
        }
      }
    }
    // 見つからなければ、¥・円・桁区切りのある金額のうち一番大きいもの
    let best = 0;
    lines.forEach((line) => {
      if (/預|釣|ポイント|残高|TEL|電話/.test(line)) return;
      moneyTokens(line).forEach((x) => { if (x.marked && x.value > best) best = x.value; });
    });
    return best || null;
  }

  // 店名：「加盟店名：」などの見出しがあればそれ、なければ上の方の行から
  const STORE_LABEL = /(?:加盟店名?|店舗名|店名|利用先|ご利用店)\s*[:：]?\s*(.+)/;
  const STORE_SKIP = /領収|レシート|receipt|明細|控|伝票|ありがと|いらっしゃ|TEL|Tel|tel|FAX|電話|〒|登録番号|^T\d|http|www|\.com|\.jp|毎度|お客様|様$|No\.|レジ|担当|責|営業時間|※/;
  function findStoreName(lines) {
    for (const line of lines.slice(0, 15)) {
      const m = STORE_LABEL.exec(line);
      if (m && letterCount(m[1]) >= 2) return m[1].trim().slice(0, 30);
    }
    const head = lines.slice(0, 8).filter((line) =>
      letterCount(line) >= 2 && !STORE_SKIP.test(line) && !findDate(line, {}) && !moneyTokens(line).some((x) => x.marked));
    if (!head.length) return '';
    let name = head[0];
    const next = head[1];
    if (next && !/店/.test(name) && /店$/.test(next) && next.length <= 15) name += ' ' + next;
    return name.replace(/[*=_\-]{2,}/g, '').trim().slice(0, 30);
  }

  // カード：下4桁（****1234）か、カード・クレジット関連の行に書かれたカード名
  function detectOcrCard(t, cards) {
    const list = cards || [];
    const re = /(?:[*xX●・#]{2,}[\s-]*){1,4}(\d{4})(?!\d)|下\s*4\s*桁\s*[:：]?\s*(\d{4})/g;
    let m;
    while ((m = re.exec(t))) {
      const d4 = m[1] || m[2];
      const c = list.find((x) => x.last4 && x.last4 === d4);
      if (c) return c.id;
    }
    const cardLines = ocrLines(t).filter((l) => /カード|クレジット|CARD|Card|VISA|Visa|JCB|Master|AMEX|American|Diners|会社/.test(l)).join('\n');
    const found = cardLines && detectCard(cardLines, list);
    return found ? found.card.id : null;
  }

  function parseReceipt(raw, opts) {
    const o = opts || {};
    const t = ocrNormalize(raw);
    const lines = ocrLines(t);
    const out = {};
    const today = ymd(startOfDay(o.today));
    const d = findDate(t, { today: o.today });
    if (d && d.value <= today) out.date = d.value;
    const amount = findReceiptTotal(lines);
    if (amount) out.amount = amount;
    const store = findStoreName(lines);
    if (store) out.item = store;
    const cardId = detectOcrCard(t, o.cards);
    if (cardId) out.cardId = cardId;
    return out;
  }

  // カード利用明細書：「日付 … 店名 … 金額」の行を1件ずつ読む
  const STATEMENT_NOISE = /\s*(?:ご?本人|家族|1回払い?|一括|リボ|分割|\d+回(?:払い?)?|ボーナス|ショッピング|国内|海外)\s*/g;
  const STATEMENT_HEADER = /利用日|利用店|利用者|支払区分|支払回数|利用金額|支払金額|明細|合計|請求|摘要|内容|様/;
  function parseStatement(raw, opts) {
    const o = opts || {};
    const t = ocrNormalize(raw);
    const lines = ocrLines(t);
    const dateOpts = { today: o.today };
    const rows = [];
    for (const line of lines) {
      const m = /^((?:(?:令和|R)?\s*\d{1,4}\s*[\/年.\-]\s*)?\d{1,2}\s*[\/月.\-]\s*\d{1,2}\s*日?)\s*(.*)$/.exec(line);
      if (!m) continue;
      const d = findDate(m[1], dateOpts);
      if (!d) continue;
      const rest = m[2];
      const toks = moneyTokens(rest);
      const marked = toks.filter((x) => x.marked);
      const pick = marked[0] || toks.filter((x) => x.digits >= 3).pop();
      if (!pick) continue;
      let item = rest.slice(0, pick.index).replace(STATEMENT_NOISE, ' ').replace(/\s+/g, ' ').trim();
      if (!item) item = rest.slice(pick.index + pick.len).replace(/[\d,¥円]+/g, ' ').replace(STATEMENT_NOISE, ' ').replace(/\s+/g, ' ').trim();
      rows.push({ date: d.value, amount: pick.value, item: item.slice(0, 40) });
    }
    if (rows.length >= 2) return rows;

    // 表が列ごとに読まれた場合（日付だけの行・金額だけの行が並ぶ）
    const dateOnly = [], moneyOnly = [], names = [];
    for (const line of lines) {
      const d = /^(?:\d{2,4}\s*[\/.\-]\s*)?\d{1,2}\s*[\/.\-月]\s*\d{1,2}\s*日?$/.test(line) && findDate(line, dateOpts);
      if (d) dateOnly.push(d.value);
      else if (onlyMoney(line)) moneyOnly.push(moneyTokens(line)[0].value);
      else if (letterCount(line) >= 2 && !STATEMENT_HEADER.test(line)) names.push(line.replace(STATEMENT_NOISE, ' ').trim());
    }
    if (dateOnly.length >= 2 && dateOnly.length === moneyOnly.length) {
      const useNames = names.length === dateOnly.length;
      return dateOnly.map((date, i) => ({ date, amount: moneyOnly[i], item: useNames ? names[i].slice(0, 40) : '' }));
    }
    return rows;
  }

  // 写真1枚の結果：明細の行が2件以上あれば「明細書」、そうでなければ「レシート」
  function parsePhotoText(raw, opts) {
    const o = opts || {};
    const rows = parseStatement(raw, o);
    if (rows.length >= 2) {
      const cardId = detectOcrCard(ocrNormalize(raw), o.cards);
      return { kind: 'statement', rows: rows.map((r) => ({ ...r, cardId })) };
    }
    return { kind: 'receipt', receipt: parseReceipt(raw, o) };
  }

  const api = { ymd, startOfDay, addDays, toInt, normalizeWidth, normalizeNums, mixedNum, findDate, findAmount, cardTerms, detectCard, cleanItem, parseVoice, parseMail, ocrNormalize, moneyTokens, parseReceipt, parseStatement, parsePhotoText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CardParse = api;
})(typeof window !== 'undefined' ? window : this);
