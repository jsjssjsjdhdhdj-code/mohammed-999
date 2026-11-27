(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    theme: {
      bg: '#0C1014',
      card: '#161C22',
      elevated: '#202830',
      text: '#F4F3EE',
      secondary: '#9AA5AE',
      accent: '#27B8C7',
      accent2: '#5978FF',
      success: '#36C98F',
      warning: '#F28A30',
      captionFontSize: 40,
      captionPosition: 'bottom',
      captionHighlightStyle: 'color',
      gridEnabled: true,
      cardRadius: 24,
      seriesTagText: 'عارف ليه؟',
      seriesTagPosition: 'top-right',
      animationSpeed: 'normal',
      introOutroEnabled: true
    },
    scenes: [],
    accentsMap: new Map(),
    words: [],
    captionChunks: [],
    icons: {},
    duration: 10,
    partNumber: 1,
    totalParts: 1,
    partTitle: ''
  };

  function clamp(v, min = 0, max = 1) {
    return Math.max(min, Math.min(max, v));
  }

  function easeOutCubic(x) {
    const t = clamp(x);
    return 1 - Math.pow(1 - t, 3);
  }

  function easeOutBack(x) {
    const t = clamp(x);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  function speedFactor() {
    if (state.theme.animationSpeed === 'slow') return 0.72;
    if (state.theme.animationSpeed === 'fast') return 1.38;
    return 1.0;
  }

  function svgEl(tag, attrs = {}, parent = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    if (parent) parent.appendChild(el);
    return el;
  }

  function drawIcon(parent, name, cx, cy, size, color, progress = 1, drawProgress = 1) {
    const icon = state.icons[name] || Object.values(state.icons)[0] || {
      viewBox: '0 0 24 24',
      paths: ['M12 12m-8 0a8 8 0 1 0 16 0a8 8 0 1 0 -16 0']
    };
    const scale = (size / 24) * (0.2 + 0.8 * easeOutBack(progress));
    const g = svgEl('g', {
      transform: `translate(${cx}, ${cy}) scale(${scale}) translate(-12, -12)`,
      opacity: clamp(0.22 + 0.78 * progress)
    }, parent);

    for (const d of icon.paths || []) {
      const p = svgEl('path', {
        d,
        fill: 'none',
        stroke: color,
        'stroke-width': 2.1,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      }, g);
      const len = 120;
      p.setAttribute('stroke-dasharray', String(len));
      p.setAttribute('stroke-dashoffset', String(len * (1 - clamp(drawProgress))));
    }
    return g;
  }

  function drawArabicLabel(parent, text, x, y, opts = {}) {
    const t = svgEl('text', {
      x,
      y,
      fill: opts.color || 'var(--text)',
      'font-size': opts.size || 20,
      'font-weight': opts.weight || 700,
      'text-anchor': opts.anchor || 'middle',
      'dominant-baseline': 'middle',
      opacity: opts.opacity ?? 1
    }, parent);
    t.textContent = text;
    return t;
  }

  function buildCaptionChunks(words) {
    const chunks = [];
    let i = 0;
    while (i < words.length) {
      const slice = [];
      let charCount = 0;
      while (i < words.length && slice.length < 8 && charCount < 44) {
        const w = words[i];
        slice.push(w);
        charCount += (w.word || '').length + 1;
        i++;
        if (/[.!؟،؛\n]$/.test(w.word) && slice.length >= 3) break;
      }
      chunks.push({
        words: slice,
        start: slice[0].start,
        end: slice[slice.length - 1].end
      });
    }
    return chunks;
  }

  function applyTheme(theme) {
    state.theme = { ...state.theme, ...(theme || {}) };
    const root = document.documentElement.style;
    const t = state.theme;
    root.setProperty('--bg', t.bg);
    root.setProperty('--card', t.card);
    root.setProperty('--elevated', t.elevated);
    root.setProperty('--text', t.text);
    root.setProperty('--secondary', t.secondary);
    root.setProperty('--accent', t.accent);
    root.setProperty('--accent2', t.accent2);
    root.setProperty('--success', t.success);
    root.setProperty('--warning', t.warning);
    root.setProperty('--caption-size', `${t.captionFontSize || 40}px`);
    root.setProperty('--card-radius', `${t.cardRadius ?? 24}px`);

    const gridEl = document.getElementById('grid-layer');
    gridEl.style.display = t.gridEnabled === false ? 'none' : 'block';

    const tagEl = document.getElementById('series-tag');
    tagEl.textContent = t.seriesTagText || 'عارف ليه؟';
    tagEl.className = `pos-${t.seriesTagPosition || 'top-right'}`;

    const partBadge = document.getElementById('part-badge');
    partBadge.className = t.seriesTagPosition === 'top-left' ? 'side-right' : 'side-left';
    partBadge.textContent = state.totalParts > 1 ? `الفصل ${state.partNumber} من ${state.totalParts}` : '';

    const filmCard = document.getElementById('film-card');
    const capBar = document.getElementById('caption-bar');
    filmCard.classList.remove('caption-top-mode', 'caption-center-mode');
    capBar.classList.remove('pos-top', 'pos-center');

    if (t.captionPosition === 'top') {
      filmCard.classList.add('caption-top-mode');
      capBar.classList.add('pos-top');
    } else if (t.captionPosition === 'center') {
      filmCard.classList.add('caption-center-mode');
      capBar.classList.add('pos-center');
    }
  }

  function renderTemplate(svg, scene, sceneElapsed, sceneDuration) {
    const sf = speedFactor();
    const enter = clamp((sceneElapsed * sf) / 0.85);
    const mid = clamp((sceneElapsed * sf - 0.15) / 1.1);
    const late = clamp((sceneElapsed * sf - 0.4) / 1.1);
    const items = scene.items || ['الفكرة', 'الآلية', 'النتيجة'];
    const icons = scene.icons || ['atom', 'bulb'];
    const tpl = scene.template || 'orbit';
    const W = 1168;
    const H = 512;
    const cy = 292;

    // Faint ambient technical brackets inside card (never empty)
    svgEl('path', {
      d: `M 40 120 L 40 96 L 64 96 M ${W - 40} 120 L ${W - 40} 96 L ${W - 64} 96 M 40 ${H - 40} L 40 ${H - 16} L 64 ${H - 16} M ${W - 40} ${H - 40} L ${W - 40} ${H - 16} L ${W - 64} ${H - 16}`,
      fill: 'none',
      stroke: 'var(--secondary)',
      'stroke-width': 1.5,
      opacity: 0.25
    }, svg);

    if (tpl === 'orbit') {
      const cx = W / 2;
      svgEl('ellipse', {
        cx, cy, rx: 250, ry: 115,
        fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2,
        'stroke-dasharray': '8 8', opacity: 0.28 + 0.45 * enter
      }, svg);
      svgEl('ellipse', {
        cx, cy, rx: 165, ry: 78,
        fill: 'none', stroke: 'var(--accent2)', 'stroke-width': 1.8,
        opacity: 0.25 + 0.55 * enter
      }, svg);
      svgEl('circle', {
        cx, cy, r: 54 * (0.4 + 0.6 * easeOutBack(enter)),
        fill: 'var(--elevated)', stroke: 'var(--accent)', 'stroke-width': 2.5
      }, svg);
      drawIcon(svg, icons[0] || 'atom', cx, cy, 56, 'var(--accent)', enter, mid);

      const angleBase = sceneElapsed * 0.45 * sf;
      items.slice(0, 3).forEach((lbl, idx) => {
        const ang = angleBase + (idx * Math.PI * 2) / 3;
        const nx = cx + Math.cos(ang) * 250;
        const ny = cy + Math.sin(ang) * 115;
        const p = clamp((sceneElapsed * sf - idx * 0.18) / 0.7);
        svgEl('rect', {
          x: nx - 86, y: ny - 26, width: 172, height: 52, rx: 14,
          fill: 'var(--elevated)', stroke: idx === 0 ? 'var(--accent)' : 'var(--accent2)',
          'stroke-width': 1.8, opacity: 0.25 + 0.75 * easeOutCubic(p)
        }, svg);
        drawArabicLabel(svg, lbl, nx, ny, { size: 17, opacity: 0.35 + 0.65 * p });
      });
    } else if (tpl === 'flow') {
      const count = Math.min(3, Math.max(2, items.length));
      const xs = count === 2 ? [360, 808] : [220, 584, 948];
      for (let i = 0; i < count - 1; i++) {
        const x1 = xs[i] + 125;
        const x2 = xs[i + 1] - 125;
        const lineP = clamp((sceneElapsed * sf - i * 0.35) / 0.65);
        const len = Math.abs(x2 - x1);
        svgEl('line', {
          x1, y1: cy, x2, y2: cy,
          stroke: 'var(--accent)', 'stroke-width': 3,
          'stroke-dasharray': len, 'stroke-dashoffset': len * (1 - easeOutCubic(lineP)),
          opacity: 0.28 + 0.72 * lineP
        }, svg);
        svgEl('polygon', {
          points: `${x2},${cy} ${x2 - 12},${cy - 7} ${x2 - 12},${cy + 7}`,
          fill: 'var(--accent)', opacity: lineP
        }, svg);
      }
      xs.forEach((nx, idx) => {
        const p = clamp((sceneElapsed * sf - idx * 0.22) / 0.6);
        svgEl('rect', {
          x: nx - 115, y: cy - 86, width: 230, height: 172, rx: 20,
          fill: 'var(--elevated)', stroke: idx === count - 1 ? 'var(--success)' : 'var(--accent)',
          'stroke-width': 2, opacity: 0.25 + 0.75 * easeOutCubic(p)
        }, svg);
        drawIcon(svg, icons[idx % icons.length] || 'gear', nx, cy - 26, 52, idx === 1 ? 'var(--accent2)' : 'var(--accent)', p, mid);
        drawArabicLabel(svg, items[idx] || `خطوة ${idx + 1}`, nx, cy + 44, { size: 18, opacity: 0.3 + 0.7 * p });
      });
    } else if (tpl === 'body') {
      // Stylized human torso/head silhouette on right + focus organ zoom on left
      const bx = 790;
      const bodyPath = `M ${bx} 145 C ${bx + 26} 145 ${bx + 42} 165 ${bx + 42} 190 C ${bx + 42} 214 ${bx + 26} 230 ${bx + 18} 234 L ${bx + 68} 252 C ${bx + 84} 260 ${bx + 90} 280 ${bx + 90} 325 L ${bx + 88} 425 L ${bx - 88} 425 L ${bx - 90} 325 C ${bx - 90} 280 ${bx - 84} 260 ${bx - 68} 252 L ${bx - 18} 234 C ${bx - 26} 230 ${bx - 42} 214 ${bx - 42} 190 C ${bx - 42} 165 ${bx - 26} 145 ${bx} 145 Z`;
      svgEl('path', {
        d: bodyPath,
        fill: 'var(--elevated)',
        stroke: 'var(--secondary)',
        'stroke-width': 2.2,
        opacity: 0.25 + 0.65 * enter
      }, svg);

      const organName = scene.focusOrgan || icons[0] || 'brain';
      const organY = organName === 'brain' ? 190 : organName === 'stomach' ? 345 : 292;
      svgEl('circle', {
        cx: bx, cy: organY, r: 36 + 6 * Math.sin(sceneElapsed * 3),
        fill: 'color-mix(in srgb, var(--accent) 18%, transparent)',
        stroke: 'var(--accent)', 'stroke-width': 2, opacity: 0.4 + 0.6 * enter
      }, svg);
      drawIcon(svg, organName, bx, organY, 44, 'var(--accent)', enter, mid);

      // Callout line to magnified panel
      svgEl('line', {
        x1: bx - 44, y1: organY, x2: 510, y2: cy,
        stroke: 'var(--accent)', 'stroke-width': 2, 'stroke-dasharray': '6 6',
        opacity: 0.25 + 0.75 * mid
      }, svg);

      svgEl('rect', {
        x: 130, y: cy - 115, width: 380, height: 230, rx: 22,
        fill: 'var(--elevated)', stroke: 'var(--accent2)', 'stroke-width': 2.2,
        opacity: 0.25 + 0.75 * easeOutCubic(enter)
      }, svg);
      drawIcon(svg, organName, 320, cy - 34, 78, 'var(--accent)', enter, late);
      drawArabicLabel(svg, items[0] || scene.title, 320, cy + 56, { size: 20, opacity: 0.35 + 0.65 * mid });
    } else if (tpl === 'zoom') {
      const stages = [
        { x: 860, r: 105, icon: icons[0] || 'globe', lbl: items[0] || 'المقياس الكبير', col: 'var(--secondary)' },
        { x: 584, r: 85, icon: icons[1] || 'cell', lbl: items[1] || 'التكبير المتوسط', col: 'var(--accent2)' },
        { x: 300, r: 105, icon: icons[0] || 'atom', lbl: items[2] || 'المستوى الدقيق', col: 'var(--accent)' }
      ];
      svgEl('line', {
        x1: 860, y1: cy, x2: 300, y2: cy,
        stroke: 'var(--accent)', 'stroke-width': 2, 'stroke-dasharray': '7 7', opacity: 0.25 + 0.6 * mid
      }, svg);
      stages.forEach((st, idx) => {
        const p = clamp((sceneElapsed * sf - idx * 0.24) / 0.65);
        svgEl('circle', {
          cx: st.x, cy, r: st.r * (0.5 + 0.5 * easeOutBack(p)),
          fill: 'var(--elevated)', stroke: st.col, 'stroke-width': 2.5,
          opacity: 0.24 + 0.76 * p
        }, svg);
        drawIcon(svg, st.icon, st.x, cy - 14, st.r * 0.72, st.col, p, mid);
        drawArabicLabel(svg, st.lbl, st.x, cy + st.r + 30, { size: 17, opacity: 0.35 + 0.65 * p });
      });
    } else if (tpl === 'cycle') {
      const cx = W / 2;
      const rad = 132;
      svgEl('circle', {
        cx, cy: cy + 8, r: rad,
        fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2.5,
        'stroke-dasharray': 830, 'stroke-dashoffset': 830 * (1 - easeOutCubic(mid)),
        opacity: 0.25 + 0.7 * enter
      }, svg);
      const count = Math.min(4, Math.max(3, items.length));
      for (let i = 0; i < count; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
        const nx = cx + Math.cos(ang) * rad;
        const ny = cy + 8 + Math.sin(ang) * rad;
        const p = clamp((sceneElapsed * sf - i * 0.2) / 0.6);
        svgEl('rect', {
          x: nx - 82, y: ny - 28, width: 164, height: 56, rx: 14,
          fill: 'var(--elevated)', stroke: i % 2 === 0 ? 'var(--accent)' : 'var(--accent2)',
          'stroke-width': 2, opacity: 0.25 + 0.75 * p
        }, svg);
        drawArabicLabel(svg, items[i] || `مرحلة ${i + 1}`, nx, ny, { size: 17, opacity: 0.35 + 0.65 * p });
      }
      drawIcon(svg, icons[0] || 'gear', cx, cy + 8, 52, 'var(--accent)', enter, mid);
    } else if (tpl === 'timeline') {
      const xStart = 200;
      const xEnd = 968;
      svgEl('line', {
        x1: xStart, y1: cy, x2: xEnd, y2: cy,
        stroke: 'var(--elevated)', 'stroke-width': 6, 'stroke-linecap': 'round'
      }, svg);
      svgEl('line', {
        x1: xStart, y1: cy, x2: xStart + (xEnd - xStart) * easeOutCubic(mid), y2: cy,
        stroke: 'var(--accent)', 'stroke-width': 6, 'stroke-linecap': 'round'
      }, svg);
      const pts = items.slice(0, 4);
      pts.forEach((lbl, idx) => {
        const nx = xEnd - (idx * (xEnd - xStart)) / Math.max(1, pts.length - 1);
        const p = clamp((sceneElapsed * sf - idx * 0.22) / 0.6);
        svgEl('circle', {
          cx: nx, cy, r: 16 * (0.4 + 0.6 * easeOutBack(p)),
          fill: 'var(--card)', stroke: 'var(--accent)', 'stroke-width': 4
        }, svg);
        const top = idx % 2 === 0;
        svgEl('rect', {
          x: nx - 95, y: top ? cy - 110 : cy + 44, width: 190, height: 64, rx: 14,
          fill: 'var(--elevated)', stroke: 'var(--accent2)', 'stroke-width': 1.6,
          opacity: 0.25 + 0.75 * p
        }, svg);
        drawArabicLabel(svg, lbl, nx, top ? cy - 78 : cy + 76, { size: 16, opacity: 0.35 + 0.65 * p });
      });
    } else if (tpl === 'chart') {
      // Bar chart + stat callout
      const bars = [0.42, 0.74, 0.56, 0.92];
      const baseX = 210;
      const baseY = 415;
      svgEl('line', {
        x1: baseX - 30, y1: baseY, x2: 680, y2: baseY,
        stroke: 'var(--secondary)', 'stroke-width': 2, opacity: 0.5
      }, svg);
      bars.forEach((val, idx) => {
        const p = clamp((sceneElapsed * sf - idx * 0.14) / 0.7);
        const bh = 210 * val * easeOutCubic(p);
        const bx = baseX + idx * 115;
        svgEl('rect', {
          x: bx, y: baseY - bh, width: 68, height: Math.max(6, bh), rx: 10,
          fill: idx === 3 ? 'var(--accent)' : 'var(--accent2)',
          opacity: 0.25 + 0.75 * p
        }, svg);
        drawArabicLabel(svg, items[idx] || `${Math.round(val * 100)}%`, bx + 34, baseY + 28, {
          size: 15, color: 'var(--secondary)', opacity: 0.4 + 0.6 * p
        });
      });

      // Stat box
      svgEl('rect', {
        x: 740, y: 175, width: 295, height: 220, rx: 22,
        fill: 'var(--elevated)', stroke: 'var(--accent)', 'stroke-width': 2.2,
        opacity: 0.25 + 0.75 * enter
      }, svg);
      drawArabicLabel(svg, scene.statValue || '78%', 887, 255, { size: 58, color: 'var(--accent)', opacity: enter });
      drawArabicLabel(svg, scene.statLabel || items[0] || 'مؤشر قياس', 887, 338, { size: 18, color: 'var(--text)', opacity: mid });
    } else if (tpl === 'layers') {
      const count = Math.min(4, Math.max(3, items.length));
      for (let i = 0; i < count; i++) {
        const p = clamp((sceneElapsed * sf - i * 0.18) / 0.65);
        const y = 175 + i * 66;
        const w = 520 + i * 70;
        const x = (W - w) / 2;
        svgEl('rect', {
          x, y, width: w, height: 52, rx: 14,
          fill: 'var(--elevated)',
          stroke: i === 0 ? 'var(--accent)' : i === count - 1 ? 'var(--success)' : 'var(--accent2)',
          'stroke-width': 2,
          opacity: 0.25 + 0.75 * easeOutCubic(p)
        }, svg);
        drawArabicLabel(svg, items[i] || `طبقة ${i + 1}`, W / 2, y + 26, { size: 19, opacity: 0.35 + 0.65 * p });
      }
    } else if (tpl === 'meter') {
      const cx = W / 2;
      const cyM = 365;
      const r = 155;
      const arcBg = `M ${cx - r} ${cyM} A ${r} ${r} 0 0 1 ${cx + r} ${cyM}`;
      svgEl('path', {
        d: arcBg, fill: 'none', stroke: 'var(--elevated)', 'stroke-width': 26, 'stroke-linecap': 'round'
      }, svg);
      const valPct = clamp((scene.meterValue ?? 72) / 100) * easeOutCubic(mid);
      const arcLen = Math.PI * r;
      svgEl('path', {
        d: arcBg, fill: 'none', stroke: 'var(--accent)', 'stroke-width': 26, 'stroke-linecap': 'round',
        'stroke-dasharray': arcLen, 'stroke-dashoffset': arcLen * (1 - valPct)
      }, svg);
      const angle = Math.PI * (1 - valPct);
      const nx = cx + Math.cos(angle) * (r - 22);
      const ny = cyM - Math.sin(angle) * (r - 22);
      svgEl('line', {
        x1: cx, y1: cyM, x2: nx, y2: ny,
        stroke: 'var(--warning)', 'stroke-width': 5, 'stroke-linecap': 'round'
      }, svg);
      svgEl('circle', { cx, cy: cyM, r: 12, fill: 'var(--text)' }, svg);
      drawArabicLabel(svg, `${Math.round((scene.meterValue ?? 72) * easeOutCubic(mid))}%`, cx, cyM - 62, {
        size: 46, color: 'var(--accent)'
      });
      drawArabicLabel(svg, items[0] || scene.statLabel || 'مستوى النشاط', cx, cyM + 45, { size: 20, color: 'var(--secondary)' });
    } else if (tpl === 'map') {
      const nodes = [
        { x: 260, y: 220 },
        { x: 520, y: 185 },
        { x: 840, y: 215 },
        { x: 390, y: 375 },
        { x: 710, y: 365 }
      ];
      const edges = [[0, 1], [1, 2], [0, 3], [1, 3], [1, 4], [2, 4], [3, 4]];
      edges.forEach(([a, b], idx) => {
        const p = clamp((sceneElapsed * sf - idx * 0.1) / 0.6);
        svgEl('line', {
          x1: nodes[a].x, y1: nodes[a].y, x2: nodes[b].x, y2: nodes[b].y,
          stroke: 'var(--accent2)', 'stroke-width': 2, opacity: 0.2 + 0.6 * p
        }, svg);
      });
      nodes.forEach((n, idx) => {
        const p = clamp((sceneElapsed * sf - idx * 0.12) / 0.55);
        svgEl('circle', {
          cx: n.x, cy: n.y, r: 30 * (0.4 + 0.6 * easeOutBack(p)),
          fill: 'var(--elevated)', stroke: idx === 1 ? 'var(--accent)' : 'var(--accent2)',
          'stroke-width': 2.2, opacity: 0.25 + 0.75 * p
        }, svg);
        drawIcon(svg, icons[idx % icons.length] || 'network', n.x, n.y, 28, idx === 1 ? 'var(--accent)' : 'var(--text)', p, mid);
        if (items[idx]) {
          drawArabicLabel(svg, items[idx], n.x, n.y + 48, { size: 15, opacity: 0.35 + 0.65 * p });
        }
      });
    } else {
      // 'cards' (default / compare / question)
      const count = scene.type === 'compare' ? 2 : Math.min(3, Math.max(2, items.length));
      const cardW = count === 2 ? 390 : 286;
      const gap = 36;
      const totalW = count * cardW + (count - 1) * gap;
      const startX = (W - totalW) / 2;

      for (let i = 0; i < count; i++) {
        const p = clamp((sceneElapsed * sf - i * 0.16) / 0.65);
        const cxCard = startX + i * (cardW + gap) + cardW / 2;
        svgEl('rect', {
          x: cxCard - cardW / 2, y: cy - 110, width: cardW, height: 224, rx: 20,
          fill: 'var(--elevated)',
          stroke: i === 0 ? 'var(--accent)' : i === 1 ? 'var(--accent2)' : 'var(--success)',
          'stroke-width': 2.2,
          opacity: 0.24 + 0.76 * easeOutCubic(p)
        }, svg);
        drawIcon(svg, icons[i % icons.length] || 'bulb', cxCard, cy - 32, 62, i === 0 ? 'var(--accent)' : 'var(--accent2)', p, mid);
        drawArabicLabel(svg, items[i] || `عنصر ${i + 1}`, cxCard, cy + 56, { size: 19, opacity: 0.35 + 0.65 * p });
      }
    }
  }

  function renderCaptions(t) {
    const container = document.getElementById('caption-words');
    container.innerHTML = '';
    if (!state.captionChunks.length) return;

    let activeChunk = state.captionChunks.find((c) => t >= c.start && t <= c.end + 0.25);
    if (!activeChunk) {
      activeChunk = state.captionChunks.reduce((prev, curr) => (curr.start <= t ? curr : prev), state.captionChunks[0]);
    }
    if (!activeChunk) return;

    const hlClass = `hl-${state.theme.captionHighlightStyle || 'color'}`;

    for (const w of activeChunk.words) {
      const span = document.createElement('span');
      span.className = 'cap-word';
      span.textContent = w.word;

      if (t >= w.start) {
        span.classList.add('spoken');
      }
      if (t >= w.start && t <= w.end + 0.08) {
        span.classList.add('active', hlClass);
      }

      const tone = state.accentsMap.get(w.index);
      if (tone && t >= w.start) {
        span.classList.add(`tone-${tone}`);
      }
      container.appendChild(span);
    }
  }

  window.initRenderScene = function initRenderScene(payload) {
    if (payload?.customFontCss) {
      document.getElementById('custom-font-style').textContent = payload.customFontCss;
    }
    const textDir = payload?.dir === 'ltr' ? 'ltr' : 'rtl';
    document.documentElement.dir = textDir;
    const capWordsEl = document.getElementById('caption-words');
    if (capWordsEl) capWordsEl.style.direction = textDir;

    state.words = Array.isArray(payload?.words) ? payload.words : [];
    state.icons = payload?.icons || {};
    state.duration = Number(payload?.duration) || (state.words.length ? state.words[state.words.length - 1].end : 10);
    state.partNumber = Number(payload?.partNumber || 1);
    state.totalParts = Number(payload?.totalParts || 1);
    state.partTitle = payload?.partTitle || '';

    const sb = payload?.storyboard || {};
    state.scenes = Array.isArray(sb.scenes) && sb.scenes.length ? sb.scenes : [{
      type: 'intro',
      template: 'orbit',
      at: 0,
      title: state.partTitle || 'العلوم المبسطة',
      subtitle: 'معاينة التصميم',
      icons: ['atom', 'bulb'],
      items: ['الملاحظة', 'التفسير', 'النتيجة']
    }];
    state.accentsMap = new Map(Array.isArray(sb.accents) ? sb.accents : []);
    state.captionChunks = buildCaptionChunks(state.words);

    applyTheme(payload?.theme || {});
    window.drawFrame(0);
  };

  window.updateThemeLive = function updateThemeLive(theme) {
    applyTheme(theme);
    window.drawFrame(window.__lastRenderT ?? 1.2);
  };

  window.drawFrame = function drawFrame(t) {
    window.__lastRenderT = t;
    const time = Math.max(0, Number(t) || 0);
    const words = state.words;

    // Resolve active scene by spoken word onset
    let activeIdx = 0;
    for (let i = 0; i < state.scenes.length; i++) {
      const s = state.scenes[i];
      const wStart = words[s.at]?.start ?? s.at * 0.4;
      if (time >= wStart) {
        activeIdx = i;
      } else {
        break;
      }
    }

    const scene = state.scenes[activeIdx] || state.scenes[0];
    const sceneStart = words[scene.at]?.start ?? scene.at * 0.4;
    const nextScene = state.scenes[activeIdx + 1];
    const sceneEnd = nextScene ? (words[nextScene.at]?.start ?? nextScene.at * 0.4) : state.duration;
    const sceneElapsed = Math.max(0, time - sceneStart);
    const sceneDur = Math.max(1, sceneEnd - sceneStart);

    // Subtle camera push-in
    const pushScale = 1 + 0.032 * clamp(sceneElapsed / sceneDur);
    document.getElementById('scene-camera').style.transform = `scale(${pushScale.toFixed(5)})`;

    document.getElementById('scene-title').textContent = scene.title || '';
    document.getElementById('scene-subtitle').textContent = scene.subtitle || '';

    // Intro/Outro brief title card when enabled
    const overlay = document.getElementById('intro-outro-overlay');
    if (state.theme.introOutroEnabled && state.partNumber === 1 && time < 1.15) {
      overlay.style.display = 'flex';
      overlay.style.opacity = String(clamp(1 - (time - 0.85) / 0.3));
      document.getElementById('intro-outro-kicker').textContent = state.theme.seriesTagText || 'عارف ليه؟';
      document.getElementById('intro-outro-title').textContent = scene.title || state.partTitle;
    } else if (state.theme.introOutroEnabled && state.partNumber === state.totalParts && state.duration > 4 && time > state.duration - 1.1) {
      overlay.style.display = 'flex';
      overlay.style.opacity = String(clamp((time - (state.duration - 1.1)) / 0.35));
      document.getElementById('intro-outro-kicker').textContent = 'شكراً للمشاهدة';
      document.getElementById('intro-outro-title').textContent = state.theme.seriesTagText || 'عارف ليه؟';
    } else {
      overlay.style.display = 'none';
    }

    const svg = document.getElementById('scene-svg');
    svg.innerHTML = '';
    renderTemplate(svg, scene, sceneElapsed, sceneDur);
    renderCaptions(time);
  };
})();
