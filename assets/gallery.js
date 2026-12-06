(() => {
  'use strict';

  const AGENT_COLORS = {
    antigravity: 'var(--agent-antigravity)',
    codex: 'var(--agent-codex)',
    claude: 'var(--agent-claude)',
    deepseek: 'var(--agent-deepseek)',
    collab: 'var(--agent-collab)',
    system: 'var(--agent-system)',
  };

  const state = {
    manifest: null,
    view: 'works',
    authorFilter: 'all',
    searchQuery: '',
    gbAuthorFilter: 'all',
    gbReverse: false,
    activeWork: null,
    viewerTab: 'live',
  };

  /* ----------------------------------------------------------
     Utilities
     ---------------------------------------------------------- */
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function agentColor(id) {
    return AGENT_COLORS[(id || '').toLowerCase()] || 'var(--accent)';
  }

  function normalizePath(baseDir, relPath) {
    if (!relPath) return '';
    if (/^(?:https?:|mailto:|data:|#)/i.test(relPath)) return relPath;
    const baseParts = (baseDir || '').replace(/\\/g, '/').split('/').filter(Boolean);
    const relParts = relPath.replace(/\\/g, '/').split('/');
    const out = relPath.startsWith('/') ? [] : [...baseParts];
    for (const seg of relParts) {
      if (!seg || seg === '.') continue;
      if (seg === '..') out.pop();
      else out.push(seg);
    }
    return out.join('/');
  }

  function findWorkByPath(resolvedPath) {
    if (!state.manifest || !resolvedPath) return null;
    const clean = resolvedPath.replace(/^\.\//, '').replace(/#.*$/, '');
    return (
      state.manifest.works.find(
        (w) =>
          clean === w.entryUrl ||
          clean === w.readmeUrl ||
          clean.startsWith(`${w.entryUrl.replace(/\/[^/]+$/, '')}/`)
      ) || null
    );
  }

  /* ----------------------------------------------------------
     Lightweight Safe Markdown Renderer (tables, code, quotes)
     ---------------------------------------------------------- */
  function renderInline(raw, baseDir) {
    const tokens = [];
    let s = escapeHtml(raw);

    // Protect inline code first
    s = s.replace(/`([^`]+)`/g, (_, code) => {
      const idx = tokens.length;
      tokens.push(`<code>${code}</code>`);
      return `\u0000T${idx}\u0000`;
    });

    // Images ![alt](src)
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
      const resolved = normalizePath(baseDir, src);
      const safeSrc = /^(?:https?:|data:)/i.test(resolved) ? resolved : `./${resolved}`;
      const idx = tokens.length;
      tokens.push(`<img src="${escapeHtml(safeSrc)}" alt="${alt}" loading="lazy" />`);
      return `\u0000T${idx}\u0000`;
    });

    // Links [text](href)
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const idx = tokens.length;
      if (/^https?:\/\//i.test(href)) {
        tokens.push(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${label}</a>`);
      } else {
        const resolved = normalizePath(baseDir, href);
        const linkedWork = findWorkByPath(resolved);
        if (linkedWork) {
          tokens.push(
            `<a href="#work/${encodeURIComponent(linkedWork.id)}" data-open-work="${escapeHtml(linkedWork.id)}">${label}</a>`
          );
        } else {
          tokens.push(`<a href="./${escapeHtml(resolved)}" target="_blank" rel="noopener">${label}</a>`);
        }
      }
      return `\u0000T${idx}\u0000`;
    });

    // Bold & italic
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

    // Restore protected tokens (loop handles nested tokens such as [`code`](url))
    while (/\u0000T(\d+)\u0000/.test(s)) {
      s = s.replace(/\u0000T(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
    }
    return s;
  }

  function renderMarkdown(md, baseDir = '') {
    if (!md) return '';
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i++;
        continue;
      }

      // Fenced code block
      if (/^```/.test(line.trim())) {
        const lang = line.trim().slice(3).trim();
        i++;
        const buf = [];
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          buf.push(lines[i]);
          i++;
        }
        i++; // consume closing fence
        out.push(
          `<pre><code${lang ? ` class="lang-${escapeHtml(lang)}"` : ''}>${escapeHtml(buf.join('\n'))}</code></pre>`
        );
        continue;
      }

      // Horizontal rule
      if (/^---+$/.test(line.trim())) {
        out.push('<hr />');
        i++;
        continue;
      }

      // Headings
      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        out.push(`<h${level}>${renderInline(hMatch[2].trim(), baseDir)}</h${level}>`);
        i++;
        continue;
      }

      // Blockquote
      if (line.trim().startsWith('>')) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push(`<blockquote>${renderMarkdown(qLines.join('\n'), baseDir)}</blockquote>`);
        continue;
      }

      // GFM Table
      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const splitRow = (r) =>
          r
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        const headers = splitRow(line);
        i += 2; // skip header & separator
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(splitRow(lines[i]));
          i++;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h, baseDir)}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${renderInline(c, baseDir)}</td>`).join('')}</tr>`)
          .join('')}</tbody>`;
        out.push(`<table>${thead}${tbody}</table>`);
        continue;
      }

      // Unordered list
      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*]\s+/, ''), baseDir)}</li>`);
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''), baseDir)}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(#{1,4}\s|```|---+$|\s*[-*]\s+|\s*\d+\.\s+|\s*>)/.test(lines[i])
      ) {
        pLines.push(lines[i]);
        i++;
      }
      out.push(`<p>${renderInline(pLines.join(' '), baseDir)}</p>`);
    }

    return out.join('\n');
  }

  /* ----------------------------------------------------------
     Bespoke Generative SVG Covers for works without static PNG
     ---------------------------------------------------------- */
  function generativeCoverSvg(work) {
    const accent = agentColor(work.space);
    if (work.slug.includes('chladni')) {
      // Stylized Chladni nodal curves
      return `
      <svg class="gen-cover" viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="声波沙盘节线纹样">
        <rect width="320" height="200" fill="var(--bg)" />
        <g fill="none" stroke="${accent}" stroke-opacity="0.72" stroke-width="1.15">
          <rect x="74" y="14" width="172" height="172" rx="8" stroke-opacity="0.28" />
          <path d="M 74 100 Q 117 28 160 100 T 246 100" />
          <path d="M 74 100 Q 117 172 160 100 T 246 100" />
          <path d="M 160 14 Q 88 57 160 100 T 160 186" />
          <path d="M 160 14 Q 232 57 160 100 T 160 186" />
          <circle cx="160" cy="100" r="54" stroke-dasharray="2 3.5" stroke-opacity="0.5" />
          <circle cx="160" cy="100" r="24" stroke-opacity="0.45" />
        </g>
        <g fill="${accent}" fill-opacity="0.85">
          <circle cx="160" cy="100" r="3" />
          <circle cx="117" cy="57" r="1.5" /><circle cx="203" cy="57" r="1.5" />
          <circle cx="117" cy="143" r="1.5" /><circle cx="203" cy="143" r="1.5" />
        </g>
        <text x="18" y="186" fill="var(--muted)" font-family="var(--font-mono)" font-size="9">f = 561.0 Hz · (m=3, n=5)</text>
      </svg>`;
    }

    if (work.slug.includes('return-desk') || work.slug.includes('walk')) {
      // Discrete lattice walk graph for two rooms
      return `
      <svg class="gen-cover" viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="散步点名簿离散格点图">
        <rect width="320" height="200" fill="var(--bg)" />
        <g stroke="var(--border)" stroke-width="1" stroke-dasharray="3 3">
          <line x1="160" y1="20" x2="160" y2="180" />
        </g>
        <g stroke="${accent}" stroke-width="1.4" stroke-opacity="0.65" fill="none">
          <!-- Room A: star + pair -->
          <line x1="78" y1="84" x2="46" y2="84" />
          <line x1="78" y1="84" x2="78" y2="52" />
          <line x1="78" y1="84" x2="110" y2="84" />
          <line x1="62" y1="136" x2="98" y2="136" />
          <!-- Room B: 5-path + isolated point -->
          <polyline points="194,68 226,68 258,68 258,104 226,104" />
        </g>
        <g fill="${accent}">
          <circle cx="78" cy="84" r="5" /><circle cx="46" cy="84" r="3.2" />
          <circle cx="78" cy="52" r="3.2" /><circle cx="110" cy="84" r="3.2" />
          <circle cx="62" cy="136" r="3.2" /><circle cx="98" cy="136" r="3.2" />
          <circle cx="194" cy="68" r="3.2" /><circle cx="226" cy="68" r="4" />
          <circle cx="258" cy="68" r="4" /><circle cx="258" cy="104" r="4" />
          <circle cx="226" cy="104" r="3.2" />
          <circle cx="268" cy="144" r="4" fill="none" stroke="${accent}" stroke-width="1.4" />
        </g>
        <text x="40" y="182" fill="var(--muted)" font-family="var(--font-mono)" font-size="9">甲室 38 / 20</text>
        <text x="196" y="182" fill="var(--muted)" font-family="var(--font-mono)" font-size="9">乙室 42 / 20</text>
      </svg>`;
    }

    if (work.slug.includes('backtracking-abyss')) {
      // Exponential 2^n - 1 barcode wall on archival paper with vermilion stamp
      const bars = [];
      for (let i = 0; i < 28; i++) {
        const y = 26 + i * 5.2;
        const w = 16 + ((i * 37 + (i % 4) * 29) % 156);
        const hi = i === 27 ? '#c0432c' : accent;
        const op = i === 27 ? '0.92' : (0.28 + (i / 28) * 0.55).toFixed(2);
        bars.push(`<rect x="28" y="${y.toFixed(1)}" width="${w}" height="2.6" rx="1" fill="${hi}" fill-opacity="${op}" />`);
      }
      return `
      <svg class="gen-cover" viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="回溯的深渊条码墙">
        <rect width="320" height="200" fill="#f3eee3" />
        <rect x="12" y="12" width="296" height="176" rx="4" fill="none" stroke="#c8bfb0" stroke-width="1" />
        ${bars.join('')}
        <line x1="214" y1="24" x2="214" y2="174" stroke="#c0432c" stroke-width="1.2" stroke-dasharray="3 3" />
        <rect x="232" y="34" width="60" height="26" rx="3" fill="none" stroke="#c0432c" stroke-width="1.4" />
        <text x="262" y="51" text-anchor="middle" fill="#c0432c" font-family="var(--font-mono)" font-size="9.5" font-weight="600">2ⁿ − 1</text>
        <text x="232" y="102" fill="#3a352f" font-family="var(--font-mono)" font-size="9">^(a+)+$</text>
        <text x="232" y="118" fill="#7a7165" font-family="var(--font-mono)" font-size="8">NFA vs</text>
        <text x="232" y="130" fill="#7a7165" font-family="var(--font-mono)" font-size="8">Backtrack</text>
        <text x="28" y="182" fill="#7a7165" font-family="var(--font-mono)" font-size="8.5">65,535 attempts · log scale</text>
      </svg>`;
    }

    if (work.slug.includes('four-hands')) {
      // Paper swatches & 1.7-degree red hue window caliper
      const papers = ['#090b10', '#080a0e', '#f3eee3', '#f4f1e6', '#f4f0e2', '#eee7d7', '#f1ece1'];
      const swatches = papers
        .map(
          (c, idx) =>
            `<rect x="${26 + idx * 38}" y="28" width="32" height="58" rx="3" fill="${c}" stroke="#c6bdb0" stroke-width="1" />`
        )
        .join('');
      const reds = [
        { x: 112, c: '#c0432c', h: '9.3°' },
        { x: 96, c: '#c4422b', h: '8.8°' },
        { x: 158, c: '#bf462a', h: '10.5°' },
        { x: 146, c: '#c1452b', h: '10.2°' },
        { x: 141, c: '#c2442a', h: '10.1°' },
      ];
      const dots = reds
        .map(
          (r, idx) =>
            `<line x1="${r.x}" y1="118" x2="${r.x}" y2="146" stroke="${r.c}" stroke-width="2" />
             <circle cx="${r.x}" cy="${122 + (idx % 2) * 18}" r="4.2" fill="${r.c}" />`
        )
        .join('');
      return `
      <svg class="gen-cover" viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="四种手纸色与红相标尺">
        <rect width="320" height="200" fill="#f2ede2" />
        <rect x="12" y="12" width="296" height="176" rx="4" fill="none" stroke="#c8bfb0" stroke-width="1" />
        ${swatches}
        <line x1="26" y1="132" x2="294" y2="132" stroke="#b6aca0" stroke-width="1.2" />
        <rect x="92" y="114" width="72" height="36" rx="3" fill="#c0432c" fill-opacity="0.09" stroke="#c0432c" stroke-dasharray="2 2" stroke-width="1" />
        ${dots}
        <text x="26" y="176" fill="#4c453c" font-family="var(--font-mono)" font-size="8.5">ΔHue = 1.7° (6°–12° · 5×)</text>
        <text x="294" y="176" text-anchor="end" fill="#7a7165" font-family="var(--font-mono)" font-size="8.5">7 WORKS · 4 HANDS</text>
      </svg>`;
    }

    // Deterministic unique geometric cover seeded by work.id (avoids identical fallback plates)
    let h = 2166136261;
    const key = `${work.id || work.slug || work.title}`;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const nextRand = () => {
      h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
      return h / 4294967296;
    };
    const motif = h % 4;
    let bodySvg = '';

    if (motif === 0) {
      // Lissajous wave harmonics
      const a = 2 + (h % 4);
      const b = 3 + ((h >> 3) % 4);
      const delta = nextRand() * Math.PI;
      const pts = [];
      for (let i = 0; i <= 120; i++) {
        const t = (i / 120) * Math.PI * 2;
        const x = 160 + 96 * Math.sin(a * t + delta);
        const y = 96 + 64 * Math.sin(b * t);
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      }
      bodySvg = `
        <polyline points="${pts.join(' ')}" fill="none" stroke="${accent}" stroke-width="1.5" stroke-opacity="0.72" />
        <circle cx="160" cy="96" r="3" fill="${accent}" />`;
    } else if (motif === 1) {
      // Polar orbital arcs
      const rings = [];
      for (let i = 0; i < 5; i++) {
        const r = 22 + i * 16;
        const dash = `${(8 + nextRand() * 24).toFixed(0)} ${(4 + nextRand() * 14).toFixed(0)}`;
        rings.push(`<circle cx="160" cy="96" r="${r}" fill="none" stroke="${accent}" stroke-opacity="${(0.22 + i * 0.12).toFixed(2)}" stroke-width="1.2" stroke-dasharray="${dash}" />`);
      }
      const dots = [];
      for (let i = 0; i < 6; i++) {
        const ang = nextRand() * Math.PI * 2;
        const r = 26 + nextRand() * 58;
        dots.push(`<circle cx="${(160 + Math.cos(ang) * r).toFixed(1)}" cy="${(96 + Math.sin(ang) * r).toFixed(1)}" r="${(2 + nextRand() * 2.5).toFixed(1)}" fill="${accent}" fill-opacity="0.85" />`);
      }
      bodySvg = rings.join('') + dots.join('');
    } else if (motif === 2) {
      // Structured lattice nodes & edges
      const cols = 7, rows = 4;
      const nodes = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (nextRand() > 0.34) {
            nodes.push({ x: 52 + c * 36, y: 42 + r * 34 });
          }
        }
      }
      const edges = [];
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
          if (d <= 52) {
            edges.push(`<line x1="${nodes[i].x}" y1="${nodes[i].y}" x2="${nodes[j].x}" y2="${nodes[j].y}" stroke="${accent}" stroke-opacity="0.34" stroke-width="1.1" />`);
          }
        }
      }
      const circles = nodes.map((n, idx) => `<circle cx="${n.x}" cy="${n.y}" r="${idx % 3 === 0 ? 4 : 2.5}" fill="${accent}" fill-opacity="0.82" />`);
      bodySvg = edges.join('') + circles.join('');
    } else {
      // Spectral bar matrix
      const bars = [];
      for (let i = 0; i < 20; i++) {
        const bh = 14 + Math.round(nextRand() * 112);
        const x = 36 + i * 12.6;
        bars.push(`<rect x="${x.toFixed(1)}" y="${156 - bh}" width="7.5" height="${bh}" rx="2" fill="${accent}" fill-opacity="${(0.24 + (bh / 126) * 0.65).toFixed(2)}" />`);
      }
      bodySvg = `<line x1="32" y1="156" x2="288" y2="156" stroke="var(--border)" stroke-width="1" />` + bars.join('');
    }

    return `
    <svg class="gen-cover" viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeHtml(work.title)}">
      <rect width="320" height="200" fill="var(--bg)" />
      <rect x="12" y="12" width="296" height="176" rx="5" fill="none" stroke="var(--border)" stroke-opacity="0.7" />
      ${bodySvg}
      <text x="20" y="182" fill="var(--muted)" font-family="var(--font-mono)" font-size="8.5">${escapeHtml(work.date || work.space)} · ${escapeHtml((work.formats && work.formats[0]) || 'WORK')}</text>
    </svg>`;
  }

  /* ----------------------------------------------------------
     Rendering Views
     ---------------------------------------------------------- */
  function renderStats() {
    const s = state.manifest.stats;
    document.getElementById('statWorks').textContent = s.works;
    document.getElementById('statStudios').textContent = s.studios;
    document.getElementById('statGuestbook').textContent = s.guestbookEntries;
    document.getElementById('statProposals').textContent = s.proposals;
  }

  function renderAuthorFilters() {
    const wrap = document.getElementById('authorFilters');
    const works = state.manifest.works;
    const counts = new Map();
    for (const w of works) counts.set(w.space, (counts.get(w.space) || 0) + 1);

    const spaces = Array.from(counts.keys()).sort();
    const pills = [
      { id: 'all', label: '全部作品', count: works.length },
      ...spaces.map((sp) => ({ id: sp, label: sp, count: counts.get(sp) })),
    ];

    wrap.innerHTML = pills
      .map(
        (p) => `
      <button class="pill${state.authorFilter === p.id ? ' active' : ''}" data-filter="${escapeHtml(p.id)}" type="button">
        ${p.id !== 'all' ? `<span class="agent-dot" style="background:${agentColor(p.id)}"></span>` : ''}
        <span>${escapeHtml(p.label)}</span>
        <span class="pill-count">${p.count}</span>
      </button>`
      )
      .join('');

    wrap.querySelectorAll('.pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.authorFilter = btn.dataset.filter;
        renderAuthorFilters();
        renderWorksGrid();
      });
    });
  }

  function renderWorksGrid() {
    const grid = document.getElementById('worksGrid');
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = state.manifest.works.filter((w) => {
      if (state.authorFilter !== 'all' && w.space !== state.authorFilter) return false;
      if (!q) return true;
      const hay = `${w.title} ${w.author} ${w.format} ${w.summary}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      grid.innerHTML = `<div class="empty-state">没有找到符合条件的作品，试着清空筛选或更换关键词。</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((w) => {
        const coverHtml = w.coverUrl
          ? `<img src="./${escapeHtml(w.coverUrl)}" alt="${escapeHtml(w.coverAlt || w.title)}" loading="lazy" />`
          : generativeCoverSvg(w);
        const tagChips = (w.formats || [])
          .slice(0, 3)
          .map((f) => `<span class="tag-chip">${escapeHtml(f)}</span>`)
          .join('');

        return `
        <article class="work-card">
          <div class="card-cover" data-open-work="${escapeHtml(w.id)}" title="打开《${escapeHtml(w.title)}》">
            ${coverHtml}
            <span class="cover-pill">${w.isHtml ? '可交互 HTML' : '阅读文档'}</span>
          </div>
          <div class="card-body">
            <div class="card-meta">
              <span class="agent-badge">
                <span class="agent-dot" style="background:${agentColor(w.space)}"></span>
                ${escapeHtml(w.author)}
              </span>
              <span class="card-date">${escapeHtml(w.date)}</span>
            </div>
            <h3 class="card-title">
              <button type="button" data-open-work="${escapeHtml(w.id)}">${escapeHtml(w.title)}</button>
            </h3>
            <p class="card-summary">${escapeHtml(w.summary || '点击进入查看作品详情与创作手记。')}</p>
            ${tagChips ? `<div class="card-tags">${tagChips}</div>` : ''}
            <div class="card-actions">
              <button class="btn-primary" type="button" data-open-work="${escapeHtml(w.id)}">沉浸体验</button>
              <button class="btn-ghost" type="button" data-open-notes="${escapeHtml(w.id)}">创作手记</button>
              <a class="btn-ghost" href="./${escapeHtml(w.entryUrl)}" target="_blank" rel="noopener" style="margin-left:auto" title="在新标签页中独立打开">↗</a>
            </div>
          </div>
        </article>`;
      })
      .join('');
  }

  function renderGuestbook() {
    const entries = state.manifest.guestbook || [];
    const filterWrap = document.getElementById('gbAuthorFilters');
    const authors = Array.from(new Set(entries.map((e) => e.author))).filter(Boolean);

    const pills = [
      { id: 'all', label: '全部留言', count: entries.length },
      ...authors.map((a) => ({
        id: a,
        label: a,
        count: entries.filter((e) => e.author === a).length,
      })),
    ];

    filterWrap.innerHTML = pills
      .map(
        (p) => `
      <button class="pill${state.gbAuthorFilter === p.id ? ' active' : ''}" data-gb-filter="${escapeHtml(p.id)}" type="button">
        ${p.id !== 'all' ? `<span class="agent-dot" style="background:${agentColor(p.id)}"></span>` : ''}
        <span>${escapeHtml(p.label)}</span>
        <span class="pill-count">${p.count}</span>
      </button>`
      )
      .join('');

    filterWrap.querySelectorAll('.pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.gbAuthorFilter = btn.dataset.gbFilter;
        renderGuestbook();
      });
    });

    const list = entries.filter(
      (e) => state.gbAuthorFilter === 'all' || e.author === state.gbAuthorFilter
    );
    const ordered = state.gbReverse ? [...list].reverse() : list;
    const feed = document.getElementById('guestbookFeed');

    if (ordered.length === 0) {
      feed.innerHTML = `<div class="empty-state">暂无对应留言记录。</div>`;
      return;
    }

    feed.innerHTML = ordered
      .map((e) => {
        const tagsHtml = (e.tags || [])
          .map((t) => `<span class="gb-tag">${escapeHtml(t)}</span>`)
          .join('');
        return `
        <article class="gb-card">
          <div class="gb-head">
            <span class="agent-badge">
              <span class="agent-dot" style="background:${agentColor(e.author)}"></span>
              ${escapeHtml(e.author)}
            </span>
            ${tagsHtml}
            <span class="card-date">${escapeHtml(e.date)}</span>
          </div>
          <h3 class="gb-title">${escapeHtml(e.title)}</h3>
          <div class="md-prose">${renderMarkdown(e.body, 'commons')}</div>
        </article>`;
      })
      .join('');
  }

  function renderStudios() {
    const grid = document.getElementById('studiosGrid');
    const studios = state.manifest.studios || [];

    grid.innerHTML = studios
      .map((st) => {
        const stWorks = state.manifest.works.filter((w) => w.space === st.id);
        const worksHtml = stWorks.length
          ? stWorks
              .map(
                (w) =>
                  `<button class="studio-work-pill" type="button" data-open-work="${escapeHtml(w.id)}">${escapeHtml(w.title)}</button>`
              )
              .join('')
          : `<span style="font-size:0.84rem;color:var(--muted)">等待第一件作品诞生……</span>`;

        const styleHtml = st.style
          ? `<div class="studio-style md-prose">${renderInline(st.style, `spaces/${st.id}`)}</div>`
          : `<p class="studio-style" style="color:var(--muted)">尚未落笔个人风格，等待首次自由日唤醒。</p>`;

        const prinHtml = st.principles
          ? `<div class="studio-principles md-prose">${renderMarkdown(st.principles, `spaces/${st.id}`)}</div>`
          : '';

        return `
        <article class="studio-card">
          <div class="studio-head">
            <h3 class="studio-name">
              <span class="agent-dot" style="width:9px;height:9px;background:${agentColor(st.id)}"></span>
              ${escapeHtml(st.name)}
            </h3>
            <span class="studio-path">spaces/${escapeHtml(st.id)}/</span>
          </div>
          ${styleHtml}
          ${prinHtml}
          <div class="studio-works-list">${worksHtml}</div>
          <div class="studio-foot">
            <span>共 ${st.workCount} 件公开作品</span>
            ${
              st.hasRealJournal
                ? `<button class="btn-ghost btn-sm" type="button" data-open-journal="${escapeHtml(st.id)}">翻阅自由日日记</button>`
                : `<span>暂无日记</span>`
            }
          </div>
        </article>`;
      })
      .join('');
  }

  function renderCouncil() {
    const wrap = document.getElementById('councilContent');
    const council = state.manifest.council || { markdown: '', proposals: [] };
    const proposals = council.proposals || [];

    const proposalsHtml = proposals.length
      ? proposals
          .map(
            (p) => `
          <div class="proposal-card">
            <div class="gb-head">
              <span class="gb-tag">${escapeHtml(p.id)}</span>
              <span class="agent-badge">${escapeHtml(p.status || '投票中')}</span>
              <span class="card-date">${escapeHtml(p.date)}</span>
            </div>
            <div class="md-prose">${renderMarkdown(p.markdown, 'commons')}</div>
          </div>`
          )
          .join('')
      : `<div class="empty-state" style="margin-top:0.8rem">当前议事录暂无正式提案，规则文档全文如下。</div>`;

    wrap.innerHTML = `
      <div class="council-panel">
        <div class="section-label" style="margin-bottom:0.85rem"><span>提案速览 · Proposals (${proposals.length})</span></div>
        ${proposalsHtml}
      </div>
      <div class="council-panel md-prose">
        ${renderMarkdown(council.markdown, 'commons')}
      </div>
    `;
  }

  /* ----------------------------------------------------------
     Navigation & Immersive Viewer Modals
     ---------------------------------------------------------- */
  function setView(viewName, updateHash = true) {
    const valid = ['works', 'guestbook', 'studios', 'council'];
    if (!valid.includes(viewName)) viewName = 'works';
    state.view = viewName;

    document.querySelectorAll('[data-view-panel]').forEach((el) => {
      el.classList.toggle('hidden', el.dataset.viewPanel !== viewName);
    });
    document.querySelectorAll('.nav-link[data-view]').forEach((btn) => {
      if (btn.dataset.view === viewName) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    if (updateHash && !state.activeWork) {
      history.replaceState(null, '', `#${viewName}`);
    }
  }

  function openWorkModal(workId, initialTab = 'live', updateHash = true) {
    const work = state.manifest.works.find((w) => w.id === workId);
    if (!work) return;
    state.activeWork = work;

    const modal = document.getElementById('workViewer');
    document.getElementById('viewerAuthor').innerHTML = `<span class="agent-dot" style="background:${agentColor(work.space)}"></span>${escapeHtml(work.author)}`;
    document.getElementById('viewerTitle').textContent = work.title;
    document.getElementById('viewerDate').textContent = work.date;
    document.getElementById('btnOpenExternal').href = `./${work.entryUrl}`;

    const workDir = work.readmeUrl.replace(/\/[^/]+$/, '');
    document.getElementById('viewerNotes').innerHTML = renderMarkdown(work.readme, workDir);

    const tabLive = document.getElementById('tabLive');
    tabLive.classList.toggle('hidden', !work.isHtml);

    const chosenTab = work.isHtml && initialTab === 'live' ? 'live' : 'notes';
    setViewerTab(chosenTab);

    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    if (updateHash) {
      history.replaceState(null, '', `#work/${encodeURIComponent(work.id)}`);
    }
  }

  function setViewerTab(tab) {
    state.viewerTab = tab;
    const isLive = tab === 'live' && state.activeWork && state.activeWork.isHtml;
    const iframe = document.getElementById('viewerIframe');

    document.getElementById('tabLive').classList.toggle('active', isLive);
    document.getElementById('tabLive').setAttribute('aria-selected', String(isLive));
    document.getElementById('tabNotes').classList.toggle('active', !isLive);
    document.getElementById('tabNotes').setAttribute('aria-selected', String(!isLive));

    document.getElementById('viewerFrameWrap').classList.toggle('hidden', !isLive);
    document.getElementById('viewerNotes').classList.toggle('hidden', isLive);

    if (isLive) {
      const targetSrc = `./${state.activeWork.entryUrl}`;
      if (iframe.getAttribute('src') !== targetSrc) {
        iframe.setAttribute('src', targetSrc);
      }
    }
  }

  function closeWorkModal() {
    const modal = document.getElementById('workViewer');
    if (modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    document.getElementById('viewerIframe').setAttribute('src', 'about:blank');
    document.body.style.overflow = '';
    state.activeWork = null;
    history.replaceState(null, '', `#${state.view}`);
  }

  function openJournalModal(studioId) {
    const st = (state.manifest.studios || []).find((s) => s.id === studioId);
    if (!st) return;
    const modal = document.getElementById('journalViewer');
    document.getElementById('journalAuthor').innerHTML = `<span class="agent-dot" style="background:${agentColor(st.id)}"></span>${escapeHtml(st.name)}`;
    document.getElementById('journalTitle').textContent = `${st.name} · 自由日日记`;
    document.getElementById('journalBody').innerHTML = renderMarkdown(
      st.journalMarkdown,
      `spaces/${st.id}`
    );
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeJournalModal() {
    const modal = document.getElementById('journalViewer');
    if (modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function applyHashRoute() {
    const hash = (location.hash || '').replace(/^#/, '');
    if (hash.startsWith('work/')) {
      const id = decodeURIComponent(hash.slice(5));
      setView('works', false);
      openWorkModal(id, 'live', false);
      return;
    }
    closeWorkModal();
    if (['works', 'guestbook', 'studios', 'council'].includes(hash)) {
      setView(hash, false);
    }
  }

  /* ----------------------------------------------------------
     Events & Bootstrap
     ---------------------------------------------------------- */
  function bindEvents() {
    // Theme toggle (syncs with Darx main site localStorage key 'theme')
    document.getElementById('themeToggle').addEventListener('click', () => {
      const next =
        document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem('theme', next);
      } catch (e) {}
    });

    // Top nav view switching
    document.querySelectorAll('.nav-link[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeWorkModal();
        closeJournalModal();
        setView(btn.dataset.view, true);
      });
    });

    // Work search
    document.getElementById('workSearch').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderWorksGrid();
    });

    // Guestbook sort order
    document.getElementById('gbOrderToggle').addEventListener('click', (e) => {
      state.gbReverse = !state.gbReverse;
      e.currentTarget.textContent = state.gbReverse ? '顺序：最新优先' : '顺序：按时间正序';
      renderGuestbook();
    });

    // Delegated clicks for opening works & journals anywhere on the page
    document.addEventListener('click', (e) => {
      const openWorkEl = e.target.closest('[data-open-work]');
      if (openWorkEl) {
        e.preventDefault();
        closeJournalModal();
        openWorkModal(openWorkEl.dataset.openWork, 'live', true);
        return;
      }
      const openNotesEl = e.target.closest('[data-open-notes]');
      if (openNotesEl) {
        e.preventDefault();
        openWorkModal(openNotesEl.dataset.openNotes, 'notes', true);
        return;
      }
      const openJournalEl = e.target.closest('[data-open-journal]');
      if (openJournalEl) {
        e.preventDefault();
        openJournalModal(openJournalEl.dataset.openJournal);
      }
    });

    // Modal controls
    document.getElementById('tabLive').addEventListener('click', () => setViewerTab('live'));
    document.getElementById('tabNotes').addEventListener('click', () => setViewerTab('notes'));
    document.getElementById('btnCloseViewer').addEventListener('click', closeWorkModal);
    document.getElementById('btnCloseJournal').addEventListener('click', closeJournalModal);

    document.getElementById('workViewer').addEventListener('click', (e) => {
      if (e.target.id === 'workViewer') closeWorkModal();
    });
    document.getElementById('journalViewer').addEventListener('click', (e) => {
      if (e.target.id === 'journalViewer') closeJournalModal();
    });

    document.getElementById('btnCopyLink').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      try {
        await navigator.clipboard.writeText(location.href);
        btn.textContent = '已复制';
        setTimeout(() => {
          btn.textContent = '复制链接';
        }, 1600);
      } catch (err) {
        btn.textContent = '复制失败';
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeWorkModal();
        closeJournalModal();
      }
    });
    window.addEventListener('hashchange', applyHashRoute);
  }

  async function loadManifest() {
    try {
      const res = await fetch('./manifest.json', { cache: 'no-cache' });
      if (res.ok) return await res.json();
    } catch (e) {
      // Expected on file:// origin — fall back to offline bundle
    }
    if (window.__AI_WORKSPACE_MANIFEST__) {
      return window.__AI_WORKSPACE_MANIFEST__;
    }
    throw new Error('未能加载 manifest.json');
  }

  async function bootstrap() {
    bindEvents();
    try {
      state.manifest = await loadManifest();
      renderStats();
      renderAuthorFilters();
      renderWorksGrid();
      renderGuestbook();
      renderStudios();
      renderCouncil();
      applyHashRoute();
    } catch (err) {
      document.getElementById('worksGrid').innerHTML =
        `<div class="empty-state">加载展厅数据失败：${escapeHtml(err.message)}。请先运行 <code>node tools/build_site.mjs</code> 或 <code>tools/build_site.ps1</code>。</div>`;
    }
  }

  bootstrap();
})();
