/* Haste Casino dealers: Lyra and Raprap. Original SVG portraits with blink, idle and talk animations. */
const DEALER_ART = {
  lyra: `
<svg viewBox="0 0 200 220" class="dealer-svg" aria-label="Lyra the dealer">
  <defs>
    <linearGradient id="lyHair" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a1426"/><stop offset=".6" stop-color="#2a0a16"/><stop offset="1" stop-color="#16050c"/></linearGradient>
    <linearGradient id="lySkin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f8dcc6"/><stop offset="1" stop-color="#e8b694"/></linearGradient>
    <linearGradient id="lyDress" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b1830"/><stop offset="1" stop-color="#0e0710"/></linearGradient>
    <radialGradient id="lyGem" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#ffe3f1"/><stop offset=".45" stop-color="#ff3d7f"/><stop offset="1" stop-color="#7a0a33"/></radialGradient>
    <linearGradient id="lyGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0b8"/><stop offset=".5" stop-color="#e2b04a"/><stop offset="1" stop-color="#8a5a18"/></linearGradient>
  </defs>
  <g class="bob">
    <path d="M50 84 C44 26 156 26 150 84 C158 122 166 170 156 206 L44 206 C34 170 42 122 50 84Z" fill="url(#lyHair)"/>
    <path d="M24 220 C28 182 58 160 100 157 C142 160 172 182 176 220Z" fill="url(#lyDress)"/>
    <path d="M58 172 C70 162 84 158 100 157 C116 158 130 162 142 172" stroke="url(#lyGold)" stroke-width="2.5" fill="none" opacity=".9"/>
    <path d="M86 116 L86 150 C92 160 108 160 114 150 L114 116Z" fill="url(#lySkin)"/>
    <path d="M84 158 L100 182 L116 158 C110 162 90 162 84 158Z" fill="url(#lySkin)"/>
    <path d="M82 157 L100 184 L118 157" stroke="url(#lyGold)" stroke-width="2.4" fill="none"/>
    <path d="M100 184 l-5 8 5 6 5-6z" fill="url(#lyGem)" stroke="url(#lyGold)" stroke-width="1.2"/>
    <rect x="85" y="139" width="30" height="5" rx="2.5" fill="#160910"/>
    <circle cx="100" cy="144.5" r="3.4" fill="url(#lyGem)" stroke="url(#lyGold)" stroke-width="1"/>
    <ellipse cx="63" cy="92" rx="6" ry="9" fill="#e9b896"/><ellipse cx="137" cy="92" rx="6" ry="9" fill="#e9b896"/>
    <circle cx="62" cy="106" r="5" fill="none" stroke="url(#lyGold)" stroke-width="2"/>
    <circle cx="138" cy="106" r="5" fill="none" stroke="url(#lyGold)" stroke-width="2"/>
    <path d="M64 70 C64 36 136 36 136 70 L136 96 C136 122 118 134 100 134 C82 134 64 122 64 96Z" fill="url(#lySkin)"/>
    <ellipse cx="78" cy="104" rx="7" ry="4" fill="#ff7a9a" opacity=".28"/><ellipse cx="122" cy="104" rx="7" ry="4" fill="#ff7a9a" opacity=".28"/>
    <path d="M73 76 Q83 70 93 75" stroke="#3a1020" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <path d="M107 75 Q117 70 127 76" stroke="#3a1020" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <g class="eyes">
      <path d="M75 87 Q84 79 94 87 Q84 93 75 87Z" fill="#fff"/>
      <circle cx="84.5" cy="86.5" r="4.6" fill="#7b3fb3"/><circle cx="84.5" cy="86.5" r="2.2" fill="#1d0b26"/><circle cx="86" cy="84.8" r="1.3" fill="#fff"/>
      <path d="M95 86 Q84 77 74 86 L69 82.5" stroke="#1a0710" stroke-width="2.2" fill="none" stroke-linecap="round"/>
      <path d="M106 87 Q116 79 125 87 Q116 93 106 87Z" fill="#fff"/>
      <circle cx="115.5" cy="86.5" r="4.6" fill="#7b3fb3"/><circle cx="115.5" cy="86.5" r="2.2" fill="#1d0b26"/><circle cx="117" cy="84.8" r="1.3" fill="#fff"/>
      <path d="M105 86 Q116 77 126 86 L131 82.5" stroke="#1a0710" stroke-width="2.2" fill="none" stroke-linecap="round"/>
    </g>
    <path d="M100 92 Q97 102 99 105 Q101 106 103 104" stroke="#c98b6a" stroke-width="1.6" fill="none" stroke-linecap="round"/>
    <g class="mouth">
      <path d="M89 114 Q94 110 100 112 Q106 110 111 114 Q100 123 89 114Z" fill="#c8164f"/>
      <path d="M92 114.5 Q100 117 108 114.5" stroke="#8a0b33" stroke-width="1" fill="none"/>
      <ellipse cx="97" cy="112.6" rx="3" ry="1" fill="#fff" opacity=".45"/>
    </g>
    <path d="M60 78 C58 34 140 26 142 70 C132 56 118 48 102 54 C90 46 72 54 60 78Z" fill="url(#lyHair)"/>
    <path d="M62 74 C54 98 58 130 66 150 C60 120 64 98 72 82Z" fill="url(#lyHair)"/>
    <path d="M140 70 C148 96 144 130 134 152 C138 122 136 98 130 80Z" fill="url(#lyHair)"/>
    <path d="M66 56 Q100 38 134 56" stroke="url(#lyGold)" stroke-width="3" fill="none"/>
    <path d="M100 38 l-6 8 6 8 6-8z" fill="url(#lyGem)" stroke="url(#lyGold)" stroke-width="1.4" class="gem-glow"/>
  </g>
</svg>`,
  raprap: `
<svg viewBox="0 0 200 220" class="dealer-svg" aria-label="Raprap the dealer">
  <defs>
    <linearGradient id="rpSkin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#dba174"/><stop offset="1" stop-color="#bd8158"/></linearGradient>
    <linearGradient id="rpVest" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#235c3c"/><stop offset="1" stop-color="#0e2a1b"/></linearGradient>
    <linearGradient id="rpGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0b8"/><stop offset=".5" stop-color="#e2b04a"/><stop offset="1" stop-color="#8a5a18"/></linearGradient>
    <linearGradient id="rpBand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8f1d14"/><stop offset=".5" stop-color="#d8362a"/><stop offset="1" stop-color="#8f1d14"/></linearGradient>
  </defs>
  <g class="bob">
    <path d="M18 220 C22 180 56 158 100 155 C144 158 178 180 182 220Z" fill="#f2efe8"/>
    <path d="M18 220 C22 182 52 162 78 158 L92 220Z M182 220 C178 182 148 162 122 158 L108 220Z" fill="url(#rpVest)"/>
    <path d="M78 158 L92 220 M122 158 L108 220" stroke="url(#rpGold)" stroke-width="2"/>
    <circle cx="96" cy="196" r="2.6" fill="url(#rpGold)"/><circle cx="104" cy="208" r="2.6" fill="url(#rpGold)"/>
    <path d="M84 118 L84 150 C92 160 108 160 116 150 L116 118Z" fill="url(#rpSkin)"/>
    <path d="M86 156 L100 166 L114 156 L118 162 L100 172 L82 162Z" fill="#fff"/>
    <path d="M100 163 l-13 -7 v14z M100 163 l13 -7 v14z" fill="#141414"/><rect x="96.5" y="159.5" width="7" height="7" rx="2" fill="#262626"/>
    <ellipse cx="62" cy="92" rx="7" ry="10" fill="#c98a5f"/><ellipse cx="138" cy="92" rx="7" ry="10" fill="#c98a5f"/>
    <circle cx="61" cy="102" r="2.2" fill="url(#rpGold)"/>
    <path d="M63 68 C63 36 137 36 137 68 L137 98 C137 120 124 136 100 136 C76 136 63 120 63 98Z" fill="url(#rpSkin)"/>
    <path d="M72 108 C76 128 88 136 100 136 C112 136 124 128 128 108 C122 122 110 128 100 128 C90 128 78 122 72 108Z" fill="#3a2418" opacity=".22"/>
    <path d="M58 70 L60 38 L72 50 L76 22 L90 42 L100 16 L110 40 L124 22 L128 48 L142 36 L142 70 C132 58 68 58 58 70Z" fill="#141018"/>
    <path d="M60 60 Q100 46 140 60 L140 70 Q100 56 60 70Z" fill="url(#rpBand)"/>
    <path d="M140 62 C152 64 160 74 166 86 C156 80 150 76 140 70Z M140 66 C150 72 154 84 156 98 C148 88 144 80 138 72Z" fill="#b8281f"/>
    <path d="M71 79 L92 76" stroke="#141018" stroke-width="4" stroke-linecap="round"/>
    <path d="M108 74 L129 72" stroke="#141018" stroke-width="4" stroke-linecap="round"/>
    <g class="eyes">
      <ellipse cx="83" cy="87" rx="7" ry="4.5" fill="#fff"/><circle cx="84" cy="87" r="3.6" fill="#4a2a14"/><circle cx="84" cy="87" r="1.7" fill="#120a04"/><circle cx="85.3" cy="85.6" r="1" fill="#fff"/>
      <ellipse cx="117" cy="86" rx="7" ry="4.5" fill="#fff"/><circle cx="118" cy="86" r="3.6" fill="#4a2a14"/><circle cx="118" cy="86" r="1.7" fill="#120a04"/><circle cx="119.3" cy="84.6" r="1" fill="#fff"/>
    </g>
    <path d="M100 90 L96 104 Q100 107 105 104" stroke="#9a5f3a" stroke-width="2" fill="none" stroke-linecap="round"/>
    <path d="M86 111 Q100 105 114 110" stroke="#2a1a12" stroke-width="3" fill="none" stroke-linecap="round"/>
    <g class="mouth">
      <path d="M86 115 Q100 128 116 113 Q100 119 86 115Z" fill="#fff" stroke="#5a2a18" stroke-width="1.6" stroke-linejoin="round"/>
    </g>
    <path d="M93 127 Q100 133 107 127 L104 138 Q100 141 96 138Z" fill="#2a1a12"/>
    <path d="M118 93 l6 7" stroke="#a8673f" stroke-width="1.5" stroke-linecap="round" opacity=".7"/>
  </g>
</svg>`
};

