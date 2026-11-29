(() => {
  'use strict';
  const P = window.CardParse;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  // ---------- カード（1〜10枚。初期は5枚） ----------
  const MAX_CARDS = 10;
  const PALETTE = ['#5ccf9a', '#5cc3d6', '#b3d65a', '#f5a98f', '#b5a6ea', '#f2c45a', '#f39bbd', '#7ea6ea', '#e0a476', '#a3b0bd'];
  const DEFAULT_CARDS = [
    { id: 'c1', name: '楽天カード',     color: '#5ccf9a', aliases: ['楽天'] },
    { id: 'c2', name: '三井住友カード', color: '#5cc3d6', aliases: ['三井住友', 'SMBC', 'Vpass'] },
    { id: 'c3', name: 'イオンカード',   color: '#b3d65a', aliases: ['イオン', 'AEON'] },
    { id: 'c4', name: 'dカード',        color: '#f5a98f', aliases: ['ドコモ', 'docomo'] },
    { id: 'c5', name: 'JCBカード',      color: '#b5a6ea', aliases: ['JCB'] },
  ];
  const DEFAULT_BY_ID = Object.fromEntries(DEFAULT_CARDS.map((c) => [c.id, c]));
  // 保存データ1件分からカードを作る（初期カードなら別名も引き継ぐ）
  function makeCard(src) {
    const def = DEFAULT_BY_ID[src.id];
    return {
      id: src.id,
      name: typeof src.name === 'string' && src.name.trim() ? src.name.trim().slice(0, 20) : (def ? def.name : 'カード'),
      last4: typeof src.last4 === 'string' ? src.last4.replace(/\D/g, '').slice(0, 4) : '',
      color: /^#[0-9a-f]{6}$/i.test(src.color) ? src.color : (def ? def.color : PALETTE[0]),
      aliases: def ? def.aliases : [],
      defaultName: def ? def.name : undefined,
    };
  }
  const freshCards = () => DEFAULT_CARDS.map((c) => makeCard({ id: c.id }));
  let cards = freshCards();
  const cardById = (id) => cards.find((c) => c.id === id) || cards[0];
  const newCardId = () => 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const nextColor = (list) => PALETTE.find((p) => !list.some((c) => c.color === p)) || PALETTE[list.length % PALETTE.length];

  // ---------- helpers ----------
  const { ymd, addDays, toInt } = P;
  const today0 = () => P.startOfDay();
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const WD = '日月火水木金土';
  const fmtDay = (s) => {
    const d = parseYmd(s);
    const yr = d.getFullYear() !== today0().getFullYear() ? `${d.getFullYear()}/` : '';
    return `${yr}${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`;
  };
  const yen = (n) => '¥' + Number(n || 0).toLocaleString('ja-JP');
  const sum = (list) => list.reduce((a, t) => a + t.amount, 0);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const SOURCE = { voice: '🎤 音声', mail: '📩 メール', photo: '📷 写真', manual: '✏️ 手入力' };
  const SOURCE_PLAIN = { voice: '音声', mail: 'メール', photo: '写真', manual: '手入力' };

  // ---------- 保存（この端末の localStorage） ----------
  const STORE_KEY = 'kurekaki-v1';
  let txs = [];
  const prefs = { lastCard: 'c1' };

  function sanitizeTx(t) {
    if (!t || typeof t !== 'object') return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date) || !cards.some((c) => c.id === t.cardId)) return null;
    const amount = Math.round(Number(t.amount));
    if (!(amount > 0) || amount > 1e9) return null;
    return {
      id: typeof t.id === 'string' && t.id ? t.id : newId(),
      date: t.date,
      cardId: t.cardId,
      amount,
      item: String(t.item ?? '').trim().slice(0, 60) || '（品目なし）',
      source: SOURCE[t.source] ? t.source : 'manual',
      checked: !!t.checked,
      created: Number(t.created) || Date.now(),
    };
  }
  function applyData(d) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.txs)) throw new Error('not a backup');
    const seen = new Set();
    const list = (Array.isArray(d.cards) ? d.cards : [])
      .filter((c) => c && typeof c.id === 'string' && /^[\w-]{1,30}$/.test(c.id) && !seen.has(c.id) && seen.add(c.id))
      .slice(0, MAX_CARDS);
    cards = list.length ? list.map(makeCard) : freshCards();
    txs = d.txs.map(sanitizeTx).filter(Boolean);
    if (d.prefs && cards.some((c) => c.id === d.prefs.lastCard)) prefs.lastCard = d.prefs.lastCard;
  }
  // カードが消えたときに、選択中のカードなどを有効なものに直す
  function fixCardRefs() {
    const has = (id) => cards.some((c) => c.id === id);
    if (!has(prefs.lastCard)) prefs.lastCard = cards[0].id;
    if (!has(selectedCard)) selectedCard = prefs.lastCard;
    if (view.card !== 'all' && !has(view.card)) view.card = 'all';
    reviews.forEach((r) => r.fixCards());
  }
  const snapshot = () => ({
    app: 'kurekaki',
    version: 2,
    savedAt: new Date().toISOString(),
    cards: cards.map(({ id, name, last4, color }) => ({ id, name, last4, color })),
    txs,
    prefs,
  });
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (_) { return; }
    if (!raw) return;
    try {
      applyData(JSON.parse(raw));
    } catch (_) {
      // 壊れたデータは消さずに退避しておく
      try { localStorage.setItem(STORE_KEY + '-broken-' + Date.now(), raw); } catch (__) { /* noop */ }
      toast('⚠️ 保存データを読み込めませんでした');
    }
  }
  let persistAsked = false;
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(snapshot()));
    } catch (_) {
      toast('⚠️ 保存できませんでした。プライベートモードなどになっていないか確認してください');
      return;
    }
    // ブラウザに「消さないで」とお願いする（対応ブラウザのみ）
    if (!persistAsked && navigator.storage && navigator.storage.persist) {
      persistAsked = true;
      navigator.storage.persist().catch(() => {});
    }
  }

  // ---------- 表示状態 ----------
  const NOW = today0();
  const view = { mode: 'month', y: NOW.getFullYear(), m: NOW.getMonth() + 1, card: 'all', onlyUnchecked: false };
  let selectedCard = 'c1';
  let entrySource = 'manual';

  const ccHTML = (c, extra = '') =>
    `<div class="cc" style="--c:${c.color}">${extra}${c.last4 ? `<span class="l4">•• ${esc(c.last4)}</span>` : ''}</div>`;

  function periodTxs() {
    if (view.mode === 'all') return txs.slice();
    const prefix = `${view.y}-${String(view.m).padStart(2, '0')}-`;
    return txs.filter((t) => t.date.startsWith(prefix));
  }

  function renderSummary() {
    const list = periodTxs();
    const total = sum(list);
    const unchecked = list.filter((t) => !t.checked).length;

    $('#month-label').textContent = `${view.y}年${view.m}月`;
    $('#month-nav').hidden = view.mode === 'all';
    const now = today0();
    $('#next-month').disabled = view.y > now.getFullYear() || (view.y === now.getFullYear() && view.m >= now.getMonth() + 1);
    $$('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === view.mode));

    $('#total-label').textContent = view.mode === 'all' ? 'これまでのご利用合計' : `${view.m}月のご利用合計`;
    $('#total-amount').textContent = yen(total);
    $('#total-count').textContent = `${list.length}件`;
    const u = $('#total-unchecked');
    u.textContent = unchecked ? `未確認 ${unchecked}件` : '✓ すべて確認済み';
    u.className = 'pill ' + (unchecked ? 'warn' : 'ok');
    u.hidden = list.length === 0;

    const per = cards.map((c) => {
      const l = list.filter((t) => t.cardId === c.id);
      return { c, total: sum(l), count: l.length, unchecked: l.filter((t) => !t.checked).length };
    });
    $('#share-bar').innerHTML = total
      ? per.filter((p) => p.total).map((p) =>
          `<span style="width:${(p.total / total) * 100}%;background:${p.c.color}" title="${esc(p.c.name)} ${yen(p.total)}"></span>`).join('')
      : '';
    const max = Math.max(1, ...per.map((p) => p.total));
    $('#card-totals').innerHTML = per.map((p) => `
      <li class="ct-row ${view.card === p.c.id ? 'active' : ''} ${p.count ? '' : 'empty'}" data-card="${p.c.id}" style="--c:${p.c.color}">
        ${ccHTML(p.c)}
        <div class="ct-body">
          <div class="ct-top"><span class="ct-name">${esc(p.c.name)}</span><span class="ct-amount">${yen(p.total)}</span></div>
          <div class="ct-bar"><span style="width:${(p.total / max) * 100}%"></span></div>
          <div class="ct-meta">
            <span>${p.count}件</span>
            ${p.total ? `<span>${Math.round((p.total / total) * 100)}%</span>` : ''}
            ${p.unchecked ? `<span class="warn-text">未確認 ${p.unchecked}</span>` : p.count ? '<span class="ok-text">✓ 確認済み</span>' : ''}
          </div>
        </div>
      </li>`).join('');

    const allUnchecked = txs.filter((t) => !t.checked).length;
    const badge = $('#nav-badge');
    badge.hidden = allUnchecked === 0;
    badge.textContent = allUnchecked > 99 ? '99+' : allUnchecked;
  }

  function renderFilter() {
    const chips = [{ id: 'all', name: 'すべて' }, ...cards];
    const row = $('#filter-row');
    row.innerHTML = chips.map((c) => `
      <button type="button" class="f-chip ${c.color ? 'is-card' : ''} ${view.card === c.id ? 'active' : ''}" data-card="${c.id}" ${c.color ? `style="--c:${c.color}"` : ''}>
        ${c.color ? '<span class="dot"></span>' : ''}${esc(c.name)}
      </button>`).join('');
    // 選択中のチップが見えるように横スクロール
    const a = row.querySelector('.active');
    if (a) row.scrollLeft = a.offsetLeft - row.clientWidth / 2 + a.offsetWidth / 2;
  }

  const txHTML = (t) => {
    const c = cardById(t.cardId);
    return `
      <li class="tx" data-id="${esc(t.id)}">
        <button type="button" class="check-btn ${t.checked ? 'checked' : ''}" title="${t.checked ? '照合済み（タップで未確認に戻す）' : '明細と照合したらタップ'}">✓</button>
        <button type="button" class="tx-main" title="タップで編集">
          <span class="tx-info">
            <span class="tx-item" style="display:block">${esc(t.item)}</span>
            <span class="tx-sub"><span class="dot" style="--c:${c.color}"></span>${esc(c.name)}<span class="src">${SOURCE[t.source]}</span></span>
          </span>
          <span class="tx-amount">${yen(t.amount)}</span>
          <span class="tx-chev">›</span>
        </button>
      </li>`;
  };

  function renderHistory() {
    let list = periodTxs();
    if (view.card !== 'all') list = list.filter((t) => t.cardId === view.card);
    if (view.onlyUnchecked) list = list.filter((t) => !t.checked);
    list.sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);

    const groups = new Map();
    list.forEach((t) => {
      if (!groups.has(t.date)) groups.set(t.date, []);
      groups.get(t.date).push(t);
    });
    $('#history').innerHTML = [...groups].map(([date, items]) => `
      <div class="day-group">
        <div class="day-head"><span>${fmtDay(date)}</span><span>${yen(sum(items))}</span></div>
        <ul class="tx-list">${items.map(txHTML).join('')}</ul>
      </div>`).join('');

    const firstRun = txs.length === 0;
    $('#empty-first').hidden = !firstRun;
    $('#no-history').hidden = firstRun || list.length > 0;
    $('#history-hint').hidden = list.length === 0;
    $('#filter-row').hidden = firstRun;
    $('#unchecked-toggle').hidden = firstRun;
    $('#history-title').textContent = view.card === 'all' ? '🧾 決済の明細' : `🧾 ${cardById(view.card).name}の明細`;
    $('#history-sub').textContent = firstRun ? '' : `${list.length}件・${yen(sum(list))}`;
  }

  function renderPicker() {
    $('#card-picker').innerHTML = cards.map((c) => `
      <button type="button" class="pick ${c.id === selectedCard ? 'selected' : ''}" data-card="${c.id}" style="--c:${c.color}">
        ${ccHTML(c, '<span class="ok">✓</span>')}
        <span class="pname">${esc(c.name)}</span>
      </button>`).join('');
    const c = cardById(selectedCard);
    $('#selected-line').innerHTML = `<b>${esc(c.name)}</b>${c.last4 ? `（•• ${esc(c.last4)}）` : ''}で記録します`;
  }

  function renderAll() {
    renderSummary();
    renderFilter();
    renderHistory();
    renderPicker();
  }
  function commit() {
    save();
    renderAll();
  }

  // ---------- 画面切り替え ----------
  function showScreen(name) {
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + name));
    $$('.bottom-nav button').forEach((b) => b.classList.toggle('active', b.dataset.screen === name));
    window.scrollTo({ top: 0 });
    if (name === 'summary') renderFilter();
  }
  $$('.bottom-nav button').forEach((b) => b.addEventListener('click', () => showScreen(b.dataset.screen)));

  function goToList(date) {
    const [y, m] = date.split('-').map(Number);
    if (view.mode === 'month') { view.y = y; view.m = m; }
    view.card = 'all';
    view.onlyUnchecked = false;
    $('#only-unchecked').checked = false;
    renderAll();
    showScreen('summary');
  }

  // ---------- toast ----------
  let toastTimer;
  function toast(msg, actionLabel, action) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>` + (actionLabel ? `<button type="button">${esc(actionLabel)}</button>` : '');
    if (actionLabel) el.querySelector('button').onclick = () => { el.classList.remove('show'); action(); };
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), actionLabel ? 5000 : 2800);
  }

  // ---------- 累計画面 ----------
  $$('.seg-btn').forEach((b) => b.addEventListener('click', () => { view.mode = b.dataset.mode; renderAll(); }));
  $('#prev-month').addEventListener('click', () => {
    view.m--; if (view.m < 1) { view.m = 12; view.y--; }
    renderAll();
  });
  $('#next-month').addEventListener('click', () => {
    view.m++; if (view.m > 12) { view.m = 1; view.y++; }
    renderAll();
  });
  $('#card-totals').addEventListener('click', (e) => {
    const li = e.target.closest('.ct-row');
    if (!li) return;
    view.card = view.card === li.dataset.card ? 'all' : li.dataset.card;
    renderAll();
    if (view.card !== 'all') $('#history-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#filter-row').addEventListener('click', (e) => {
    const b = e.target.closest('.f-chip');
    if (!b) return;
    view.card = b.dataset.card;
    renderAll();
  });
  $('#only-unchecked').addEventListener('change', (e) => { view.onlyUnchecked = e.target.checked; renderAll(); });

  function removeTx(id) {
    const idx = txs.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const [removed] = txs.splice(idx, 1);
    commit();
    toast(`🗑️「${removed.item}」を削除しました`, '元に戻す', () => { txs.splice(idx, 0, removed); commit(); });
  }

  $('#history').addEventListener('click', (e) => {
    const li = e.target.closest('.tx');
    if (!li) return;
    const t = txs.find((x) => x.id === li.dataset.id);
    if (!t) return;
    if (e.target.closest('.check-btn')) {
      t.checked = !t.checked;
      commit();
      if (t.checked) toast('✅ 照合済みにしました');
    } else if (e.target.closest('.tx-main')) {
      openEdit(t);
    }
  });

  // ---------- 編集シート ----------
  let editing = null;
  function renderEditCards() {
    $('#edit-cards').innerHTML = cards.map((c) =>
      `<button type="button" class="f-chip is-card ${c.id === editing.cardId ? 'active' : ''}" data-pick="${c.id}" style="--c:${c.color}"><span class="dot"></span>${esc(c.name)}</button>`).join('');
  }
  function openEdit(t) {
    editing = { id: t.id, cardId: t.cardId };
    renderEditCards();
    $('#edit-date').value = t.date;
    $('#edit-date').max = ymd(today0());
    $('#edit-amount').value = t.amount;
    $('#edit-item').value = t.item === '（品目なし）' ? '' : t.item;
    $('#edit-checked').checked = t.checked;
    $$('#edit-sheet input').forEach((i) => i.classList.remove('invalid'));
    $('#edit-sheet').hidden = false;
  }
  const closeEdit = () => { $('#edit-sheet').hidden = true; editing = null; };
  $('#edit-cards').addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b || !editing) return;
    editing.cardId = b.dataset.pick;
    renderEditCards();
  });
  $('#edit-save').addEventListener('click', () => {
    if (!editing) return;
    const t = txs.find((x) => x.id === editing.id);
    if (!t) return closeEdit();
    const date = $('#edit-date').value;
    const amount = toInt($('#edit-amount').value);
    $('#edit-date').classList.toggle('invalid', !date);
    $('#edit-amount').classList.toggle('invalid', amount <= 0);
    if (!date || amount <= 0) return toast('📅 決済日と 💴 金額を入れてください');
    Object.assign(t, {
      cardId: editing.cardId,
      date,
      amount,
      item: $('#edit-item').value.trim().slice(0, 60) || '（品目なし）',
      checked: $('#edit-checked').checked,
    });
    closeEdit();
    commit();
    toast('💾 保存しました');
  });
  $('#edit-delete').addEventListener('click', () => {
    if (!editing) return;
    const id = editing.id;
    closeEdit();
    removeTx(id);
  });
  $('#edit-cancel').addEventListener('click', closeEdit);

  // ---------- 入力画面 ----------
  const ITEM_CHIPS = ['食料品', '日用品', '外食', 'ネット通販', 'ガソリン', '光熱費', '服'];
  $('#item-chips').innerHTML = ITEM_CHIPS.map((s) => `<button type="button" class="mini-chip" data-item="${s}">${s}</button>`).join('');

  function flash(sel, value) {
    const el = $(sel);
    el.value = value;
    el.classList.remove('flash', 'invalid');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  $('#card-picker').addEventListener('click', (e) => {
    const b = e.target.closest('.pick');
    if (!b) return;
    selectedCard = b.dataset.card;
    renderPicker();
  });
  $$('[data-days]').forEach((b) => b.addEventListener('click', () => flash('#date-input', ymd(addDays(today0(), -b.dataset.days)))));
  $('#item-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-item]');
    if (!b) return;
    const cur = $('#item-input').value.trim();
    const word = b.dataset.item;
    flash('#item-input', cur && !cur.includes(word) ? `${cur} ${word}` : word);
  });

  const isDup = (p) => txs.some((t) => t.date === p.date && t.amount === p.amount && t.cardId === p.cardId);

  $('#add-btn').addEventListener('click', () => {
    const date = $('#date-input').value;
    const amount = toInt($('#amount-input').value);
    const item = $('#item-input').value.trim().slice(0, 60) || '（品目なし）';
    const future = date && date > ymd(today0());
    $('#date-input').classList.toggle('invalid', !date || future);
    $('#amount-input').classList.toggle('invalid', amount <= 0);
    if (!date) return toast('📅 決済日を入れてください');
    if (future) return toast('📅 未来の日付になっています');
    if (amount <= 0) return toast('💴 金額を入れてください');
    const tx = { id: newId(), date, cardId: selectedCard, amount, item, source: entrySource, checked: false, created: Date.now() };
    const dup = isDup(tx);
    txs.push(tx);
    prefs.lastCard = selectedCard;
    entrySource = 'manual';
    $('#amount-input').value = '';
    $('#item-input').value = '';
    commit();
    toast(dup
      ? `⚠️ 追加しました（同じ日付・金額・カードの決済がすでにあります）`
      : `🍀 ${cardById(tx.cardId).name}に ${yen(amount)} を追加しました`, '一覧を見る', () => goToList(tx.date));
  });

  // ---------- 音声入力 ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const VOICE_DEMO = new URLSearchParams(location.search).get('voice') === 'demo'; // 動作確認用
  const VOICE_LABEL = { all: '決済日・金額・購入品目をまとめて', date: '📅 決済日', amount: '💴 金額', item: '🛍️ 購入品目' };
  const VOICE_HINT = {
    all: '例：「きのう スーパーで 3,280円」',
    date: '例：「きのう」「11月28日」',
    amount: '例：「3,280円」「1万2千円」',
    item: '例：「ドラッグストアで日用品」',
  };
  const VOICE_ERROR = {
    'not-allowed': 'マイクの使用が許可されていません。ブラウザの設定でマイクを許可してください',
    'service-not-allowed': 'この画面では音声認識が使えません。キーボードのマイク（音声入力）をお使いください',
    'audio-capture': 'マイクが見つかりませんでした',
    'network': '通信エラーで音声を認識できませんでした。電波の良いところでもう一度どうぞ',
    'no-speech': '声が聞き取れませんでした。もう一度どうぞ',
    'unsupported': 'このブラウザは音声入力に対応していません。キーボードのマイク（音声入力）をお使いください',
  };
  const DEMO = {
    all: ['きのう ドラッグストアで日用品 2480円', '楽天カードで ネット通販 1万2800円', 'おととい ランチ 1200円'],
    date: ['きのう', 'おととい', '11月25日'],
    amount: ['3280円', '1万2千円', '980円'],
    item: ['ドラッグストアで日用品', 'ランチ', 'ネット通販で本'],
  };
  const demoIdx = { all: 0, date: 0, amount: 0, item: 0 };
  let voice = null;
  let voiceSeq = 0;
  const alive = (id) => voice && voice.id === id;

  function openVoice(field) {
    closeVoice();
    const id = ++voiceSeq;
    voice = { id, field, text: '', parsed: null, timers: [], rec: null, done: false };
    $('#voice-target').textContent = VOICE_LABEL[field];
    $('#voice-title').textContent = '聞き取り中…';
    const tr = $('#voice-transcript');
    tr.textContent = VOICE_HINT[field];
    tr.classList.add('placeholder');
    $('#voice-result').innerHTML = '';
    $('#voice-note').textContent = '';
    $('#voice-done').disabled = true;
    $('#voice-alt').textContent = 'やめる';
    const sheet = $('#voice-sheet');
    sheet.hidden = false;
    sheet.classList.add('listening');

    if (VOICE_DEMO) return startDemo(id);
    if (!SR) return failVoice(id, 'unsupported');
    try {
      const rec = new SR();
      rec.lang = 'ja-JP';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        if (!alive(id)) return;
        let s = '';
        for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript;
        setTranscript(s);
      };
      rec.onerror = (e) => {
        if (!alive(id) || voice.done || e.error === 'aborted') return;
        if (e.error === 'no-speech' && voice.text) return;
        failVoice(id, e.error);
      };
      rec.onend = () => {
        if (!alive(id) || voice.done) return;
        if (voice.text) finishVoice(id); else failVoice(id, 'no-speech');
      };
      voice.rec = rec;
      rec.start();
      // 念のため：反応がないまま長時間止まらないように
      voice.timers.push(setTimeout(() => {
        if (alive(id) && !voice.done) { try { rec.stop(); } catch (_) { /* noop */ } }
      }, 15000));
    } catch (_) {
      failVoice(id, 'unsupported');
    }
  }

  function setTranscript(s) {
    voice.text = s;
    const el = $('#voice-transcript');
    el.textContent = s || '…';
    el.classList.remove('placeholder');
  }

  function failVoice(id, code) {
    if (!alive(id) || voice.done) return;
    voice.done = true;
    $('#voice-sheet').classList.remove('listening');
    $('#voice-title').textContent = 'うまくいきませんでした 🥲';
    $('#voice-note').textContent = VOICE_ERROR[code] || `音声認識でエラーが起きました（${code}）`;
    $('#voice-alt').textContent = '🔁 もう一度';
    voice.parsed = {};
  }

  // ?voice=demo のときだけ：サンプル音声で流れを再現（動作確認用）
  function startDemo(id) {
    $('#voice-note').textContent = '🧪 デモモード：サンプル音声で動作を再現しています';
    const list = DEMO[voice.field];
    const phrase = list[demoIdx[voice.field]++ % list.length];
    let i = 0;
    const step = () => {
      if (!alive(id)) return;
      i++;
      setTranscript(phrase.slice(0, i));
      voice.timers.push(setTimeout(i < phrase.length ? step : () => finishVoice(id), i < phrase.length ? 70 : 450));
    };
    voice.timers.push(setTimeout(step, 600));
  }

  function finishVoice(id) {
    if (!alive(id) || voice.done) return;
    voice.done = true;
    $('#voice-sheet').classList.remove('listening');
    const p = P.parseVoice(voice.field, voice.text, { cards, today: today0() });
    voice.parsed = p;
    const chips = [];
    if (p.cardId) chips.push(`💳 ${esc(cardById(p.cardId).name)}`);
    if (p.date) chips.push(`📅 ${fmtDay(p.date)}`);
    if (p.amount) chips.push(`💴 ${yen(p.amount)}`);
    if (p.item) chips.push(`🛍️ ${esc(p.item)}`);
    $('#voice-result').innerHTML = chips.map((c) => `<span class="pill">${c}</span>`).join('');
    $('#voice-title').textContent = chips.length ? '聞き取れました ✨' : 'うまく読み取れませんでした 🥲';
    $('#voice-done').disabled = chips.length === 0;
    $('#voice-alt').textContent = '🔁 もう一度';
  }

  function closeVoice() {
    if (voice) {
      voice.timers.forEach(clearTimeout);
      if (voice.rec) { try { voice.rec.abort(); } catch (_) { /* noop */ } }
    }
    voice = null;
    $('#voice-sheet').hidden = true;
    $('#voice-sheet').classList.remove('listening');
  }

  $$('.mic-btn').forEach((b) => b.addEventListener('click', () => openVoice(b.dataset.field)));
  $('#voice-all-btn').addEventListener('click', () => openVoice('all'));
  $('#voice-alt').addEventListener('click', () => {
    if (voice && voice.done) openVoice(voice.field); else closeVoice();
  });
  $('#voice-done').addEventListener('click', () => {
    if (!voice || !voice.parsed) return;
    const p = voice.parsed;
    if (p.cardId) { selectedCard = p.cardId; renderPicker(); }
    if (p.date) flash('#date-input', p.date);
    if (p.amount) flash('#amount-input', p.amount);
    if (p.item) flash('#item-input', p.item);
    entrySource = 'voice';
    closeVoice();
    toast('🎤 入力しました。内容を確認して「追加する」を押してね');
  });

  // ---------- 読み取り結果の確認リスト（メール・写真の明細書で共通） ----------
  const reviews = [];

  function toReviewItem(r, fallbackCard) {
    const today = ymd(today0());
    const known = r.cardId && cards.some((c) => c.id === r.cardId);
    return {
      include: true,
      cardId: known ? r.cardId : fallbackCard,
      autoCard: !!known,
      date: r.date && r.date <= today ? r.date : today,
      dateGuessed: !r.date || r.date > today,
      amount: r.amount || 0,
      item: String(r.item || '').slice(0, 60),
    };
  }

  function createReview(o) {
    let items = [];
    function render() {
      o.box.hidden = false;
      if (!items.length) {
        o.list.innerHTML = o.emptyHtml;
        o.count.hidden = true;
        o.addBtn.hidden = true;
        return;
      }
      o.count.hidden = false;
      o.count.textContent = `${items.length}件`;
      o.addBtn.hidden = false;
      o.list.innerHTML = items.map((p, i) => `
        <div class="parsed-item ${p.include ? '' : 'off'}" data-i="${i}">
          <div class="parsed-head">
            <label class="inc"><input type="checkbox" data-k="include" ${p.include ? 'checked' : ''}> 追加する</label>
            ${p.autoCard ? '<span class="pill">💡 カード判定OK</span>' : '<span class="pill warn">カードを選んでね</span>'}
          </div>
          <div class="mini-pick">
            ${cards.map((c) => `<button type="button" class="f-chip is-card ${c.id === p.cardId ? 'active' : ''}" data-pick="${c.id}" style="--c:${c.color}"><span class="dot"></span>${esc(c.name)}</button>`).join('')}
          </div>
          <div class="parsed-grid">
            <label>📅 決済日<input type="date" data-k="date" value="${p.date}" max="${ymd(today0())}"></label>
            <label>💴 金額<input type="number" data-k="amount" inputmode="numeric" min="0" value="${p.amount || ''}"></label>
            <label class="full">🛍️ 購入品目（利用先）<input type="text" data-k="item" maxlength="60" value="${esc(p.item)}"></label>
          </div>
          ${p.dateGuessed ? '<div class="dup-warn">📅 日付が読み取れなかったので、今日の日付にしています</div>' : ''}
          ${!p.amount ? '<div class="dup-warn">💴 金額が読み取れませんでした。入力してください</div>' : ''}
          ${p.amount && isDup(p) ? '<div class="dup-warn">⚠️ 同じ日付・金額・カードの決済がすでに登録されています（二重登録に注意）</div>' : ''}
        </div>`).join('');
      const n = items.filter((p) => p.include).length;
      o.addBtn.textContent = n ? `＋ ${n}件を追加する` : '追加するものを選んでください';
      o.addBtn.disabled = n === 0;
    }
    o.list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick]');
      if (!b) return;
      const p = items[b.closest('.parsed-item').dataset.i];
      p.cardId = b.dataset.pick;
      p.autoCard = true;
      render();
    });
    o.list.addEventListener('change', (e) => {
      const k = e.target.dataset.k;
      if (!k) return;
      const p = items[e.target.closest('.parsed-item').dataset.i];
      if (k === 'include') p.include = e.target.checked;
      else if (k === 'amount') p.amount = toInt(e.target.value);
      else if (k === 'date') { p.date = e.target.value; p.dateGuessed = false; }
      else p.item = e.target.value;
      render();
    });
    o.addBtn.addEventListener('click', () => {
      const today = ymd(today0());
      const ok = items.filter((p) => p.include && p.amount > 0 && p.date && p.date <= today);
      if (!ok.length) return toast('💴 金額と日付が入っている決済を選んでください');
      const now = Date.now();
      ok.forEach((p, i) => txs.push({
        id: newId(), date: p.date, cardId: p.cardId, amount: p.amount,
        item: p.item.trim() || '（品目なし）', source: o.source, checked: false, created: now + i,
      }));
      const skipped = items.filter((p) => p.include).length - ok.length;
      const firstDate = ok[0].date;
      api.clear();
      if (o.onAdded) o.onAdded();
      commit();
      toast(`${o.icon} ${ok.length}件を追加しました${skipped ? `（${skipped}件は金額か日付が無いため除外）` : ''}`, '一覧を見る', () => goToList(firstDate));
    });
    const api = {
      show(rows, fallbackCard) {
        items = rows.map((r) => toReviewItem(r, fallbackCard));
        render();
        o.box.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      clear() {
        items = [];
        o.box.hidden = true;
      },
      // カードの追加・削除・名前変更のあとに呼ぶ
      fixCards() {
        items.forEach((p) => { if (!cards.some((c) => c.id === p.cardId)) { p.cardId = prefs.lastCard; p.autoCard = false; } });
        if (!o.box.hidden && items.length) render();
      },
    };
    reviews.push(api);
    return api;
  }

  // ---------- メール読み取り ----------
  const mailReview = createReview({
    box: $('#parse-result'),
    list: $('#parsed-list'),
    count: $('#parse-count'),
    addBtn: $('#add-parsed-btn'),
    source: 'mail',
    icon: '📩',
    emptyHtml: '<p class="hint">読み取れる決済が見つかりませんでした 🥲<br>メール本文をまるごと貼り付けてみてください</p>',
    onAdded: () => { $('#mail-text').value = ''; },
  });

  function runParse() {
    const raw = $('#mail-text').value;
    if (!raw.trim()) return toast('📩 メール本文を貼り付けてください');
    mailReview.show(P.parseMail(raw, { cards, today: today0() }), prefs.lastCard);
  }

  $('#clear-mail-btn').addEventListener('click', () => {
    $('#mail-text').value = '';
    mailReview.clear();
  });
  $('#paste-btn').addEventListener('click', async () => {
    try {
      const s = await navigator.clipboard.readText();
      if (!s) throw new Error('empty');
      $('#mail-text').value = s;
      runParse();
    } catch (_) {
      toast('📋 貼り付けできませんでした。入力欄を長押しして貼り付けてください');
    }
  });
  $('#parse-btn').addEventListener('click', runParse);

  // ---------- 写真の読み取り（ご自身の Google アカウントの文字認識） ----------
  const OCR_STORE_KEY = 'kurekaki-ocr'; // 連携URLと合言葉（バックアップには含めない）
  const OCR_DEMO = new URLSearchParams(location.search).get('ocr') === 'demo'; // 動作確認用
  const OCR_MAX_EDGE = 2000;
  const OCR_MAX_BYTES = 1.8 * 1024 * 1024; // Google の文字認識は 2MB まで
  let ocrConf = { url: '', key: '' };
  let ocrJob = null;

  function loadOcrConf() {
    try {
      const v = JSON.parse(localStorage.getItem(OCR_STORE_KEY) || 'null');
      if (v && typeof v.url === 'string') ocrConf = { url: v.url, key: String(v.key || '') };
    } catch (_) { /* noop */ }
  }
  function saveOcrConf() {
    try {
      localStorage.setItem(OCR_STORE_KEY, JSON.stringify(ocrConf));
      return true;
    } catch (_) {
      return false;
    }
  }
  const ocrReady = () => OCR_DEMO || !!(ocrConf.url && ocrConf.key);
  const validOcrUrl = (u) => /^https:\/\/script\.google\.com\/(?:a\/macros\/[^/\s]+|macros)\/s\/[\w-]+\/(?:exec|dev)$/.test(u);

  const OCR_ERRORS = {
    bad_key: '合言葉が違います。⚙️ 設定の「合言葉」を確認してください',
    no_drive: 'Google 側で「Drive API」が追加されていません（設定手順②）',
    no_image: '写真を送れませんでした。もう一度お試しください',
    network: 'Google につながりませんでした。電波の良いところでもう一度どうぞ',
    not_json: 'Google から正しい返事がありませんでした。連携URLと「アクセスできるユーザー：全員」の設定を確認してください',
    bad_image: '写真を読み込めませんでした。別の写真でお試しください',
  };
  const ocrErrorText = (code) => OCR_ERRORS[code] || `読み取りでエラーが起きました（${code}）`;

  // Apps Script のウェブアプリを呼ぶ（text/plain で送ると事前確認なしで届く）
  async function callGas(body, signal, conf = ocrConf) {
    let res;
    try {
      res = await fetch(conf.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...body, key: conf.key }),
        signal,
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      throw new Error('network');
    }
    let data;
    try { data = await res.json(); } catch (_) { throw new Error('not_json'); }
    if (!data || !data.ok) throw new Error((data && data.error) || 'unknown');
    return data;
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad_image')); };
      img.src = url;
    });
  }
  // 長い辺 2000px・2MB 未満の JPEG に縮める（文字が読める大きさは残す）
  async function shrinkImage(file) {
    const { img, url } = await loadImage(file);
    const scale = Math.min(1, OCR_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    let q = 0.85;
    let blob;
    do {
      blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', q));
      q -= 0.15;
    } while (blob && blob.size > OCR_MAX_BYTES && q > 0.3);
    if (!blob) throw new Error('bad_image');
    return { blob, previewUrl: url };
  }
  const blobToBase64 = (blob) => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = () => reject(new Error('bad_image'));
    fr.readAsDataURL(blob);
  });

  // ?ocr=demo のときだけ：Google を使わずサンプルの文字で流れを再現（動作確認用）
  let demoOcrIdx = 0;
  function demoOcr(signal) {
    const d1 = addDays(today0(), -1);
    const md = (n) => { const d = addDays(today0(), -n); return `${d.getMonth() + 1}/${String(d.getDate()).padStart(2, '0')}`; };
    const samples = [
      `スーパーみどり\n石垣店\nTEL 0980-00-0000\n${d1.getFullYear()}年${d1.getMonth() + 1}月${d1.getDate()}日 18:42\n牛乳 ¥198\n食パン ¥158\nお弁当 ¥498\n小計 ¥854\n(内消費税等 ¥63)\n合計 ¥854\nクレジット ¥854`,
      `ご利用代金明細書\nご利用日 ご利用店名 利用者 支払区分 ご利用金額\n${md(20)} ドラッグストア わかば ご本人 1回 2,180\n${md(12)} ガソリンスタンド みどり ご本人 1回 5,120\n${md(5)} ネット通販 ご本人 1回 3,980\n今回ご請求額 11,280`,
    ];
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve(samples[demoOcrIdx++ % samples.length]), 1200);
      if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted', 'AbortError')); });
    });
  }

  const setStep = (step, state) => $$('#ocr-steps li').forEach((li) => { if (li.dataset.step === step) li.className = state; });
  function openOcrSheet() {
    $$('#ocr-steps li').forEach((li) => { li.className = ''; });
    $('#ocr-title').textContent = '📷 写真を読み取っています…';
    $('#ocr-note').textContent = OCR_DEMO ? '🧪 デモモード：サンプルの文字で動作を再現しています' : '';
    $('#ocr-cancel').textContent = 'やめる';
    $('#ocr-preview').hidden = true;
    $('#ocr-sheet').hidden = false;
  }
  function closeOcrSheet() {
    if (ocrJob) { ocrJob.abort(); ocrJob = null; }
    $('#ocr-sheet').hidden = true;
    const img = $('#ocr-preview');
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    img.removeAttribute('src');
  }
  function failOcr(step, title, note) {
    setStep(step, 'failed');
    $('#ocr-title').textContent = title;
    $('#ocr-note').textContent = note;
    $('#ocr-cancel').textContent = '閉じる';
  }

  async function handlePhoto(file) {
    if (!file) return;
    if (!ocrReady()) {
      toast('📷 先に ⚙️ 設定で「写真の読み取り」の連携をしてください', '設定を開く', () => {
        openSettings();
        $('#ocr-settings').scrollIntoView({ block: 'start' });
      });
      return;
    }
    if (file.type && !/^image\//.test(file.type)) return toast('📷 画像ファイルを選んでください');
    if (ocrJob) ocrJob.abort();
    const job = new AbortController();
    ocrJob = job;
    openOcrSheet();
    let step = 'resize';
    try {
      setStep('resize', 'doing');
      const { blob, previewUrl } = await shrinkImage(file);
      if (job.signal.aborted) { URL.revokeObjectURL(previewUrl); return; }
      $('#ocr-preview').src = previewUrl;
      $('#ocr-preview').hidden = false;
      setStep('resize', 'done');

      step = 'ocr';
      setStep('ocr', 'doing');
      const text = OCR_DEMO
        ? await demoOcr(job.signal)
        : (await callGas({ action: 'ocr', mime: 'image/jpeg', image: await blobToBase64(blob) }, job.signal)).text || '';
      if (job.signal.aborted) return;
      setStep('ocr', 'done');

      step = 'parse';
      setStep('parse', 'doing');
      const result = P.parsePhotoText(text, { cards, today: today0() });
      setStep('parse', 'done');
      ocrJob = null;
      applyPhotoResult(text, result);
    } catch (e) {
      if (job.signal.aborted || (e && e.name === 'AbortError')) return;
      ocrJob = null;
      failOcr(step, 'うまくいきませんでした 🥲', ocrErrorText(e && e.message));
    }
  }

  function applyPhotoResult(text, result) {
    $('#ocr-raw-text').textContent = text.trim() || '（文字が見つかりませんでした）';
    $('#ocr-raw').hidden = false;
    $('#ocr-raw').open = false;

    if (result.kind === 'statement') {
      closeOcrSheet();
      photoReview.show(result.rows, selectedCard);
      toast(`🧾 明細を ${result.rows.length} 件読み取りました。確認して追加してね`);
      return;
    }
    const r = result.receipt;
    if (!r.amount && !r.date) {
      failOcr('parse', 'うまく読み取れませんでした 🥲', text.trim()
        ? '日付や金額が見つかりませんでした。明るい場所で、レシート全体を真上からもう一度撮ってみてください（読み取った文字は入力画面の下で確認できます）'
        : '文字が見つかりませんでした。明るい場所で、真上からもう一度撮ってみてください');
      return;
    }
    photoReview.clear();
    if (r.cardId) { selectedCard = r.cardId; renderPicker(); }
    flash('#date-input', r.date || ymd(today0()));
    if (r.amount) flash('#amount-input', r.amount);
    if (r.item) flash('#item-input', r.item);
    entrySource = 'photo';
    closeOcrSheet();
    const miss = [!r.date && '日付（今日にしています）', !r.amount && '金額'].filter(Boolean);
    const cardNote = `カード：${cardById(selectedCard).name}${r.cardId ? '' : '（選び直せます）'}`;
    toast(miss.length
      ? `📷 読み取りました。${miss.join('・')}は読み取れなかったので確認してね／${cardNote}`
      : `📷 読み取りました。${cardNote}。確認して「追加する」を押してね`);
    $('#amount-input').closest('.card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const photoReview = createReview({
    box: $('#photo-result'),
    list: $('#photo-list'),
    count: $('#photo-count'),
    addBtn: $('#add-photo-btn'),
    source: 'photo',
    icon: '📷',
    emptyHtml: '<p class="hint">明細の行が見つかりませんでした 🥲</p>',
  });
  $('#photo-result-close').addEventListener('click', () => photoReview.clear());
  ['#photo-camera', '#photo-file'].forEach((sel) => $(sel).addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    handlePhoto(f);
  }));
  $('#ocr-cancel').addEventListener('click', closeOcrSheet);
  $('#ocr-sheet').addEventListener('click', (e) => { if (e.target.id === 'ocr-sheet') closeOcrSheet(); });

  // 設定シートの「写真の読み取り」
  const readOcrInputs = () => ({ url: $('#ocr-url').value.trim(), key: $('#ocr-key').value.trim() });
  function fillOcrSettings() {
    $('#ocr-url').value = ocrConf.url;
    $('#ocr-key').value = ocrConf.key;
    $('#ocr-status').textContent = ocrConf.url && ocrConf.key ? '✅ 連携済み' : '未設定（設定手順を見ながら入力してください）';
  }
  $('#ocr-save').addEventListener('click', () => {
    const v = readOcrInputs();
    const st = $('#ocr-status');
    if (v.url && !validOcrUrl(v.url)) { st.textContent = '⚠️ URL の形が違うようです（https://script.google.com/macros/s/…/exec）'; return; }
    if (v.url && !v.key) { st.textContent = '⚠️ 合言葉も入れてください'; return; }
    ocrConf = v;
    if (!saveOcrConf()) return toast('⚠️ 保存できませんでした');
    st.textContent = v.url ? '✅ 保存しました' : '連携を解除しました';
    toast(v.url ? '💾 写真の読み取り設定を保存しました' : '📷 写真の読み取りの連携を解除しました');
  });
  $('#ocr-test').addEventListener('click', async () => {
    const v = readOcrInputs();
    const st = $('#ocr-status');
    if (!v.url || !v.key) { st.textContent = '連携URLと合言葉を入れてください'; return; }
    if (!validOcrUrl(v.url)) { st.textContent = '⚠️ URL の形が違うようです（https://script.google.com/macros/s/…/exec）'; return; }
    st.textContent = '🔌 接続しています…';
    $('#ocr-test').disabled = true;
    try {
      const data = await callGas({ action: 'ping' }, undefined, v);
      st.textContent = data.drive === false
        ? '⚠️ つながりましたが、Drive API が追加されていません（設定手順②）'
        : '✅ つながりました！「保存」を押してください';
    } catch (e) {
      st.textContent = '⚠️ ' + ocrErrorText(e && e.message);
    } finally {
      $('#ocr-test').disabled = false;
    }
  });

  // ---------- 設定 ----------
  // 設定シートでは下書き（draft）を編集し、「保存」で確定する
  let draft = [];
  function renderSettingsCards() {
    $('#settings-count').textContent = `${draft.length}枚`;
    $('#settings-list').innerHTML = draft.map((c, i) => `
      <div class="set-row" data-i="${i}">
        <button type="button" class="cc-btn" title="タップで色を変える">${ccHTML(c)}</button>
        <input type="text" class="s-name" data-k="name" value="${esc(c.name)}" placeholder="カード名" maxlength="20">
        <input type="text" class="s-l4" data-k="last4" value="${esc(c.last4)}" maxlength="4" inputmode="numeric" placeholder="下4桁">
        <button type="button" class="row-del" title="このカードを削除" ${draft.length <= 1 ? 'disabled' : ''}>×</button>
      </div>`).join('');
    const full = draft.length >= MAX_CARDS;
    $('#add-card-btn').disabled = full;
    $('#add-card-btn').textContent = full ? `カードは${MAX_CARDS}枚までです` : '＋ カードを追加';
  }
  function openSettings() {
    draft = cards.map((c) => ({ ...c }));
    renderSettingsCards();
    fillOcrSettings();
    $('#storage-note').textContent = `保存中の決済：${txs.length}件`;
    $('#settings-sheet').hidden = false;
  }
  const closeSettings = () => { $('#settings-sheet').hidden = true; };
  $('#settings-btn').addEventListener('click', openSettings);
  $('#settings-cancel').addEventListener('click', closeSettings);

  $('#settings-list').addEventListener('input', (e) => {
    const k = e.target.dataset.k;
    if (!k) return;
    draft[e.target.closest('.set-row').dataset.i][k] = e.target.value;
  });
  $('#settings-list').addEventListener('click', (e) => {
    const row = e.target.closest('.set-row');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (e.target.closest('.cc-btn')) {
      const c = draft[i];
      c.color = PALETTE[(PALETTE.indexOf(c.color) + 1) % PALETTE.length];
      renderSettingsCards();
    } else if (e.target.closest('.row-del')) {
      if (draft.length <= 1) return;
      draft.splice(i, 1);
      renderSettingsCards();
    }
  });
  $('#add-card-btn').addEventListener('click', () => {
    if (draft.length >= MAX_CARDS) return;
    draft.push({ id: newCardId(), name: '', last4: '', color: nextColor(draft), aliases: [], defaultName: undefined });
    renderSettingsCards();
    const inputs = $$('#settings-list .s-name');
    inputs[inputs.length - 1].focus();
  });

  $('#settings-save').addEventListener('click', () => {
    const kept = new Set(draft.map((c) => c.id));
    const lost = cards
      .filter((c) => !kept.has(c.id))
      .map((c) => ({ c, n: txs.filter((t) => t.cardId === c.id).length }))
      .filter((x) => x.n > 0);
    if (lost.length) {
      const lines = lost.map((x) => `・${x.c.name}：${x.n}件`).join('\n');
      if (!confirm(`削除するカードの決済も一緒に削除されます。\n${lines}\n元に戻せません。よろしいですか？`)) return;
    }
    draft.forEach((c, i) => {
      c.name = String(c.name).trim().slice(0, 20) || `カード${i + 1}`;
      c.last4 = String(c.last4).replace(/\D/g, '').slice(0, 4);
    });
    const removedCount = cards.length - draft.filter((c) => cards.some((x) => x.id === c.id)).length;
    const addedCount = draft.filter((c) => !cards.some((x) => x.id === c.id)).length;
    cards = draft.map((c) => ({ ...c }));
    txs = txs.filter((t) => kept.has(t.cardId));
    fixCardRefs();
    closeSettings();
    commit();
    const parts = [];
    if (addedCount) parts.push(`${addedCount}枚追加`);
    if (removedCount) parts.push(`${removedCount}枚削除`);
    toast(`💾 カード設定を保存しました${parts.length ? `（${parts.join('・')}）` : ''}`);
  });

  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const stamp = () => ymd(new Date()).replace(/-/g, '');

  $('#export-json').addEventListener('click', () => {
    download(`kurekaki-backup-${stamp()}.json`, JSON.stringify(snapshot(), null, 2), 'application/json');
    toast('📤 バックアップを保存しました');
  });
  $('#export-csv').addEventListener('click', () => {
    if (!txs.length) return toast('まだ決済がありません');
    // Excel で数式として解釈されないように先頭の = + - @ を無効化
    const cell = (v) => {
      let s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const rows = [['決済日', 'カード', '金額', '購入品目', '入力方法', '照合']];
    txs.slice().sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created).forEach((t) => {
      rows.push([t.date, cardById(t.cardId).name, t.amount, t.item, SOURCE_PLAIN[t.source], t.checked ? '済' : '未']);
    });
    download(`kurekaki-${stamp()}.csv`, '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    toast('📊 CSVを書き出しました');
  });
  $('#import-json').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.txs)) throw new Error('bad');
    } catch (_) {
      return toast('⚠️ バックアップファイルを読み込めませんでした');
    }
    if (!confirm(`バックアップ（${data.txs.length}件）で、今のデータ（${txs.length}件）を置き換えます。よろしいですか？`)) return;
    try {
      applyData(data);
    } catch (_) {
      return toast('⚠️ バックアップファイルの形式が正しくありません');
    }
    selectedCard = prefs.lastCard;
    fixCardRefs();
    closeSettings();
    commit();
    toast(`📥 ${txs.length}件を復元しました`);
  });
  $('#wipe-data').addEventListener('click', () => {
    if (!txs.length) return toast('削除するデータはありません');
    if (!confirm(`すべての決済データ（${txs.length}件）を削除します。元に戻せません。\n先にバックアップを保存しましたか？`)) return;
    txs = [];
    closeSettings();
    commit();
    toast('🗑️ すべての決済データを削除しました');
  });

  // 背景タップでシートを閉じる
  $('#voice-sheet').addEventListener('click', (e) => { if (e.target.id === 'voice-sheet') closeVoice(); });
  $('#edit-sheet').addEventListener('click', (e) => { if (e.target.id === 'edit-sheet') closeEdit(); });
  $('#settings-sheet').addEventListener('click', (e) => { if (e.target.id === 'settings-sheet') closeSettings(); });

  // ---------- 起動 ----------
  load();
  loadOcrConf();
  selectedCard = prefs.lastCard;
  $('#date-input').value = ymd(today0());
  $('#date-input').max = ymd(today0());
  renderAll();

  // メールアプリの「共有」から届いた本文（PWA の share_target）
  const params = new URLSearchParams(location.search);
  const shared = ['title', 'text', 'url'].map((k) => params.get(k)).filter(Boolean).join('\n');
  if (shared) {
    $('#mail-text').value = shared;
    showScreen('mail');
    runParse();
    history.replaceState(null, '', location.pathname);
  }
})();
