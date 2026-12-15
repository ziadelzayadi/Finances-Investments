/* My Spending - all app logic. Data never leaves the phone. */
(function () {
  'use strict';
  var P = window.SmsParser;
  var hasAndroid = typeof window.Android !== 'undefined';
  var APP_VERSION = '1.0.6';  // shown in Settings (the installed version number comes from Android)

  // ---------- Colors (validated categorical palette, fixed order) ----------
  var PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
  var GRAY = '#9c9c9c';

  var KINDS = {
    need:   { label: 'Need',          hint: 'Essentials: food at home, bills, transport, health' },
    want:   { label: 'Want',          hint: 'Nice to have: eating out, shopping, fun' },
    monthly: { label: 'Monthly expenses', hint: 'Fixed every month: rent, installments, subscriptions' },
    other:  { label: 'Other spending', hint: 'Spending you do not want judged' },
    income: { label: 'Income',        hint: 'Salary, freelance, money you earned' },
    invest: { label: 'Investments',   hint: 'Money put into stocks, gold, USD savings (not spending)' },
    none:   { label: 'Not spending',  hint: 'Moving your own money, paying your credit card bill' }
  };
  var SPEND_KINDS = { need: 1, want: 1, monthly: 1, other: 1 };
  // Colours you can pick for a category
  var COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647',
    '#0e3d7e', '#8a5a00', '#00a888', '#b02728', '#e24d8b', '#9887ef', '#519ced', '#666666', '#9c9c9c'];

  // Charts first, text last.
  var CARD_IDS = ['summary', 'months', 'categories', 'trend', 'split', 'daily', 'wealth', 'merchants', 'health'];
  var CARD_NAMES = {
    summary: 'Month summary', months: 'Categories month by month', categories: 'Spending by category',
    trend: 'Last 6 months', split: 'Needs vs wants', daily: 'Day by day', wealth: 'Net worth',
    merchants: 'Top places', health: 'Healthy spending check'
  };

  // Assets & liabilities groups (the way Ziad splits his money)
  var ASSET_GROUPS = [
    ['stocks', 'Stocks', '#257de0'], ['gold', 'Gold', '#f2a600'], ['usd', 'USD cash', '#00b894'],
    ['crypto', 'Crypto', '#6a4ce2'], ['egp', 'EGP cash & savings', '#f47230'], ['other', 'Other assets', GRAY]
  ];
  var DEBT_GROUPS = [
    ['installments', 'Installments & loans'], ['card', 'Credit cards'], ['plan', 'Purchased plan items'], ['otherdebt', 'Other debts']
  ];
  function defaultWealth() {
    return {
      targets: { stocks: 50, gold: 30, usd: 20 },
      items: [
        { id: 'a1', type: 'asset', group: 'stocks', name: 'IBKR stocks', amount: 0, currency: 'USD' },
        { id: 'a2', type: 'asset', group: 'stocks', name: 'Thndr stocks', amount: 0, currency: 'EGP' },
        { id: 'a3', type: 'asset', group: 'gold', name: 'Gold', amount: 0, currency: 'EGP' },
        { id: 'a4', type: 'asset', group: 'usd', name: 'USD cash', amount: 0, currency: 'USD' }
      ]
    };
  }

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function defaultData() {
    var cats = [
      ['Groceries', 'need'], ['Food & dining', 'want'], ['Transport', 'need'], ['Bills', 'need'],
      ['Health', 'need'], ['Shopping', 'want'], ['Fun', 'want'], ['Cash', 'other'],
      ['Salary', 'income'], ['Freelance', 'income'], ['Own transfers', 'none']
    ];
    var spendIdx = 0;
    return {
      v: 3,
      accounts: ['Cash', "Parents' credit card"],
      categories: cats.map(function (c) {
        var color = SPEND_KINDS[c[1]] ? (PALETTE[spendIdx++] || GRAY) : GRAY;
        return { id: uid() + c[0].length, name: c[0], kind: c[1], budget: 0, color: color };
      }),
      rules: {},            // merchantKey -> categoryId
      kw: [],               // "contains" rules: { id, text, cat, dir }
      tx: [],
      senders: {},          // sms sender -> { on: bool, count: n }
      wealth: defaultWealth(),
      settings: {
        rates: { USD: 48, EUR: 52, GBP: 61, SAR: 12.8, AED: 13 },
        startDay: 1,
        smallLimit: 300,
        lastSmsDate: 0,
        cards: CARD_IDS.slice(),
        hiddenCards: [],
        onboarded: false
      }
    };
  }

  // ---------- Storage ----------
  var D;
  function load() {
    var txt = '';
    try { txt = hasAndroid ? window.Android.loadData() : (localStorage.getItem('myspending') || ''); } catch (e) {}
    var d = null;
    try { d = txt ? JSON.parse(txt) : null; } catch (e) { d = null; }
    D = migrate(d || defaultData());
  }
  function migrate(d) {
    var def = defaultData();
    d.categories = d.categories || def.categories;
    d.rules = d.rules || {};
    d.kw = d.kw || [];
    d.tx = d.tx || [];
    d.senders = d.senders || {};
    d.settings = Object.assign({}, def.settings, d.settings || {});
    d.settings.rates = Object.assign({}, def.settings.rates, d.settings.rates || {});
    d.wealth = d.wealth || defaultWealth();
    d.wealth.targets = d.wealth.targets || { stocks: 50, gold: 30, usd: 20 };
    d.wealth.items = d.wealth.items || [];
    d.bills = d.bills || [];
    d.goals = d.goals || [];
    d.plan = Object.assign({ income: 0, goalSavingsPct: 100 }, d.plan || {});
    if (!d.v || d.v < 2) {   // new home layout: charts at the top, text at the bottom
      d.settings.cards = CARD_IDS.slice();
      d.v = 2;
    }
    if (d.v < 3) { d.settings.needFullScan = true; d.v = 3; }   // re-read old SMS with the improved reader
    d.accounts = d.accounts || ['Cash', "Parents' credit card"];
    d.settings.cards = d.settings.cards.filter(function (c) { return CARD_IDS.indexOf(c) >= 0; });
    CARD_IDS.forEach(function (c) { if (d.settings.cards.indexOf(c) < 0) d.settings.cards.push(c); });
    return d;
  }
  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 150);
  }
  function saveNow() {
    var json = JSON.stringify(D);
    var ok = true;
    try {
      if (hasAndroid) ok = window.Android.saveData(json);
      else localStorage.setItem('myspending', json);
    } catch (e) { ok = false; }
    if (ok === false) toast('Could not save. Please make a backup in Settings.');
  }

  // ---------- Helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(n, dec) {
    if (!isFinite(n)) n = 0;
    var d = dec != null ? dec : (Math.abs(n) >= 1000 || Math.round(n) === n ? 0 : 2);
    return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtShort(n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n < 1e4 ? 1 : 0) + 'k' : fmt(n, 0); }
  function changeTag(m, a, n) {
    if (!n || a <= 0) return '';
    var ch = (m - a) / a, lvl = ch > 0.15 ? 'bad' : ch > 0 ? 'warn' : 'good';
    return '<span class="tag ' + lvl + '">' + (ch >= 0 ? '+' : '−') + Math.round(Math.abs(ch) * 100) + '%</span>';
  }
  function egpStr(n, dec) { return 'EGP ' + fmt(n, dec); }
  function curStr(n, cur) { return cur === 'USD' ? '$' + fmt(n) : cur + ' ' + fmt(n); }
  function rate(cur) { return cur === 'EGP' ? 1 : (+D.settings.rates[cur] || 0); }
  function egp(t) { return t.amount * rate(t.currency); }
  function usd(n) { var r = rate('USD'); return r ? n / r : 0; }
  function catById(id) { for (var i = 0; i < D.categories.length; i++) if (D.categories[i].id === id) return D.categories[i]; return null; }
  function senderOn(t) { if (t.manual) return true; var s = D.senders[t.sender]; return !s || s.on !== false; }
  function visibleTx() { return D.tx.filter(function (t) { return !t.hidden && senderOn(t); }); }
  function kindOf(t) { var c = catById(t.cat); return c ? c.kind : null; }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // A "month" can start on salary day (Settings). Period key = "YYYY-MM" of the start.
  function periodKey(ms) {
    var d = new Date(ms), sd = D.settings.startDay || 1;
    var y = d.getFullYear(), m = d.getMonth();
    if (d.getDate() < sd) { m--; if (m < 0) { m = 11; y--; } }
    return y + '-' + (m < 9 ? '0' : '') + (m + 1);
  }
  function periodStart(key) { var p = key.split('-'); return new Date(+p[0], +p[1] - 1, D.settings.startDay || 1); }
  function periodEnd(key) { var s = periodStart(key); return new Date(s.getFullYear(), s.getMonth() + 1, D.settings.startDay || 1); }
  function shiftKey(key, n) { var s = periodStart(key); return periodKey(new Date(s.getFullYear(), s.getMonth() + n, D.settings.startDay || 1).getTime()); }
  function periodLabel(key, short) {
    var s = periodStart(key);
    if ((D.settings.startDay || 1) === 1 || short) return MONTHS[s.getMonth()] + (short ? '' : ' ' + s.getFullYear());
    var e = new Date(periodEnd(key).getTime() - 864e5);
    return s.getDate() + ' ' + MONTHS[s.getMonth()] + ' – ' + e.getDate() + ' ' + MONTHS[e.getMonth()] + ' ' + e.getFullYear();
  }
  function dayLabel(ms) {
    var d = new Date(ms);
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }
  function timeLabel(ms) { var d = new Date(ms); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

  // Signed spending effect of a transaction (refunds in a spending category reduce it).
  function spendAmount(t) {
    var k = kindOf(t);
    if (k === null) return t.dir === 'out' ? egp(t) : 0;   // unsorted money out counts as spending
    if (!SPEND_KINDS[k]) return 0;
    return t.dir === 'out' ? egp(t) : -egp(t);
  }

  function monthStats(key) {
    var s = { spent: 0, income: 0, incomeUsd: 0, incomeEgpOnly: 0, unsortedIn: 0, unsorted: 0, byCat: {}, byKind: { need: 0, want: 0, monthly: 0, other: 0, unsorted: 0 }, invested: 0,
      byMerchant: {}, byDay: {}, smallCount: 0, smallSum: 0, count: 0 };
    visibleTx().forEach(function (t) {
      if (periodKey(t.date) !== key) return;
      s.count++;
      var k = kindOf(t);
      if (!t.cat) s.unsorted++;
      if (k === 'income' && t.dir === 'in') {
        s.income += egp(t);
        if (t.currency === 'USD') s.incomeUsd += t.amount; else s.incomeEgpOnly += egp(t);
        return;
      }
      if (k === null && t.dir === 'in') { s.unsortedIn += egp(t); return; }
      if (k === 'invest') { s.invested += t.dir === 'out' ? egp(t) : -egp(t); return; }
      var a = spendAmount(t);
      if (!a) return;
      s.spent += a;
      var ck = t.cat || '_unsorted';
      s.byCat[ck] = (s.byCat[ck] || 0) + a;
      s.byKind[k || 'unsorted'] += a;
      var mk = t.merchant || '?';
      s.byMerchant[mk] = s.byMerchant[mk] || { sum: 0, n: 0 };
      s.byMerchant[mk].sum += a; s.byMerchant[mk].n++;
      var dd = new Date(t.date); var dk = dd.getFullYear() + '-' + dd.getMonth() + '-' + dd.getDate();
      s.byDay[dk] = (s.byDay[dk] || 0) + a;
      if (k === 'want' && t.dir === 'out' && egp(t) < (D.settings.smallLimit || 0)) { s.smallCount++; s.smallSum += egp(t); }
    });
    return s;
  }

  // Spending from the start of a period up to the same number of days in.
  function spentUntilDay(key, days) {
    var start = periodStart(key).getTime(), stop = start + days * 864e5, sum = 0;
    visibleTx().forEach(function (t) { if (t.date >= start && t.date < stop) sum += spendAmount(t); });
    return sum;
  }

  // ---------- UI state ----------
  var UI = { tab: 'home', month: null, sortQ: '', sortScope: 'unsorted', sel: {}, flt: { from: '', to: '', min: '', max: '', minCount: '', sort: 'newest' }, txMode: 'all', search: '', sheetStack: 0, trendSel: null, daySel: null };
  var view = document.getElementById('view');

  function toast(msg) {
    var el = document.getElementById('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 2600);
  }

  function unsortedCount() { return visibleTx().filter(function (t) { return !t.cat; }).length; }

  function render() {
    _avgMemo = {};
    document.getElementById('month-label').textContent = periodLabel(UI.month);
    document.querySelector('.month-bar').style.visibility = (UI.tab === 'home' || UI.tab === 'tx') ? 'visible' : 'hidden';
    var n = unsortedCount(), b = document.getElementById('sort-badge');
    b.hidden = !n; b.textContent = n > 99 ? '99+' : n;
    [].forEach.call(document.querySelectorAll('#tabs button'), function (el) { el.classList.toggle('on', el.dataset.tab === UI.tab); });
    if (UI.tab === 'home') renderHome();
    else if (UI.tab === 'tx') renderTx();
    else if (UI.tab === 'cats') renderCats();
    else if (UI.tab === 'wealth') renderWealth();
    else renderSettings();
  }

  // ---------- Home / dashboard ----------
  function renderHome() {
    if (!D.settings.onboarded) { view.innerHTML = welcomeHtml(); return; }
    var s = monthStats(UI.month);
    var html = '';
    D.settings.cards.forEach(function (c) {
      if (D.settings.hiddenCards.indexOf(c) >= 0) return;
      var f = CARD_RENDER[c]; if (f) html += f(s);
    });
    if (s.unsorted) {
      html += '<div class="warn-note" style="margin-bottom:12px">' + s.unsorted + ' transaction' + (s.unsorted > 1 ? 's' : '') +
        ' this month still need a category. <a href="#" data-act="go-sort">Sort them now</a></div>';
    }
    html += '<p class="center tiny muted">Rearrange or hide these cards in Settings &rsaquo; Dashboard.</p>';
    view.innerHTML = html;
  }

  function welcomeHtml() {
    var granted = hasAndroid && window.Android.hasSmsPermission();
    return '<div class="card welcome"><h1>Welcome to My Spending</h1>' +
      '<p>This app reads your CIB and NBE bank SMS on this phone and turns them into a spending dashboard.</p>' +
      '<div class="ok-note">Private by design: the app has <b>no internet permission</b>, so nothing ever leaves your phone.</div>' +
      '<ol class="small"><li>Allow SMS access (Android will ask you).</li><li>The app reads all your old bank SMS.</li><li>You sort each place into a category once. The app remembers it.</li></ol>' +
      (granted ? '<button class="btn block" data-act="first-scan">Read my bank SMS</button>'
               : '<button class="btn block" data-act="ask-sms">Allow SMS access</button>') +
      '<div class="btns"><button class="btn ghost block" data-act="restore">Restore from a backup file</button></div>' +
      (hasAndroid ? '' : '<p class="tiny muted">Preview mode in a browser: sample messages will be used.</p>') +
      '</div>';
  }

  // Target per spending category: the number you typed, otherwise your 6-month average.
  var _avgMemo = {};
  function avgFor(key) { return _avgMemo[key] || (_avgMemo[key] = monthAverages(key)); }
  function catTarget(c, key) {
    if (!c || !SPEND_KINDS[c.kind]) return { v: 0, own: false };
    if (c.budget > 0) return { v: c.budget, own: true };
    var a = avgFor(key || UI.month);
    return { v: a.n ? Math.round(Math.max(0, a.byCat[c.id] || 0)) : 0, own: false };
  }

  // Average spending per category over the (up to) 6 months before `key` that have spending.
  function monthAverages(key) {
    var byCat = {}, total = 0, n = 0;
    for (var i = 1; i <= 6; i++) {
      var st = monthStats(shiftKey(key, -i));
      if (st.spent <= 0) continue;
      n++; total += st.spent;
      Object.keys(st.byCat).forEach(function (c) { byCat[c] = (byCat[c] || 0) + st.byCat[c]; });
    }
    if (n) { total /= n; Object.keys(byCat).forEach(function (c) { byCat[c] /= n; }); }
    return { n: n, total: total, byCat: byCat };
  }

  var CARD_RENDER = {
    months: function () {
      var keys = []; for (var i = 5; i >= 0; i--) keys.push(shiftKey(UI.month, -i));
      var stats = keys.map(function (k) { return monthStats(k); });
      var avg = monthAverages(UI.month);
      // categories ranked by spending over the 6 months; top 7 get their own colour, the rest fold into "Other"
      var tot = {};
      stats.forEach(function (st) { Object.keys(st.byCat).forEach(function (c) { tot[c] = (tot[c] || 0) + Math.max(0, st.byCat[c]); }); });
      var ranked = Object.keys(tot).filter(function (c) { return tot[c] > 0; }).sort(function (a, b) { return tot[b] - tot[a]; });
      if (!ranked.length) return '';
      var shown = ranked.slice(0, 7), rest = ranked.slice(7);
      function colorOf(c) { var cc = catById(c); return c === '_other' ? '#c9c9c9' : (cc ? cc.color : GRAY); }
      function nameOf(c) { var cc = catById(c); return c === '_other' ? 'Other' : c === '_unsorted' ? 'Not sorted yet' : (cc ? cc.name : 'Deleted category'); }
      var segsKeys = shown.concat(rest.length ? ['_other'] : []);
      function val(st, c) {
        if (c === '_other') return rest.reduce(function (a, r) { return a + Math.max(0, st.byCat[r] || 0); }, 0);
        return Math.max(0, st.byCat[c] || 0);
      }
      var max = Math.max.apply(null, stats.map(function (st) { return st.spent; }).concat([avg.total, 1]));
      var sel = UI.monthSel != null ? UI.monthSel : 5;
      var cols = keys.map(function (k, i) {
        var segs = segsKeys.slice().reverse().map(function (c) {
          var v = val(stats[i], c); if (v <= 0) return '';
          return '<div class="seg-part" style="flex:' + v.toFixed(2) + ' 1 0;background:' + colorOf(c) + '"></div>';
        }).join('');
        var h = Math.max(0, stats[i].spent) / max * 100;
        return '<div class="c' + (i === sel ? ' sel' : '') + '" data-act="month-sel" data-i="' + i + '"><div class="stack" style="height:' + h.toFixed(2) + '%">' + segs + '</div></div>';
      }).join('');
      var avgLine = avg.n ? '<div class="avg-line" style="bottom:' + (avg.total / max * 100).toFixed(2) + '%"><span>average ' + fmtShort(avg.total) + '</span></div>' : '';
      var st = stats[sel];
      var top = segsKeys.map(function (c) { return [c, val(st, c)]; }).filter(function (x) { return x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3);
      var cap = '<b>' + esc(periodLabel(keys[sel])) + ':</b> ' + egpStr(st.spent, 0) + (top.length ? ' · ' + top.map(function (x) { return esc(nameOf(x[0])) + ' ' + egpStr(x[1], 0); }).join(', ') : '') + '. Tap a month.';
      var cur = stats[5];
      var rows = segsKeys.map(function (c) {
        var a = c === '_other' ? rest.reduce(function (x, r) { return x + Math.max(0, avg.byCat[r] || 0); }, 0) : Math.max(0, avg.byCat[c] || 0);
        var m = val(cur, c);
        return '<tr><td><span class="sw" style="background:' + colorOf(c) + '"></span>' + esc(nameOf(c)) + '</td><td class="num">' + (avg.n ? fmt(a, 0) : '–') + '</td><td class="num">' + fmt(m, 0) + '</td><td class="num">' + changeTag(m, a, avg.n) + '</td></tr>';
      }).join('');
      rows += '<tr class="total"><td>Total spending</td><td class="num">' + (avg.n ? fmt(avg.total, 0) : '–') + '</td><td class="num">' + fmt(cur.spent, 0) + '</td><td class="num">' + changeTag(cur.spent, avg.total, avg.n) + '</td></tr>';
      return '<div class="card"><h2>Categories month by month<small>EGP</small></h2>' +
        '<div class="cols stacked">' + cols + avgLine + '</div>' +
        '<div class="xlab">' + keys.map(function (k) { return '<span>' + periodLabel(k, true) + '</span>'; }).join('') + '</div>' +
        '<div class="legend">' + segsKeys.map(function (c) { return '<span><span class="sw" style="background:' + colorOf(c) + '"></span>' + esc(nameOf(c)) + '</span>'; }).join('') + '</div>' +
        '<div class="chart-cap">' + cap + '</div>' +
        '<table class="mtable"><thead><tr><th>Category</th><th class="num">Average<br>a month</th><th class="num">' + esc(periodLabel(UI.month, true)) + '</th><th class="num">vs average</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<p class="tiny muted" style="margin:6px 0 0">' + (avg.n ? 'Average of the ' + avg.n + ' month' + (avg.n > 1 ? 's' : '') + ' before ' + esc(periodLabel(UI.month)) + ' that have spending. The dashed line on the chart is the average total.' : 'Averages appear once you have spending in earlier months.') + '</p></div>';
    },
    wealth: function () {
      var w = wealthTotals();
      if (!w.assets && !w.debts) return '<div class="card"><h2>Net worth</h2><p class="small muted" style="margin:0">Add your assets and debts in the <a href="#" data-act="go-wealth">Wealth</a> tab.</p></div>';
      return '<div class="card" data-act="go-wealth"><h2>Net worth<small>from the Wealth tab</small></h2>' +
        '<div class="hero" style="font-size:26px">' + (w.net < 0 ? '−' : '') + egpStr(Math.abs(w.net), 0) + '</div><div class="hero-sub">≈ $' + fmt(usd(w.net), 0) + '</div>' +
        '<div class="stats3" style="grid-template-columns:1fr 1fr"><div class="stat"><div class="k">Assets</div><div class="v">' + egpStr(w.assets, 0) + '</div></div>' +
        '<div class="stat"><div class="k">Debts</div><div class="v">' + egpStr(w.debts, 0) + '</div></div></div></div>';
    },
    summary: function (s) {
      var left = s.income - s.spent - s.invested;
      var incomeSub = s.incomeUsd ? '$' + fmt(s.incomeUsd) + (s.incomeEgpOnly ? ' + ' + egpStr(s.incomeEgpOnly, 0) : ' in dollars') : '≈ $' + fmt(usd(s.income), 0);
      return '<div class="card"><h2>Spent in ' + esc(periodLabel(UI.month)) + '<small>' + s.count + ' transactions</small></h2>' +
        '<div class="hero">' + egpStr(s.spent, 0) + '</div><div class="hero-sub">≈ $' + fmt(usd(s.spent), 0) + ' at ' + fmt(rate('USD'), 2) + ' EGP per $' +
          (function () { var a = monthAverages(UI.month); return a.n ? ' · average month ' + egpStr(a.total, 0) : ''; })() + '</div>' +
        '<div class="stats3" style="grid-template-columns:1fr 1fr">' +
        '<div class="stat"><div class="k">Money in</div><div class="v">' + egpStr(s.income, 0) + '</div><div class="v2">' + incomeSub + '</div></div>' +
        '<div class="stat"><div class="k">Invested</div><div class="v">' + egpStr(s.invested, 0) + '</div><div class="v2">≈ $' + fmt(usd(s.invested), 0) + '</div></div>' +
        '<div class="stat"><div class="k">Left over</div><div class="v">' + (left < 0 ? '−' : '') + egpStr(Math.abs(left), 0) + '</div><div class="v2">≈ $' + fmt(usd(left), 0) + '</div></div>' +
        '<div class="stat"><div class="k">Per day</div><div class="v">' + egpStr(s.spent / daysElapsed(UI.month), 0) + '</div><div class="v2">average</div></div>' +
        '</div>' +
        (s.unsortedIn ? '<p class="tiny muted" style="margin:10px 0 0">' + egpStr(s.unsortedIn, 0) + ' came in but is not sorted yet, so it is not counted as income.</p>' : '') +
        '</div>';
    },
    health: function (s) {
      var items = healthChecks(s);
      return '<div class="card"><h2>Healthy spending check<small>' + esc(periodLabel(UI.month, true)) + '</small></h2>' +
        items.map(function (it) {
          var icon = { good: '✓', warn: '!', bad: '✕', info: 'i' }[it.level];
          var word = { good: 'Healthy', warn: 'Watch', bad: 'Unhealthy', info: 'Info' }[it.level];
          return '<div class="ind"><div class="dot ' + it.level + '">' + icon + '</div><div class="grow"><div class="t">' + esc(it.title) +
            '<span class="tag ' + it.level + '">' + word + '</span></div><div class="d">' + it.text + '</div></div></div>';
        }).join('') + '</div>';
    },
    categories: function (s) {
      var rows = Object.keys(s.byCat).map(function (id) { return { id: id, sum: s.byCat[id] }; })
        .filter(function (r) { return Math.abs(r.sum) > 0.004; })
        .sort(function (a, b) { return b.sum - a.sum; });
      // include categories that have a budget even with no spending
      D.categories.forEach(function (c) { if (catTarget(c).v > 0 && !s.byCat[c.id]) rows.push({ id: c.id, sum: 0 }); });
      if (!rows.length) return '<div class="card"><h2>Spending by category</h2><p class="muted small">No spending this month yet.</p></div>';
      var max = 0;
      rows.forEach(function (r) { var c = catById(r.id); max = Math.max(max, r.sum, catTarget(c).v); });
      return '<div class="card"><h2>Spending by category<small>% of total</small></h2>' + rows.map(function (r) {
        var c = catById(r.id);
        var name = c ? c.name : 'Not sorted yet', color = c ? c.color : GRAY;
        var pct = s.spent > 0 ? Math.round(r.sum / s.spent * 100) : 0;
        var w = max > 0 ? Math.max(0, r.sum) / max * 100 : 0;
        var tg = catTarget(c), bud = tg.v;
        var sub = '';
        if (bud) {
          var p = r.sum / bud;
          var lvl = p > 1 ? 'bad' : p > 0.85 ? 'warn' : 'good';
          sub = '<div class="sub">' + (p > 1 ? egpStr(r.sum - bud, 0) + ' over' : egpStr(bud - r.sum, 0) + ' left') + ' of ' + egpStr(bud, 0) +
            (tg.own ? ' target' : ' target (6-month average)') + ' <span class="tag ' + lvl + '">' + Math.round(p * 100) + '%</span></div>';
        }
        return '<div class="cbar" data-act="cat-tx" data-id="' + esc(r.id) + '"><div class="top"><span class="n"><span class="sw" style="background:' + color + '"></span><span class="ellipsis">' + esc(name) +
          '</span></span><span><b>' + egpStr(r.sum, 0) + '</b> <span class="muted small">' + pct + '%</span></span></div>' +
          '<div class="track"><div class="fill" style="width:' + w.toFixed(1) + '%;background:' + color + '"></div>' +
          (bud ? '<div class="budget-mark" style="left:' + Math.min(99.5, bud / max * 100).toFixed(1) + '%"></div>' : '') + '</div>' + sub + '</div>';
      }).join('') + (rows.some(function (r) { return catTarget(catById(r.id)).v; }) ? '<p class="tiny muted" style="margin:6px 0 0">The black tick on a bar is that category\'s monthly target. Unless you type your own in Categories, the target is your average of the last 6 months.</p>' : '') + '</div>';
    },
    split: function (s) {
      var parts = [['need', 'Needs', '#257de0'], ['monthly', 'Monthly expenses', '#6a4ce2'], ['want', 'Wants', '#f47230'], ['other', 'Other', '#00b894'], ['unsorted', 'Not sorted', GRAY]];
      var tot = parts.reduce(function (a, p) { return a + Math.max(0, s.byKind[p[0]]); }, 0);
      if (tot <= 0) return '';
      return '<div class="card"><h2>Needs vs wants</h2><div class="split">' + parts.map(function (p) {
        var v = Math.max(0, s.byKind[p[0]]); return v ? '<div style="flex:' + v + ';background:' + p[2] + '"></div>' : '';
      }).join('') + '</div><div class="legend">' + parts.filter(function (p) { return s.byKind[p[0]] > 0; }).map(function (p) {
        return '<span><span class="sw" style="background:' + p[2] + '"></span>' + p[1] + ' <b>' + Math.round(s.byKind[p[0]] / tot * 100) + '%</b> <span class="muted">' + egpStr(s.byKind[p[0]], 0) + '</span></span>';
      }).join('') + '</div></div>';
    },
    trend: function () {
      var keys = []; for (var i = 5; i >= 0; i--) keys.push(shiftKey(UI.month, -i));
      var vals = keys.map(function (k) { return monthStats(k).spent; });
      var max = Math.max.apply(null, vals.concat([1]));
      var sel = UI.trendSel != null ? UI.trendSel : 5;
      var avg = vals.slice(0, 5).filter(function (v) { return v > 0; });
      var avgV = avg.length ? avg.reduce(function (a, b) { return a + b; }, 0) / avg.length : 0;
      return '<div class="card"><h2>Last 6 months<small>total spent</small></h2><div class="cols">' + keys.map(function (k, i) {
        return '<div class="c' + (i === sel ? ' sel' : ' dim') + '" data-act="trend-sel" data-i="' + i + '"><div class="bar" style="height:' + (vals[i] / max * 100).toFixed(1) + '%"></div></div>';
      }).join('') + '</div><div class="xlab">' + keys.map(function (k) { return '<span>' + periodLabel(k, true) + '</span>'; }).join('') + '</div>' +
        '<div class="chart-cap"><b>' + esc(periodLabel(keys[sel])) + ':</b> ' + egpStr(vals[sel], 0) +
        (avgV ? ' · average of earlier months ' + egpStr(avgV, 0) : '') + '</div></div>';
    },
    daily: function (s) {
      var start = periodStart(UI.month), end = periodEnd(UI.month), days = [];
      for (var d = new Date(start); d < end; d.setDate(d.getDate() + 1)) days.push(new Date(d));
      var vals = days.map(function (d) { return Math.max(0, s.byDay[d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate()] || 0); });
      var max = Math.max.apply(null, vals.concat([1]));
      var sel = UI.daySel;
      var top = vals.indexOf(Math.max.apply(null, vals));
      var cap = sel != null ? dayLabel(days[sel].getTime()) + ': ' + egpStr(vals[sel], 0)
        : (vals[top] > 0 ? 'Biggest day: ' + dayLabel(days[top].getTime()) + ', ' + egpStr(vals[top], 0) + '. Tap a bar to see a day.' : 'No spending yet.');
      return '<div class="card"><h2>Day by day</h2><div class="cols daily">' + vals.map(function (v, i) {
        return '<div class="c' + (sel === i ? ' sel' : '') + '" data-act="day-sel" data-i="' + i + '"><div class="bar" style="height:' + (v / max * 100).toFixed(1) + '%"></div></div>';
      }).join('') + '</div><div class="xlab">' + days.map(function (d, i) {
        return '<span>' + (i === 0 || i === days.length - 1 || d.getDate() % 5 === 0 ? d.getDate() : '') + '</span>';
      }).join('') + '</div><div class="chart-cap">' + cap + '</div></div>';
    },
    merchants: function (s) {
      var rows = Object.keys(s.byMerchant).map(function (m) { return { m: m, sum: s.byMerchant[m].sum, n: s.byMerchant[m].n }; })
        .filter(function (r) { return r.sum > 0; }).sort(function (a, b) { return b.sum - a.sum; }).slice(0, 5);
      if (!rows.length) return '';
      return '<div class="card"><h2>Top places<small>where the money went</small></h2>' + rows.map(function (r) {
        return '<div class="list-item"><div class="grow"><div class="ellipsis">' + esc(r.m) + '</div><div class="tiny muted">' + r.n + ' time' + (r.n > 1 ? 's' : '') +
          '</div></div><div class="amt">' + egpStr(r.sum, 0) + '</div></div>';
      }).join('') + '</div>';
    }
  };

  function daysElapsed(key) {
    var s = periodStart(key).getTime(), e = periodEnd(key).getTime(), now = Date.now();
    var upto = Math.min(now, e);
    return Math.max(1, Math.ceil((upto - s) / 864e5));
  }
  function daysInPeriod(key) { return Math.round((periodEnd(key) - periodStart(key)) / 864e5); }

  function healthChecks(s) {
    var out = [];
    // 1. Savings rate
    if (s.income > 0) {
      var sr = (s.income - s.spent) / s.income;
      out.push({ title: 'Saving ' + Math.round(sr * 100) + '% of what came in',
        level: sr >= 0.2 ? 'good' : sr >= 0 ? 'warn' : 'bad',
        text: sr >= 0.2 ? 'Great. A common goal is to keep at least 20% of income.'
          : sr >= 0 ? 'Below the 20% goal. ' + egpStr(s.income * 0.2 - (s.income - s.spent), 0) + ' less spending would reach it.'
          : 'You spent ' + egpStr(s.spent - s.income, 0) + ' more than came in this month.' });
    } else {
      out.push({ title: 'No income sorted this month', level: 'info',
        text: 'Put your salary or freelance payments in an Income category to see how much you save.' });
    }
    // 2. Wants
    var base = s.income > 0 ? s.income : s.spent;
    if (base > 0 && s.byKind.want > 0) {
      var wp = s.byKind.want / base, limit = s.income > 0 ? 0.3 : 0.4;
      out.push({ title: 'Wants are ' + Math.round(wp * 100) + '% of your ' + (s.income > 0 ? 'income' : 'spending'),
        level: wp <= limit ? 'good' : wp <= limit + 0.1 ? 'warn' : 'bad',
        text: 'Guide: keep wants under ' + Math.round(limit * 100) + '% (the 50/30/20 rule). Wants this month: ' + egpStr(s.byKind.want, 0) + '.' });
    }
    // 3. Budgets
    var withBudget = D.categories.filter(function (c) { return catTarget(c).v > 0; });
    if (withBudget.length) {
      var over = withBudget.filter(function (c) { return (s.byCat[c.id] || 0) > catTarget(c).v; });
      var near = withBudget.filter(function (c) { var v = s.byCat[c.id] || 0, b = catTarget(c).v; return v <= b && v > b * 0.85; });
      out.push({ title: over.length ? over.length + ' target' + (over.length > 1 ? 's' : '') + ' gone over' : near.length ? 'Close to a target' : 'All targets on track',
        level: over.length ? 'bad' : near.length ? 'warn' : 'good',
        text: over.length ? 'Over: ' + over.map(function (c) { return esc(c.name); }).join(', ') + '.'
          : near.length ? 'Above 85%: ' + near.map(function (c) { return esc(c.name); }).join(', ') + '.'
          : withBudget.length + ' categor' + (withBudget.length > 1 ? 'ies' : 'y') + ' with a target, none over.' });
    } else {
      out.push({ title: 'No targets yet', level: 'info', text: 'Targets appear once you have a month of sorted spending, or set your own in the Categories tab.' });
    }
    // 4. Pace vs last month
    var isCurrent = UI.month === periodKey(Date.now());
    var days = isCurrent ? daysElapsed(UI.month) : daysInPeriod(UI.month);
    var prevKey = shiftKey(UI.month, -1);
    var prev = spentUntilDay(prevKey, days);
    if (prev > 0) {
      var ch = (s.spent - prev) / prev;
      out.push({ title: (ch >= 0 ? 'Spending ' + Math.round(ch * 100) + '% more' : 'Spending ' + Math.round(-ch * 100) + '% less') + ' than last month',
        level: ch <= 0.1 ? 'good' : ch <= 0.35 ? 'warn' : 'bad',
        text: 'Compared with the first ' + days + ' day' + (days > 1 ? 's' : '') + ' of ' + esc(periodLabel(prevKey)) + ' (' + egpStr(prev, 0) + ').' +
          (isCurrent ? ' At this pace the month ends near ' + egpStr(s.spent / days * daysInPeriod(UI.month), 0) + '.' : '') });
    }
    // 5. Small purchases
    if (s.smallCount) {
      out.push({ title: s.smallCount + ' small "want" purchases', level: s.smallCount >= 20 ? 'bad' : s.smallCount >= 10 ? 'warn' : 'good',
        text: 'Each under ' + egpStr(D.settings.smallLimit, 0) + ', together ' + egpStr(s.smallSum, 0) + '. Small buys add up quietly.' });
    }
    // 6. Unsorted
    if (s.unsorted) {
      out.push({ title: s.unsorted + ' not sorted yet', level: 'warn', text: 'These are counted as spending until you sort them. <a href="#" data-act="go-sort">Sort now</a>' });
    }
    return out;
  }

  // ---------- Transactions ----------
  function txMatches(t) {
    if (!UI.search) return true;
    var q = UI.search.toLowerCase(), c = catById(t.cat);
    return (t.merchant || '').toLowerCase().indexOf(q) >= 0 || (c && c.name.toLowerCase().indexOf(q) >= 0) ||
      (t.note || '').toLowerCase().indexOf(q) >= 0 || String(t.amount).indexOf(q) >= 0;
  }

  function renderTx() {
    var n = unsortedCount();
    var html = '<div class="seg"><button data-act="txmode" data-m="all" class="' + (UI.txMode === 'all' ? 'on' : '') + '">This month</button>' +
      '<button data-act="txmode" data-m="sort" class="' + (UI.txMode === 'sort' ? 'on' : '') + '">To sort (' + n + ')</button></div>';
    if (UI.txMode === 'sort') html += sortHtml();
    else {
      html += '<input class="search" type="search" placeholder="Search place, category, note" value="' + esc(UI.search) + '" data-input="search">';
      var list = visibleTx().filter(function (t) { return periodKey(t.date) === UI.month && txMatches(t); })
        .sort(function (a, b) { return b.date - a.date; });
      if (!list.length) html += '<div class="empty">No transactions in ' + esc(periodLabel(UI.month)) + '.</div>';
      var lastDay = '';
      html += '<div id="txlist">';
      list.forEach(function (t) {
        var dl = dayLabel(t.date);
        if (dl !== lastDay) { html += (lastDay ? '</div>' : '') + '<div class="day-h">' + dl + '</div><div class="card" style="padding:2px 12px">'; lastDay = dl; }
        html += txRow(t);
      });
      if (lastDay) html += '</div>';
      html += '</div>';
    }
    if (UI.txMode !== 'sort') html += '<button class="fab" data-act="add-tx" aria-label="Add a cash transaction">+</button>';
    view.innerHTML = html;
  }

  function txRow(t) {
    var c = catById(t.cat);
    var amt = (t.dir === 'in' ? '+' : '−') + curStr(t.amount, t.currency);
    var sub = t.currency !== 'EGP' ? '<small>' + egpStr(egp(t), 0) + '</small>' : '';
    return '<div class="list-item" data-act="open-tx" data-id="' + esc(t.id) + '">' +
      '<span class="sw" style="background:' + (c ? c.color : '#ddd') + '"></span>' +
      '<div class="grow"><div class="ellipsis">' + esc(t.merchant) + '</div><div class="tiny muted">' +
      (c ? esc(c.name) : '<span class="chip sortme">Tap to sort</span>') + ' · ' + timeLabel(t.date) + ' · ' + esc(t.manual ? (t.account || 'Added by you') : t.bank + (t.card ? ' ••' + t.card : '')) +
      '</div></div><div class="amt' + (t.dir === 'in' ? ' in' : '') + '">' + amt + sub + '</div></div>';
  }

  function unsortedGroups() {
    var g = {};
    visibleTx().forEach(function (t) {
      if (t.cat) return;
      var k = t.dir + '|' + P.merchantKey(t.merchant);
      if (!g[k]) g[k] = { key: k, merchant: t.merchant, dir: t.dir, n: 0, sum: 0, last: 0 };
      g[k].n++; g[k].sum += egp(t); g[k].last = Math.max(g[k].last, t.date);
    });
    return Object.keys(g).map(function (k) { return g[k]; }).sort(function (a, b) { return b.n - a.n || b.sum - a.sum; });
  }

  // ---------- Sorting: search, select, sort many at once ----------
  function normText(x) { return P.normDigits(x || '').toUpperCase().replace(/\s+/g, ' ').trim(); }
  function txText(t) {
    var c = catById(t.cat);
    return normText((t.merchant || '') + ' ' + (t.raw || '') + ' ' + (t.note || '') + ' ' + (c ? c.name : '') + ' ' + t.amount);
  }
  function dateFromInput(v, endOfDay) {
    if (!v) return null;
    var p = v.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2] + (endOfDay ? 1 : 0)).getTime();
  }
  function activeFilters() {
    var f = UI.flt, n = 0;
    if (f.from || f.to) n++;
    if (P.parseNumber(f.min) > 0 || P.parseNumber(f.max) > 0) n++;
    if (P.parseNumber(f.minCount) > 1) n++;
    if (f.sort !== 'newest') n++;
    return n;
  }
  function sortList() {
    var q = normText(UI.sortQ), f = UI.flt;
    var from = dateFromInput(f.from, false), to = dateFromInput(f.to, true);
    var min = P.parseNumber(f.min), max = P.parseNumber(f.max), minCount = P.parseNumber(f.minCount);
    var list = visibleTx().filter(function (t) {
      if (UI.sortScope === 'unsorted' && t.cat) return false;
      if (from && t.date < from) return false;
      if (to && t.date >= to) return false;
      var e = egp(t);
      if (min > 0 && e < min) return false;
      if (max > 0 && e > max) return false;
      return !q || txText(t).indexOf(q) >= 0;
    });
    // how many transactions each place has (within the filtered list)
    var counts = {};
    list.forEach(function (t) { var k = t.dir + '|' + P.merchantKey(t.merchant); counts[k] = (counts[k] || 0) + 1; });
    list.forEach(function (t) { t._n = counts[t.dir + '|' + P.merchantKey(t.merchant)]; });
    if (minCount > 1) list = list.filter(function (t) { return t._n >= minCount; });
    var by = {
      newest: function (a, b) { return b.date - a.date; },
      oldest: function (a, b) { return a.date - b.date; },
      biggest: function (a, b) { return egp(b) - egp(a); },
      smallest: function (a, b) { return egp(a) - egp(b); },
      frequent: function (a, b) { return b._n - a._n || b.date - a.date; }
    }[f.sort] || function (a, b) { return b.date - a.date; };
    return list.sort(by);
  }
  function filterSummary() {
    var f = UI.flt, parts = [];
    if (f.from || f.to) parts.push((f.from || '…') + ' to ' + (f.to || '…'));
    var min = P.parseNumber(f.min), max = P.parseNumber(f.max);
    if (min > 0 && max > 0) parts.push('EGP ' + fmt(min) + '–' + fmt(max));
    else if (min > 0) parts.push('EGP ' + fmt(min) + ' or more');
    else if (max > 0) parts.push('up to EGP ' + fmt(max));
    if (P.parseNumber(f.minCount) > 1) parts.push('places with ' + P.parseNumber(f.minCount) + '+ transactions');
    if (f.sort !== 'newest') parts.push({ oldest: 'oldest first', biggest: 'biggest first', smallest: 'smallest first', frequent: 'most frequent places first' }[f.sort]);
    return parts.join(' · ');
  }
  function openFilter() {
    var f = UI.flt;
    openSheet('<h3>Filter</h3>' +
      '<div class="row"><label class="f grow">From date<input type="date" id="ff-from" value="' + esc(f.from) + '"></label>' +
      '<label class="f grow">To date<input type="date" id="ff-to" value="' + esc(f.to) + '"></label></div>' +
      '<div class="row"><label class="f grow">Amount from (EGP)<input id="ff-min" inputmode="decimal" value="' + esc(f.min) + '" placeholder="Any"></label>' +
      '<label class="f grow">Amount up to (EGP)<input id="ff-max" inputmode="decimal" value="' + esc(f.max) + '" placeholder="Any"></label></div>' +
      '<label class="f">Only places with at least this many transactions<input id="ff-count" inputmode="numeric" value="' + esc(f.minCount) + '" placeholder="Any, e.g. 3"></label>' +
      '<label class="f">Order<select id="ff-sort">' + [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['biggest', 'Biggest amount first'], ['smallest', 'Smallest amount first'], ['frequent', 'Most transactions per place first']].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === f.sort ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></label>' +
      '<div class="btns"><button class="btn grow" data-act="apply-filter">Show results</button><button class="btn ghost" data-act="clear-filter">Clear filters</button></div>',
      { type: 'filter' });
  }
  function selCount() { return Object.keys(UI.sel).length; }

  function sortHtml() {
    var n = unsortedCount();
    var nf = activeFilters();
    return '<div class="row search-row"><input class="search grow" type="search" placeholder="Search all transactions, e.g. seoudi" value="' + esc(UI.sortQ) + '" data-input="sortq">' +
      '<button class="btn ' + (nf ? '' : 'ghost ') + 'filter-btn" data-act="open-filter">Filter' + (nf ? ' (' + nf + ')' : '') + '</button></div>' +
      (nf ? '<div class="filter-sum small"><span class="grow">' + esc(filterSummary()) + '</span><a href="#" data-act="clear-filter">Clear</a></div>' : '') +
      '<div class="seg small-seg"><button data-act="sort-scope" data-s="unsorted" class="' + (UI.sortScope === 'unsorted' ? 'on' : '') + '">Not sorted (' + n + ')</button>' +
      '<button data-act="sort-scope" data-s="all" class="' + (UI.sortScope === 'all' ? 'on' : '') + '">All transactions</button></div>' +
      '<div id="sortbody">' + sortBody() + '</div>';
  }

  function checkBox(on) { return '<span class="cb' + (on ? ' on' : '') + '">' + (on ? '✓' : '') + '</span>'; }

  function sortBody() {
    var list = sortList();
    var grouped = !UI.sortQ && UI.sortScope === 'unsorted';
    var html = '';
    if (!list.length) {
      html += UI.sortQ ? '<div class="card empty">Nothing matches "' + esc(UI.sortQ) + '".</div>'
        : UI.sortScope === 'unsorted' ? '<div class="card empty">Everything is sorted. 🎉<br><span class="small">New places will show up here.</span></div>'
        : '<div class="card empty">No transactions yet.</div>';
      return html + actionBar();
    }
    var allSel = list.every(function (t) { return UI.sel[t.id]; });
    html += '<div class="row sel-row"><span class="small muted grow">' + list.length + ' transaction' + (list.length > 1 ? 's' : '') +
      (grouped ? ', grouped by place' : '') + '</span>' +
      '<button class="btn ghost small" data-act="sel-all">' + (allSel ? 'Unselect all' : 'Select all') + '</button></div>';
    html += '<div class="card" style="padding:2px 12px">';
    if (grouped) {
      groupTx(list).forEach(function (g) {
        var on = g.ids.every(function (id) { return UI.sel[id]; });
        html += '<div class="list-item"><button class="cb-btn" data-act="sel-group" data-key="' + esc(g.key) + '" aria-label="Select">' + checkBox(on) + '</button>' +
          '<div class="grow" data-act="sort-group" data-key="' + esc(g.key) + '"><div class="ellipsis"><b>' + esc(g.merchant) + '</b></div>' +
          '<div class="tiny muted">' + (g.dir === 'in' ? 'Money in' : 'Money out') + ' · ' + g.ids.length + ' transaction' + (g.ids.length > 1 ? 's' : '') + ' · last ' + dayLabel(g.last) + '</div></div>' +
          '<div class="amt' + (g.dir === 'in' ? ' in' : '') + '" data-act="sort-group" data-key="' + esc(g.key) + '">' + egpStr(g.sum, 0) + '</div></div>';
      });
    } else {
      list.slice(0, 400).forEach(function (t) {
        var c = catById(t.cat);
        html += '<div class="list-item"><button class="cb-btn" data-act="sel-tx" data-id="' + esc(t.id) + '" aria-label="Select">' + checkBox(UI.sel[t.id]) + '</button>' +
          '<div class="grow" data-act="open-tx" data-id="' + esc(t.id) + '"><div class="ellipsis">' + esc(t.merchant) + '</div><div class="tiny muted">' +
          (c ? esc(c.name) : '<span class="chip sortme">not sorted</span>') + ' · ' + dayLabel(t.date) + '</div></div>' +
          '<div class="amt' + (t.dir === 'in' ? ' in' : '') + '" data-act="open-tx" data-id="' + esc(t.id) + '">' + (t.dir === 'in' ? '+' : '−') + curStr(t.amount, t.currency) + '</div></div>';
      });
      if (list.length > 400) html += '<div class="list-item small muted">Showing the newest 400. Select all still selects all ' + list.length + '.</div>';
    }
    html += '</div>';
    return html + actionBar();
  }

  function actionBar() {
    var n = selCount();
    if (!n) return '';
    return '<div class="action-bar"><span class="grow"><b>' + n + '</b> selected</span>' +
      '<button class="btn ghost small" data-act="sel-clear">Clear</button> <button class="btn small" data-act="sort-selected">Sort selected</button></div>';
  }

  function groupTx(list) {
    var g = {}, order = [];
    list.forEach(function (t) {
      var k = t.dir + '|' + P.merchantKey(t.merchant);
      if (!g[k]) { g[k] = { key: k, merchant: t.merchant, dir: t.dir, ids: [], sum: 0, last: 0 }; order.push(k); }
      g[k].ids.push(t.id); g[k].sum += egp(t); g[k].last = Math.max(g[k].last, t.date);
    });
    var arr = order.map(function (k) { return g[k]; });
    var srt = UI.flt.sort;
    if (srt === 'newest') return arr.sort(function (a, b) { return b.last - a.last; });
    if (srt === 'oldest') return arr.sort(function (a, b) { return a.last - b.last; });
    if (srt === 'biggest') return arr.sort(function (a, b) { return b.sum - a.sum; });
    if (srt === 'smallest') return arr.sort(function (a, b) { return a.sum - b.sum; });
    return arr.sort(function (a, b) { return b.ids.length - a.ids.length || b.sum - a.sum; });
  }

  function refreshSortBody() {
    var el = document.getElementById('sortbody');
    if (el) el.innerHTML = sortBody(); else render();
    var b = document.getElementById('sort-badge'), n = unsortedCount();
    b.hidden = !n; b.textContent = n > 99 ? '99+' : n;
  }

  function openSortSelected() {
    var ids = Object.keys(UI.sel);
    var dirs = {};
    ids.forEach(function (id) { var t = txById(id); if (t) dirs[t.dir] = 1; });
    var dir = dirs.out ? 'out' : 'in';
    var q = (UI.sortQ || '').trim();
    openSheet('<h3>Sort ' + ids.length + ' transaction' + (ids.length > 1 ? 's' : '') + '</h3><div class="muted small">Pick a category for all of them.</div>' +
      catChips(null, dir) +
      (q ? '<label class="check"><input type="checkbox" id="mk-rule" checked> Also make a rule: anything containing "' + esc(q) + '" goes here, now and in the future</label>'
         : '<label class="check"><input type="checkbox" id="remember" checked> Remember these places for the future</label>'),
      { type: 'multi', dir: dir });
  }

  function sortSelectedInto(catId) {
    var ids = Object.keys(UI.sel), n = 0;
    var mkRule = document.getElementById('mk-rule'), remember = document.getElementById('remember');
    ids.forEach(function (id) {
      var t = txById(id); if (!t) return;
      t.cat = catId; n++;
      if (remember && remember.checked) D.rules[ruleKey(t.dir, t.merchant)] = catId;
    });
    var extra = 0;
    if (mkRule && mkRule.checked) {
      var r = { id: uid(), text: UI.sortQ.trim(), cat: catId, dir: 'any' };
      D.kw = D.kw.filter(function (x) { return normText(x.text) !== normText(r.text); });
      D.kw.push(r);
      extra = applyKwRule(r, false);
    }
    UI.sel = {};
    save();
    toast(n + extra + ' sorted into ' + catById(catId).name + (mkRule && mkRule.checked ? '. Rule saved' : ''));
  }

  // ---------- "Contains" rules ----------
  function kwMatches(rule, t) {
    if (rule.dir !== 'any' && rule.dir !== t.dir) return false;
    var k = normText(rule.text);
    return !!k && normText((t.merchant || '') + ' ' + (t.raw || '') + ' ' + (t.note || '')).indexOf(k) >= 0;
  }
  // Category for a new transaction: a remembered place first, then "contains" rules.
  function autoCat(t) {
    var c = D.rules[ruleKey(t.dir, t.merchant)];
    if (c && catById(c)) return c;
    for (var i = 0; i < D.kw.length; i++) if (kwMatches(D.kw[i], t) && catById(D.kw[i].cat)) return D.kw[i].cat;
    return null;
  }
  function applyKwRule(rule, alsoSorted) {
    var n = 0;
    D.tx.forEach(function (t) {
      if (t.hidden) return;
      if ((!t.cat || (alsoSorted && t.cat !== rule.cat)) && kwMatches(rule, t)) { t.cat = rule.cat; n++; }
    });
    return n;
  }

  function openKwForm(rule) {
    var isNew = !rule;
    rule = rule || { text: '', cat: '', dir: 'any' };
    openSheet('<h3>' + (isNew ? 'New rule' : 'Edit rule') + '</h3>' +
      '<p class="small muted" style="margin-top:0">Any transaction whose place or SMS text contains these words goes into the category you pick.</p>' +
      '<label class="f">Contains<input id="k-text" value="' + esc(rule.text) + '" placeholder="e.g. seoudi"></label>' +
      '<label class="f">Put it in<select id="k-cat">' + D.categories.map(function (c) {
        return '<option value="' + c.id + '"' + (c.id === rule.cat ? ' selected' : '') + '>' + esc(c.name) + '</option>';
      }).join('') + '</select></label>' +
      '<label class="f">For<select id="k-dir"><option value="any"' + (rule.dir === 'any' ? ' selected' : '') + '>Money in and out</option>' +
      '<option value="out"' + (rule.dir === 'out' ? ' selected' : '') + '>Money out only</option><option value="in"' + (rule.dir === 'in' ? ' selected' : '') + '>Money in only</option></select></label>' +
      '<label class="check"><input type="checkbox" id="k-resort"> Also change transactions I already sorted</label>' +
      '<button class="btn block" data-act="save-kw">Save rule</button>' +
      (isNew ? '' : '<div class="btns"><button class="btn danger small" data-act="del-kw">Delete rule</button></div>'),
      { type: 'kw', id: isNew ? null : rule.id });
  }

  function saveKw() {
    var text = document.getElementById('k-text').value.trim();
    if (!text) { toast('Type the words to look for'); return; }
    var r;
    if (sheetCtx.id) r = D.kw.filter(function (x) { return x.id === sheetCtx.id; })[0];
    else { r = { id: uid() }; D.kw.push(r); }
    r.text = text; r.cat = document.getElementById('k-cat').value; r.dir = document.getElementById('k-dir').value;
    var n = applyKwRule(r, document.getElementById('k-resort').checked);
    save(); closeSheet(); render();
    toast('Rule saved' + (n ? ', ' + n + ' transaction' + (n > 1 ? 's' : '') + ' sorted' : ''));
  }

  // ---------- Sheets ----------
  var sheetWrap = document.getElementById('sheet-wrap'), sheet = document.getElementById('sheet');
  var sheetCtx = null;
  function openSheet(html, ctx) { sheet.innerHTML = html; sheetWrap.hidden = false; sheetCtx = ctx || {}; sheet.scrollTop = 0; }
  function closeSheet() { sheetWrap.hidden = true; sheet.innerHTML = ''; sheetCtx = null; }

  function catChips(selected, filterDir) {
    var cats = D.categories.slice();
    // money in: show income first; money out: spending first
    cats.sort(function (a, b) {
      var ra = filterDir === 'in' ? (a.kind === 'income' ? 0 : 1) : (SPEND_KINDS[a.kind] ? 0 : 1);
      var rb = filterDir === 'in' ? (b.kind === 'income' ? 0 : 1) : (SPEND_KINDS[b.kind] ? 0 : 1);
      return ra - rb;
    });
    return '<div style="margin-top:10px">' + cats.map(function (c) {
      return '<button class="chip' + (c.id === selected ? ' on' : '') + '" data-act="pick-cat" data-id="' + c.id + '"><span class="sw" style="background:' + c.color + '"></span>' + esc(c.name) + '</button>';
    }).join('') + '<button class="chip" data-act="new-cat-inline">+ New category</button></div>';
  }

  function openSortGroup(key) {
    var g = unsortedGroups().filter(function (x) { return x.key === key; })[0];
    if (!g) return;
    openSheet('<h3>' + esc(g.merchant) + '</h3><div class="muted small">' + g.n + ' transaction' + (g.n > 1 ? 's' : '') + ', ' + egpStr(g.sum, 0) + ' in total · ' + (g.dir === 'in' ? 'money in' : 'money out') + '</div>' +
      catChips(null, g.dir) +
      '<label class="check"><input type="checkbox" id="remember" checked> Always put ' + esc(g.merchant) + ' in this category</label>' +
      '<div class="btns"><button class="btn ghost small" data-act="group-one-by-one" data-key="' + esc(key) + '">Sort them one by one instead</button></div>',
      { type: 'group', key: key, dir: g.dir });
  }

  function applyCategoryToGroup(key, catId, remember) {
    var n = 0, merchant = '';
    visibleTx().forEach(function (t) {
      if (!t.cat && (t.dir + '|' + P.merchantKey(t.merchant)) === key) { t.cat = catId; n++; merchant = t.merchant; }
    });
    if (remember && merchant) D.rules[ruleKey(key.split('|')[0], merchant)] = catId;
    save();
    toast(n + ' sorted into ' + (catById(catId) || {}).name);
  }

  function ruleKey(dir, merchant) { return dir + '|' + P.merchantKey(merchant); }

  function openTx(id) {
    var t = D.tx.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    var c = catById(t.cat);
    openSheet('<h3>' + esc(t.merchant) + '</h3>' +
      '<div class="hero" style="font-size:26px;margin-top:6px">' + (t.dir === 'in' ? '+' : '−') + curStr(t.amount, t.currency) + '</div>' +
      (t.currency !== 'EGP' ? '<div class="hero-sub">= ' + egpStr(egp(t), 2) + ' at ' + fmt(rate(t.currency), 2) + ' EGP per ' + t.currency + ' (change the rate in Settings)</div>' : '') +
      '<div class="small muted" style="margin-top:6px">' + dayLabel(t.date) + ', ' + timeLabel(t.date) + ' · ' +
      esc(t.manual ? 'Added by you' + (t.account ? ' · paid with ' + t.account : '') : t.bank + (t.card ? ' card ••' + t.card : '') + (t.cardType === 'credit' ? ' (credit card)' : t.cardType === 'debit' ? ' (debit card)' : '')) + '</div>' +
      '<div style="margin-top:12px"><b class="small">Category</b>' + (c ? '' : ' <span class="chip sortme">not sorted</span>') + '</div>' +
      catChips(t.cat, t.dir) +
      '<label class="check"><input type="checkbox" id="remember" ' + (t.manual ? '' : 'checked') + '> Always put ' + esc(t.merchant) + ' in this category</label>' +
      '<label class="f">Note<input id="tx-note" value="' + esc(t.note || '') + '" placeholder="Optional"></label>' +
      (t.raw ? '<details><summary class="small muted">Original SMS</summary><div class="sms-raw">' + esc(t.raw) + '</div></details>' : '') +
      '<div class="btns">' + (t.cat ? '<button class="btn ghost small" data-act="uncat-tx">Mark as not sorted</button>' : '') +
      '<button class="btn ghost small" data-act="edit-tx">Fix amount / name</button>' +
      '<button class="btn danger small" data-act="del-tx">' + (t.manual ? 'Delete' : 'Hide this one') + '</button></div>',
      { type: 'tx', id: id });
  }

  function saveNoteFromSheet() {
    if (!sheetCtx || sheetCtx.type !== 'tx') return;
    var el = document.getElementById('tx-note'); if (!el) return;
    var t = txById(sheetCtx.id); if (t && (t.note || '') !== el.value) { t.note = el.value; save(); }
  }
  function txById(id) { return D.tx.filter(function (x) { return x.id === id; })[0]; }

  function openTxForm(t) {
    var isNew = !t;
    t = t || { dir: 'out', amount: '', currency: 'EGP', merchant: '', date: Date.now() };
    var d = new Date(t.date);
    var dv = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    var curs = ['EGP', 'USD', 'EUR', 'GBP', 'SAR', 'AED'];
    openSheet('<h3>' + (isNew ? 'Add a transaction' : 'Fix transaction') + '</h3>' +
      (isNew ? '<p class="small muted">For cash, another person\'s card, or anything without a bank SMS.</p>' : '') +
      '<div class="seg"><button data-act="form-dir" data-d="out" class="' + (t.dir === 'out' ? 'on' : '') + '">Money out</button><button data-act="form-dir" data-d="in" class="' + (t.dir === 'in' ? 'on' : '') + '">Money in</button></div>' +
      '<div class="row"><label class="f grow">Amount<input id="f-amount" inputmode="decimal" value="' + esc(t.amount) + '" placeholder="0"></label>' +
      '<label class="f" style="width:100px">Currency<select id="f-cur">' + curs.map(function (c) { return '<option' + (c === t.currency ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label></div>' +
      '<label class="f">Place / description<input id="f-merchant" value="' + esc(t.merchant) + '" placeholder="e.g. Fruit market"></label>' +
      ((isNew || t.manual) ? '<label class="f">Paid with<input id="f-account" list="acct-list" value="' + esc(t.account || (isNew ? 'Cash' : '')) + '" placeholder="e.g. Parents\' credit card"></label>' +
        '<datalist id="acct-list">' + D.accounts.map(function (a) { return '<option value="' + esc(a) + '">'; }).join('') + '</datalist>' +
        '<div class="chips-row">' + D.accounts.map(function (a) { return '<button class="chip small-chip" data-act="pick-account" data-a="' + esc(a) + '">' + esc(a) + '</button>'; }).join('') + '</div>' : '') +
      '<label class="f">Date<input id="f-date" type="date" value="' + dv + '"></label>' +
      '<button class="btn block" data-act="save-form">Save</button>',
      { type: 'form', id: isNew ? null : t.id, dir: t.dir });
  }

  function saveForm() {
    var amount = P.parseNumber(document.getElementById('f-amount').value);
    if (!(amount > 0)) { toast('Please type an amount'); return; }
    var merchant = document.getElementById('f-merchant').value.trim() || (sheetCtx.dir === 'in' ? 'Money in' : 'Cash');
    var dv = document.getElementById('f-date').value;
    var parts = dv ? dv.split('-') : null;
    var now = new Date();
    var date = parts ? new Date(+parts[0], +parts[1] - 1, +parts[2], now.getHours(), now.getMinutes()).getTime() : Date.now();
    var cur = document.getElementById('f-cur').value;
    var acEl = document.getElementById('f-account'), account = acEl ? acEl.value.trim() : '';
    if (account && D.accounts.indexOf(account) < 0) D.accounts.push(account);
    var t;
    if (sheetCtx.id) {
      t = txById(sheetCtx.id);
      t.amount = amount; t.currency = cur; t.merchant = merchant; t.date = date; t.dir = sheetCtx.dir; t.edited = true;
      if (t.manual) t.account = account;
    } else {
      t = { id: 'm' + uid(), manual: true, account: account, dir: sheetCtx.dir, amount: amount, currency: cur, merchant: merchant, date: date, bank: '', card: '', cat: null };
      t.cat = autoCat(t);
      D.tx.push(t);
    }
    save();
    UI.month = periodKey(date);
    openTx(t.id);
    render();
  }

  // ---------- Categories ----------
  function renderCats() {
    var groups = ['need', 'want', 'monthly', 'other', 'income', 'invest', 'none'];
    var html = '<p class="small muted" style="margin:2px 4px 10px">Your categories. Tap one to rename it, change its type or colour, or set a monthly target. Spending categories get a target from your 6-month average unless you type your own.</p>';
    groups.forEach(function (k) {
      var list = D.categories.filter(function (c) { return c.kind === k; });
      html += '<div class="day-h">' + KINDS[k].label + '<span style="text-transform:none;font-weight:400"> · ' + KINDS[k].hint + '</span></div><div class="card" style="padding:2px 12px">';
      if (!list.length) html += '<div class="list-item muted small">None</div>';
      list.forEach(function (c) {
        var n = D.tx.filter(function (t) { return t.cat === c.id; }).length;
        html += '<div class="list-item" data-act="edit-cat" data-id="' + c.id + '"><span class="sw" style="background:' + c.color + '"></span><div class="grow">' + esc(c.name) +
          '<div class="tiny muted">' + n + ' transaction' + (n === 1 ? '' : 's') + (function () { var tg = catTarget(c, periodKey(Date.now())); return tg.v ? ' · target ' + egpStr(tg.v, 0) + (tg.own ? '' : ' (6-month avg)') : ''; })() + '</div></div><span class="muted">&rsaquo;</span></div>';
      });
      html += '</div>';
    });
    html += '<button class="btn block" data-act="new-cat">+ Add a category</button>';
    var rules = Object.keys(D.rules);
    html += '<div class="day-h">Rules: contains (' + D.kw.length + ')</div><div class="card" style="padding:2px 12px">';
    if (!D.kw.length) html += '<div class="list-item muted small">Example: anything containing "seoudi" goes to Groceries.</div>';
    D.kw.forEach(function (r) {
      var c = catById(r.cat);
      html += '<div class="list-item" data-act="edit-kw" data-id="' + r.id + '"><div class="grow"><div class="ellipsis">Contains "<b>' + esc(r.text) + '</b>"</div><div class="tiny muted">' +
        (r.dir === 'out' ? 'Money out' : r.dir === 'in' ? 'Money in' : 'Money in and out') + ' → ' + esc(c ? c.name : 'deleted category') + '</div></div><span class="muted">&rsaquo;</span></div>';
    });
    html += '</div><button class="btn ghost block" data-act="new-kw">+ Add a "contains" rule</button>';
    html += '<div class="day-h">Remembered places (' + rules.length + ')</div><div class="card" style="padding:2px 12px">';
    if (!rules.length) html += '<div class="list-item muted small">When you sort a place with "Always put…" ticked, it shows here.</div>';
    rules.sort().forEach(function (k) {
      var c = catById(D.rules[k]);
      var parts = k.split('|');
      html += '<div class="list-item"><div class="grow"><div class="ellipsis">' + esc(parts[1]) + '</div><div class="tiny muted">' + (parts[0] === 'in' ? 'Money in' : 'Money out') + ' → ' + esc(c ? c.name : 'deleted category') +
        '</div></div><button class="btn ghost small" data-act="del-rule" data-k="' + esc(k) + '">Forget</button></div>';
    });
    html += '</div>';
    view.innerHTML = html;
  }

  function openCatForm(c, fromPicker) {
    var isNew = !c;
    c = c || { name: '', kind: fromPicker === 'in' ? 'income' : 'want', budget: 0 };
    openSheet('<h3>' + (isNew ? 'New category' : 'Edit category') + '</h3>' +
      '<label class="f">Name<input id="c-name" value="' + esc(c.name) + '" placeholder="e.g. Coffee"></label>' +
      '<label class="f">Type<select id="c-kind">' + Object.keys(KINDS).map(function (k) {
        return '<option value="' + k + '"' + (k === c.kind ? ' selected' : '') + '>' + KINDS[k].label + ' – ' + KINDS[k].hint + '</option>';
      }).join('') + '</select></label>' +
      '<label class="f">Monthly target in EGP<input id="c-budget" inputmode="decimal" value="' + (c.budget > 0 ? c.budget : '') + '" placeholder="' + esc(autoHint(c)) + '"></label>' +
      '<div class="small muted" style="margin-top:6px">Colour</div><div class="swatches">' + COLORS.map(function (col) {
        return '<button class="swatch' + (col === (c.color || '') ? ' on' : '') + '" data-act="pick-color" data-c="' + col + '" style="background:' + col + '" aria-label="Colour"></button>';
      }).join('') + '</div>' +
      '<button class="btn block" data-act="save-cat">Save</button>' +
      (isNew ? '' : '<div class="btns"><button class="btn danger small" data-act="del-cat">Delete category</button></div>'),
      { type: 'cat', id: isNew ? null : c.id, back: fromPicker ? sheetCtx : null, color: c.color || '' });
  }

  function autoHint(c) {
    if (!c.id) return 'Leave empty: your 6-month average';
    var a = avgFor(periodKey(Date.now()));
    var v = a.n ? Math.round(Math.max(0, a.byCat[c.id] || 0)) : 0;
    return v ? 'Leave empty to use your 6-month average: ' + fmt(v, 0) : 'Leave empty: your 6-month average';
  }
  function nextColor(kind) {
    if (!SPEND_KINDS[kind]) return GRAY;
    var used = D.categories.map(function (c) { return c.color; });
    for (var i = 0; i < PALETTE.length; i++) if (used.indexOf(PALETTE[i]) < 0) return PALETTE[i];
    return GRAY;
  }

  function saveCat() {
    var name = document.getElementById('c-name').value.trim();
    if (!name) { toast('Please type a name'); return; }
    var kind = document.getElementById('c-kind').value;
    var b = P.parseNumber(document.getElementById('c-budget').value);
    var budget = b > 0 ? b : 0;
    var back = sheetCtx.back, c;
    if (sheetCtx.id) {
      c = catById(sheetCtx.id);
      if (sheetCtx.color) c.color = sheetCtx.color;
      else if (SPEND_KINDS[kind] && !SPEND_KINDS[c.kind] && c.color === GRAY) c.color = nextColor(kind);
      c.name = name; c.kind = kind; c.budget = budget;
    } else {
      c = { id: uid(), name: name, kind: kind, budget: budget, color: sheetCtx.color || nextColor(kind) };
      D.categories.push(c);
    }
    save();
    toast('Saved');
    if (back) {
      // return to the transaction / group the user was sorting, with the new category picked
      if (back.type === 'tx') { openTx(back.id); }
      else if (back.type === 'group') { openSortGroup(back.key); }
      else if (back.type === 'multi') { openSortSelected(); }
    } else closeSheet();
    render();
  }

  // ---------- Wealth: assets & liabilities (typed in by you) ----------
  function itemEgp(it) { return (+it.amount || 0) * rate(it.currency || 'EGP'); }
  function wealthTotals() {
    var w = { assets: 0, debts: 0, monthly: 0, byGroup: {} };
    D.wealth.items.forEach(function (it) {
      var v = itemEgp(it);
      if (it.type === 'asset') { w.assets += v; w.byGroup[it.group] = (w.byGroup[it.group] || 0) + v; }
      else { w.debts += v; w.monthly += (+it.monthly || 0) * rate(it.currency || 'EGP'); }
    });
    w.net = w.assets - w.debts;
    return w;
  }
  function groupName(list, g) { for (var i = 0; i < list.length; i++) if (list[i][0] === g) return list[i][1]; return g; }
  function groupColor(g) { for (var i = 0; i < ASSET_GROUPS.length; i++) if (ASSET_GROUPS[i][0] === g) return ASSET_GROUPS[i][2]; return GRAY; }
  function pctOf(v, m) { return m > 0 ? (v / m * 100).toFixed(1) : 0; }

  function renderNetWorth() {
    var w = wealthTotals(), t = D.wealth.targets;
    var big = Math.max(w.assets, w.debts);
    var cover = w.debts > 0 ? w.assets / w.debts : null;
    var lvl = w.debts === 0 ? (w.assets > 0 ? 'good' : 'info') : cover >= 1 ? 'good' : 'bad';
    var html = '<div class="card"><h2>Net worth<small>assets − debts</small></h2>' +
      '<div class="hero">' + (w.net < 0 ? '−' : '') + egpStr(Math.abs(w.net), 0) + '</div><div class="hero-sub">≈ $' + fmt(usd(w.net), 0) + ' at ' + fmt(rate('USD'), 2) + ' EGP per $</div>' +
      '<div class="wbars">' +
      '<div class="wrow"><span class="wl">Assets</span><div class="track"><div class="fill" style="width:' + pctOf(w.assets, big) + '%;background:#257de0"></div></div><span class="wv">' + egpStr(w.assets, 0) + '</span></div>' +
      '<div class="wrow"><span class="wl">Debts</span><div class="track"><div class="fill" style="width:' + pctOf(w.debts, big) + '%;background:#ec4647"></div></div><span class="wv">' + egpStr(w.debts, 0) + '</span></div>' +
      '</div>' +
      '<div class="ind" style="border-top:1px solid var(--line);margin-top:10px"><div class="dot ' + lvl + '">' + { good: '✓', bad: '✕', info: 'i' }[lvl] + '</div><div class="grow"><div class="t">' +
      (w.debts === 0 ? 'No debts entered' : cover >= 1 ? 'Assets cover your debts ' + cover.toFixed(1) + '×' : 'Debts are bigger than assets') +
      '<span class="tag ' + lvl + '">' + { good: 'Healthy', bad: 'Unhealthy', info: 'Info' }[lvl] + '</span></div><div class="d">Goal: keep assets above debts.' +
      (w.monthly ? ' Debt payments: ' + egpStr(w.monthly, 0) + ' a month.' : '') + '</div></div></div></div>';

    var planTotal = (w.byGroup.stocks || 0) + (w.byGroup.gold || 0) + (w.byGroup.usd || 0);
    html += '<div class="card"><h2>Your split vs your plan<small><a href="#" data-act="edit-targets">change plan</a></small></h2>';
    if (planTotal <= 0) html += '<p class="small muted" style="margin:0">Fill in your stocks, gold and USD cash below to compare with your plan (' + t.stocks + '% stocks, ' + t.gold + '% gold, ' + t.usd + '% USD cash).</p>';
    else {
      [['stocks', 'Stocks'], ['gold', 'Gold'], ['usd', 'USD cash']].forEach(function (g) {
        var v = w.byGroup[g[0]] || 0, p = v / planTotal * 100, target = +t[g[0]] || 0, diff = p - target;
        var col = groupColor(g[0]);
        html += '<div class="cbar"><div class="top"><span class="n"><span class="sw" style="background:' + col + '"></span>' + g[1] + '</span><span><b>' + Math.round(p) + '%</b> <span class="muted small">plan ' + target + '%</span></span></div>' +
          '<div class="track"><div class="fill" style="width:' + Math.min(100, p).toFixed(1) + '%;background:' + col + '"></div><div class="budget-mark" style="left:' + Math.min(99.5, target) + '%"></div></div>' +
          '<div class="sub">' + egpStr(v, 0) + (Math.abs(diff) >= 3 ? ' · <span class="tag ' + (Math.abs(diff) >= 10 ? 'bad' : 'warn') + '">' + (diff > 0 ? Math.round(diff) + '% above plan' : Math.round(-diff) + '% below plan') + '</span>' : ' · <span class="tag good">on plan</span>') + '</div></div>';
      });
      html += '<p class="tiny muted" style="margin:6px 0 0">The black tick is your plan. Crypto, EGP savings and other assets count in net worth, not in this split.</p>';
    }
    html += '</div>';

    html += '<div class="day-h">Assets</div><div class="card" style="padding:2px 12px">';
    var anyAsset = false;
    ASSET_GROUPS.forEach(function (g) {
      D.wealth.items.filter(function (it) { return it.type === 'asset' && it.group === g[0]; }).forEach(function (it) { anyAsset = true; html += itemRow(it, g[1], g[2]); });
    });
    if (!anyAsset) html += '<div class="list-item muted small">No assets yet.</div>';
    html += '</div><button class="btn ghost block" data-act="add-item" data-type="asset">+ Add an asset</button>';

    html += '<div class="day-h">Debts</div><div class="card" style="padding:2px 12px">';
    var debts = D.wealth.items.filter(function (it) { return it.type === 'debt'; });
    debts.forEach(function (it) { html += itemRow(it, groupName(DEBT_GROUPS, it.group), '#ec4647'); });
    if (!debts.length) html += '<div class="list-item muted small">No debts yet. When you buy a plan item on installments, add it here.</div>';
    html += '</div><button class="btn ghost block" data-act="add-item" data-type="debt">+ Add a debt</button>';
    html += '<div class="card"><h2>Import from your Google Sheet<small>stays offline</small></h2><p class="small muted" style="margin:0 0 8px">In the Google Sheets app, open your sheet, tap ⋮ › Share & export › Save as › CSV. Then tap below and pick that file. Rows are matched to your assets and debts by name.</p>' +
      '<button class="btn ghost block" data-act="import-sheet">Import a CSV file</button></div>';
    html += '<p class="center tiny muted">You type these numbers in yourself, or import them. Tap any line to update it.</p>';
    view.innerHTML = html;
  }

  function itemRow(it, groupLabel, color) {
    var cur = it.currency || 'EGP';
    var main = cur === 'EGP' ? egpStr(+it.amount || 0, 0) : curStr(+it.amount || 0, cur);
    var sub = cur !== 'EGP' ? '<small>' + egpStr(itemEgp(it), 0) + '</small>' : (it.type === 'asset' ? '<small>≈ $' + fmt(usd(itemEgp(it)), 0) + '</small>' : '');
    var d = it.updated ? new Date(it.updated) : null;
    var meta = groupLabel + (it.note ? ' · ' + esc(it.note) : '') + (it.monthly ? ' · ' + fmt(+it.monthly) + ' ' + cur + ' a month' : '') +
      (d ? ' · updated ' + d.getDate() + ' ' + MONTHS[d.getMonth()] : ' · tap to fill in');
    return '<div class="list-item" data-act="edit-item" data-id="' + it.id + '"><span class="sw" style="background:' + color + '"></span><div class="grow"><div class="ellipsis">' + esc(it.name) +
      '</div><div class="tiny muted">' + meta + '</div></div><div class="amt' + (it.type === 'debt' ? ' debt' : '') + '">' + main + sub + '</div></div>';
  }

  function openItemForm(it, type) {
    var isNew = !it;
    it = it || { type: type, group: type === 'asset' ? 'stocks' : 'installments', name: '', amount: '', currency: 'EGP', note: '', monthly: '' };
    var groups = it.type === 'asset' ? ASSET_GROUPS : DEBT_GROUPS;
    var curs = ['EGP', 'USD', 'EUR', 'GBP', 'SAR', 'AED'];
    openSheet('<h3>' + (isNew ? (it.type === 'asset' ? 'Add an asset' : 'Add a debt') : esc(it.name)) + '</h3>' +
      '<label class="f">Name<input id="w-name" value="' + esc(it.name) + '" placeholder="' + (it.type === 'asset' ? 'e.g. Gold bars' : 'e.g. Car installments') + '"></label>' +
      '<label class="f">Type<select id="w-group">' + groups.map(function (g) { return '<option value="' + g[0] + '"' + (g[0] === it.group ? ' selected' : '') + '>' + g[1] + '</option>'; }).join('') + '</select></label>' +
      '<div class="row"><label class="f grow">' + (it.type === 'asset' ? 'Value now' : 'Amount still owed') + '<input id="w-amount" inputmode="decimal" value="' + (it.amount ? esc(it.amount) : '') + '" placeholder="0"></label>' +
      '<label class="f" style="width:100px">Currency<select id="w-cur">' + curs.map(function (c) { return '<option' + (c === (it.currency || 'EGP') ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label></div>' +
      (it.type === 'debt' ? '<label class="f">Monthly payment (optional)<input id="w-monthly" inputmode="decimal" value="' + (it.monthly ? esc(it.monthly) : '') + '" placeholder="0"></label>' : '') +
      '<label class="f">Note (optional)<input id="w-note" value="' + esc(it.note || '') + '" placeholder="' + (it.type === 'asset' ? 'e.g. 20 g, 21k' : 'e.g. ends Dec 2027') + '"></label>' +
      '<button class="btn block" data-act="save-item">Save</button>' +
      (isNew ? '' : '<div class="btns"><button class="btn danger small" data-act="del-item">Delete</button></div>'),
      { type: 'item', id: isNew ? null : it.id, itemType: it.type });
  }

  function saveItem() {
    var name = document.getElementById('w-name').value.trim();
    if (!name) { toast('Please type a name'); return; }
    var amtRaw = document.getElementById('w-amount').value;
    var amount = P.parseNumber(amtRaw);
    if (amtRaw.trim() && !(amount >= 0)) { toast('The amount is not a number'); return; }
    var mEl = document.getElementById('w-monthly');
    var monthly = mEl ? P.parseNumber(mEl.value) : 0;
    var it;
    if (sheetCtx.id) it = D.wealth.items.filter(function (x) { return x.id === sheetCtx.id; })[0];
    else { it = { id: uid(), type: sheetCtx.itemType }; D.wealth.items.push(it); }
    it.name = name; it.group = document.getElementById('w-group').value; it.amount = amount > 0 ? amount : 0;
    it.currency = document.getElementById('w-cur').value; it.note = document.getElementById('w-note').value.trim();
    if (it.type === 'debt') it.monthly = monthly > 0 ? monthly : 0;
    it.updated = Date.now();
    save(); closeSheet(); render(); toast('Saved');
  }

  function openTargets() {
    var t = D.wealth.targets;
    openSheet('<h3>Your plan split</h3><p class="small muted" style="margin-top:0">How you want your investments split. It should add up to 100%.</p>' +
      [['stocks', 'Stocks'], ['gold', 'Gold'], ['usd', 'USD cash']].map(function (g) {
        return '<div class="toggle-row"><span>' + g[1] + '</span><span><input class="inline-input" style="width:70px" inputmode="decimal" id="t-' + g[0] + '" value="' + t[g[0]] + '"> %</span></div>';
      }).join('') + '<button class="btn block" data-act="save-targets" style="margin-top:10px">Save</button>', { type: 'targets' });
  }
  function saveTargets() {
    var t = {}, sum = 0, bad = false;
    ['stocks', 'gold', 'usd'].forEach(function (k) { var v = P.parseNumber(document.getElementById('t-' + k).value); if (!(v >= 0)) bad = true; t[k] = v || 0; sum += t[k]; });
    if (bad) { toast('Please type numbers'); return; }
    D.wealth.targets = t; save(); closeSheet(); render();
    toast(Math.round(sum) === 100 ? 'Plan saved' : 'Saved. Note: it adds up to ' + Math.round(sum) + '%, not 100%');
  }

  // ---------- Wealth sub-tabs: Net worth / Monthly bills / Forecast / Goals ----------
  var BILL_TYPES = [['card', 'Credit card payment'], ['loan', 'Loan / installment'], ['rent', 'Rent'], ['sub', 'Subscription'], ['school', 'School / courses'], ['other', 'Other']];
  function renderWealth() {
    var t = UI.wTab || 'worth';
    var seg = '<div class="seg wseg">' + [['worth', 'Net worth'], ['monthly', 'Monthly'], ['forecast', 'Forecast'], ['goals', 'Goals']].map(function (x) {
      return '<button data-act="wtab" data-w="' + x[0] + '" class="' + (t === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
    }).join('') + '</div>';
    if (t === 'monthly') view.innerHTML = seg + monthlyHtml();
    else if (t === 'forecast') view.innerHTML = seg + forecastHtml();
    else if (t === 'goals') view.innerHTML = seg + goalsHtml();
    else { renderNetWorth(); view.innerHTML = seg + view.innerHTML; }
  }

  function monthKeyNum(k) { var p = k.split('-'); return (+p[0]) * 12 + (+p[1] - 1); }
  function billActive(b, key) { return !b.endMonth || monthKeyNum(b.endMonth) >= monthKeyNum(key); }
  function billEgp(b) { return (+b.amount || 0) * rate(b.currency || 'EGP'); }
  function debtPayers() { return D.wealth.items.filter(function (it) { return it.type === 'debt' && +it.monthly > 0; }); }

  function monthlyHtml() {
    var cur = periodKey(Date.now());
    var active = D.bills.filter(function (b) { return billActive(b, cur); });
    var ended = D.bills.filter(function (b) { return !billActive(b, cur); });
    var debts = debtPayers();
    var total = active.reduce(function (a, b) { return a + billEgp(b); }, 0) + debts.reduce(function (a, d) { return a + (+d.monthly) * rate(d.currency || 'EGP'); }, 0);
    var html = '<div class="card"><h2>Monthly expenses<small>every month</small></h2><div class="hero" style="font-size:28px">' + egpStr(total, 0) + '</div>' +
      '<div class="hero-sub">≈ $' + fmt(usd(total), 0) + ' a month · used in your Forecast and Goals</div></div>';
    html += '<div class="card" style="padding:2px 12px">';
    if (!active.length && !debts.length) html += '<div class="list-item muted small">Add your credit card payments, loans, rent and subscriptions.</div>';
    active.forEach(function (b) { html += billRow(b); });
    debts.forEach(function (d) {
      html += '<div class="list-item" data-act="edit-item" data-id="' + d.id + '"><span class="sw" style="background:#ec4647"></span><div class="grow"><div class="ellipsis">' + esc(d.name) +
        '</div><div class="tiny muted">From your debts · ' + egpStr(itemEgp(d), 0) + ' still owed</div></div><div class="amt">' + curStr(+d.monthly, d.currency || 'EGP') + '</div></div>';
    });
    html += '</div><button class="btn block" data-act="add-bill">+ Add a monthly expense</button>';
    if (ended.length) {
      html += '<div class="day-h">Finished</div><div class="card" style="padding:2px 12px">';
      ended.forEach(function (b) { html += billRow(b); });
      html += '</div>';
    }
    html += '<p class="center tiny muted">When the bank SMS for one of these arrives, put it in a "Monthly expenses" or "Not spending" category, so the Forecast does not count it twice.</p>';
    return html;
  }
  function billRow(b) {
    var meta = groupName(BILL_TYPES, b.type) + (b.endMonth ? ' · until ' + periodLabelKey(b.endMonth) : ' · no end date') + (b.note ? ' · ' + esc(b.note) : '');
    return '<div class="list-item" data-act="edit-bill" data-id="' + b.id + '"><span class="sw" style="background:#6a4ce2"></span><div class="grow"><div class="ellipsis">' + esc(b.name) +
      '</div><div class="tiny muted">' + meta + '</div></div><div class="amt">' + curStr(+b.amount || 0, b.currency || 'EGP') + (b.currency && b.currency !== 'EGP' ? '<small>' + egpStr(billEgp(b), 0) + '</small>' : '') + '</div></div>';
  }
  function periodLabelKey(k) { var p = k.split('-'); return MONTHS[+p[1] - 1] + ' ' + p[0]; }

  function openBillForm(b) {
    var isNew = !b;
    b = b || { name: '', amount: '', currency: 'EGP', type: 'card', endMonth: '', note: '' };
    var curs = ['EGP', 'USD', 'EUR', 'GBP', 'SAR', 'AED'];
    openSheet('<h3>' + (isNew ? 'Add a monthly expense' : esc(b.name)) + '</h3>' +
      '<label class="f">Name<input id="b-name" value="' + esc(b.name) + '" placeholder="e.g. CIB credit card, Car loan"></label>' +
      '<label class="f">Type<select id="b-type">' + BILL_TYPES.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === b.type ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label>' +
      '<div class="row"><label class="f grow">Amount each month<input id="b-amount" inputmode="decimal" value="' + (b.amount ? esc(b.amount) : '') + '" placeholder="0"></label>' +
      '<label class="f" style="width:100px">Currency<select id="b-cur">' + curs.map(function (c) { return '<option' + (c === (b.currency || 'EGP') ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label></div>' +
      '<label class="f">Last month you pay it (optional)<input id="b-end" type="month" value="' + esc(b.endMonth || '') + '"></label>' +
      '<label class="f">Note (optional)<input id="b-note" value="' + esc(b.note || '') + '" placeholder="e.g. 12 of 24 paid"></label>' +
      '<button class="btn block" data-act="save-bill">Save</button>' +
      (isNew ? '' : '<div class="btns"><button class="btn danger small" data-act="del-bill">Delete</button></div>'),
      { type: 'bill', id: isNew ? null : b.id });
  }
  function saveBill() {
    var name = document.getElementById('b-name').value.trim();
    var amount = P.parseNumber(document.getElementById('b-amount').value);
    if (!name) { toast('Please type a name'); return; }
    if (!(amount > 0)) { toast('Please type the monthly amount'); return; }
    var b;
    if (sheetCtx.id) b = D.bills.filter(function (x) { return x.id === sheetCtx.id; })[0];
    else { b = { id: uid() }; D.bills.push(b); }
    b.name = name; b.amount = amount; b.type = document.getElementById('b-type').value;
    b.currency = document.getElementById('b-cur').value; b.endMonth = document.getElementById('b-end').value;
    b.note = document.getElementById('b-note').value.trim();
    save(); closeSheet(); render(); toast('Saved');
  }

  // ----- Forecast -----
  // Your habits, from your sorted bank SMS: average income and average day-to-day spending
  // (everything except "Monthly expenses" categories, which the Monthly list covers).
  function habits() {
    var cur = periodKey(Date.now()), inc = [], sp = [];
    for (var i = 1; i <= 6; i++) {
      var st = monthStats(shiftKey(cur, -i));
      if (st.income > 0) inc.push(st.income);
      var v = st.spent - (st.byKind.monthly || 0);
      if (v > 0) sp.push(v);
    }
    var now = monthStats(cur), days = daysElapsed(cur), dim = daysInPeriod(cur);
    var nowVar = now.spent - (now.byKind.monthly || 0);
    var avg = function (a) { return a.reduce(function (x, y) { return x + y; }, 0) / a.length; };
    var h = {
      incomeAuto: inc.length ? avg(inc) : now.income, incomeMonths: inc.length,
      spendAvg: sp.length ? avg(sp) : nowVar / days * dim, spendMonths: sp.length,
      nowSpent: nowVar, nowDaily: nowVar / days, nowIncome: now.income, days: days, dim: dim
    };
    h.income = D.plan.income > 0 ? D.plan.income : h.incomeAuto;
    h.daily = h.spendAvg / 30.4;
    return h;
  }

  function forecast(months) {
    var h = habits(), w = wealthTotals();
    var cur = periodKey(Date.now());
    var debts = debtPayers().map(function (d) { return { left: itemEgp(d), pay: (+d.monthly) * rate(d.currency || 'EGP') }; });
    var net = w.net, rows = [];
    for (var i = 0; i <= months; i++) {
      var key = shiftKey(cur, i);
      var frac = i === 0 ? Math.max(0, (h.dim - h.days) / h.dim) : 1;   // this month: only the days still to come
      var bills = D.bills.filter(function (b) { return billActive(b, key); }).reduce(function (a, b) { return a + billEgp(b); }, 0);
      var debtPay = 0;
      debts.forEach(function (d) { var p = Math.min(d.pay, d.left); debtPay += p; });
      var income = h.income, spend = h.spendAvg;
      var cash = income - bills - debtPay - spend;        // money left over that month
      // Paying a debt lowers what you owe by the same amount, so it does not lower net worth.
      net += (cash + debtPay) * frac;
      debts.forEach(function (d) { d.left -= Math.min(d.pay, d.left) * frac; });
      rows.push({ key: key, income: income, bills: bills + debtPay, spend: spend, left: cash, net: net, partial: i === 0 });
    }
    return { h: h, w: w, rows: rows };
  }

  function forecastHtml() {
    var f = forecast(12), h = f.h, w = f.w, r0 = f.rows[0], next = f.rows[1];
    var html = '';
    html += '<div class="card"><h2>Net worth now<small>assets − debts</small></h2><div class="hero">' + (w.net < 0 ? '−' : '') + egpStr(Math.abs(w.net), 0) + '</div>' +
      '<div class="hero-sub">≈ $' + fmt(usd(w.net), 0) + ' · expected by end of ' + esc(periodLabelKey(r0.key)) + ': ' + egpStr(r0.net, 0) + '</div>' +
      '<div class="stats3" style="grid-template-columns:1fr 1fr">' +
      '<div class="stat"><div class="k">Monthly income</div><div class="v">' + egpStr(h.income, 0) + '</div><div class="v2">' + (D.plan.income > 0 ? 'typed by you' : h.incomeMonths ? 'average of ' + h.incomeMonths + ' month' + (h.incomeMonths > 1 ? 's' : '') : 'this month so far') + ' · <a href="#" data-act="edit-income">change</a></div></div>' +
      '<div class="stat"><div class="k">Monthly expenses</div><div class="v">' + egpStr(next.bills, 0) + '</div><div class="v2">from the Monthly list</div></div>' +
      '<div class="stat"><div class="k">Day-to-day spending</div><div class="v">' + egpStr(h.spendAvg, 0) + '</div><div class="v2">≈ ' + egpStr(h.daily, 0) + ' a day' + (h.spendMonths ? ', ' + h.spendMonths + '-month average' : '') + '</div></div>' +
      '<div class="stat"><div class="k">Left each month</div><div class="v">' + (next.left < 0 ? '−' : '') + egpStr(Math.abs(next.left), 0) + '</div><div class="v2">≈ $' + fmt(usd(next.left), 0) + '</div></div>' +
      '</div>' +
      '<p class="tiny muted" style="margin:10px 0 0">This month so far: ' + egpStr(h.nowSpent, 0) + ' spent, ' + egpStr(h.nowDaily, 0) + ' a day' +
      (h.nowDaily > h.daily * 1.1 ? ' <span class="tag bad">above your usual ' + egpStr(h.daily, 0) + '</span>' : h.nowDaily < h.daily * 0.9 ? ' <span class="tag good">below your usual</span>' : '') + '.</p></div>';

    // chart: net worth over the next 12 months
    var pts = f.rows, vals = pts.map(function (r) { return r.net; }).concat([w.net]);
    var lo = Math.min.apply(null, vals.concat([0])), hi = Math.max.apply(null, vals.concat([1]));
    var W = 340, H = 150, padL = 6, padR = 6, padT = 14, padB = 6;
    var x = function (i) { return padL + i * (W - padL - padR) / (pts.length - 1); };
    var y = function (v) { return padT + (hi - v) / (hi - lo || 1) * (H - padT - padB); };
    var line = pts.map(function (r, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(r.net).toFixed(1); }).join(' ');
    var area = line + ' L' + x(pts.length - 1).toFixed(1) + ' ' + y(Math.max(lo, 0)).toFixed(1) + ' L' + x(0).toFixed(1) + ' ' + y(Math.max(lo, 0)).toFixed(1) + ' Z';
    var sel = UI.fSel != null ? UI.fSel : pts.length - 1;
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="fchart" preserveAspectRatio="none">' +
      (lo < 0 ? '<line x1="0" x2="' + W + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" stroke="#9c9c9c" stroke-dasharray="4 3"/>' : '') +
      '<path d="' + area + '" fill="#cce3fd" opacity=".6"/><path d="' + line + '" fill="none" stroke="#1b64be" stroke-width="2.5" stroke-linejoin="round"/>' +
      pts.map(function (r, i) { return '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(r.net).toFixed(1) + '" r="' + (i === sel ? 5 : 3) + '" fill="' + (i === sel ? '#0e3d7e' : '#1b64be') + '" stroke="#fff" stroke-width="2"/>'; }).join('') +
      '</svg>';
    var hits = '<div class="fhits">' + pts.map(function (r, i) { return '<div data-act="f-sel" data-i="' + i + '"></div>'; }).join('') + '</div>';
    var s = pts[sel];
    html += '<div class="card"><h2>Net worth forecast<small>next 12 months</small></h2><div class="fwrap">' + svg + hits + '</div>' +
      '<div class="xlab">' + pts.map(function (r, i) { return '<span>' + (i % 2 === 0 ? MONTHS[+r.key.split('-')[1] - 1] : '') + '</span>'; }).join('') + '</div>' +
      '<div class="chart-cap"><b>End of ' + esc(periodLabelKey(s.key)) + ':</b> ' + egpStr(s.net, 0) + ' (≈ $' + fmt(usd(s.net), 0) + '). Tap a point.</div>';
    // table
    html += '<table class="mtable"><thead><tr><th>Month</th><th class="num">In</th><th class="num">Bills</th><th class="num">Spending</th><th class="num">Net worth</th></tr></thead><tbody>' +
      pts.slice(0, 7).map(function (r) {
        return '<tr><td>' + MONTHS[+r.key.split('-')[1] - 1] + (r.partial ? '*' : '') + '</td><td class="num">' + fmtShort(r.income) + '</td><td class="num">' + fmtShort(r.bills) + '</td><td class="num">' + fmtShort(r.spend) + '</td><td class="num"><b>' + fmtShort(r.net) + '</b></td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="tiny muted" style="margin:6px 0 0">* This month counts only the days still to come. The forecast assumes your income and day-to-day spending stay at their averages, monthly expenses stop on their end month, and debt payments lower what you owe. Asset prices are kept as they are today.</p></div>';
    return html;
  }

  function openIncomeForm() {
    var h = habits();
    openSheet('<h3>Monthly income for the forecast</h3><p class="small muted" style="margin-top:0">Leave it empty to use the average of your sorted income: ' + egpStr(h.incomeAuto, 0) + '.</p>' +
      '<label class="f">Monthly income in EGP<input id="p-income" inputmode="decimal" value="' + (D.plan.income > 0 ? D.plan.income : '') + '" placeholder="Automatic"></label>' +
      '<button class="btn block" data-act="save-income">Save</button>', { type: 'income' });
  }

  // ----- Goals: big purchases -----
  function goalPlan() {
    var f = forecast(1), w = f.w;
    var monthly = Math.max(0, f.rows[1].left);
    var pool = Math.max(0, w.assets) * (D.plan.goalSavingsPct / 100);
    var totalPct = D.goals.reduce(function (a, g) { return a + (+g.pct || 0); }, 0);
    var list = D.goals.map(function (g) {
      var price = (+g.price || 0) * rate(g.currency || 'EGP');
      var share = (+g.pct || 0) / 100;
      var now = Math.min(price, pool * share);
      var per = monthly * share;
      var left = price - now;
      var months = left <= 0 ? 0 : per > 0 ? Math.ceil(left / per) : null;
      return { g: g, price: price, now: now, per: per, months: months, eta: months == null ? null : shiftKey(periodKey(Date.now()), months) };
    });
    return { list: list, monthly: monthly, pool: pool, totalPct: totalPct, w: w };
  }

  function goalsHtml() {
    var gp = goalPlan();
    var html = '<div class="card"><h2>Big purchases<small>saved from savings + future income</small></h2>' +
      '<div class="stats3" style="grid-template-columns:1fr 1fr">' +
      '<div class="stat"><div class="k">From current savings</div><div class="v">' + egpStr(gp.pool, 0) + '</div><div class="v2">' + D.plan.goalSavingsPct + '% of your assets · <a href="#" data-act="edit-goal-pool">change</a></div></div>' +
      '<div class="stat"><div class="k">From income each month</div><div class="v">' + egpStr(gp.monthly, 0) + '</div><div class="v2">what is left after bills and spending</div></div></div>' +
      (gp.totalPct > 100 ? '<div class="warn-note" style="margin-top:10px">Your goals add up to ' + Math.round(gp.totalPct) + '%. Keep the total at 100% or less.</div>'
        : gp.totalPct < 100 && D.goals.length ? '<p class="tiny muted" style="margin:8px 0 0">' + Math.round(100 - gp.totalPct) + '% is not given to any goal yet.</p>' : '') + '</div>';
    if (!D.goals.length) html += '<div class="card empty">No goals yet. Add something you want to buy, like a car or a trip, and give it a share (%).</div>';
    gp.list.forEach(function (x) {
      var p = x.price > 0 ? Math.min(100, x.now / x.price * 100) : 0;
      var done = x.months === 0;
      html += '<div class="card" data-act="edit-goal" data-id="' + x.g.id + '"><h2>' + esc(x.g.name) + '<small>' + (+x.g.pct || 0) + '% share</small></h2>' +
        '<div class="row"><div class="grow"><b>' + egpStr(x.now, 0) + '</b> <span class="muted small">of ' + egpStr(x.price, 0) + (x.g.currency && x.g.currency !== 'EGP' ? ' (' + curStr(+x.g.price, x.g.currency) + ')' : '') + '</span></div>' +
        '<span class="tag ' + (done ? 'good' : x.months == null ? 'bad' : 'info') + '">' + (done ? 'Ready to buy' : x.months == null ? 'No money left each month' : 'in ' + x.months + ' month' + (x.months > 1 ? 's' : '')) + '</span></div>' +
        '<div class="track" style="margin-top:8px"><div class="fill" style="width:' + p.toFixed(1) + '%;background:#00b894"></div></div>' +
        '<div class="sub small muted" style="margin-top:6px">' + (done ? 'Covered by your savings share.' : egpStr(x.per, 0) + ' a month from income' + (x.eta ? ' · ready around ' + esc(periodLabelKey(x.eta)) : '')) + '</div></div>';
    });
    html += '<button class="btn block" data-act="add-goal">+ Add a big purchase</button>' +
      '<p class="center tiny muted">Each goal gets its share (%) of your current savings now, and the same share of what is left from your income every month.</p>';
    return html;
  }

  function openGoalForm(g) {
    var isNew = !g;
    g = g || { name: '', price: '', currency: 'EGP', pct: '' };
    openSheet('<h3>' + (isNew ? 'Add a big purchase' : esc(g.name)) + '</h3>' +
      '<label class="f">What do you want to buy?<input id="g-name" value="' + esc(g.name) + '" placeholder="e.g. Car, Trip, Laptop"></label>' +
      '<div class="row"><label class="f grow">Price<input id="g-price" inputmode="decimal" value="' + (g.price ? esc(g.price) : '') + '" placeholder="0"></label>' +
      '<label class="f" style="width:100px">Currency<select id="g-cur">' + ['EGP', 'USD', 'EUR'].map(function (c) { return '<option' + (c === (g.currency || 'EGP') ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label></div>' +
      '<label class="f">Share for this goal (%)<input id="g-pct" inputmode="decimal" value="' + (g.pct ? esc(g.pct) : '') + '" placeholder="e.g. 40"></label>' +
      '<button class="btn block" data-act="save-goal">Save</button>' +
      (isNew ? '' : '<div class="btns"><button class="btn ghost small" data-act="del-goal" data-bought="1">I bought it</button><button class="btn danger small" data-act="del-goal">Delete</button></div>'),
      { type: 'goal', id: isNew ? null : g.id });
  }
  function saveGoal() {
    var name = document.getElementById('g-name').value.trim();
    var price = P.parseNumber(document.getElementById('g-price').value);
    var pct = P.parseNumber(document.getElementById('g-pct').value);
    if (!name) { toast('Please type a name'); return; }
    if (!(price > 0)) { toast('Please type the price'); return; }
    if (!(pct >= 0)) pct = 0;
    var g;
    if (sheetCtx.id) g = D.goals.filter(function (x) { return x.id === sheetCtx.id; })[0];
    else { g = { id: uid() }; D.goals.push(g); }
    g.name = name; g.price = price; g.currency = document.getElementById('g-cur').value; g.pct = pct;
    save(); closeSheet(); render();
    var tot = D.goals.reduce(function (a, x) { return a + (+x.pct || 0); }, 0);
    toast(tot > 100 ? 'Saved. Your goals add up to ' + Math.round(tot) + '%' : 'Saved');
  }
  function openGoalPool() {
    openSheet('<h3>Savings used for goals</h3><p class="small muted" style="margin-top:0">How much of your current assets can go to your big purchases. 100% uses all of them; 0% means goals are paid only from future income.</p>' +
      '<label class="f">Share of current assets (%)<input id="g-pool" inputmode="decimal" value="' + D.plan.goalSavingsPct + '"></label>' +
      '<button class="btn block" data-act="save-goal-pool">Save</button>', { type: 'pool' });
  }

  // ----- Import from a CSV saved from Google Sheets -----
  function parseCsv(text) {
    var rows = [], row = [], cell = '', q = false;
    text = String(text || '').replace(/^﻿/, '');
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function cellNumber(c) {
    var t = P.normDigits(c || '').replace(/(EGP|USD|GBP|EUR|LE|L\.E\.|جم|جنيه|\$|£|€)/gi, '').trim();
    if (!/\d/.test(t) || /[A-Za-z؀-ۿ]/.test(t)) return NaN;
    return P.parseNumber(t);
  }
  function guessItem(label, rowText) {
    var l = (label + ' ' + rowText).toLowerCase();
    var debt = /loan|debt|owe|credit|installment|instal|قرض|قسط|دين|مديونية/.test(l);
    var group = debt ? (/credit|card|بطاقة/.test(l) ? 'card' : 'installments')
      : /gold|ذهب/.test(l) ? 'gold' : /btc|bitcoin|crypto|eth|usdt/.test(l) ? 'crypto'
      : /ibkr|thndr|stock|share|etf|سهم|أسهم|اسهم/.test(l) ? 'stocks' : /usd|dollar|\$|دولار/.test(l) ? 'usd'
      : /egp|cash|saving|certificate|deposit|شهادة|وديعة/.test(l) ? 'egp' : 'other';
    return { type: debt ? 'debt' : 'asset', group: group };
  }
  window.onSheetFile = function (text) {
    if (text == null) return;
    var rows = parseCsv(text), found = [];
    rows.forEach(function (r) {
      var labelIdx = -1;
      for (var i = 0; i < r.length; i++) { var c = (r[i] || '').trim(); if (c && isNaN(cellNumber(c))) { labelIdx = i; break; } }
      if (labelIdx < 0) return;
      var val = NaN;
      for (var j = labelIdx + 1; j < r.length; j++) { var v = cellNumber(r[j]); if (!isNaN(v)) { val = v; break; } }
      if (isNaN(val)) return;
      var label = r[labelIdx].trim(), rowText = r.join(' ');
      if (/^(total|sum|grand total|net worth|المجموع|الإجمالي|الاجمالي)$/i.test(label)) return;
      var coins = /\b(btc|eth|usdt|sol|bnb|coins?|grams?|gm|g)\b|جرام/i.test(rowText.replace(label, ''));
      var currency = /usd|\$|dollar|دولار/i.test(rowText) ? 'USD' : /gbp|£|pound|استرليني/i.test(rowText) ? 'GBP' : /eur|€/i.test(rowText) ? 'EUR' : 'EGP';
      var match = D.wealth.items.filter(function (it) { return it.name.trim().toLowerCase() === label.toLowerCase(); })[0];
      var g = guessItem(label, rowText);
      found.push({ label: label, amount: Math.abs(val), currency: match && !/usd|\$|gbp|£|eur|€|egp|جم/i.test(rowText) ? (match.currency || 'EGP') : currency, match: match ? match.id : null, type: match ? match.type : g.type, group: match ? match.group : g.group, on: !coins, coins: coins });
    });
    if (!found.length) { toast('No name + number rows found in that file'); return; }
    UI.importRows = found;
    openImportSheet();
  };
  function openImportSheet() {
    var rows = UI.importRows;
    openSheet('<h3>Import from your sheet</h3><p class="small muted" style="margin-top:0">' + rows.length + ' rows found. Rows with the same name as one of your assets or debts update it; the rest are added as new. Untick anything you do not want.</p>' +
      '<div class="card" style="padding:2px 4px;box-shadow:none;border:1px solid var(--line)">' + rows.map(function (r, i) {
        var what = r.match ? 'Updates "' + esc(r.label) + '"' : 'New ' + (r.type === 'debt' ? 'debt · ' + groupName(DEBT_GROUPS, r.group) : 'asset · ' + groupName(ASSET_GROUPS, r.group));
        if (r.coins) what += ' · <b>looks like coins or grams, not money</b>. Put its value in EGP or USD in the sheet';
        return '<div class="list-item"><button class="cb-btn" data-act="imp-toggle" data-i="' + i + '">' + checkBox(r.on) + '</button><div class="grow"><div class="ellipsis">' + esc(r.label) + '</div><div class="tiny muted">' + what + '</div></div>' +
          '<div class="amt">' + curStr(r.amount, r.currency) + '</div></div>';
      }).join('') + '</div><button class="btn block" data-act="imp-do" style="margin-top:10px">Import ' + rows.filter(function (r) { return r.on; }).length + ' rows</button>', { type: 'import' });
  }
  function doImport() {
    var n = 0;
    UI.importRows.forEach(function (r) {
      if (!r.on) return;
      var it = r.match ? D.wealth.items.filter(function (x) { return x.id === r.match; })[0] : null;
      if (!it) { it = { id: uid(), type: r.type, group: r.group, name: r.label, note: 'from sheet' }; D.wealth.items.push(it); }
      it.amount = r.amount; it.currency = r.currency; it.updated = Date.now(); n++;
    });
    UI.importRows = null;
    save(); closeSheet(); UI.wTab = 'worth'; render(); toast(n + ' updated from your sheet');
  }
  function pickSheet() {
    if (hasAndroid) { window.Android.pickSheetFile(); return; }
    var i = document.createElement('input'); i.type = 'file';
    i.onchange = function () { var r = new FileReader(); r.onload = function () { window.onSheetFile(r.result); }; r.readAsText(i.files[0]); };
    i.click();
  }

  // ---------- Settings ----------
  function renderSettings() {
    var s = D.settings;
    var senders = Object.keys(D.senders).sort(function (a, b) { return D.senders[b].count - D.senders[a].count; });
    var html = '';
    html += '<div class="card"><h2>Exchange rates<small>you update these</small></h2>' +
      '<p class="small muted" style="margin-top:0">Dollar income and spending are shown in both USD and EGP using this rate.</p>' +
      ['USD', 'EUR', 'GBP', 'SAR', 'AED'].map(function (c) {
        return '<div class="toggle-row"><span>1 ' + c + ' =</span><span><input class="inline-input" inputmode="decimal" data-rate="' + c + '" value="' + (s.rates[c] || '') + '"> EGP</span></div>';
      }).join('') + '<button class="btn block" data-act="save-rates" style="margin-top:8px">Save rates</button></div>';

    html += '<div class="card"><h2>Bank SMS</h2>' +
      (hasAndroid && !window.Android.hasSmsPermission() ? '<div class="warn-note">SMS access is off. <a href="#" data-act="ask-sms">Turn it on</a></div>' : '') +
      '<p class="small muted" style="margin-top:0">Senders that sent transaction messages. Switch off any that are not your bank.</p>' +
      (senders.length ? senders.map(function (a) {
        return '<label class="toggle-row"><span>' + esc(a) + ' <span class="muted small">· ' + D.senders[a].count + ' transactions</span></span><input type="checkbox" data-sender="' + esc(a) + '"' + (D.senders[a].on !== false ? ' checked' : '') + ' style="width:22px;height:22px"></label>';
      }).join('') : '<p class="small">No bank messages read yet.</p>') +
      '<div class="btns"><button class="btn ghost small" data-act="scan-new">Check for new SMS</button><button class="btn ghost small" data-act="rescan-all">Re-read all SMS</button></div>' +
      '<p class="tiny muted">Re-read all adds anything missed (for example after switching a sender on). Your categories are kept.</p></div>';

    html += '<div class="card"><h2>Month</h2><div class="toggle-row"><span>My month starts on day</span><span><input class="inline-input" style="width:70px" inputmode="numeric" data-set="startDay" value="' + s.startDay + '"></span></div>' +
      '<p class="tiny muted">Use 1 for calendar months, or your salary day (for example 25) so each month runs salary to salary.</p>' +
      '<div class="toggle-row"><span>A "small purchase" is under</span><span>EGP <input class="inline-input" inputmode="decimal" data-set="smallLimit" value="' + s.smallLimit + '"></span></div></div>';

    html += '<div class="card"><h2>Dashboard<small>show, hide, reorder</small></h2>' + s.cards.map(function (c, i) {
      var on = s.hiddenCards.indexOf(c) < 0;
      return '<div class="toggle-row"><label class="row grow"><input type="checkbox" data-card="' + c + '"' + (on ? ' checked' : '') + ' style="width:22px;height:22px"> ' + CARD_NAMES[c] + '</label>' +
        '<span><button class="btn ghost small" data-act="card-up" data-i="' + i + '"' + (i === 0 ? ' disabled' : '') + '>▲</button> <button class="btn ghost small" data-act="card-down" data-i="' + i + '"' + (i === s.cards.length - 1 ? ' disabled' : '') + '>▼</button></span></div>';
    }).join('') + '</div>';

    html += '<div class="card"><h2>Backup</h2><p class="small muted" style="margin-top:0">Your data lives only inside this app. If you uninstall it or change phones, it is gone unless you keep a backup file. Save one to Google Drive or Downloads now and then.</p>' +
      '<div class="btns"><button class="btn small" data-act="backup">Save a backup file</button><button class="btn ghost small" data-act="restore">Restore from a file</button></div></div>';

    html += '<div class="card"><h2>Privacy</h2><p class="small" style="margin:0">This app has no internet permission. It reads SMS only on this phone and stores everything in its own private storage. ' +
      D.tx.length + ' transactions stored.</p><div class="btns"><button class="btn danger small" data-act="wipe">Erase all data in this app</button></div></div>';
    var ver = ''; try { ver = hasAndroid && window.Android.appVersion ? window.Android.appVersion() : ''; } catch (e) {}
    html += '<p class="center tiny muted">My Spending · version ' + esc(ver || APP_VERSION) + '</p>';
    view.innerHTML = html;
  }

  // ---------- SMS reading ----------
  var SAMPLE = [
    ['NBE', 'تم خصم 670 جم من بطاقة الائتمان رقم 1111  عند PAYMOBMEAT PART يوم 11-25 الساعة 19:40 المتاح 1109.24 جم للمزيد اتصل ب 19623.', -1],
    ['CIB', 'تم خصم مبلغ  EGP 545.03 من بطاقة الخصم المباشر المنتهية بـ **2222 عند ZOOBA في 20/11/26 12:21 ، الرصيد المتاح 9813.78 EGP', -5],
    ['CIB', 'تم خصم مبلغ  EGP 1,240.50 من بطاقة الخصم المباشر المنتهية بـ **2222 عند CARREFOUR MAADI في 18/11/26 18:02 ، الرصيد المتاح 9000.00 EGP', -7],
    ['CIB', 'تم خصم مبلغ  EGP 85.00 من بطاقة الخصم المباشر المنتهية بـ **2222 عند UBER في 17/11/26 09:10 ، الرصيد المتاح 8900.00 EGP', -8],
    ['NBE', 'تم خصم 95 جم من بطاقة الائتمان رقم 1111  عند STARBUCKS يوم 11-15 الساعة 10:00 المتاح 1000 جم', -10],
    ['NBE', 'تم خصم 120 جم من بطاقة الائتمان رقم 1111  عند STARBUCKS يوم 11-12 الساعة 10:00 المتاح 1000 جم', -13],
    ['CIB', 'تم إضافة مبلغ USD 400.00 إلى حسابك رقم 3333 في 10/11/26 الرصيد المتاح USD 900.00', -15],
    ['CIB', 'تم خصم مبلغ  EGP 2,100.00 من بطاقة الخصم المباشر المنتهية بـ **2222 عند ZARA في 08/11/26 12:21 ، الرصيد المتاح 7000.00 EGP', -17],
    ['NBE', 'تم خصم 640 جم من بطاقة الائتمان رقم 1111  عند PAYMOBMEAT PART يوم 10-25 الساعة 19:40 المتاح 2000 جم', -31],
    ['CIB', 'تم خصم مبلغ  EGP 900.00 من بطاقة الخصم المباشر المنتهية بـ **2222 عند CARREFOUR MAADI في 20/10/26 18:02 ، الرصيد المتاح 9000.00 EGP', -36],
    ['CIB', 'تم خصم مبلغ  EGP 760.00 من بطاقة الخصم المباشر المنتهية بـ **2222 عند SEOUDI MARKET ZAMALEK في 19/11/26 20:10 ، الرصيد المتاح 8000.00 EGP', -6],
    ['NBE', 'تم خصم 430 جم من بطاقة الائتمان رقم 1111  عند SEOUDI SUPERMARKET يوم 11-03 الساعة 13:00 المتاح 1500 جم', -22],
    ['CIB', 'رمز التحقق 123456 لعملية بمبلغ 500 جم', -2],
    ['Vodafone', 'تم شحن رصيدك بمبلغ 50 جنيه', -3]
  ];
  function readSmsSince(since) {
    if (hasAndroid) {
      try { return JSON.parse(window.Android.readSms(since) || '[]'); } catch (e) { return []; }
    }
    return SAMPLE.map(function (s, i) { return { id: i + 1, address: s[0], body: s[1], date: Date.now() + s[2] * 864e5 - i * 3600e3 }; })
      .concat(window.__testSms || [])
      .filter(function (m) { return m.date > since; });
  }

  function defaultSenderOn(address) { var b = P.senderBank(address); return b === 'CIB' || b === 'NBE'; }

  function scan(full) {
    var since = full ? 0 : (D.settings.lastSmsDate || 0);
    var msgs = readSmsSince(since);
    var have = {};
    D.tx.forEach(function (t) { if (t.smsId != null) have[t.smsId] = 1; });
    if (full) Object.keys(D.senders).forEach(function (a) { D.senders[a].count = 0; });
    var added = 0, maxDate = D.settings.lastSmsDate || 0;
    msgs.forEach(function (m) {
      maxDate = Math.max(maxDate, m.date);
      var r = P.parseSms(m.body, m.address, m.date);
      if (!r) return;
      var a = m.address || 'Unknown';
      if (!D.senders[a]) D.senders[a] = { on: defaultSenderOn(a), count: 0 };
      D.senders[a].count++;
      var key = 's' + m.id;
      if (have[key]) return;
      var t = {
        id: key, smsId: key, sender: a, raw: m.body, date: m.date, dir: r.dir, amount: r.amount, currency: r.currency,
        merchant: r.merchant, bank: r.bank, card: r.card, cardType: r.cardType, kind: r.kind, cat: null
      };
      t.cat = autoCat(t);
      D.tx.push(t); have[key] = 1;
      if (D.senders[a].on !== false) added++;
    });
    D.settings.lastSmsDate = maxDate;
    save();
    return added;
  }

  function doScan(full, quiet) {
    if (hasAndroid && !window.Android.hasSmsPermission()) { if (!quiet) toast('SMS access is off'); return; }
    var n = scan(full);
    if (!quiet || n) toast(n ? n + ' new transaction' + (n > 1 ? 's' : '') + ' found' : 'No new bank transactions');
    render();
  }

  function firstScan() {
    var n = scan(true);
    D.settings.onboarded = true;
    save();
    var u = unsortedCount();
    toast(n + ' transactions found');
    if (u) { UI.tab = 'tx'; UI.txMode = 'sort'; }
    render();
  }

  // ---------- Callbacks from Android ----------
  window.onSmsPermission = function (granted, canAskAgain) {
    if (granted) { if (!D.settings.onboarded) firstScan(); else doScan(false); return; }
    openSheet('<h3>SMS access was not given</h3>' +
      '<p class="small">The app needs SMS access to read your bank messages. Nothing leaves your phone.</p>' +
      '<p class="small">If Android says <b>"Restricted setting"</b> or the permission is greyed out:</p>' +
      '<ol class="small"><li>Tap <b>Open app settings</b> below.</li><li>Tap the <b>⋮</b> menu at the top right, then <b>Allow restricted settings</b>, and confirm.</li>' +
      '<li>Tap <b>Permissions › SMS › Allow</b>.</li><li>Come back to this app.</li></ol>' +
      '<div class="btns"><button class="btn" data-act="open-settings">Open app settings</button>' +
      (canAskAgain ? '<button class="btn ghost" data-act="ask-sms">Ask again</button>' : '') + '</div>', { type: 'perm' });
  };
  window.onAppResume = function () {
    if (!D || !D.settings.onboarded) { if (UI.tab === 'home') render(); return; }
    if (hasAndroid && window.Android.hasSmsPermission()) doScan(false, true);
    if (sheetCtx && sheetCtx.type === 'perm' && hasAndroid && window.Android.hasSmsPermission()) closeSheet();
  };
  window.onBack = function () {
    if (!sheetWrap.hidden) { saveNoteFromSheet(); closeSheet(); render(); return true; }
    if (UI.tab !== 'home') { UI.tab = 'home'; render(); return true; }
    return false;
  };
  window.onExportDone = function (ok) { toast(ok ? 'Backup saved' : 'Backup not saved'); };
  window.onImportDone = function (text) {
    if (text == null) return;
    try {
      var d = JSON.parse(text);
      if (d.app !== 'my-spending' || !d.data || !d.data.tx) throw new Error('bad');
      D = migrate(d.data);
      D.settings.onboarded = true;
      saveNow();
      toast('Restored ' + D.tx.length + ' transactions');
      closeSheet(); render();
    } catch (e) { toast('That file is not a My Spending backup'); }
  };

  function backup() {
    var json = JSON.stringify({ app: 'my-spending', v: 1, savedAt: new Date().toISOString(), data: D });
    var d = new Date();
    var name = 'my-spending-backup-' + d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + '.json';
    if (hasAndroid) window.Android.exportBackup(json, name);
    else {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = name; a.click();
    }
  }
  function restore() {
    if (hasAndroid) { window.Android.importBackup(); return; }
    var i = document.createElement('input'); i.type = 'file';
    i.onchange = function () { var r = new FileReader(); r.onload = function () { window.onImportDone(r.result); }; r.readAsText(i.files[0]); };
    i.click();
  }

  // ---------- Events ----------
  document.addEventListener('click', function (e) {
    var tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) { UI.tab = tabBtn.dataset.tab; render(); window.scrollTo(0, 0); return; }
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.dataset.act;
    if (el.tagName === 'A') e.preventDefault();
    switch (act) {
      case 'month-prev': UI.month = shiftKey(UI.month, -1); UI.trendSel = UI.daySel = UI.monthSel = null; render(); break;
      case 'month-next': UI.month = shiftKey(UI.month, 1); UI.trendSel = UI.daySel = UI.monthSel = null; render(); break;
      case 'close-sheet': saveNoteFromSheet(); closeSheet(); render(); break;
      case 'ask-sms':
        closeSheet();
        if (hasAndroid) window.Android.requestSmsPermission(); else window.onSmsPermission(true, true);
        break;
      case 'open-settings': if (hasAndroid) window.Android.openAppSettings(); break;
      case 'first-scan': firstScan(); break;
      case 'go-sort': UI.tab = 'tx'; UI.txMode = 'sort'; render(); window.scrollTo(0, 0); break;
      case 'txmode': UI.txMode = el.dataset.m; render(); break;
      case 'trend-sel': UI.trendSel = +el.dataset.i; render(); break;
      case 'pick-color':
        sheetCtx.color = el.dataset.c;
        [].forEach.call(document.querySelectorAll('.swatch'), function (b) { b.classList.toggle('on', b === el); });
        break;
      case 'pick-account': document.getElementById('f-account').value = el.dataset.a; break;
      case 'wtab': UI.wTab = el.dataset.w; UI.fSel = null; render(); window.scrollTo(0, 0); break;
      case 'add-bill': openBillForm(null); break;
      case 'edit-bill': openBillForm(D.bills.filter(function (x) { return x.id === el.dataset.id; })[0]); break;
      case 'save-bill': saveBill(); break;
      case 'del-bill':
        if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Tap again to delete'; break; }
        D.bills = D.bills.filter(function (x) { return x.id !== sheetCtx.id; }); save(); closeSheet(); render(); break;
      case 'f-sel': UI.fSel = +el.dataset.i; render(); break;
      case 'edit-income': openIncomeForm(); break;
      case 'save-income': { var iv = P.parseNumber(document.getElementById('p-income').value); D.plan.income = iv > 0 ? iv : 0; save(); closeSheet(); render(); toast('Saved'); break; }
      case 'add-goal': openGoalForm(null); break;
      case 'edit-goal': openGoalForm(D.goals.filter(function (x) { return x.id === el.dataset.id; })[0]); break;
      case 'save-goal': saveGoal(); break;
      case 'del-goal': {
        var bought = el.dataset.bought === '1';
        if (!bought && el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Tap again to delete'; break; }
        D.goals = D.goals.filter(function (x) { return x.id !== sheetCtx.id; }); save(); closeSheet(); render();
        toast(bought ? 'Congrats! If you pay in installments, add it under Debts or Monthly.' : 'Deleted'); break;
      }
      case 'edit-goal-pool': openGoalPool(); break;
      case 'save-goal-pool': { var gv = P.parseNumber(document.getElementById('g-pool').value); if (!(gv >= 0 && gv <= 100)) { toast('Use a number from 0 to 100'); break; } D.plan.goalSavingsPct = gv; save(); closeSheet(); render(); break; }
      case 'import-sheet': pickSheet(); break;
      case 'imp-toggle': UI.importRows[+el.dataset.i].on = !UI.importRows[+el.dataset.i].on; openImportSheet(); break;
      case 'imp-do': doImport(); break;
      case 'month-sel': UI.monthSel = +el.dataset.i; render(); break;
      case 'go-wealth': UI.tab = 'wealth'; render(); window.scrollTo(0, 0); break;
      case 'add-item': openItemForm(null, el.dataset.type); break;
      case 'edit-item': openItemForm(D.wealth.items.filter(function (x) { return x.id === el.dataset.id; })[0]); break;
      case 'save-item': saveItem(); break;
      case 'del-item':
        if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Tap again to delete'; break; }
        D.wealth.items = D.wealth.items.filter(function (x) { return x.id !== sheetCtx.id; }); save(); closeSheet(); render(); break;
      case 'edit-targets': openTargets(); break;
      case 'save-targets': saveTargets(); break;
      case 'day-sel': UI.daySel = UI.daySel === +el.dataset.i ? null : +el.dataset.i; render(); break;
      case 'cat-tx': {
        var c = catById(el.dataset.id);
        UI.tab = 'tx'; UI.txMode = c ? 'all' : 'sort'; UI.search = c ? c.name : ''; render(); window.scrollTo(0, 0); break;
      }
      case 'sort-group': openSortGroup(el.dataset.key); break;
      case 'open-filter': openFilter(); break;
      case 'apply-filter':
        UI.flt = { from: document.getElementById('ff-from').value, to: document.getElementById('ff-to').value,
          min: document.getElementById('ff-min').value.trim(), max: document.getElementById('ff-max').value.trim(),
          minCount: document.getElementById('ff-count').value.trim(), sort: document.getElementById('ff-sort').value };
        UI.sel = {}; closeSheet(); render(); break;
      case 'clear-filter': UI.flt = { from: '', to: '', min: '', max: '', minCount: '', sort: 'newest' }; UI.sel = {}; closeSheet(); render(); break;
      case 'sort-scope': UI.sortScope = el.dataset.s; UI.sel = {}; render(); break;
      case 'sel-tx': if (UI.sel[el.dataset.id]) delete UI.sel[el.dataset.id]; else UI.sel[el.dataset.id] = 1; refreshSortBody(); break;
      case 'sel-group': {
        var gg = groupTx(sortList()).filter(function (x) { return x.key === el.dataset.key; })[0];
        if (gg) {
          var allOn = gg.ids.every(function (id) { return UI.sel[id]; });
          gg.ids.forEach(function (id) { if (allOn) delete UI.sel[id]; else UI.sel[id] = 1; });
        }
        refreshSortBody(); break;
      }
      case 'sel-all': {
        var lst = sortList(), every = lst.every(function (t) { return UI.sel[t.id]; });
        lst.forEach(function (t) { if (every) delete UI.sel[t.id]; else UI.sel[t.id] = 1; });
        refreshSortBody(); break;
      }
      case 'sel-clear': UI.sel = {}; refreshSortBody(); break;
      case 'sort-selected': openSortSelected(); break;
      case 'new-kw': openKwForm(null); break;
      case 'edit-kw': openKwForm(D.kw.filter(function (x) { return x.id === el.dataset.id; })[0]); break;
      case 'save-kw': saveKw(); break;
      case 'del-kw': D.kw = D.kw.filter(function (x) { return x.id !== sheetCtx.id; }); save(); closeSheet(); render(); toast('Rule deleted'); break;
      case 'group-one-by-one': {
        var key = el.dataset.key;
        var first = visibleTx().filter(function (t) { return !t.cat && (t.dir + '|' + P.merchantKey(t.merchant)) === key; })
          .sort(function (a, b) { return b.date - a.date; })[0];
        if (first) { var rem = document.getElementById('remember'); openTx(first.id); if (rem) document.getElementById('remember').checked = false; }
        break;
      }
      case 'open-tx': openTx(el.dataset.id); break;
      case 'pick-cat': {
        var remember = (document.getElementById('remember') || {}).checked;
        var ctx = sheetCtx;
        if (ctx.type === 'multi') { sortSelectedInto(el.dataset.id); closeSheet(); render(); }
        else if (ctx.type === 'group') { applyCategoryToGroup(ctx.key, el.dataset.id, remember); closeSheet(); render(); }
        else if (ctx.type === 'tx') {
          saveNoteFromSheet();
          var t = txById(ctx.id);
          t.cat = el.dataset.id;
          var extra = 0;
          if (remember) {
            D.rules[ruleKey(t.dir, t.merchant)] = t.cat;
            var mk = P.merchantKey(t.merchant);
            D.tx.forEach(function (x) { if (!x.cat && x.dir === t.dir && P.merchantKey(x.merchant) === mk) { x.cat = t.cat; extra++; } });
          }
          save(); closeSheet(); render();
          toast('Sorted into ' + catById(t.cat).name + (extra ? ', plus ' + extra + ' more from ' + t.merchant : ''));
        }
        break;
      }
      case 'new-cat-inline': openCatForm(null, sheetCtx && sheetCtx.dir ? sheetCtx.dir : (sheetCtx && sheetCtx.id ? (txById(sheetCtx.id) || {}).dir : 'out') || 'out'); break;
      case 'uncat-tx': { var t2 = txById(sheetCtx.id); t2.cat = null; save(); closeSheet(); render(); break; }
      case 'edit-tx': saveNoteFromSheet(); openTxForm(txById(sheetCtx.id)); break;
      case 'del-tx': {
        var t3 = txById(sheetCtx.id);
        if (t3.manual) D.tx = D.tx.filter(function (x) { return x.id !== t3.id; });
        else t3.hidden = true;   // kept hidden so a re-read does not bring it back
        save(); closeSheet(); render(); toast(t3.manual ? 'Deleted' : 'Hidden'); break;
      }
      case 'add-tx': openTxForm(null); break;
      case 'form-dir': sheetCtx.dir = el.dataset.d;
        [].forEach.call(el.parentNode.children, function (b) { b.classList.toggle('on', b === el); }); break;
      case 'save-form': saveForm(); break;
      case 'edit-cat': openCatForm(catById(el.dataset.id)); break;
      case 'new-cat': openCatForm(null); break;
      case 'save-cat': saveCat(); break;
      case 'del-cat': {
        var id = sheetCtx.id;
        if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Tap again to delete (its transactions become unsorted)'; break; }
        D.categories = D.categories.filter(function (c) { return c.id !== id; });
        D.tx.forEach(function (t) { if (t.cat === id) t.cat = null; });
        Object.keys(D.rules).forEach(function (k) { if (D.rules[k] === id) delete D.rules[k]; });
        save(); closeSheet(); render(); break;
      }
      case 'del-rule': delete D.rules[el.dataset.k]; save(); render(); break;
      case 'save-rates': {
        var bad = false;
        [].forEach.call(document.querySelectorAll('[data-rate]'), function (inp) {
          var v = P.parseNumber(inp.value);
          if (v > 0) D.settings.rates[inp.dataset.rate] = v; else if (inp.value.trim()) bad = true;
        });
        save(); toast(bad ? 'Some rates were not numbers and were skipped' : 'Rates saved'); render(); break;
      }
      case 'scan-new': doScan(false); break;
      case 'rescan-all': doScan(true); break;
      case 'card-up': case 'card-down': {
        var i = +el.dataset.i, j = act === 'card-up' ? i - 1 : i + 1, cs = D.settings.cards;
        var tmp = cs[i]; cs[i] = cs[j]; cs[j] = tmp; save(); render(); break;
      }
      case 'backup': backup(); break;
      case 'restore': restore(); break;
      case 'wipe':
        if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Tap again to erase everything'; break; }
        D = defaultData(); saveNow(); UI.tab = 'home'; render(); toast('All data erased'); break;
    }
  });

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el.dataset.sender) { D.senders[el.dataset.sender].on = el.checked; save(); toast(el.checked ? 'Included' : 'Hidden'); render(); }
    else if (el.dataset.card) {
      var h = D.settings.hiddenCards, c = el.dataset.card;
      if (el.checked) D.settings.hiddenCards = h.filter(function (x) { return x !== c; }); else if (h.indexOf(c) < 0) h.push(c);
      save();
    } else if (el.dataset.set) {
      var v = P.parseNumber(el.value);
      if (el.dataset.set === 'startDay') {
        v = Math.round(v);
        if (!(v >= 1 && v <= 28)) { toast('Use a day from 1 to 28'); el.value = D.settings.startDay; return; }
        D.settings.startDay = v; UI.month = periodKey(Date.now());
      } else {
        if (!(v >= 0)) { toast('Please type a number'); el.value = D.settings[el.dataset.set]; return; }
        D.settings[el.dataset.set] = v;
      }
      save(); toast('Saved');
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target.dataset.input === 'sortq') { UI.sortQ = e.target.value; refreshSortBody(); return; }
    if (e.target.dataset.input === 'search') {
      UI.search = e.target.value;
      var list = visibleTx().filter(function (t) { return periodKey(t.date) === UI.month && txMatches(t); }).sort(function (a, b) { return b.date - a.date; });
      var html = '', lastDay = '';
      list.forEach(function (t) {
        var dl = dayLabel(t.date);
        if (dl !== lastDay) { html += (lastDay ? '</div>' : '') + '<div class="day-h">' + dl + '</div><div class="card" style="padding:2px 12px">'; lastDay = dl; }
        html += txRow(t);
      });
      if (lastDay) html += '</div>';
      document.getElementById('txlist').innerHTML = html || '<div class="empty">Nothing matches.</div>';
    }
  });

  // ---------- Start ----------
  load();
  UI.month = periodKey(Date.now());
  if (D.settings.onboarded && (!hasAndroid || window.Android.hasSmsPermission())) {
    var full = !!D.settings.needFullScan;
    var added = scan(full);
    if (full) { D.settings.needFullScan = false; save(); if (added) setTimeout(function () { toast(added + ' more bank message' + (added > 1 ? 's' : '') + ' found'); }, 400); }
  }
  render();
})();