const Dealer = {
  el: null, type: null, lastN: -1, talkTimer: null, hideTimer: null,
  mount(container) {
    container.innerHTML = `<div class="dealer"><div class="dealer-speech hidden"></div><div class="dealer-art"></div><div class="dealer-name"></div></div>`;
    this.el = container.firstElementChild;
  },
  update(st) {
    if (!this.el) return;
    const type = st.settings && st.settings.dealer === 'raprap' ? 'raprap' : 'lyra';
    if (type !== this.type) {
      this.type = type;
      this.el.querySelector('.dealer-art').innerHTML = DEALER_ART[type];
      this.el.querySelector('.dealer-name').textContent = type === 'raprap' ? 'Raprap' : 'Lyra';
      this.el.dataset.type = type;
    }
    const sp = st.speech;
    if (sp && sp.n !== this.lastN) {
      const first = this.lastN === -1;
      this.lastN = sp.n;
      if (!first || Date.now() - (st.serverTime || 0) < 4000) this.speak(sp.text);
    }
  },
  speak(text) {
    const b = this.el.querySelector('.dealer-speech');
    b.textContent = text;
    b.classList.remove('hidden'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
    this.el.classList.add('talking');
    clearTimeout(this.talkTimer); clearTimeout(this.hideTimer);
    this.talkTimer = setTimeout(() => this.el.classList.remove('talking'), Math.min(2600, 500 + text.length * 45));
    this.hideTimer = setTimeout(() => b.classList.add('hidden'), 3600);
  }
};
