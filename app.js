/* Hinge Wrapped — 100% client-side, zero storage, no backend */
(() => {
  'use strict';

  // Only these lightweight CSV files are ever read from the zip/folder.
  // All photos, videos, voice notes, and server logs are skipped completely.
  const NEEDED_CSVS = new Set([
    'user.csv',
    'match_likes.csv',
    'match_skips.csv',
    'match_roses.csv',
    'match_blocks.csv',
    'chat_message.csv',
    'chat_voice_note.csv',
    'profile_prompt_answers.csv',
    'user_media.csv',
    'selfie_verification_record.csv',
    'store_subscription_purchases.csv',
    'store_a_la_carte_purchases.csv',
    'user_history.csv'
  ]);

  const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;
  const STOP_WORDS = new Set([
    'the','and','for','you','that','this','with','have','not','are','but','what','just','your',
    'from','like','know','about','when','would','there','they','been','really','into','will',
    'yeah','okay','also','more','very','then','some','them','only','here','don','got','get',
    'can','how','too','was','one','all','out','our','has','had','did','its','his','her','she',
    'him','who','why','yes','hey','hii','well','much','good','nice','back','want','going','time',
    'now','still','even','than','were','sure','doing','think','could','should','pretty','lol'
  ]);

  const $ = (id) => document.getElementById(id);

  let state = {
    stats: null,
    slides: [],
    current: 0,
    paused: false,
    progress: 0,
    timerId: null,
    charts: []
  };

  // --- Helpers ---
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2200);
  }

  function showError(msg) {
    const box = $('errorBox');
    box.textContent = msg;
    box.classList.remove('hidden');
    $('statusBox').classList.add('hidden');
  }

  function setStatus(title, sub) {
    $('errorBox').classList.add('hidden');
    $('statusBox').classList.remove('hidden');
    $('statusTitle').textContent = title;
    $('statusSub').textContent = sub;
  }

  function parseCsvString(text) {
    if (!text) return [];
    const parsed = Papa.parse(text, { header: true, skipEmptyLines: true });
    return parsed.data || [];
  }

  function parseDate(raw) {
    if (!raw) return null;
    const d = new Date(raw.trim());
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString();
  }

  function fmtMoney(amount, currency) {
    const val = Math.round(amount || 0);
    if (!currency) return fmtNum(val);
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency,
        maximumFractionDigits: 0
      }).format(val);
    } catch {
      return `${currency} ${fmtNum(val)}`;
    }
  }

  function fmtHour(h) {
    if (h === 0) return '12 AM';
    if (h === 12) return '12 PM';
    return h < 12 ? `${h} AM` : `${h - 12} PM`;
  }

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function longestStreak(dates) {
    const days = [...new Set(dates.map((d) => d.toISOString().slice(0, 10)))].sort();
    if (!days.length) return 0;
    let best = 1, cur = 1;
    for (let i = 1; i < days.length; i++) {
      const diff = (new Date(days[i]) - new Date(days[i - 1])) / 86400000;
      if (diff === 1) {
        cur++;
        if (cur > best) best = cur;
      } else {
        cur = 1;
      }
    }
    return best;
  }

  function topEntries(map, limit = 5) {
    return Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, limit);
  }

  function maxIndex(arr) {
    let best = 0;
    for (let i = 1; i < arr.length; i++) {
      if (arr[i] > arr[best]) best = i;
    }
    return best;
  }

  // --- Selective Ingestion (discards all media files immediately) ---
  async function ingestZip(file) {
    setStatus('Scanning .zip archive…', 'Ignoring photos, videos, and audio files.');
    const zip = await JSZip.loadAsync(file);
    const tables = {};
    let skipped = 0;
    let loaded = 0;

    for (const [entryPath, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      const base = entryPath.split('/').pop().toLowerCase();
      if (!NEEDED_CSVS.has(base)) {
        skipped++;
        continue;
      }
      setStatus(`Reading ${base}…`, `Loaded ${loaded} data files · skipped ${skipped} media/extra files`);
      const text = await entry.async('string');
      tables[base] = parseCsvString(text);
      loaded++;
    }

    if (!loaded) {
      throw new Error('No Hinge CSV files found in this zip. Make sure you uploaded the official Hinge data export.');
    }
    return analyzeTables(tables, skipped);
  }

  async function ingestFolder(fileList) {
    setStatus('Scanning folder…', 'Ignoring photos, videos, and audio files.');
    const tables = {};
    let skipped = 0;
    let loaded = 0;

    for (const file of fileList) {
      const base = file.name.toLowerCase();
      if (!NEEDED_CSVS.has(base)) {
        skipped++;
        continue;
      }
      setStatus(`Reading ${base}…`, `Loaded ${loaded} data files · skipped ${skipped} media/extra files`);
      const text = await file.text();
      tables[base] = parseCsvString(text);
      loaded++;
    }

    if (!loaded) {
      throw new Error('No Hinge CSV files found in this folder. Pick your unzipped Hinge export folder.');
    }
    return analyzeTables(tables, skipped);
  }

  // --- Core Analytics Engine ---
  function analyzeTables(t, skippedFilesCount) {
    const user = (t['user.csv'] && t['user.csv'][0]) || {};
    const likes = t['match_likes.csv'] || [];
    const skips = t['match_skips.csv'] || [];
    const roses = t['match_roses.csv'] || [];
    const blocks = t['match_blocks.csv'] || [];
    const chats = t['chat_message.csv'] || [];
    const voiceNotes = t['chat_voice_note.csv'] || [];
    const prompts = t['profile_prompt_answers.csv'] || [];
    const media = t['user_media.csv'] || [];
    const selfies = t['selfie_verification_record.csv'] || [];
    const subs = t['store_subscription_purchases.csv'] || [];
    const ala = t['store_a_la_carte_purchases.csv'] || [];
    const hist = t['user_history.csv'] || [];

    const likeDates = likes.map((r) => parseDate(r.timestamp)).filter(Boolean);
    const skipDates = skips.map((r) => parseDate(r.timestamp)).filter(Boolean);
    const chatDates = chats.map((r) => parseDate(r.timestamp)).filter(Boolean);
    const allDates = [...likeDates, ...skipDates, ...chatDates].sort((a, b) => a - b);

    const startDate = parseDate(user.signup_timestamp) || allDates[0] || new Date();
    const endDate = allDates[allDates.length - 1] || new Date();
    const daysActiveSpan = Math.max(1, Math.round((endDate - startDate) / 86400000));
    const latestYear = endDate.getFullYear();

    // Yearly counts
    const yearly = {};
    const addYear = (dates, key) => {
      for (const d of dates) {
        const y = d.getFullYear();
        if (!yearly[y]) yearly[y] = { likes: 0, skips: 0 };
        yearly[y][key]++;
      }
    };
    addYear(likeDates, 'likes');
    addYear(skipDates, 'skips');
    const years = Object.keys(yearly).map(Number).sort((a, b) => a - b);

    // Peak day stats
    const countByDay = (dates) => {
      const m = {};
      for (const d of dates) {
        const k = d.toISOString().slice(0, 10);
        m[k] = (m[k] || 0) + 1;
      }
      const top = topEntries(m, 1)[0];
      return top ? { date: top[0], count: top[1] } : { date: '—', count: 0 };
    };

    // Hourly distributions (local browser timezone)
    const likesByHour = Array(24).fill(0);
    const skipsByHour = Array(24).fill(0);
    const chatsByHour = Array(24).fill(0);
    likeDates.forEach((d) => likesByHour[d.getHours()]++);
    skipDates.forEach((d) => skipsByHour[d.getHours()]++);
    chatDates.forEach((d) => chatsByHour[d.getHours()]++);

    // Comments & recycled openers
    const commentMap = {};
    const commentMapLatest = {};
    let likeCommentsCount = 0;
    let totalCommentLen = 0;

    for (const r of likes) {
      const c = (r.comment || '').trim();
      if (!c) continue;
      likeCommentsCount++;
      totalCommentLen += c.length;
      const key = c.toLowerCase();
      commentMap[key] = (commentMap[key] || 0) + 1;
      const d = parseDate(r.timestamp);
      if (d && d.getFullYear() === latestYear) {
        commentMapLatest[key] = (commentMapLatest[key] || 0) + 1;
      }
    }
    const roseCommentsCount = roses.filter((r) => (r.comment || '').trim()).length;

    // Chats, words, emojis, topics
    const matchCounts = {};
    const emojiMap = {};
    const wordMap = {};
    let totalWords = 0;
    let questionCount = 0;

    for (const r of chats) {
      const mid = r.match_id;
      if (mid) matchCounts[mid] = (matchCounts[mid] || 0) + 1;
      const msg = r.message || '';
      if (!msg) continue;
      if (msg.includes('?')) questionCount++;
      const words = msg.trim().split(/\s+/).filter(Boolean);
      totalWords += words.length;
      for (const w of words) {
        const clean = w.toLowerCase().replace(/[^a-z]/g, '');
        if (clean.length >= 4 && !STOP_WORDS.has(clean)) {
          wordMap[clean] = (wordMap[clean] || 0) + 1;
        }
      }
      const emojis = msg.match(EMOJI_RE);
      if (emojis) {
        for (const e of emojis) emojiMap[e] = (emojiMap[e] || 0) + 1;
      }
    }

    const convoSizes = Object.values(matchCounts).sort((a, b) => b - a);
    const oneMsgGraveyards = convoSizes.filter((c) => c === 1).length;
    const hundredPlusConvos = convoSizes.filter((c) => c >= 100).length;

    // Spend / purchases
    const currencyCounts = {};
    let subTotal = 0;
    let subBilledRows = 0;
    let alaTotal = 0;
    let alaCount = 0;

    for (const r of subs) {
      const val = parseFloat(r.price_shown);
      if (val > 0) {
        subTotal += val;
        subBilledRows++;
        if (r.currency) currencyCounts[r.currency] = (currencyCounts[r.currency] || 0) + 1;
      }
    }
    for (const r of ala) {
      const val = parseFloat(r.price_shown);
      if (val > 0) {
        alaTotal += val;
        alaCount++;
        if (r.currency) currencyCounts[r.currency] = (currencyCounts[r.currency] || 0) + 1;
      }
    }
    const currency = (topEntries(currencyCounts, 1)[0] || ['USD'])[0];

    // Profile evolution
    const activePrompts = prompts.filter((p) => String(p.active).toLowerCase() === 'true').length;
    const activeMedia = media.filter((m) => String(m.active).toLowerCase() === 'true').length;
    const dists = hist.map((r) => parseFloat(r.max_distance)).filter((n) => !Number.isNaN(n) && n > 0);
    const ageMins = hist.map((r) => parseFloat(r.age_pref_min)).filter((n) => !Number.isNaN(n) && n > 0);
    const ageMaxs = hist.map((r) => parseFloat(r.age_pref_max)).filter((n) => !Number.isNaN(n) && n > 0);

    const totalSwipes = likes.length + skips.length + roses.length;
    const likeRate = totalSwipes ? (likes.length / totalSwipes) * 100 : 0;
    const skipRate = totalSwipes ? (skips.length / totalSwipes) * 100 : 0;
    const commentRate = likes.length ? (likeCommentsCount / likes.length) * 100 : 0;
    const peakLikeHour = maxIndex(likesByHour);
    const peakSkipHour = maxIndex(skipsByHour);
    const peakChatHour = maxIndex(chatsByHour);
    const totalSpend = subTotal + alaTotal;

    // Rule-based Archetype Engine (zero LLM needed!)
    const archetype = pickArchetype({
      commentRate, peakLikeHour, peakChatHour, skipRate, totalSpend, selfies: selfies.length, totalWords
    });

    return {
      name: (user.first_name || 'Your').trim(),
      startYear: startDate.getFullYear(),
      latestYear,
      spanLabel: `${startDate.getFullYear()}–${latestYear}`,
      daysSpan: daysActiveSpan,
      yearsSpan: (daysActiveSpan / 365.25).toFixed(1),
      skippedFilesCount,
      likes: likes.length,
      skips: skips.length,
      roses: roses.length,
      blocks: blocks.length,
      totalSwipes,
      likeRate,
      skipRate,
      likeCommentsCount,
      commentRate,
      roseCommentsCount,
      avgCommentLen: likeCommentsCount ? Math.round(totalCommentLen / likeCommentsCount) : 0,
      bestLikeStreak: longestStreak(likeDates),
      biggestSkipDay: countByDay(skipDates),
      biggestLikeDay: countByDay(likeDates),
      years,
      yearlyLikes: years.map((y) => yearly[y].likes),
      yearlySkips: years.map((y) => yearly[y].skips),
      likesByHour,
      chatsByHour,
      peakLikeHour,
      peakLikeHourCount: likesByHour[peakLikeHour],
      peakSkipHour,
      peakSkipHourCount: skipsByHour[peakSkipHour],
      peakChatHour,
      peakChatHourCount: chatsByHour[peakChatHour],
      topOpenersAll: topEntries(commentMap, 5),
      topOpenersLatest: topEntries(commentMapLatest, 5),
      totalMessages: chats.length,
      uniqueMatches: convoSizes.length,
      totalWords,
      longestConvo: convoSizes[0] || 0,
      hundredPlusConvos,
      oneMsgGraveyards,
      voiceNotes: voiceNotes.length,
      questionRate: chats.length ? Math.round((questionCount / chats.length) * 100) : 0,
      topWords: topEntries(wordMap, 8),
      topEmojis: topEntries(emojiMap, 5),
      totalEmojis: Object.values(emojiMap).reduce((a, b) => a + b, 0),
      currency,
      subTotal,
      subBilledRows,
      alaTotal,
      alaCount,
      totalSpend,
      promptsTotal: prompts.length,
      activePrompts,
      mediaTotal: media.length,
      activeMedia,
      selfiesCount: selfies.length,
      distMin: dists.length ? Math.round(Math.min(...dists)) : null,
      distMax: dists.length ? Math.round(Math.max(...dists)) : null,
      ageMinHist: ageMins.length ? Math.round(Math.min(...ageMins)) : null,
      ageMaxHist: ageMaxs.length ? Math.round(Math.max(...ageMaxs)) : null,
      archetype
    };
  }

  function pickArchetype({ commentRate, peakLikeHour, peakChatHour, skipRate, totalSpend, selfies, totalWords }) {
    if (commentRate >= 75 && peakLikeHour >= 6 && peakLikeHour <= 11) {
      return {
        title: `The ${fmtHour(peakLikeHour)} Essayist ☕✍️`,
        desc: 'You write thoughtful comments over morning coffee and refuse to let a single dry like leave your phone.'
      };
    }
    if (peakChatHour >= 22 || peakChatHour <= 3) {
      return {
        title: 'The Midnight Yapper 🌙',
        desc: 'Your best texting happens after everyone normal is asleep. Overthinking? No, "connecting."'
      };
    }
    if (skipRate >= 82) {
      return {
        title: 'The Ruthless Gatekeeper ✖️',
        desc: 'Your thumb has a built-in spam filter. Barely anyone makes it past the velvet rope.'
      };
    }
    if (totalSpend > 0 && selfies >= 10) {
      return {
        title: 'The Match Group VIP 💳',
        desc: 'Paying for premium and repeatedly proving to Hinge you are, in fact, a real human being.'
      };
    }
    if (totalWords >= 20000) {
      return {
        title: 'The Accidental Novelist 📖',
        desc: 'Somewhere in your Hinge chat logs is a full-length book waiting for a publisher.'
      };
    }
    return {
      title: 'The Hopeless Strategist 🌹',
      desc: 'Equal parts optimism, curiosity, and relentless thumb cardio.'
    };
  }

  // --- Sample Demo Data (so visitors can try before uploading) ---
  function getDemoStats() {
    return {
      name: 'Demo',
      startYear: 2022,
      latestYear: 2026,
      spanLabel: '2022–2026',
      daysSpan: 1460,
      yearsSpan: '4.0',
      skippedFilesCount: 142,
      likes: 1840,
      skips: 5920,
      roses: 24,
      blocks: 63,
      totalSwipes: 7784,
      likeRate: 23.6,
      skipRate: 76.1,
      likeCommentsCount: 1492,
      commentRate: 81.1,
      roseCommentsCount: 23,
      avgCommentLen: 46,
      bestLikeStreak: 14,
      biggestSkipDay: { date: '2024-03-10', count: 215 },
      biggestLikeDay: { date: '2025-02-14', count: 52 },
      years: [2022, 2023, 2024, 2025, 2026],
      yearlyLikes: [210, 420, 480, 410, 320],
      yearlySkips: [980, 1450, 1620, 1120, 750],
      likesByHour: [32,20,10,6,4,8,25,60,115,210,165,130,110,95,80,75,88,92,102,118,125,84,96,60],
      chatsByHour: [110,42,14,4,2,5,8,20,40,75,88,70,95,180,105,68,54,72,95,140,185,150,210,145],
      peakLikeHour: 9,
      peakLikeHourCount: 210,
      peakSkipHour: 10,
      peakSkipHourCount: 510,
      peakChatHour: 22,
      peakChatHourCount: 210,
      topOpenersAll: [
        ['coffee or chai?', 18],
        ['honestly you have great taste in music', 9],
        ['okay that dog stole the show', 7],
        ['tell me your hot take', 5],
        ['hey stranger 👋', 4]
      ],
      topOpenersLatest: [
        ['text person or call person?', 6],
        ['💯💯', 5],
        ['coffee or chai?', 4],
        ['what are you watching lately?', 3]
      ],
      totalMessages: 2140,
      uniqueMatches: 94,
      totalWords: 16420,
      longestConvo: 212,
      hundredPlusConvos: 4,
      oneMsgGraveyards: 14,
      voiceNotes: 6,
      questionRate: 21,
      topWords: [['coffee', 44], ['work', 39], ['music', 28], ['weekend', 25], ['movie', 19], ['travel', 16], ['dinner', 14], ['sleep', 12]],
      topEmojis: [['😂', 312], ['😅', 98], ['🤣', 44], ['🔥', 21], ['😭', 18]],
      totalEmojis: 540,
      currency: 'USD',
      subTotal: 180,
      subBilledRows: 6,
      alaTotal: 25,
      alaCount: 2,
      totalSpend: 205,
      promptsTotal: 64,
      activePrompts: 3,
      mediaTotal: 38,
      activeMedia: 6,
      selfiesCount: 9,
      distMin: 5,
      distMax: 80,
      ageMinHist: 22,
      ageMaxHist: 35,
      archetype: {
        title: 'The 9 AM Essayist ☕✍️',
        desc: 'You write thoughtful comments over morning coffee and refuse to let a single dry like leave your phone.'
      }
    };
  }

  // --- Slide Builder ---
  function buildSlidesHTML(s) {
    const openerRows = (arr) => {
      if (!arr.length) return `<div class="glass" style="font-size:12px">No repeated openers found — you're 100% original!</div>`;
      const max = arr[0][1] || 1;
      return arr.map(([line, count], i) => `
        <div class="glass" style="padding:10px 12px">
          <div class="row" style="font-size:12px;font-weight:700">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span style="color:#ff70a6">#${i + 1}</span> ${escHtml(line)}</span>
            <span style="color:#fde047;flex-shrink:0">${count}×</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.max(12, Math.round((count / max) * 100))}%"></div></div>
        </div>
      `).join('');
    };

    const receiptSection = s.totalSpend > 0 ? `
      <div class="receipt">
        <div style="text-align:center;font-weight:800;font-size:13px">HINGE INC. RECEIPT</div>
        <div style="text-align:center;opacity:0.7">CUSTOMER: ${escHtml(s.name.toUpperCase())}</div>
        <hr/>
        <div class="row"><span>${s.subBilledRows}× Subscription charges</span><span>${fmtMoney(s.subTotal, s.currency)}</span></div>
        <div class="row"><span>${s.alaCount}× Boosts / extras</span><span>${fmtMoney(s.alaTotal, s.currency)}</span></div>
        <hr/>
        <div class="row" style="font-weight:800;font-size:13px"><span>TOTAL BILLED</span><span>${fmtMoney(s.totalSpend, s.currency)}</span></div>
        <div style="text-align:center;font-size:10px;opacity:0.75;margin-top:6px">*NO REFUNDS ON GHOSTING*</div>
      </div>
    ` : `
      <div class="glass" style="text-align:center;padding:22px 14px">
        <div style="font-size:38px;margin-bottom:6px">🏆</div>
        <div style="font-size:20px;font-weight:900">${fmtMoney(0, s.currency)} Spent</div>
        <div style="font-size:12px;opacity:0.8;margin-top:4px">Strongest willpower on the app. Match Group's CFO is crying.</div>
      </div>
    `;

    const displayName = s.name === 'Your' ? 'Your' : `${escHtml(s.name)}'s`;

    return `
      <!-- 1. INTRO -->
      <section class="slide bg-1 active" data-bg="rgba(255,31,110,0.35)">
        <div class="kicker">🌹 Private Local Recap</div>
        <h2 style="font-size:44px;line-height:0.95">${displayName}<br/>Hinge<br/><span style="color:#fde047">Wrapped</span></h2>
        <p class="lead">${s.yearsSpan} years · ${fmtNum(s.daysSpan)} days · ${fmtNum(s.skippedFilesCount)} media/extra files discarded safely in memory.</p>
        <div class="glass row" style="font-size:12px;margin-bottom:14px">
          <div><div style="opacity:0.7;font-size:10px">ERA</div><strong>${s.spanLabel}</strong></div>
          <div style="text-align:right"><div style="opacity:0.7;font-size:10px">ARCHETYPE</div><strong>${escHtml(s.archetype.title)}</strong></div>
        </div>
        <button class="cta-btn" id="startBtn">View Your Wrapped →</button>
      </section>

      <!-- 2. ENDURANCE -->
      <section class="slide bg-2" data-bg="rgba(107,17,77,0.4)">
        <div class="kicker">Chapter 01 · Endurance</div>
        <h2>Every swipe told a story.</h2>
        <div class="big-num">${fmtNum(s.totalSwipes)}</div>
        <p class="lead">total swipe decisions across ${fmtNum(s.daysSpan)} days.</p>
        <div class="stack">
          <div class="glass row"><span>❤️ Likes Sent</span><strong>${fmtNum(s.likes)} (${s.likeRate.toFixed(1)}%)</strong></div>
          <div class="glass row"><span>✖️ Skips</span><strong>${fmtNum(s.skips)} (${s.skipRate.toFixed(1)}%)</strong></div>
          <div class="grid-2">
            <div class="glass"><div style="font-size:11px;opacity:0.75">🌹 Roses</div><div style="font-size:20px;font-weight:900">${fmtNum(s.roses)}</div></div>
            <div class="glass"><div style="font-size:11px;opacity:0.75">🚫 Blocks You Sent</div><div style="font-size:20px;font-weight:900">${fmtNum(s.blocks)}</div></div>
          </div>
        </div>
      </section>

      <!-- 3. YEARLY ARC -->
      <section class="slide bg-3" data-bg="rgba(13,107,68,0.42)">
        <div class="kicker">Chapter 02 · Yearly Arc</div>
        <h2>Your likes vs. skips over time.</h2>
        <div class="glass" style="margin:8px 0 12px"><div class="chart-box"><canvas id="yearlyChart"></canvas></div></div>
        <div class="grid-2" style="font-size:12px">
          <div class="glass"><div style="color:#6ee7b7;font-weight:700">Biggest Skip Day</div><div style="font-size:18px;font-weight:900">${fmtNum(s.biggestSkipDay.count)}</div><div style="opacity:0.75;font-size:10px">${s.biggestSkipDay.date}</div></div>
          <div class="glass"><div style="color:#fde047;font-weight:700">Biggest Like Day</div><div style="font-size:18px;font-weight:900">${fmtNum(s.biggestLikeDay.count)}</div><div style="opacity:0.75;font-size:10px">${s.biggestLikeDay.date}</div></div>
        </div>
        <p class="lead" style="text-align:center;margin-top:10px">Longest daily like streak: <strong style="color:#fff">${s.bestLikeStreak} days</strong></p>
      </section>

      <!-- 4. PEAK HOURS -->
      <section class="slide bg-4" data-bg="rgba(142,35,86,0.38)">
        <div class="kicker">Chapter 03 · Circadian Rizz</div>
        <h2>When you actually open Hinge.</h2>
        <div class="glass" style="margin:8px 0 12px"><div class="chart-box"><canvas id="hourlyChart"></canvas></div></div>
        <div class="stack" style="font-size:12px">
          <div class="glass row"><span>Peak Likes · <strong>${fmtHour(s.peakLikeHour)}</strong></span><strong>${fmtNum(s.peakLikeHourCount)}</strong></div>
          <div class="glass row"><span>Peak Skips · <strong>${fmtHour(s.peakSkipHour)}</strong></span><strong>${fmtNum(s.peakSkipHourCount)}</strong></div>
          <div class="glass row"><span>Peak Chats · <strong>${fmtHour(s.peakChatHour)}</strong></span><strong>${fmtNum(s.peakChatHourCount)}</strong></div>
        </div>
      </section>

      <!-- 5. EFFORT AWARD -->
      <section class="slide bg-5" data-bg="rgba(255,142,43,0.34)">
        <div class="kicker">Chapter 04 · Effort Score</div>
        <h2>${s.commentRate >= 60 ? 'Definitely not a dry liker.' : 'Short, sweet, and mysterious.'}</h2>
        <div class="big-num">${s.commentRate.toFixed(1)}%</div>
        <p class="lead">of your likes included a comment (${fmtNum(s.likeCommentsCount)} / ${fmtNum(s.likes)}).</p>
        <div class="glass stack" style="font-size:12px">
          <div>
            <div class="row"><span>Likes with comment</span><strong>${s.commentRate.toFixed(1)}%</strong></div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, s.commentRate)}%"></div></div>
          </div>
          <div>
            <div class="row"><span>Avg comment length</span><strong>${s.avgCommentLen} chars</strong></div>
          </div>
          <div>
            <div class="row"><span>Roses with comment</span><strong>${s.roseCommentsCount} / ${s.roses}</strong></div>
          </div>
        </div>
      </section>

      <!-- 6. RECYCLED OPENERS -->
      <section class="slide bg-6" data-bg="rgba(76,29,149,0.4)">
        <div class="row" style="margin-bottom:8px">
          <span class="kicker" style="margin:0">Chapter 05 · Greatest Hits</span>
          <div class="pill-toggle">
            <button type="button" id="opAllBtn" class="active">All-Time</button>
            <button type="button" id="opLatestBtn">${s.latestYear}</button>
          </div>
        </div>
        <h2>Your most recycled openers.</h2>
        <div class="stack" id="openerList">${openerRows(s.topOpenersAll)}</div>
      </section>

      <!-- 7. CHAT NOVEL -->
      <section class="slide bg-7" data-bg="rgba(106,0,244,0.42)">
        <div class="kicker">Chapter 06 · Chat Logs</div>
        <h2>Your conversations in numbers.</h2>
        <div class="big-num">${fmtNum(s.totalWords)}</div>
        <p class="lead">words typed across ${fmtNum(s.totalMessages)} messages &amp; ${fmtNum(s.uniqueMatches)} matches.</p>
        <div class="grid-3" style="margin-bottom:10px">
          <div class="glass"><div style="font-size:20px;font-weight:900">${fmtNum(s.longestConvo)}</div><div style="font-size:10px;opacity:0.8">Longest<br/>chat</div></div>
          <div class="glass"><div style="font-size:20px;font-weight:900">${s.hundredPlusConvos}</div><div style="font-size:10px;opacity:0.8">100+ msg<br/>epics</div></div>
          <div class="glass"><div style="font-size:20px;font-weight:900">${s.oneMsgGraveyards}</div><div style="font-size:10px;opacity:0.8">1-msg<br/>graveyards</div></div>
        </div>
        <div class="glass">
          <div style="font-size:10px;font-weight:800;opacity:0.75;margin-bottom:6px;text-transform:uppercase">Top Words Used</div>
          <div class="chips">${s.topWords.map(([w, c]) => `<span class="chip">${escHtml(w)} · ${c}</span>`).join('')}</div>
        </div>
      </section>

      <!-- 8. EMOJIS -->
      <section class="slide bg-8" data-bg="rgba(251,86,7,0.4)">
        <div class="kicker">Chapter 07 · Coping Mechanism</div>
        <h2>Your emotional support emojis.</h2>
        <p class="lead">${fmtNum(s.totalEmojis)} total emojis spotted in your chats.</p>
        <div class="stack">
          ${s.topEmojis.length ? s.topEmojis.map(([e, c]) => `
            <div class="glass row"><span style="font-size:28px">${e}</span><strong style="font-size:22px">${fmtNum(c)}</strong></div>
          `).join('') : `<div class="glass">Pure text warrior — zero emojis detected!</div>`}
        </div>
      </section>

      <!-- 9. RECEIPT & PROFILE LAB -->
      <section class="slide bg-9" data-bg="rgba(38,42,63,0.5)">
        <div class="kicker">Chapter 08 · The Receipt &amp; Profile Lab</div>
        <h2>What it took to stay in the game.</h2>
        ${receiptSection}
        <div class="grid-2" style="margin-top:10px;font-size:11px">
          <div class="glass"><strong>${s.selfiesCount}×</strong> Selfie checks</div>
          <div class="glass"><strong>${s.promptsTotal}</strong> Prompts (${s.activePrompts} live)</div>
          <div class="glass"><strong>${s.mediaTotal}</strong> Media (${s.activeMedia} live)</div>
          <div class="glass">${s.distMax ? `<strong>${s.distMin}–${s.distMax}</strong> Distance` : `<strong>${s.voiceNotes}</strong> Voice notes`}</div>
        </div>
      </section>

      <!-- 10. FINAL SUMMARY -->
      <section class="slide bg-10" data-bg="rgba(255,31,110,0.4)">
        <div class="kicker">Your Official Archetype</div>
        <h2 style="font-size:32px">${escHtml(s.archetype.title)}</h2>
        <p class="lead">${escHtml(s.archetype.desc)}</p>
        <div class="glass grid-2" style="margin-bottom:10px;font-size:12px">
          <div><div style="opacity:0.7;font-size:10px">LIKES</div><strong>${fmtNum(s.likes)}</strong></div>
          <div><div style="opacity:0.7;font-size:10px">COMMENT RATE</div><strong>${s.commentRate.toFixed(1)}%</strong></div>
          <div><div style="opacity:0.7;font-size:10px">WORDS TYPED</div><strong>${fmtNum(s.totalWords)}</strong></div>
          <div><div style="opacity:0.7;font-size:10px">TOTAL BILLED</div><strong>${fmtMoney(s.totalSpend, s.currency)}</strong></div>
        </div>
        <button class="cta-btn" id="copyBtn">📋 Copy Wrapped Summary</button>
        <div class="cta-row">
          <button type="button" id="replayBtn">↺ Replay</button>
          <button type="button" id="newFileBtn">🧹 Clear &amp; Upload New</button>
        </div>
      </section>
    `;
  }

  // --- Story Player ---
  function destroyCharts() {
    state.charts.forEach((c) => { try { c.destroy(); } catch {} });
    state.charts = [];
  }

  function renderWrapped(stats) {
    state.stats = stats;
    state.current = 0;
    state.paused = false;
    state.progress = 0;
    destroyCharts();

    $('eraBadge').textContent = stats.spanLabel;
    $('slidesContainer').innerHTML = buildSlidesHTML(stats);
    state.slides = Array.from($('slidesContainer').querySelectorAll('.slide'));

    $('progressBar').innerHTML = state.slides.map((_, i) =>
      `<div class="prog-seg" data-i="${i}"><div class="prog-fill" id="pf-${i}"></div></div>`
    ).join('');
    $('progressBar').querySelectorAll('.prog-seg').forEach((seg) => {
      seg.addEventListener('click', (e) => {
        e.stopPropagation();
        goTo(Number(seg.dataset.i));
      });
    });

    // Opener toggle
    const opList = $('openerList');
    const renderOp = (mode) => {
      const arr = mode === 'latest' ? stats.topOpenersLatest : stats.topOpenersAll;
      $('opAllBtn').classList.toggle('active', mode !== 'latest');
      $('opLatestBtn').classList.toggle('active', mode === 'latest');
      if (!arr.length) {
        opList.innerHTML = `<div class="glass" style="font-size:12px">No repeated openers found here!</div>`;
        return;
      }
      const max = arr[0][1] || 1;
      opList.innerHTML = arr.map(([line, count], i) => `
        <div class="glass" style="padding:10px 12px">
          <div class="row" style="font-size:12px;font-weight:700">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span style="color:#ff70a6">#${i + 1}</span> ${escHtml(line)}</span>
            <span style="color:#fde047;flex-shrink:0">${count}×</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.max(12, Math.round((count / max) * 100))}%"></div></div>
        </div>
      `).join('');
    };
    $('opAllBtn').addEventListener('click', (e) => { e.stopPropagation(); renderOp('all'); });
    $('opLatestBtn').addEventListener('click', (e) => { e.stopPropagation(); renderOp('latest'); });

    $('startBtn').addEventListener('click', (e) => { e.stopPropagation(); goTo(1); });
    $('replayBtn').addEventListener('click', (e) => { e.stopPropagation(); goTo(0); });
    $('newFileBtn').addEventListener('click', (e) => { e.stopPropagation(); resetApp(); });
    $('copyBtn').addEventListener('click', (e) => { e.stopPropagation(); copySummary(stats); });

    $('uploadView').classList.add('hidden');
    $('wrappedView').classList.remove('hidden');

    initCharts(stats);
    goTo(0);

    clearInterval(state.timerId);
    state.timerId = setInterval(() => {
      if (state.paused || state.current === 0 || state.current === state.slides.length - 1) return;
      state.progress += 1.4;
      if (state.progress >= 100) goTo(state.current + 1);
      else updateProgress();
    }, 100);
  }

  function initCharts(s) {
    if (typeof Chart === 'undefined') return;
    const yc = $('yearlyChart');
    if (yc && s.years.length) {
      state.charts.push(new Chart(yc.getContext('2d'), {
        type: 'bar',
        data: {
          labels: s.years,
          datasets: [
            { label: 'Likes', data: s.yearlyLikes, backgroundColor: '#fde047', borderRadius: 5 },
            { label: 'Skips', data: s.yearlySkips, backgroundColor: 'rgba(255,255,255,0.28)', borderRadius: 5 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#fff', boxWidth: 10, font: { size: 11 } } } },
          scales: {
            x: { ticks: { color: 'rgba(255,255,255,0.85)', font: { size: 10 } }, grid: { display: false } },
            y: { ticks: { color: 'rgba(255,255,255,0.7)', font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.1)' } }
          }
        }
      }));
    }

    const hc = $('hourlyChart');
    if (hc) {
      state.charts.push(new Chart(hc.getContext('2d'), {
        type: 'line',
        data: {
          labels: Array.from({ length: 24 }, (_, h) => h === 0 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`),
          datasets: [
            { label: 'Likes', data: s.likesByHour, borderColor: '#fde047', backgroundColor: 'rgba(253,224,71,0.15)', borderWidth: 2.5, tension: 0.35, fill: true, pointRadius: 0 },
            { label: 'Chats', data: s.chatsByHour, borderColor: '#38bdf8', backgroundColor: 'rgba(56,189,248,0.15)', borderWidth: 2.5, tension: 0.35, fill: true, pointRadius: 0 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#fff', boxWidth: 10, font: { size: 11 } } } },
          scales: {
            x: { ticks: { color: 'rgba(255,255,255,0.75)', font: { size: 9 }, maxTicksLimit: 8 }, grid: { display: false } },
            y: { ticks: { color: 'rgba(255,255,255,0.7)', font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.1)' } }
          }
        }
      }));
    }
  }

  function updateProgress() {
    state.slides.forEach((_, i) => {
      const seg = $('progressBar').children[i];
      const fill = $('pf-' + i);
      if (!seg || !fill) return;
      if (i < state.current) { seg.classList.add('done'); fill.style.width = '100%'; }
      else if (i === state.current) { seg.classList.remove('done'); fill.style.width = `${state.progress}%`; }
      else { seg.classList.remove('done'); fill.style.width = '0%'; }
    });
  }

  function goTo(idx) {
    const total = state.slides.length;
    if (idx < 0 || idx >= total) return;
    state.current = idx;
    state.progress = 0;

    state.slides.forEach((el, i) => {
      el.classList.remove('active', 'exit-left');
      if (i < idx) el.classList.add('exit-left');
      if (i === idx) { el.classList.add('active'); el.scrollTop = 0; }
    });

    const bg = state.slides[idx].dataset.bg || 'rgba(255,45,120,0.25)';
    $('ambientBg').style.background = `radial-gradient(circle at 25% 25%, ${bg}, transparent 55%), #07070c`;
    $('slideCounter').textContent = `${idx + 1} / ${total}`;
    $('prevBtn').disabled = idx === 0;
    $('nextBtn').disabled = idx === total - 1;
    updateProgress();

    if (idx === total - 1 && typeof confetti === 'function') {
      confetti({ particleCount: 90, spread: 75, origin: { y: 0.65 } });
    }
  }

  function copySummary(s) {
    const text = [
      `🌹 ${s.name === 'Your' ? 'My' : s.name + "'s"} Hinge Wrapped (${s.spanLabel})`,
      `Archetype: ${s.archetype.title}`,
      `• ${fmtNum(s.totalSwipes)} swipes: ${fmtNum(s.likes)} likes | ${fmtNum(s.skips)} skips | ${fmtNum(s.roses)} roses | ${fmtNum(s.blocks)} blocks`,
      `• ${s.commentRate.toFixed(1)}% comment rate on likes`,
      `• ${fmtNum(s.totalWords)} words typed across ${fmtNum(s.totalMessages)} messages`,
      `• Total billed: ${fmtMoney(s.totalSpend, s.currency)}`
    ].join('\n');

    const done = () => {
      if (window.Metrics) window.Metrics.track('summaries_copied');
      toast('Wrapped summary copied!');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch {}
    document.body.removeChild(ta);
    cb();
  }

  // Wipe everything from memory
  function resetApp() {
    clearInterval(state.timerId);
    destroyCharts();
    state.stats = null;
    state.slides = [];
    $('slidesContainer').innerHTML = '';
    $('zipInput').value = '';
    $('folderInput').value = '';
    $('statusBox').classList.add('hidden');
    $('errorBox').classList.add('hidden');
    $('wrappedView').classList.add('hidden');
    $('uploadView').classList.remove('hidden');
    toast('All data cleared from memory');
  }

  // --- Event Wiring ---
  if (window.Metrics) window.Metrics.track('page_views');

  async function handleFile(promise, sourceType) {
    try {
      const stats = await promise;
      $('statusBox').classList.add('hidden');
      if (window.Metrics) {
        window.Metrics.track('wraps_created');
        if (sourceType) window.Metrics.track(sourceType);
      }
      renderWrapped(stats);
    } catch (err) {
      showError(err && err.message ? err.message : 'Could not read that file. Please try your Hinge .zip export.');
    }
  }

  $('zipInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) handleFile(ingestZip(file), 'zip_uploads');
  });

  $('folderInput').addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length) handleFile(ingestFolder(e.target.files), 'folder_uploads');
  });

  const dz = $('dropzone');
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => {
    e.preventDefault();
    dz.classList.add('dragover');
  }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
  }));
  dz.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(ingestZip(file), 'zip_uploads');
  });

  $('demoBtn').addEventListener('click', () => {
    if (window.Metrics) window.Metrics.track('demo_views');
    renderWrapped(getDemoStats());
  });
  $('prevBtn').addEventListener('click', () => goTo(state.current - 1));
  $('nextBtn').addEventListener('click', () => goTo(state.current + 1));
  $('desktopPrev').addEventListener('click', () => goTo(state.current - 1));
  $('desktopNext').addEventListener('click', () => goTo(state.current + 1));
  $('tapLeft').addEventListener('click', () => goTo(state.current - 1));
  $('tapRight').addEventListener('click', () => goTo(state.current + 1));
  $('resetBtn').addEventListener('click', resetApp);

  $('pauseBtn').addEventListener('click', () => {
    state.paused = !state.paused;
    $('pauseBtn').textContent = state.paused ? '▶' : '⏸';
    toast(state.paused ? 'Paused' : 'Playing');
  });

  document.addEventListener('keydown', (e) => {
    if ($('wrappedView').classList.contains('hidden')) return;
    if (e.key === 'ArrowRight') goTo(state.current + 1);
    else if (e.key === 'ArrowLeft') goTo(state.current - 1);
    else if (e.key === ' ') { e.preventDefault(); $('pauseBtn').click(); }
  });
})();
