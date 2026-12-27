/*
 * iPhone version of My Spending.
 * iPhones do not let any app read SMS, so a Shortcuts automation copies each bank SMS
 * into a text file on the phone (Files › iCloud Drive › Shortcuts › MySpending.txt).
 * This file reads that text file when you pick it, and handles backups.
 * Nothing is ever sent anywhere: the page has no server and blocks all network requests.
 *
 * Each message in the text file looks like this (the Shortcut writes it):
 *   #SMS 2026-12-27T23:30:00+02:00
 *   <the SMS text, one or more lines>
 */
(function () {
  'use strict';

  var FILE_NAME = 'MySpending.txt';

  // Arabic-Indic digits -> 0-9 (dates written by an Arabic iPhone)
  function digits(s) {
    return String(s || '')
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
      .replace(/[‎‏‪-‮⁦-⁩]/g, '').replace(/ /g, ' ');
  }

  var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  // The date the Shortcut wrote. ISO 8601 is best; the usual iPhone styles also work.
  function parseDate(s) {
    s = digits(s).trim();
    if (!s) return NaN;
    var t = Date.parse(s);
    if (isFinite(t) && /\d{4}-\d{2}-\d{2}/.test(s)) return t;
    var hh = 0, mm = 0, tm = /(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp]\.?[Mm]\.?|ص|م)?/.exec(s);
    if (tm) {
      hh = +tm[1]; mm = +tm[2];
      var ap = (tm[3] || '').toLowerCase();
      if ((ap[0] === 'p' || ap === 'م') && hh < 12) hh += 12;
      if ((ap[0] === 'a' || ap === 'ص') && hh === 12) hh = 0;
    }
    // "27 Dec 2026", "Dec 27, 2026"
    var m = /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(s) || null;
    if (m && MONTHS[m[1].toLowerCase()] != null) return new Date(+m[3], MONTHS[m[1].toLowerCase()], +m[2], hh, mm).getTime();
    m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/.exec(s);
    if (m && MONTHS[m[2].toLowerCase()] != null) return new Date(+m[3], MONTHS[m[2].toLowerCase()], +m[1], hh, mm).getTime();
    // "27/12/2026" (day first, as in Egypt) or "2026/12/27"
    m = /(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/.exec(s);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], hh, mm).getTime();
    m = /(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})/.exec(s);
    if (m) { var y = +m[3]; if (y < 100) y += 2000; return new Date(y, +m[2] - 1, +m[1], hh, mm).getTime(); }
    return isFinite(t) ? t : NaN;
  }

  // Short stable id for a message, so the same SMS is never added twice.
  function hash(s) {
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 + c, 2246822519) >>> 0;
    }
    return h1.toString(36) + h2.toString(36);
  }

  function bankOf(body) {
    var b = String(body || '');
    if (/\bCIB\b|التجاري الدولي/i.test(b)) return 'CIB';
    if (/\bNBE\b|الأهلي|الاهلي|19623/i.test(b)) return 'NBE';
    if (/19666/.test(b)) return 'CIB';
    if (/Banque\s*Misr|بنك\s*مصر/i.test(b)) return 'Banque Misr';
    if (/\bQNB\b/i.test(b)) return 'QNB';
    return 'Bank SMS';
  }

  function makeMsg(body, date) {
    body = String(body || '').replace(/\r/g, '').trim();
    if (!body) return null;
    var minute = Math.floor(date / 60000);
    return { id: 'i' + hash(minute + '|' + body.replace(/\s+/g, ' ')), address: bankOf(body), body: body, date: date };
  }

  // Text file from the Shortcut -> [{id, address, body, date}]
  function parseFile(text, now) {
    now = now || Date.now();
    var out = [], seen = {};
    var lines = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    var cur = null;
    function flush() {
      if (!cur) return;
      var d = parseDate(cur.head);
      var m = makeMsg(cur.body.join('\n'), isFinite(d) ? d : now);
      if (m && !seen[m.id]) { seen[m.id] = 1; out.push(m); }
      cur = null;
    }
    lines.forEach(function (ln) {
      var h = /^\s*#\s*SMS\b\s*(.*)$/i.exec(ln);
      if (h) { flush(); cur = { head: h[1], body: [] }; }
      else if (cur) cur.body.push(ln);
      else if (ln.trim()) { cur = { head: '', body: [ln] }; }  // a file without markers: treat each block as one SMS
    });
    flush();
    return out;
  }

  // Messages pasted by hand (blank line between messages).
  function parsePasted(text, now) {
    now = now || Date.now();
    if (/^\s*#\s*SMS/im.test(text)) return parseFile(text, now);
    return String(text || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(function (b, i) { return makeMsg(b, now - i * 1000); }).filter(Boolean);
  }

  function pickText(cb) {
    var i = document.createElement('input');
    i.type = 'file';
    i.accept = '.txt,text/plain,.json,application/json';
    i.style.display = 'none';
    document.body.appendChild(i);
    i.onchange = function () {
      var f = i.files && i.files[0];
      i.remove();
      if (!f) { cb(null); return; }
      var r = new FileReader();
      r.onload = function () { cb(String(r.result || ''), f.name); };
      r.onerror = function () { cb(null); };
      r.readAsText(f);
    };
    i.click();
  }

  // Backup: the iPhone share sheet ("Save to Files"), or a download as a fallback.
  function saveFile(text, name, done) {
    try {
      var file = new File([text], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: name }).then(function () { done(true); }, function () { done(false); });
        return;
      }
    } catch (e) {}
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    done(true);
  }

  if (typeof window === 'undefined') { module.exports = { parseFile: parseFile, parsePasted: parsePasted, parseDate: parseDate, bankOf: bankOf }; return; }

  var standalone = !!(window.navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches));

  // Ask Safari to keep this app's storage (Home Screen apps keep it anyway).
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }

  var api = {
    FILE_NAME: FILE_NAME, parseFile: parseFile, parsePasted: parsePasted, parseDate: parseDate,
    pickText: pickText, saveFile: saveFile, standalone: standalone, bankOf: bankOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.IOSApp = api;
})();
