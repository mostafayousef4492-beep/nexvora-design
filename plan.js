// @ts-nocheck
/* NEXVORA — مولد مخطط التوزيع (deterministic, no AI)
   buildPlan(rooms, opts) -> {svg, checks, env}
   rooms: [{name, area, w?, d?}]  w/d = مقاسات مثبتة من العميل (بالمتر)
   القواعد: المقاسات المثبتة متتغيرش، المساحات المحسوبة تتعلم «مقاس تقديري»،
   مفيش فراغ بيتشال أو بيتدمج، والتحقق الحسابي بيتطبع على الورقة. */

(function (root) {
  const MM = 25;             // 1 متر على الورق = 25 مم (1:40)
  const EXT = 0.25;          // سمك الحائط الخارجي
  const WALL = 0.20;         // سمك الحائط الداخلي
  const CORR = 1.50;         // عرض الممر الرئيسي

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const r2 = v => Math.round(v * 100) / 100;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const L = '\u2066', R = '\u2069';           // bidi isolates for Latin runs inside Arabic
  const arDigits = n => String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);

  // ---------- 1. packing ----------
  // صفوف أفقية + ممر رئيسي رأسي على اليمين. كل صف يتقسم على عرض متاح واحد،
  // فالفراغات بتملأ الصف من الحرف للحرف والممر بيفضل عمود واحد متصل.
  function pack(rooms, innerW) {
    const fixed = rooms.filter(r => r.w && r.d).slice().sort((a, b) => b.d - a.d);
    const prov = rooms.filter(r => !(r.w && r.d)).slice().sort((a, b) => b.area - a.area);
    const corrW = innerW > 9 ? CORR : 1.1;
    const usable = innerW - corrW;
    const placed = [];
    let y = 0;

    function closeBand(depth, xEnd) {
      const w = innerW - xEnd;
      if (w > 0.4) placed.push({ name: 'ممر', x: xEnd, y, w, d: depth, circ: true });
    }

    if (fixed.length) {
      // أعمدة: الفراغ المثبت بيقف في عمود، والعمود بيتشحن رأسيًا لحد أعمق فراغ
      const depth = Math.max(...fixed.map(r => r.d));
      const cols = [];
      for (const r of fixed) {
        let col = cols.find(c => c.w >= r.w && c.used + r.d <= depth + 0.001);
        if (!col) { col = { x: cols.reduce((a, c) => a + c.w + WALL, 0), w: r.w, used: 0 }; cols.push(col); }
        placed.push({ ...r, x: col.x, y: col.used, w: r.w, d: r.d, fixed: true });
        col.used += r.d + WALL;
      }
      const xEnd = cols.reduce((a, c) => a + c.w + WALL, 0) - WALL;
      // الفراغ اللي مش واصل لعمق الصف بيتحول ممر مش مساحة ميتة
      for (const c of cols) {
        const usedH = c.used - WALL;
        if (depth - usedH > 0.6) placed.push({ name: 'ممر', x: c.x, y: usedH, w: c.w, d: depth - usedH, circ: true });
      }
      closeBand(depth, xEnd);
      y += depth;
      if (prov.length) y += WALL;
    }

    if (prov.length) {
      // split into bands that balance area, then stretch each band to the usable width
      const total = prov.reduce((s, r) => s + r.area, 0);
      const bands = clamp(Math.ceil(total / (usable * 3.5)), 1, 4);
      const groups = Array.from({ length: bands }, () => ({ rooms: [], area: 0 }));
      for (const r of prov) { const g = groups.slice().sort((a, b) => a.area - b.area)[0]; g.rooms.push(r); g.area += r.area; }
      groups.sort((a, b) => b.area - a.area);
      groups.forEach((g, gi) => {
        const avail = usable - (g.rooms.length - 1) * WALL;
        const depth = g.area / avail;
        let x = 0;
        g.rooms.sort((a, b) => b.area - a.area);
        g.rooms.forEach((r) => {
          const w = r.area / depth;
          placed.push({ ...r, x, y, w, d: depth, fixed: false });
          x += w + WALL;
        });
        closeBand(depth, usable);
        y += depth;
        if (gi < groups.length - 1) y += WALL;
      });
    }
    return { placed, H: y };
  }

  // ---------- 1b. pinned envelope: same footprint as the approved design plan ----------
  // ١) الفراغات المثبتة بتتجمّع في أعمدة، والأعمدة في صفوف بعمق متقارب.
  // ٢) كل صف مش أعمق من ٥ متر بيتكمّل من الفراغات الباقية بنفس عمقه.
  // ٣) الارتفاع اللي فاضل بيتقسم صفوف للباقي.
  // فالغلاف والفراغات بيطابقوا مخطط التصميم، والممرات تفضل مساحة متداولة حقيقية.
  function packPinned(rooms, innerW, innerH) {
    const fixed = rooms.filter(r => r.w && r.d).slice().sort((a, b) => b.d - a.d);
    const prov = rooms.filter(r => !(r.w && r.d)).slice().sort((a, b) => b.area - a.area);
    const placed = [];
    const bands = [];
    const maxD = fixed.length ? Math.max(...fixed.map(r => r.d)) : 0;
    let y = 0;

    // ١) أعمدة ثم صفوف
    const cols = [];
    for (const r of fixed) {
      let col = cols.find(c => c.w >= r.w - 1e-6 && c.used + r.d <= maxD + 1e-6);
      if (!col) { col = { w: r.w, used: 0, depth: 0, items: [] }; cols.push(col); }
      col.items.push(r); col.used += r.d + WALL; col.depth = Math.max(col.depth, col.used - WALL);
    }
    const rows = [];
    for (const c of cols) {
      const cand = rows.find(rw => Math.abs(rw.h - c.depth) <= 1.2 && rw.usedW + c.w <= innerW + 1e-6);
      if (cand) { cand.cols.push(c); cand.usedW += c.w + WALL; cand.h = Math.max(cand.h, c.depth); }
      else rows.push({ usedW: c.w + WALL, cols: [c], h: c.depth });
    }

    // ٢) نحط كل صف بأعمدته، ونكمّل عرضه لو مش عميق قوي
    function fillBand(depth, cols, rigid) {
      let x = 0;
      for (const c of (cols || [])) {
        let cy = 0;
        for (const it of c.items) { placed.push({ ...it, x, y: y + cy, w: it.w, d: it.d, fixed: true }); cy += it.d + WALL; }
        x += c.w + WALL;
      }
      for (const it of (rigid || [])) { placed.push({ ...it, x, y, w: it.w, d: it.d, fixed: true }); x += it.w + WALL; }
      if (x > 0) x -= WALL;
      if (depth <= 5.0 && prov.length) {
        const room = innerW - x;
        const pick = []; let sumA = 0;
        for (const r of prov) {
          const w = r.area / depth;
          if (sumA / depth + w > room - pick.length * WALL + 1e-6) continue;
          pick.push(r); sumA += r.area;
        }
        if (pick.length) {
          for (const r of pick) {
            const w = r.area / depth;
            placed.push({ ...r, x, y, w, d: depth, fixed: false });
            x += w + WALL;
            prov.splice(prov.indexOf(r), 1);
          }
          x -= WALL;
        }
      }
      if (innerW - x > 0.4) placed.push({ name: 'ممر', x, y, w: innerW - x, d: depth, circ: true });
      bands.push({ y, d: depth });
      y += depth + WALL;
    }

    for (const rw of rows) fillBand(rw.h, rw.cols, null);

    // ٣) الباقي في الصفوف اللي فاضلة
    let guard = 0;
    while (prov.length && guard++ < 6) {
      const left = innerH - y;
      if (left < 0.8) break;
      const restArea = prov.reduce((a, r) => a + r.area, 0);
      const bands = clamp(Math.ceil(restArea / (innerW * left * 0.95)), 1, 3);
      fillBand(Math.min(left / bands, left), null, null);
    }
    let H = r2(y - WALL);
    if (innerH - H > 0.45) { placed.push({ name: 'ممر', x: 0, y: H, w: innerW, d: r2(innerH - H), circ: true }); H = r2(innerH); }
    return { placed, H, bands, overflow: r2(Math.max(0, H - innerH)), unplaced: prov.length };
  }

  // ---------- 2. choose envelope ----------
  function solve(rooms, targetArea) {
    const fixed = rooms.filter(r => r.w && r.d);
    const fixedSpan = fixed.length
      ? Math.max(...pack(fixed, 999).placed.filter(r => r.fixed).map(r => r.x + r.w))
      : 0;
    const maxW = Math.max(...rooms.map(r => r.w || Math.sqrt(r.area / 1.5)));
    const lo = Math.max(fixedSpan + (fixed.length ? CORR : 0), maxW + 0.4, 6) + 0.1;
    const hi = Math.max(lo + 8, Math.sqrt(targetArea || 120) * 2.6);
    let best = null;
    for (let W = lo; W <= hi; W += 0.05) {
      const p = pack(rooms, W);
      const envW = r2(W + 2 * EXT), envH = r2(p.H + 2 * EXT);
      const gross = envW * envH;
      const empty = gross - p.placed.reduce((s, r) => s + r.w * r.d, 0);
      // want: total close to the target, little wasted space, shape not a corridor
      const aspect = Math.max(envW / envH, envH / envW);
      const score = Math.abs(gross - (targetArea || gross)) + empty * 0.35 + (aspect - 1.25) * 3;
      if (!best || score < best.score - 0.001) best = { score, W, envW, envH, ...p };
    }
    return best;
  }

  function checksOf(placed, envW, envH) {
    const gross = envW * envH;
    const roomsA = placed.filter(r => !r.circ).reduce((s, r) => s + r.w * r.d, 0);
    const circ = placed.filter(r => r.circ).reduce((s, r) => s + r.w * r.d, 0);
    return { gross: r2(gross), rooms: r2(roomsA), circ: r2(circ), walls: r2(gross - roomsA - circ), count: placed.filter(r => !r.circ).length };
  }

  // ---------- 3. svg ----------
  const C = { ink: '#14181F', gold: '#B8893F', goldDk: '#7A5A1E', paper: '#FCFAF6', prov: '#F2EEE6', circ: '#F6F1E7', line: '#D9CFC0', mute: '#5A544A' };

  function fixtures(r, x, y, w, d) {
    const o = [];
    const box = (bx, by, bw, bh, fill, stroke) => o.push(`<rect x="${bx.toFixed(2)}" y="${by.toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`);
    const n = r.name;
    if (/الصالة/.test(n)) {
      for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
        const cx = x + w * (0.18 + 0.22 * i), cy = y + d * (0.30 + 0.42 * j);
        o.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="4" fill="none" stroke="${C.gold}" stroke-width="1.2"/>`);
        box(cx - 5, cy - 12.5, 10, 5, '#8A8378', '#EFE8DC');
      }
      for (let k = 0; k < 2; k++) box(x + w - 20, y + d * (0.30 + 0.40 * k), 13, 7, '#5F7F8C', '#E4EEF1');
    } else if (/VIP/.test(n)) {
      o.push(`<circle cx="${(x + w * 0.3).toFixed(2)}" cy="${(y + d * 0.30).toFixed(2)}" r="4" fill="none" stroke="${C.gold}" stroke-width="1.2"/>`);
      o.push(`<circle cx="${(x + w * 0.66).toFixed(2)}" cy="${(y + d * 0.30).toFixed(2)}" r="4" fill="none" stroke="${C.gold}" stroke-width="1.2"/>`);
      box(x + w * 0.22, y + d - 14, w * 0.56, 6, '#8A8378', '#EFE8DC');
    } else if (/انتظار/.test(n)) {
      box(x + 5, y + d - 15, w - 10, 9, C.gold, '#F5E7C9');
      for (let i = 0; i < 2; i++) box(x + 6 + i * 20, y + 10, 14, 12, '#8A8378', '#EFE8DC');
    } else if (/استقبال/.test(n)) {
      box(x + 4, y + d * 0.45, w - 8, 7, C.gold, '#F5E7C9');
    } else if (/غسيل/.test(n)) {
      for (let i = 0; i < 2; i++) box(x + 5 + i * 15, y + 6, 12, 9, '#5F7F8C', '#E4EEF1');
    } else if (/دورة|حمام/.test(n)) {
      box(x + 4, y + 5, 8, 11, '#5F7F8C', '#E4EEF1');
    } else if (/جاكوزي/.test(n)) {
      o.push(`<rect x="${(x + 4).toFixed(2)}" y="${(y + 6).toFixed(2)}" width="${(w - 8).toFixed(2)}" height="${(d - 16).toFixed(2)}" rx="4" fill="#E4EEF1" stroke="#5F7F8C" stroke-width="1.2"/>`);
    } else if (/ساونا/.test(n)) {
      box(x + 3, y + 4, w - 6, 7, '#8A8378', '#EFE8DC');
      box(x + 3, y + d - 11, w - 6, 7, '#8A8378', '#EFE8DC');
    } else if (/مساج/.test(n)) {
      box(x + w * 0.5 - 5, y + 5, 10, d - 12, '#8A8378', '#EFE8DC');
    } else if (/تغيير/.test(n)) {
      box(x + 4, y + 4, w - 8, 6, '#8A8378', '#EFE8DC');
    } else if (/مطبخ|بوفيه/.test(n)) {
      box(x + 4, y + 4, w - 8, 7, '#8A8378', '#EFE8DC');
    } else if (/مخزن/.test(n)) {
      box(x + 4, y + 4, 8, d - 8, '#8A8378', '#EFE8DC');
    }
    return o.join('');
  }

  function buildPlan(roomsIn, opts) {
    opts = opts || {};
    const rooms = roomsIn.filter(r => r && (r.area > 0 || (r.w && r.d)))
      .map(r => ({ name: r.name || 'فراغ', area: r.area || (r.w * r.d), w: r.w, d: r.d }));
    const target = opts.area || rooms.reduce((s, r) => s + r.area, 0) * 1.26;
    let envW, envH, sol;
    if (opts.env && opts.env.w && opts.env.h) {          // غلاف مثبت (نفس مخطط التصميم)
      envW = r2(opts.env.w); envH = r2(opts.env.h);
    } else {                                             // غلاف مربع افتراضي: +١٢٫٥٪ فوق المطلوب
      const side = r2(Math.sqrt(Math.max(target, 1) * 1.125));
      envW = envH = side;
    }
    // مفيش فراغ بيتشال: لو الغلاف مش كفاية بنوسّعه ونقول ده على الورقة
    sol = packPinned(rooms, r2(envW - 2 * EXT), r2(envH - 2 * EXT));
    let grow = 0;
    while ((sol.unplaced > 0 || sol.overflow > 0.01) && grow < 14) {
      grow += 1;
      envH = r2(envH + 0.5);
      sol = packPinned(rooms, r2(envW - 2 * EXT), r2(envH - 2 * EXT));
    }
    if (grow > 0) opts._grown = grow;
    if (sol.unplaced > 0) {                              // آخر حل: باكر عام بيحط كل الفراغات
      const p2 = pack(rooms, r2(envW - 2 * EXT));
      envH = r2(p2.H + 2 * EXT);
      sol = { placed: p2.placed, H: p2.H, bands: [], overflow: 0, unplaced: 0 };
      opts._repacked = true;
    }
    const chk = checksOf(sol.placed, envW, envH);
    chk.overflow = sol.overflow || 0;

    const MX = 46, MY = 70;
    const X = m => MX + m * MM, Y = m => MY + m * MM;
    const W = MX + envW * MM + MX;

    // notes
    const notes = [
      `تحقق حسابي: فراغات ${L}${chk.rooms.toFixed(1)}${R} م2 + ممرات ${L}${chk.circ.toFixed(1)}${R} م2 + حوائط ${L}${chk.walls.toFixed(1)}${R} م2 = المسطح ${L}${chk.gross.toFixed(1)}${R} م2، والغلاف ${L}${envW.toFixed(2)}${R} متر × ${L}${envH.toFixed(2)}${R} متر.`,
      `المطلوب في البريف ${L}${(opts.area || 0).toFixed(0)}${R} م2، والمسطح اللي طلع ${L}${chk.gross.toFixed(1)}${R} م2 — الفرق ${L}${(chk.gross - (opts.area || chk.gross)).toFixed(1)}${R} م2 بسبب الحوائط والممرات اللازمة للفراغات دي.`,
      (opts._grown ? `الغلاف اتوسّع ${L}${(opts._grown * 0.5).toFixed(1)}${R} متر عشان يستوعب كل الفراغات — مفيش فراغ اتشال أو اتدمرج.` : 'كل الفراغات اللي في البريف اترسمت — مفيش فراغ اتشال.'),
      'المقاسات المكتوب عليها «مقاس تقديري» محسوبة بنسب قياسية من المساحة — تتأكد على المخطط التنفيذي قبل أي تنفيذ.',
      'المقاسات المثبتة من العميل متغيرتش. المخطط ده توزيع مبدئي، مش مخطط تنفيذي ولا إنشائي.'
    ];
    const wrap = (t, n) => { const out = []; let line = ''; for (const word of String(t).split(/\s+/)) { if ((line + ' ' + word).trim().length > n) { out.push(line.trim()); line = word; } else line += ' ' + word; } if (line.trim()) out.push(line.trim()); return out; };
    let lines = []; notes.forEach(n => { lines = lines.concat(wrap(n, 105)); });
    const boxH = 12 + lines.length * 8.6;
    const legendRowsN = Math.ceil(rooms.length / 2);
    const legendHdr = 10 + legendRowsN * 9;
    const H = MY + envH * MM + 16 + 22 + legendHdr + boxH + 30;

    const px = 96 / 25.4;
    const o = [];
    o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${(W * px).toFixed(2)}" height="${(H * px).toFixed(2)}" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" preserveAspectRatio="xMinYMin meet" font-family="'Noto Sans Arabic','Noto Naskh Arabic',sans-serif">`);
    o.push(`<defs><pattern id="hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="6" stroke="${C.line}" stroke-width="1.2"/></pattern></defs>`);
    o.push(`<rect width="100%" height="100%" fill="#FFFFFF"/>`);

    // title bar
    o.push(`<rect x="${MX}" y="6" width="${W - 2 * MX}" height="26" fill="#0E1116"/>`);
    o.push(`<text x="${(W - MX - 8).toFixed(2)}" y="20" fill="#D9B26A" font-size="13" font-weight="800" text-anchor="end">NEXVORA</text>`);
    o.push(`<text x="${(W - MX - 8).toFixed(2)}" y="29" fill="#9A948A" font-size="5.6" direction="rtl" text-anchor="start">مساعد التصميمات</text>`);
    o.push(`<text x="${MX + 8}" y="17" fill="#FFFFFF" font-size="10" font-weight="700" direction="rtl" text-anchor="end">${esc(opts.title || 'مخطط توزيع مبدئي')}</text>`);
    o.push(`<text x="${MX + 8}" y="28" fill="#9A948A" font-size="6.4" direction="rtl" text-anchor="end">مقياس ١:٤٠ على ورق A2 · ${esc(opts.date || '')} · إصدار ١ — ليس مخططًا تنفيذيًا</text>`);

    // envelope
    o.push(`<rect x="${X(0).toFixed(2)}" y="${Y(0).toFixed(2)}" width="${(envW * MM).toFixed(2)}" height="${(envH * MM).toFixed(2)}" fill="none" stroke="${C.ink}" stroke-width="3"/>`);

    // rooms
    const tags = [];
    for (const r of sol.placed) {
      const x = X(r.x + EXT), y = Y(r.y + EXT), w = r.w * MM, d = r.d * MM;
      const fill = r.circ ? 'url(#hatch)' : (r.fixed ? C.paper : C.prov);
      o.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${d.toFixed(2)}" fill="${fill}" stroke="${C.ink}" stroke-width="1.6"/>`);
      if (!r.circ) o.push(fixtures(r, x, y, w, d));
    }
    // labels: رقم لكل فراغ، والاسم في المفتاح تحت الرسم (نظام واحد)
    const numbered = sol.placed.filter(r => !r.circ);
    numbered.forEach((r, idx) => {
      const x = X(r.x + EXT), y = Y(r.y + EXT), w = r.w * MM, d = r.d * MM;
      const cx = x + w / 2, cy = y + d / 2;
      const halo = 'paint-order="stroke" stroke="#FFFFFF" stroke-width="2.4" stroke-linejoin="round"';
      const r0 = w < 40 ? 5.0 : 6.4;
      o.push(`<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r0}" fill="${C.ink}"/>`);
      if (!r.fixed) o.push(`<circle cx="${(cx + r0 + 2.2).toFixed(2)}" cy="${(cy - r0 + 1).toFixed(2)}" r="2" fill="${C.gold}"/>`);
      o.push(`<text x="${cx.toFixed(2)}" y="${(cy + 2.3).toFixed(2)}" font-size="${(r0 * 1.15).toFixed(1)}" font-weight="700" fill="#FFFFFF" text-anchor="middle">${arDigits(idx + 1)}</text>`);
      o.push(`<text x="${cx.toFixed(2)}" y="${(cy + r0 + 8).toFixed(2)}" font-size="6" fill="${C.mute}" text-anchor="middle" ${halo}>${(r.w * r.d).toFixed(1)} m²</text>`);
      if (w > 70 && d > 70) o.push(`<text x="${cx.toFixed(2)}" y="${(cy + r0 + 16).toFixed(2)}" font-size="6" fill="${C.mute}" text-anchor="middle" ${halo}>${r.w.toFixed(2)} × ${r.d.toFixed(2)}</text>`);
    });

    // doors
    for (const r of sol.placed) {
      if (r.circ) continue;
      const x = X(r.x + EXT), y = Y(r.y + EXT), w = r.w * MM, d = r.d * MM, dw = 0.9 * MM;
      if (/الصالة|انتظار|استقبال/.test(r.name)) {
        o.push(`<line x1="${(x + w / 2 - dw / 2).toFixed(2)}" y1="${(y + d).toFixed(2)}" x2="${(x + w / 2 + dw / 2).toFixed(2)}" y2="${(y + d).toFixed(2)}" stroke="#FFFFFF" stroke-width="3.2"/>`);
        o.push(`<path d="M${(x + w / 2 - dw / 2).toFixed(2)},${(y + d).toFixed(2)} A${dw.toFixed(2)},${dw.toFixed(2)} 0 0 1 ${(x + w / 2 - dw / 2).toFixed(2)},${(y + d - dw).toFixed(2)}" fill="none" stroke="${C.ink}" stroke-width="1"/>`);
      } else {
        o.push(`<line x1="${x.toFixed(2)}" y1="${(y + d / 2 - dw / 2).toFixed(2)}" x2="${x.toFixed(2)}" y2="${(y + d / 2 + dw / 2).toFixed(2)}" stroke="#FFFFFF" stroke-width="3.2"/>`);
        o.push(`<path d="M${x.toFixed(2)},${(y + d / 2 - dw / 2).toFixed(2)} A${dw.toFixed(2)},${dw.toFixed(2)} 0 0 0 ${(x + dw).toFixed(2)},${(y + d / 2 - dw / 2).toFixed(2)}" fill="none" stroke="${C.ink}" stroke-width="1"/>`);
      }
    }

    // dimension chains (top: envelope width; left: envelope depth)
    const ty = MY - 14;
    o.push(`<line x1="${X(0)}" y1="${ty}" x2="${X(envW).toFixed(2)}" y2="${ty}" stroke="${C.ink}" stroke-width=".9"/>`);
    o.push(`<text x="${X(envW / 2).toFixed(2)}" y="${ty - 12}" font-size="8" font-weight="700" fill="${C.goldDk}" text-anchor="middle">${envW.toFixed(2)} m</text>`);
    o.push(`<line x1="${X(envW).toFixed(2)}" y1="${ty - 4}" x2="${X(envW).toFixed(2)}" y2="${ty + 4}" stroke="${C.ink}" stroke-width=".9"/>`);
    const lx = MX - 14;
    o.push(`<line x1="${lx}" y1="${Y(0)}" x2="${lx}" y2="${Y(envH).toFixed(2)}" stroke="${C.ink}" stroke-width=".9"/>`);
    // سلسلة المقاسات الرأسية: كل حد وكل فراغ حائط، لحد ما تقفل على ١٥٫٠٠
    const bandsY = (sol.bands && sol.bands.length) ? sol.bands : [{ y: EXT, d: envH - 2 * EXT }];
    const segs = [];
    let cur = 0;
    bandsY.forEach(b => {
      const by = r2(b.y + EXT);
      if (by - cur > 0.02) segs.push({ a: cur, h: by - cur, wall: true });
      segs.push({ a: by, h: b.d, wall: false });
      cur = r2(by + b.d);
    });
    if (envH - cur > 0.02) segs.push({ a: cur, h: envH - cur, wall: true });
    segs.forEach(sg => {
      const mid = Y(sg.a + sg.h / 2);
      o.push(`<line x1="${lx - 4}" y1="${Y(sg.a).toFixed(2)}" x2="${lx + 4}" y2="${Y(sg.a).toFixed(2)}" stroke="${C.ink}" stroke-width=".9"/>`);
      o.push(`<text x="${lx - 5}" y="${mid.toFixed(2)}" font-size="${sg.h > 0.35 ? 7 : 5.6}" fill="${sg.wall ? C.mute : C.ink}" text-anchor="middle" transform="rotate(-90 ${lx - 5} ${mid.toFixed(2)})">${sg.h.toFixed(2)}</text>`);
    });

    // scale bar + key + notes
    const sby = MY + envH * MM + 16;
    for (let i = 0; i < 4; i++) o.push(`<rect x="${MX + i * 25}" y="${sby}" width="25" height="3.4" fill="${i % 2 === 0 ? C.ink : '#FFFFFF'}"/>`);
    o.push(`<rect x="${MX}" y="${sby}" width="100" height="3.4" fill="none" stroke="${C.ink}" stroke-width=".8"/>`);
    ['٠', '١', '٢', '٣', '٤'].forEach((t, i) => o.push(`<text x="${MX + i * 25}" y="${sby + 9}" font-size="6" text-anchor="middle">${t}</text>`));
    o.push(`<text x="${MX + 108}" y="${sby + 9}" font-size="6.4" fill="${C.mute}" text-anchor="start">متر</text>`);

    let legendH = 0;
    if (numbered.length) {
      const rowsN = Math.ceil(numbered.length / 2);
      legendH = 10 + rowsN * 9;
      o.push(`<text x="${W - MX}" y="${sby + 20}" font-size="6.6" font-weight="700" fill="${C.goldDk}" direction="rtl" text-anchor="start">مفتاح الفراغات:</text>`);
      numbered.forEach((r, i) => {
        const col = Math.floor(i / rowsN), row = i % rowsN;
        const ex = W - MX - col * 150, ey = sby + 30 + row * 9;
        o.push(`<text x="${ex.toFixed(2)}" y="${ey.toFixed(2)}" font-size="6.4" fill="#4A443B" direction="rtl" text-anchor="start">${arDigits(i + 1)}  ${esc(r.name)} — ${L}${(r.w * r.d).toFixed(1)}${R} م2 (${L}${r.w.toFixed(2)}${R} × ${L}${r.d.toFixed(2)}${R} م) · ${r.fixed ? 'مثبت' : 'تقديري'}</text>`);
      });
    }
    const nbY = sby + 22 + legendH;
    o.push(`<rect x="${MX}" y="${nbY.toFixed(2)}" width="${W - 2 * MX}" height="${boxH.toFixed(2)}" fill="#FBF6EC" stroke="${C.gold}" stroke-width="1"/>`);
    lines.forEach((ln, i) => o.push(`<text x="${W - MX - 6}" y="${(nbY + 11 + i * 8.6).toFixed(2)}" font-size="7" fill="#4A443B" direction="rtl" text-anchor="start">${esc(ln)}</text>`));
    o.push('</svg>');

    return { svg: o.join('\n'), checks: chk, env: { w: envW, h: envH }, widthMm: W, heightMm: H };
  }

  root.buildPlan = buildPlan;
  root.__dbg = { pack, solve, checksOf, packPinned };
  if (typeof module !== 'undefined' && module.exports) module.exports = { buildPlan };
})(typeof window !== 'undefined' ? window : globalThis);

/* ESM export so the component can `import { buildPlan }` */
export const buildPlan = (typeof window !== 'undefined' ? window : globalThis).buildPlan;
export default buildPlan;
