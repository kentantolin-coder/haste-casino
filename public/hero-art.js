// Hero Dash character art: every hero is drawn from a simple skeleton (hips, knees, shoulders, elbows),
// so the run cycle, jumps and stuns are animated rather than pasted-on pictures.
// Units: a hero is about 60 units tall, feet at (0, 0), facing right, canvas y pointing down.
(function () {
  const PAL = {
    ranger: { skin: '#f1c9a0', top: '#3f7a3a', pants: '#5a4630', boots: '#3a2a1a', hair: '#d8b45a', hood: '#2f5e2c' },
    assassin: { skin: '#d9a878', top: '#24252d', pants: '#1a1b21', boots: '#0f1014', hair: '#111', hood: '#16171c' },
    sage: { skin: '#f0c8a0', top: '#4b3a8f', pants: '#3a2c70', boots: '#2a1f4a', hair: '#ecebf4', hood: '#3a2c70' },
    brute: { skin: '#7d9a6a', top: '#6a4a2a', pants: '#4a3420', boots: '#2e2014', hair: '#2a2a22', big: 1.16, wide: 1.45 },
    count: { skin: '#ece4ea', top: '#1c1420', pants: '#1a1018', boots: '#0d080c', hair: '#141018', lining: '#a01c2c' },
    djinn: { skin: '#3f8fe0', top: '#e9b44c', pants: '#5fb4ff', boots: '#5fb4ff', hair: '#14243a', float: true },
    duelist: { skin: '#e8bd94', top: '#f2ede2', pants: '#2a2f45', boots: '#3a2416', hair: '#5a3418' },
    siren: { skin: '#a6e4d6', top: '#f07a6a', pants: '#2aa39a', boots: '#1f7f78', hair: '#ff7a5a' },
    paladin: { skin: '#f0c8a0', top: '#c9ced8', pants: '#8a909c', boots: '#5d636e', hair: '#e9b44c', metal: true },
    revenant: { skin: '#9aae8e', top: '#3a3a34', pants: '#2a2a26', boots: '#1a1a16', hair: '#4a4a40', hood: '#2c2c28' },
  };

  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const c = k => Math.max(0, Math.min(255, Math.round(((n >> k) & 255) * f)));
    return `rgb(${c(16)},${c(8)},${c(0)})`;
  }
  // A limb hangs straight down at angle 0; positive angles swing it forward (toward +x).
  const end = (p, len, a) => ({ x: p.x + Math.sin(a) * len, y: p.y + Math.cos(a) * len });
  function seg(ctx, a, b, w, col) {
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  // Pose from the animation state. s = { phase, speed 0..1, air: -1 rising .. 1 falling (0 = grounded), stun, t, land 0..1 }
  function rig(s, pal) {
    const { phase = 0, speed = 0.5, air = 0, stun = 0, t = 0, land = 0, idle = false } = s;
    const T = 13, S = 13; // thigh and shin
    let th = [0, 0], kn = [0, 0], ua = [0, 0], fa = [0, 0], lean, hipY;
    if (stun) {
      const w = Math.sin(t * 22);
      th = [0.5, -0.3]; kn = [0.9, 0.2];
      ua = [-2.4 + w * 0.5, -2.0 - w * 0.5]; fa = [0.6, 0.6];
      lean = -0.32; hipY = -24;
    } else if (air) {
      const up = air < 0;
      th = up ? [1.15, -0.35] : [0.75, 0.1]; kn = up ? [1.9, 1.2] : [0.9, 0.7];
      ua = up ? [-2.5, 0.9] : [-1.4, 0.4]; fa = up ? [0.4, 1.4] : [0.9, 1.2];
      lean = up ? 0.12 : 0.2; hipY = -26;
    } else if (idle) {
      const b = Math.sin(t * 2.4);
      th = [0.08, -0.08]; kn = [0.1, 0.1]; ua = [0.15 + b * 0.04, -0.15 - b * 0.04]; fa = [0.5, 0.4];
      lean = 0.03; hipY = -25.6 + b * 0.4;
    } else {
      const amp = 0.38 + 0.6 * speed;
      for (const i of [0, 1]) {
        const ph = phase + i * Math.PI;
        th[i] = Math.sin(ph) * amp;
        // the knee folds up while the leg swings forward, and straightens while the foot pushes off
        kn[i] = 0.18 + (0.55 + 1.15 * speed) * Math.max(0, Math.cos(ph));
        ua[i] = -Math.sin(ph) * amp * 0.95;
        fa[i] = 1.25 + 0.35 * speed;
      }
      lean = 0.1 + 0.26 * speed;
      // the hip rides on whichever leg is lower: a natural bob
      const reach = i => T * Math.cos(th[i]) + S * Math.cos(th[i] - kn[i]);
      hipY = -Math.max(reach(0), reach(1));
    }
    hipY += land * 3.5; // landing squash
    if (pal.float) hipY = -27 + Math.sin(t * 4) * 1.5;
    const hip = { x: 0, y: hipY };
    const legs = [0, 1].map(i => { const knee = end(hip, T, th[i]); return { knee, foot: end(knee, S, th[i] - kn[i]), th: th[i] }; });
    const TL = 18;
    const sh = { x: hip.x + Math.sin(lean) * TL, y: hip.y - Math.cos(lean) * TL };
    const arms = [0, 1].map(i => { const el = end(sh, 10, ua[i]); return { el, hand: end(el, 9, ua[i] + fa[i]) }; });
    const head = { x: sh.x + Math.sin(lean) * 9, y: sh.y - Math.cos(lean) * 9 };
    return { hip, legs, sh, arms, head, lean, speed, t };
  }

  // Cloth that trails behind (capes, scarves, long hair): a ribbon whose points wave with time and speed.
  function ribbon(ctx, from, len, width, col, s, { droop = 0.6, segs = 6, wave = 1, taper = true } = {}) {
    const pts = [];
    const sp = 0.25 + (s.speed || 0) * 0.9 + (s.air ? 0.3 : 0);
    for (let i = 0; i <= segs; i++) {
      const k = i / segs;
      pts.push({
        x: from.x - k * len * sp,
        y: from.y + k * len * (droop * (1.1 - sp * 0.6)) + Math.sin((s.t || 0) * 11 - i * 1.1) * k * 3 * wave * (0.4 + sp),
      });
    }
    ctx.fillStyle = col; ctx.beginPath();
    pts.forEach((p, i) => { const w = width * (taper ? 1 - (i / segs) * 0.55 : 1); i ? ctx.lineTo(p.x, p.y - w / 2) : ctx.moveTo(p.x, p.y - w / 2); });
    for (let i = pts.length - 1; i >= 0; i--) { const w = width * (taper ? 1 - (i / segs) * 0.55 : 1); ctx.lineTo(pts[i].x, pts[i].y + w / 2); }
    ctx.closePath(); ctx.fill();
  }

  // Things worn on the back, drawn in the torso's frame (origin at the hip, up is -y).
  function backGear(ctx, key, pal, team) {
    ctx.lineCap = 'round';
    if (key === 'ranger') { // quiver with arrows
      ctx.fillStyle = '#6a4424'; ctx.beginPath(); ctx.roundRect(-9, -20, 5, 15, 2); ctx.fill();
      ctx.strokeStyle = '#d8c8a0'; ctx.lineWidth = 1; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-7.5 + i, -20); ctx.lineTo(-9 + i * 1.5, -25); ctx.stroke(); }
      ctx.fillStyle = team; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-9 + i * 1.5, -25); ctx.lineTo(-11 + i * 1.5, -27); ctx.lineTo(-8 + i * 1.5, -26.5); ctx.fill(); }
    } else if (key === 'assassin') { // crossed daggers
      for (const s of [-1, 1]) { ctx.save(); ctx.translate(-5, -12); ctx.rotate(s * 0.7); ctx.fillStyle = '#c8ccd6'; ctx.fillRect(-1, -10, 2, 10); ctx.fillStyle = '#3a2a1a'; ctx.fillRect(-1.2, 0, 2.4, 4); ctx.restore(); }
    } else if (key === 'brute') { // spiked club
      ctx.save(); ctx.translate(-6, -10); ctx.rotate(-0.5);
      ctx.fillStyle = '#5a3c20'; ctx.fillRect(-1.5, -4, 3, 20); ctx.beginPath(); ctx.ellipse(0, -8, 4.5, 7, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#c8c0b0'; for (let i = 0; i < 4; i++) ctx.fillRect(-6 + (i % 2) * 10, -12 + i * 2.5, 2, 2);
      ctx.restore();
    } else if (key === 'paladin') { // round shield with a sun
      ctx.fillStyle = '#8a6a2a'; ctx.beginPath(); ctx.arc(-6, -11, 8, 0, 7); ctx.fill();
      ctx.fillStyle = team; ctx.beginPath(); ctx.arc(-6, -11, 6.5, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffe9a0'; ctx.beginPath(); ctx.arc(-6, -11, 2.6, 0, 7); ctx.fill();
    } else if (key === 'revenant') { // scythe
      ctx.save(); ctx.translate(-6, -8); ctx.rotate(-0.35);
      ctx.strokeStyle = '#3a2c20'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(0, -24); ctx.stroke();
      ctx.fillStyle = '#b8c4c0'; ctx.beginPath(); ctx.moveTo(0, -24); ctx.quadraticCurveTo(-14, -26, -18, -16); ctx.quadraticCurveTo(-10, -21, 0, -20); ctx.fill();
      ctx.restore();
    } else if (key === 'siren') { // trident
      ctx.save(); ctx.translate(-6, -8); ctx.rotate(-0.4);
      ctx.strokeStyle = '#d8b45a'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(0, -22); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-4, -26); ctx.lineTo(-4, -20); ctx.lineTo(4, -20); ctx.lineTo(4, -26); ctx.moveTo(0, -28); ctx.lineTo(0, -20); ctx.stroke();
      ctx.restore();
    }
  }

  function torso(ctx, key, r, pal, team) {
    const wide = pal.wide || 1;
    ctx.save(); ctx.translate(r.hip.x, r.hip.y); ctx.rotate(r.lean);
    backGear(ctx, key, pal, team);
    const w1 = 5.2 * wide, w2 = 6.4 * wide;
    ctx.fillStyle = pal.top; ctx.beginPath();
    ctx.moveTo(-w1, 1); ctx.lineTo(-w2, -15); ctx.quadraticCurveTo(-w2, -19.5, -2, -19.5); ctx.lineTo(2, -19.5); ctx.quadraticCurveTo(w2, -19.5, w2, -15); ctx.lineTo(w1, 1); ctx.closePath(); ctx.fill();
    // light from the front-top
    ctx.fillStyle = '#ffffff1c'; ctx.beginPath(); ctx.moveTo(1, -18); ctx.lineTo(w2 - 0.5, -15); ctx.lineTo(w1 - 0.5, 0); ctx.lineTo(2, 0); ctx.fill();
    if (pal.metal) { ctx.strokeStyle = '#8a909c'; ctx.lineWidth = 1; for (let y = -14; y < 0; y += 4.5) { ctx.beginPath(); ctx.moveTo(-w1, y); ctx.lineTo(w1, y); ctx.stroke(); } ctx.fillStyle = '#e9b44c'; ctx.beginPath(); ctx.arc(1.5, -11, 2, 0, 7); ctx.fill(); }
    if (key === 'siren') { ctx.fillStyle = pal.skin; ctx.fillRect(-w2 + 1, -9, w2 * 2 - 2, 7); ctx.fillStyle = '#ffd0a0'; ctx.beginPath(); ctx.arc(-1, -12, 2.6, 0, 7); ctx.arc(3.5, -12, 2.6, 0, 7); ctx.fill(); }
    if (key === 'duelist') { ctx.fillStyle = team; ctx.beginPath(); ctx.moveTo(-w2, -16); ctx.lineTo(w2, -4); ctx.lineTo(w2, -1); ctx.lineTo(-w2, -13); ctx.fill(); }
    if (key === 'djinn') { ctx.fillStyle = pal.skin; ctx.fillRect(-2, -18, 5, 16); }
    if (key === 'revenant') { ctx.strokeStyle = '#c8d0c0aa'; ctx.lineWidth = 1; for (let y = -15; y < -5; y += 3) { ctx.beginPath(); ctx.moveTo(-1, y); ctx.lineTo(4, y + 1); ctx.stroke(); } }
    // belt in the team colour
    ctx.fillStyle = team; ctx.fillRect(-w1 - 0.5, -3, w1 * 2 + 1, 3.2);
    ctx.fillStyle = '#e9d8a0'; ctx.fillRect(1, -2.8, 2.4, 2.8);
    ctx.restore();
  }

  function head(ctx, key, r, pal, team, s) {
    const h = r.head, R = 6.6 * (key === 'brute' ? 1.1 : 1);
    ctx.save(); ctx.translate(h.x, h.y); ctx.rotate(r.lean * 0.4);
    // hair/hoods that hang behind the head go first
    if (key === 'siren') ribbon(ctx, { x: -3, y: -3 }, 18, 6, pal.hair, s, { droop: 0.9, wave: 1.4 });
    if (key === 'djinn') ribbon(ctx, { x: -2, y: -9 }, 14, 3.5, pal.hair, s, { droop: 0.3, wave: 1.5 });
    if (key === 'count') { ctx.fillStyle = pal.lining; ctx.beginPath(); ctx.moveTo(-6, 4); ctx.lineTo(-9, -6); ctx.lineTo(-3, 2); ctx.fill(); }
    ctx.fillStyle = pal.skin; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill();
    ctx.fillStyle = '#0000001a'; ctx.beginPath(); ctx.arc(-1.5, 1, R, Math.PI * 0.55, Math.PI * 1.35); ctx.fill();
    const eye = (col, glow) => { if (glow) { ctx.shadowColor = col; ctx.shadowBlur = 6; } ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(3.4, -0.8, 1.1, s.stun ? 0.4 : 1.4, 0, 0, 7); ctx.fill(); ctx.shadowBlur = 0; };
    switch (key) {
      case 'ranger':
        eye('#2a3a1a');
        ctx.fillStyle = pal.skin; ctx.beginPath(); ctx.moveTo(-1, -2); ctx.lineTo(-6, -7); ctx.lineTo(-2, 1); ctx.fill(); // pointed ear
        ctx.fillStyle = pal.hood; ctx.beginPath(); ctx.arc(0, -0.5, R + 1.4, Math.PI * 0.95, Math.PI * 2.05); ctx.lineTo(4, 1); ctx.quadraticCurveTo(-3, -1, -5, 5); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-6, -3); ctx.quadraticCurveTo(-13, -4 + Math.sin(s.t * 9) * 1.5, -15, 2); ctx.lineTo(-5, 3); ctx.fill();
        break;
      case 'assassin':
        ctx.fillStyle = pal.hood; ctx.beginPath(); ctx.arc(0, 0, R + 1.2, 0, 7); ctx.fill();
        ctx.fillStyle = pal.skin; ctx.beginPath(); ctx.ellipse(3.2, -1, 3.6, 2, 0, 0, 7); ctx.fill(); // eye slit
        eye('#ff5a5a', true);
        break;
      case 'sage':
        eye('#2a2a4a');
        ctx.fillStyle = pal.hair; ctx.beginPath(); ctx.moveTo(1, 2); ctx.quadraticCurveTo(6, 3, 5, 9); ctx.quadraticCurveTo(2, 14 + Math.sin(s.t * 8), -1, 8); ctx.fill(); // beard
        ctx.fillStyle = pal.hood; ctx.beginPath(); ctx.ellipse(0, -4.5, 11, 2.6, -0.1, 0, 7); ctx.fill(); // brim
        ctx.beginPath(); ctx.moveTo(-6, -5); ctx.quadraticCurveTo(-1, -16, -6 - r.speed * 6, -21); ctx.quadraticCurveTo(2, -14, 6, -5); ctx.fill();
        ctx.fillStyle = '#e9b44c'; ctx.beginPath(); ctx.arc(-1, -9, 1.6, 0, 7); ctx.fill();
        break;
      case 'brute':
        eye('#3a1a0a');
        ctx.fillStyle = '#f2ead6'; ctx.beginPath(); ctx.moveTo(3, 3); ctx.lineTo(4.5, -1.5); ctx.lineTo(5.5, 3.5); ctx.fill(); // tusk
        ctx.fillStyle = '#d8ccb0'; ctx.beginPath(); ctx.moveTo(-4, -5); ctx.quadraticCurveTo(-9, -9, -8, -14); ctx.quadraticCurveTo(-5, -9, -1, -6.5); ctx.fill(); // horn
        ctx.fillStyle = pal.hair; ctx.fillRect(-2, -7.5, 6, 2);
        break;
      case 'count':
        eye('#c0102a', true);
        ctx.fillStyle = pal.hair; ctx.beginPath(); ctx.arc(0, -1, R + 0.4, Math.PI * 0.9, Math.PI * 1.95); ctx.lineTo(2, -3); ctx.lineTo(0, -5.5); ctx.lineTo(-2, -3.5); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillRect(3, 3, 1, 1.6);
        break;
      case 'djinn':
        eye('#ffe680', true);
        ctx.fillStyle = pal.hair; ctx.beginPath(); ctx.arc(0, -1.5, R + 0.3, Math.PI, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(-1, -8, 2.6, 0, 7); ctx.fill();
        ctx.fillStyle = '#e9b44c'; ctx.beginPath(); ctx.arc(-1, 3, 1.4, 0, 7); ctx.fill();
        ctx.strokeStyle = '#14243a'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(3, 3.5); ctx.quadraticCurveTo(6, 3, 7, 1); ctx.stroke(); // moustache
        break;
      case 'duelist':
        eye('#3a2410');
        ctx.fillStyle = pal.hair; ctx.beginPath(); ctx.arc(0, -1, R + 0.4, Math.PI * 0.75, Math.PI * 1.8); ctx.fill();
        ctx.fillStyle = '#2a2018'; ctx.beginPath(); ctx.ellipse(0, -5.5, 11, 2.4, -0.15, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.ellipse(0, -8, 5.5, 3.2, 0, Math.PI, 0); ctx.fill();
        ribbon(ctx, { x: -2, y: -10 }, 12, 3.4, team, s, { droop: -0.2, segs: 5, wave: 1.2 }); // feather
        break;
      case 'siren':
        eye('#1a4a5a');
        ctx.fillStyle = pal.hair; ctx.beginPath(); ctx.arc(0, -1, R + 0.6, Math.PI * 0.85, Math.PI * 1.9); ctx.fill();
        ctx.fillStyle = '#ffe0c0'; ctx.beginPath(); ctx.arc(-2, -6.5, 1.8, 0, 7); ctx.fill();
        break;
      case 'paladin':
        ctx.fillStyle = '#c9ced8'; ctx.beginPath(); ctx.arc(0, -0.5, R + 1, Math.PI * 0.8, Math.PI * 2.2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#8a909c'; ctx.fillRect(-1, -2, 9, 2.2); // visor
        ctx.fillStyle = '#ffffff66'; ctx.beginPath(); ctx.arc(2, -4, 2.2, 0, 7); ctx.fill();
        ribbon(ctx, { x: -1, y: -7.5 }, 13, 4, team, s, { droop: 0.25, wave: 1.2 }); // plume
        break;
      case 'revenant':
        ctx.fillStyle = pal.hood; ctx.beginPath(); ctx.arc(0, -0.5, R + 1.6, Math.PI * 0.85, Math.PI * 2.1); ctx.lineTo(5, 4); ctx.lineTo(1, 2); ctx.lineTo(-2, 6); ctx.lineTo(-5, 3); ctx.lineTo(-8, 7); ctx.closePath(); ctx.fill();
        eye('#7dff9a', true);
        break;
    }
    ctx.restore();
  }

  function handGear(ctx, key, arm, r, pal, team) {
    const { el, hand } = arm, a = Math.atan2(hand.y - el.y, hand.x - el.x);
    ctx.save(); ctx.translate(hand.x, hand.y);
    if (key === 'sage') { // staff with a glowing orb
      ctx.rotate(-0.25 - r.lean * 0.3);
      ctx.strokeStyle = '#6a4424'; ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(0, 10); ctx.lineTo(0, -22); ctx.stroke();
      ctx.shadowColor = '#b57bff'; ctx.shadowBlur = 10; ctx.fillStyle = '#d9b3ff'; ctx.beginPath(); ctx.arc(0, -24, 3, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
    } else if (key === 'duelist') { // rapier, point forward
      ctx.rotate(a);
      ctx.strokeStyle = '#e8ecf4'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(22, 0); ctx.stroke();
      ctx.strokeStyle = '#d8b45a'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(1.5, 0, 2.6, -1.6, 1.6); ctx.stroke();
    }
    ctx.restore();
  }

  // Draw a hero at the current transform (feet at 0,0). s: { phase, speed, air, stun, t, land, idle }
  function draw(ctx, key, team, s) {
    const pal = PAL[key] || PAL.ranger;
    const r = rig(s, pal);
    const big = pal.big || 1;
    ctx.save();
    // squash on landing, stretch while rising
    const sq = s.land ? 1 - s.land * 0.12 : s.air < 0 ? 1.06 : 1;
    ctx.scale(big * (2 - sq), big * sq);
    const dark = c => shade(c, 0.72);
    // capes / scarves behind everything
    if (key === 'paladin') ribbon(ctx, { x: r.sh.x - 3, y: r.sh.y + 1 }, 24, 9, shade(team, 0.85), s, { droop: 0.85, taper: false });
    if (key === 'count') { ribbon(ctx, { x: r.sh.x - 3, y: r.sh.y }, 26, 12, pal.lining, s, { droop: 0.8, taper: false }); ribbon(ctx, { x: r.sh.x - 2, y: r.sh.y - 1 }, 24, 11, '#140c12', s, { droop: 0.8, taper: false }); }
    if (key === 'assassin') ribbon(ctx, { x: r.sh.x - 1, y: r.sh.y - 2 }, 26, 4, team, s, { droop: 0.35, wave: 1.6 });
    if (key === 'revenant') ribbon(ctx, { x: r.sh.x - 3, y: r.sh.y }, 18, 9, '#2c2c28', s, { droop: 1, wave: 0.8 });
    // back arm and leg, darker
    const [fl, bl] = r.legs, [fa, ba] = r.arms;
    seg(ctx, r.sh, ba.el, 4.6, dark(key === 'djinn' ? pal.skin : pal.top)); seg(ctx, ba.el, ba.hand, 4, dark(pal.skin));
    if (!pal.float) {
      seg(ctx, r.hip, bl.knee, 6, dark(pal.pants)); seg(ctx, bl.knee, bl.foot, 5, dark(pal.pants));
      seg(ctx, bl.foot, { x: bl.foot.x + 3.2, y: bl.foot.y }, 4.4, dark(pal.boots));
    } else { // djinn: a smoky tail instead of legs
      ctx.fillStyle = pal.pants; ctx.beginPath(); ctx.moveTo(r.hip.x - 5, r.hip.y);
      const sw = Math.sin(s.t * 6) * 3;
      ctx.quadraticCurveTo(r.hip.x - 6, r.hip.y + 14, r.hip.x - 16 + sw, r.hip.y + 20); ctx.quadraticCurveTo(r.hip.x - 2, r.hip.y + 14, r.hip.x + 5, r.hip.y); ctx.fill();
      ctx.fillStyle = '#ffffff33'; ctx.beginPath(); ctx.arc(r.hip.x - 15 + sw, r.hip.y + 19, 2.5, 0, 7); ctx.fill();
    }
    torso(ctx, key, r, pal, team);
    if (!pal.float) {
      seg(ctx, r.hip, fl.knee, 6.4, pal.pants); seg(ctx, fl.knee, fl.foot, 5.4, pal.pants);
      seg(ctx, fl.foot, { x: fl.foot.x + 3.4, y: fl.foot.y }, 4.6, pal.boots);
    }
    if (key === 'sage') { // robe over the legs
      ctx.fillStyle = pal.top; ctx.beginPath();
      ctx.moveTo(r.hip.x - 6, r.hip.y - 2); ctx.lineTo(r.hip.x + 6, r.hip.y - 2);
      ctx.lineTo(fl.knee.x + 5, fl.knee.y + 3); ctx.lineTo(bl.knee.x - 6, bl.knee.y + 3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#e9b44c'; ctx.fillRect(r.hip.x - 6, r.hip.y - 3, 12, 2);
    }
    head(ctx, key, r, pal, team, s);
    seg(ctx, r.sh, fa.el, 5, key === 'djinn' || key === 'siren' ? pal.skin : pal.top); seg(ctx, fa.el, fa.hand, 4.4, pal.skin);
    if (key === 'djinn') { ctx.fillStyle = '#e9b44c'; ctx.beginPath(); ctx.arc(fa.hand.x - Math.sin(r.lean) * 2, fa.hand.y - 2, 2, 0, 7); ctx.fill(); }
    if (pal.metal) { ctx.fillStyle = '#e1e5ec'; ctx.beginPath(); ctx.arc(r.sh.x, r.sh.y + 1, 4, 0, 7); ctx.fill(); }
    handGear(ctx, key, fa, r, pal, team);
    ctx.restore();
  }

  // Portraits for lists and podiums: drawn once per hero and colour.
  const cache = new Map();
  function portrait(key, team) {
    const id = key + team;
    if (cache.has(id)) return cache.get(id);
    const c = document.createElement('canvas'); c.width = c.height = 96;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(48, 40, 6, 48, 48, 56); g.addColorStop(0, shade(team, 0.75)); g.addColorStop(1, shade(team, 0.25));
    x.fillStyle = g; x.fillRect(0, 0, 96, 96);
    x.translate(42, 214); x.scale(3.4, 3.4); // head and shoulders
    draw(x, key, team, { idle: true, t: 0.4, speed: 0 });
    const url = c.toDataURL();
    cache.set(id, url);
    return url;
  }

  window.HeroArt = { draw, portrait, PAL };
})();
