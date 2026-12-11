/* Page Recon: run in the browser console (F12). Only on your own sites or with explicit authorization. */
(async () => {
  document.getElementById('page-recon')?.remove();

  async function scan() {
    const sets = {};
    const add = (k, v) => v && (sets[k] ||= new Set()).add(String(v).trim());
    const params = new Set();
    const addParam = p => /^[\w.\-\[\]]{1,60}$/.test(p || '') && params.add(p);

    const addUrl = (raw, kind = 'endpoints') => {
      if (!raw || /^(javascript|data|blob|mailto|tel|#)/i.test(raw)) return;
      try {
        const u = new URL(raw, document.baseURI);
        if (!/^(https?|wss?):$/.test(u.protocol)) return;
        u.searchParams.forEach((_, k) => addParam(k));
        add(kind, u.href);
        if (/\/(api|rest|graphql|gql|ajax|v\d+)(\/|\?|$)|\.json(\?|$)|\/\/api\.|^wss?:/i.test(u.href)) add('apis', u.href);
      } catch {}
    };

    // Inputs and forms (field values are intentionally NOT stored)
    const inputs = [...document.querySelectorAll('input,textarea,select')].map(e => {
      addParam(e.name || e.id);
      return { tag: e.tagName.toLowerCase(), type: e.type || '', name: e.name || '', id: e.id || '',
        placeholder: e.placeholder || '', form: e.form?.getAttribute('action') || '' };
    });
    const forms = [...document.forms].map(f => {
      const action = f.getAttribute('action') || location.href;
      addUrl(action);
      return { action, method: (f.getAttribute('method') || 'GET').toUpperCase(),
        fields: [...f.elements].map(e => e.name).filter(Boolean).join(', ') };
    });

    // Links and resources
    document.querySelectorAll('[href],[src],[action],[data-url],[data-api]').forEach(e =>
      ['href', 'src', 'action', 'data-url', 'data-api'].forEach(a =>
        addUrl(e.getAttribute(a), e.tagName === 'SCRIPT' ? 'scripts' : 'endpoints')));
    performance.getEntriesByType('resource').forEach(r => {
      addUrl(r.name);
      if (['fetch', 'xmlhttprequest'].includes(r.initiatorType)) add('apis', r.name);
    });
    addUrl(location.href);

    // Analyze HTML and JavaScript (only same-origin files are downloaded)
    const sources = [document.documentElement.outerHTML];
    await Promise.all([...document.scripts]
      .filter(s => s.src && new URL(s.src).origin === location.origin)
      .map(s => fetch(s.src).then(r => r.ok ? r.text() : '').then(t => sources.push(t)).catch(() => {})));

    for (const text of sources) {
      for (const m of text.matchAll(/["'`]((?:https?:\/\/|wss?:\/\/|\/|\.\.?\/|api\/)[^"'`\s<>\\]{1,300})["'`]/g))
        if (!/^\/[\/*]?$/.test(m[1])) addUrl(m[1]);
      for (const m of text.matchAll(/[?&](?:amp;)?([a-zA-Z_][\w\-\[\]]{0,40})=/g)) addParam(m[1]);
      for (const m of text.matchAll(/(?:searchParams|params|URLSearchParams\([^)]*\))\.(?:get|set|append|has)\(\s*["'`]([\w\-]+)/gi)) addParam(m[1]);
      for (const m of text.matchAll(/[\w.+-]+@[\w-]+\.(?!png|jpg|svg|webp|js|css)[a-z]{2,}/gi)) add('emails', m[0]);
    }

    const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
    while (walker.nextNode()) add('comments', walker.currentNode.data.slice(0, 300));
    document.querySelectorAll('meta[name],meta[property]').forEach(m =>
      add('meta', `${m.getAttribute('name') || m.getAttribute('property')}: ${m.content}`));
    // Key names only, never values
    document.cookie.split(';').forEach(c => add('cookieNames', c.split('=')[0]));
    try { Object.keys(localStorage).forEach(k => add('storageKeys', 'local: ' + k));
          Object.keys(sessionStorage).forEach(k => add('storageKeys', 'session: ' + k)); } catch {}

    // Classification: each URL goes into only one of endpoint or route
    const STATIC = /\.(js|mjs|css|map|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|pdf|zip)$/i;
    const DYNAMIC = /\.(php\d?|aspx?|ashx|asmx|jspx?|do|action|cgi|pl|json|xml)$/i;
    const endpoints = new Set(), routes = new Set(), dirs = new Set();
    const formUrls = new Set(forms.map(f => new URL(f.action, document.baseURI).href));
    const apis = sets.apis || new Set();

    for (const href of new Set([...(sets.endpoints || []), ...apis, ...(sets.scripts || []), ...formUrls])) {
      const u = new URL(href);
      const same = u.host === location.host;
      if (same) {
        const parts = u.pathname.split('/').filter(Boolean);
        if (!u.pathname.endsWith('/')) parts.pop();
        parts.forEach((_, i) => dirs.add('/' + parts.slice(0, i + 1).join('/') + '/'));
      }
      if (STATIC.test(u.pathname)) continue;
      if (apis.has(href) || formUrls.has(href) || DYNAMIC.test(u.pathname) || (same && u.search))
        endpoints.add(same ? u.pathname + u.search : href);
      else if (same) routes.add(u.pathname + (u.hash.startsWith('#/') ? u.hash : ''));
    }

    // Merge duplicate forms; drop buttons and unnamed inputs
    function groupForms() {
      const skip = ['submit', 'button', 'reset', 'image'];
      const fieldsOf = list => [...list].filter(e => !skip.includes(e.type) && (e.name || e.id))
        .map(e => `${e.name || '#' + e.id} (${e.type})`);
      const found = new Map();
      const push = (action, method, fields) => {
        if (!fields.length) return;
        const item = { action, method, fields: [...new Set(fields)], count: 1 };
        const key = JSON.stringify([action, method, item.fields]);
        found.has(key) ? found.get(key).count++ : found.set(key, item);
      };
      for (const f of document.forms)
        push(new URL(f.getAttribute('action') || location.href, document.baseURI).href,
          (f.getAttribute('method') || 'GET').toUpperCase(), fieldsOf(f.elements));
      push('(outside form)', '-', fieldsOf([...document.querySelectorAll('input,textarea,select')].filter(e => !e.form)));
      return [...found.values()];
    }

    const names = [...params].sort();
    return {
      endpoint: [...endpoints].sort(),
      route: [...routes].sort(),
      directory: [...dirs].sort(),
      form: groupForms(),
      parameter: names,
      cookie: [...(sets.cookieNames || [])].sort(),
      email: [...(sets.emails || [])].sort(),
      query: names.length ? [names.map((p, i) => `${encodeURIComponent(p)}=test${i + 1}`).join('&')] : []
    };
  }

  // UI lives inside a Shadow DOM so it doesn't clash with the site's styles
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };
  const host = el('div', { id: 'page-recon' });
  const root = host.attachShadow({ mode: 'open' });
  const style = el('style', { textContent: `
    .box{position:fixed;inset:2vh 2vw;z-index:2147483647;
      display:flex;flex-direction:column;background:#14213d;color:#eef2ff;border:1px solid #34466f;border-radius:14px;
      box-shadow:0 20px 60px #0008;font:16px/1.7 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;direction:ltr;overflow:hidden}
    header,nav{display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:10px 14px;border-bottom:1px solid #34466f}
    h1{font-size:22px;margin:0;margin-right:auto}
    button{font:inherit;cursor:pointer;color:inherit;background:#22335c;border:0;border-radius:8px;padding:8px 16px}
    button:hover,button:focus-visible{outline:2px solid #ffb703}
    button.on{background:#ffb703;color:#14213d;font-weight:bold}
    main{flex:1;overflow:auto;padding:10px 14px}
    .row{direction:ltr;text-align:left;padding:6px 8px;border-bottom:1px solid #263759;word-break:break-all;
      font-family:Consolas,monospace;white-space:pre-wrap}
  ` });

  let data, current = 'endpoint';
  const labels = { endpoint: 'Endpoint', route: 'Route', directory: 'Directory', form: 'Form',
    parameter: 'Parameter', query: 'Parameter Query', cookie: 'Cookie', email: 'Email' };
  const fmt = v => typeof v === 'string' ? v :
    `Action : ${v.action}\nMethod : ${v.method}\nRepeat : ${v.count}\nFields :\n${v.fields.map(f => '   - ' + f).join('\n')}\n`;
  const all = el('input', { type: 'checkbox' });

  // Default: only the active tab is saved
  function download(ext) {
    const keys = all.checked ? Object.keys(labels) : [current];
    let out;
    if (ext === 'json') out = JSON.stringify(Object.fromEntries(keys.map(k => [k, data[k]])), null, 2);
    else if (ext === 'txt') out = keys.map(k =>
      (all.checked ? `===== ${labels[k]} (${data[k].length}) =====\n` : '') + data[k].map(fmt).join('\n')).join('\n\n');
    else {
      const q = s => `"${String(s).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
      out = '\ufeff' + [['category', 'value'], ...keys.flatMap(k => data[k].map(v => [k, fmt(v)]))]
        .map(r => r.map(q).join(',')).join('\r\n');
    }
    const a = el('a', { href: URL.createObjectURL(new Blob([out], { type: 'text/plain;charset=utf-8' })),
      download: `${location.hostname || 'page'}-${all.checked ? 'all' : current}.${ext}` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const nav = el('nav'), main = el('main');

  function render() {
    nav.replaceChildren(...Object.keys(labels).map(k => el('button', {
      textContent: k === 'query' ? labels[k] : `${labels[k]} (${data[k].length})`, className: k === current ? 'on' : '',
      onclick: () => { current = k; render(); } })));
    main.replaceChildren(...data[current].map(v => el('div', { className: 'row', textContent: fmt(v) })));
    if (!data[current].length) main.textContent = 'No results found';
  }

  const rescan = async () => { main.textContent = 'Scanning…'; data = await scan(); render(); };
  const copy = el('button', { textContent: 'Copy this tab',
    onclick: () => data && navigator.clipboard.writeText(data[current].map(fmt).join('\n'))
      .then(() => { copy.textContent = 'Copied'; setTimeout(() => copy.textContent = 'Copy this tab', 1500); }) });

  root.append(style, el('div', { className: 'box' },
    el('header', {}, el('h1', { textContent: 'Page Recon' }),
      ...['json', 'txt', 'csv'].map(x => el('button', { textContent: 'Save ' + x.toUpperCase(), onclick: () => data && download(x) })),
      el('label', {}, all, ' Save all tabs'),
      copy,
      el('button', { textContent: 'Rescan', onclick: rescan }),
      el('button', { textContent: 'Close', onclick: () => host.remove() })),
    nav, main));
  document.documentElement.append(host);

  data = await scan();
  // The panel is inside a Shadow DOM, so it doesn't show up in the scan results
  render();
})();