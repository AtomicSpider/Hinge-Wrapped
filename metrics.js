/*
 * Anonymous usage counters for Hinge Wrapped.
 * Tracks ONLY aggregate integer counts — never names, messages, IPs,
 * file contents, cookies, or any personal data from Hinge exports.
 *
 * Connected to Supabase (free Postgres tier). Use ONLY the public
 * `sb_publishable_...` (or legacy `anon`) key — never a secret key.
 */
(() => {
  'use strict';

  const CONFIG = Object.assign(
    {
      provider: 'supabase', // 'local' | 'supabase' | 'counterapi'
      supabaseUrl: 'https://odtjxefygaqaqyhqqauk.supabase.co',
      supabaseAnonKey: 'sb_publishable_8nft8F_y0iGPkyEw0sToAQ_jjnH_Svn',
      counterNamespace: 'hinge-wrapped-app'
    },
    window.HINGE_WRAPPED_CONFIG || {}
  );

  const KEYS = [
    'page_views',
    'wraps_created',
    'zip_uploads',
    'folder_uploads',
    'demo_views',
    'summaries_copied'
  ];

  const LOCAL_KEY = 'hinge_wrapped_metrics_v1';

  function emptyCounts() {
    return Object.fromEntries(KEYS.map((k) => [k, 0]));
  }

  function readLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
      const out = emptyCounts();
      for (const k of KEYS) out[k] = Number(raw[k]) || 0;
      return out;
    } catch {
      return emptyCounts();
    }
  }

  function writeLocal(counts) {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(counts));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  function supabaseHeaders(extra = {}) {
    const key = CONFIG.supabaseAnonKey;
    const headers = Object.assign({ apikey: key }, extra);
    // Only send Authorization Bearer for legacy JWT anon keys (eyJ...).
    // New sb_publishable_... keys authenticate via the apikey header alone.
    if (key.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${key}`;
    }
    return headers;
  }

  function hasSupabaseConfig() {
    return (
      CONFIG.provider === 'supabase' &&
      Boolean(CONFIG.supabaseUrl) &&
      Boolean(CONFIG.supabaseAnonKey)
    );
  }

  async function track(eventKey) {
    if (!KEYS.includes(eventKey)) return;

    if (hasSupabaseConfig()) {
      try {
        await fetch(`${CONFIG.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/increment_metric`, {
          method: 'POST',
          headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ metric_key: eventKey }),
          keepalive: true
        });
        return;
      } catch {
        // Silently ignore telemetry failures so the app never breaks
        return;
      }
    }

    if (CONFIG.provider === 'counterapi' && CONFIG.counterNamespace) {
      try {
        const ns = encodeURIComponent(CONFIG.counterNamespace);
        await fetch(`https://api.counterapi.dev/v1/${ns}/${eventKey}/up`, {
          method: 'GET',
          keepalive: true
        });
        return;
      } catch {
        return;
      }
    }

    const counts = readLocal();
    counts[eventKey] = (counts[eventKey] || 0) + 1;
    writeLocal(counts);
  }

  async function fetchAll() {
    if (hasSupabaseConfig()) {
      try {
        const res = await fetch(
          `${CONFIG.supabaseUrl.replace(/\/$/, '')}/rest/v1/usage_metrics?select=key,count`,
          { headers: supabaseHeaders() }
        );
        if (!res.ok) throw new Error('Supabase read failed');
        const rows = await res.json();
        const counts = emptyCounts();
        for (const r of rows) {
          if (KEYS.includes(r.key)) counts[r.key] = Number(r.count) || 0;
        }
        return { source: 'Global · Supabase', live: true, counts };
      } catch {
        return { source: 'Global · Unavailable (showing local)', live: false, counts: readLocal() };
      }
    }

    if (CONFIG.provider === 'counterapi' && CONFIG.counterNamespace) {
      const ns = encodeURIComponent(CONFIG.counterNamespace);
      const counts = emptyCounts();
      try {
        await Promise.all(
          KEYS.map(async (k) => {
            const res = await fetch(`https://api.counterapi.dev/v1/${ns}/${k}`);
            if (!res.ok) return;
            const data = await res.json();
            counts[k] = Number(data.count) || 0;
          })
        );
        return { source: 'Global · CounterAPI', live: true, counts };
      } catch {
        return { source: 'Global · Unavailable (showing local)', live: false, counts: readLocal() };
      }
    }

    return { source: 'Local browser only', live: false, counts: readLocal() };
  }

  function clearLocal() {
    try {
      localStorage.removeItem(LOCAL_KEY);
    } catch {
      // Ignore
    }
  }

  window.Metrics = {
    provider: hasSupabaseConfig() ? 'supabase' : 'local',
    track,
    fetchAll,
    clearLocal
  };
})();
