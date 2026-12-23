import { clamp, easeInOutCubic } from './world.js';

function qPoint(a, c, b, t) {
  const u = 1 - t;
  return [u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y];
}

export class PostcardUI {
  constructor({ onClose, onOpenLightbox }) {
    this.card = document.getElementById('postcard');
    this.mediaBox = document.getElementById('pcMedia');
    this.titleEl = document.getElementById('pcTitle');
    this.timeEl = document.getElementById('pcTime');
    this.closeBtn = document.getElementById('pcClose');
    this.svg = document.getElementById('flyline');
    this.path = document.getElementById('flyPath');
    this.pathGlow = document.getElementById('flyPathGlow');
    this.dot = document.getElementById('flyDot');
    this.dotHalo = document.getElementById('flyDotHalo');
    this.lightbox = document.getElementById('lightbox');
    this.lbStage = document.getElementById('lbStage');
    this.lbTitle = document.getElementById('lbTitle');
    this.lbTime = document.getElementById('lbTime');
    this.active = null;
    this.raf = 0; this.timers = [];
    this.onClose = onClose || (() => {});

    this.closeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.onClose(); });
    this.mediaBox.addEventListener('click', (e) => { e.stopPropagation(); if (this.active) this.openLightbox(this.active); });
    this.card.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.card.addEventListener('click', (e) => e.stopPropagation());

    document.getElementById('lbClose').addEventListener('click', () => this.closeLightbox());
    this.lightbox.addEventListener('click', (e) => { if (e.target === this.lightbox) this.closeLightbox(); });
  }

  clearTimers() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    for (const t of this.timers) clearTimeout(t); this.timers = [];
  }

  makeMedia(media, lazy = false) {
    if (media.type === 'video') {
      const v = document.createElement('video');
      v.src = media.full; v.poster = media.thumb || ''; v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'metadata';
      v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
      return v;
    }
    const img = document.createElement('img');
    img.src = media.full; img.alt = media.title; img.draggable = false; img.decoding = 'async';
    return img;
  }

  layout(media, anchor, bounds) {
    const portrait = media.h > media.w;
    let w = portrait ? Math.min(236, window.innerWidth * 0.66) : Math.min(324, window.innerWidth * 0.8);
    let imgH = w * media.h / media.w;
    const capH = 42;
    const maxH = Math.max(180, bounds.bottom - bounds.top);
    if (imgH + capH > maxH) { const k = Math.max(0.4, (maxH - capH) / imgH); w *= k; imgH *= k; }
    const h = imgH + capH;
    const gap = Math.max(26, Math.min(48, window.innerWidth * 0.035));
    let x = null, y = null;
    const rightRoom = bounds.right - (anchor.x + gap);
    const leftRoom = (anchor.x - gap) - bounds.left;
    if (rightRoom >= w) x = anchor.x + gap;
    else if (leftRoom >= w) x = anchor.x - gap - w;
    if (x !== null) {
      y = anchor.y - h * 0.52;
    } else {
      // near screen edge / narrow viewport: auto-adjust position
      x = clamp(anchor.x - w / 2, bounds.left, Math.max(bounds.left, bounds.right - w));
      const aboveRoom = anchor.y - 46 - bounds.top;
      const belowRoom = bounds.bottom - (anchor.y + 46);
      if (aboveRoom >= h) y = anchor.y - 46 - h;
      else if (belowRoom >= h) y = anchor.y + 46;
      else {
        // last resort: far side of the screen from the anchor
        y = (anchor.y > (bounds.top + bounds.bottom) / 2) ? bounds.top : bounds.bottom - h;
        if (window.innerWidth > 760) x = clamp(anchor.x > window.innerWidth / 2 ? bounds.left : bounds.right - w, bounds.left, Math.max(bounds.left, bounds.right - w));
      }
    }
    x = clamp(x, bounds.left, Math.max(bounds.left, bounds.right - w));
    y = clamp(y, bounds.top, Math.max(bounds.top, bounds.bottom - h));
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), imgH: Math.round(imgH) };
  }

  show(media, anchorIn, bounds, { instant = false } = {}) {
    this.clearTimers();
    this.active = media;
    const vw = window.innerWidth, vh = window.innerHeight;
    // clamp anchor into viewport
    const anchor = { x: clamp(anchorIn.x, 16, vw - 16), y: clamp(anchorIn.y, 16, vh - 16) };
    const box = this.layout(media, anchor, bounds);
    this.card.classList.remove('show');
    this.card.style.width = box.w + 'px';
    this.card.style.left = box.x + 'px';
    this.card.style.top = box.y + 'px';
    this.mediaBox.style.aspectRatio = `${media.w} / ${media.h}`;
    this.mediaBox.innerHTML = '';
    const el = this.makeMedia(media);
    this.mediaBox.appendChild(el);
    if (media.type === 'video') bindHoverVideos(this.mediaBox);
    this.titleEl.textContent = media.title;
    this.timeEl.textContent = media.local;
    this.layoutNow = box;

    const target = { x: box.x + box.w * 0.5, y: box.y + Math.min(box.imgH * 0.5, box.h * 0.45) };
    if (instant) {
      this.hideLine();
      this.card.classList.add('show');
      return box;
    }
    // thin glowing line carrying the light to the postcard
    const dx = target.x - anchor.x, dy = target.y - anchor.y; const dist = Math.hypot(dx, dy);
    const bend = clamp(dist * 0.2, 22, 74) * ((anchor.y + target.y) / 2 > bounds.top + 60 ? -1 : 1) * 0.9;
    const nx = -dy / (dist || 1), ny = dx / (dist || 1);
    const ctrl = { x: (anchor.x + target.x) / 2 + nx * bend, y: (anchor.y + target.y) / 2 + ny * bend };
    const d = `M ${anchor.x.toFixed(1)} ${anchor.y.toFixed(1)} Q ${ctrl.x.toFixed(1)} ${ctrl.y.toFixed(1)} ${target.x.toFixed(1)} ${target.y.toFixed(1)}`;
    this.path.setAttribute('d', d); this.pathGlow.setAttribute('d', d);
    const len = this.path.getTotalLength ? this.path.getTotalLength() : dist * 1.15;
    this.path.style.strokeDasharray = `${len}`; this.pathGlow.style.strokeDasharray = `${len}`;
    this.path.style.transition = 'none'; this.pathGlow.style.transition = 'none';
    this.path.style.opacity = '0'; this.pathGlow.style.opacity = '0';
    this.dot.style.opacity = '0'; this.dotHalo.style.opacity = '0';
    this.dot.setAttribute('cx', anchor.x); this.dot.setAttribute('cy', anchor.y);

    const DUR = 560;
    const start = performance.now();
    const step = (now) => {
      const p = clamp((now - start) / DUR);
      const e = easeInOutCubic(p);
      const pt = qPoint(anchor, ctrl, target, e);
      this.dot.setAttribute('cx', pt[0]); this.dot.setAttribute('cy', pt[1]);
      this.dotHalo.setAttribute('cx', pt[0]); this.dotHalo.setAttribute('cy', pt[1]);
      this.path.style.strokeDashoffset = `${len * (1 - e)}`;
      this.pathGlow.style.strokeDashoffset = `${len * (1 - e)}`;
      const vis = p < 0.06 ? p / 0.06 : 1;
      this.path.style.opacity = `${0.92 * vis}`; this.pathGlow.style.opacity = `${0.55 * vis}`;
      this.dot.style.opacity = `${vis}`; this.dotHalo.style.opacity = `${0.95 * vis}`;
      if (p < 1) this.raf = requestAnimationFrame(step);
      else {
        this.card.classList.add('show');
        this.timers.push(setTimeout(() => {
          this.path.style.transition = 'opacity 0.32s ease'; this.pathGlow.style.transition = 'opacity 0.32s ease';
          this.dot.style.transition = 'opacity 0.25s ease'; this.dotHalo.style.transition = 'opacity 0.25s ease';
          this.path.style.opacity = '0'; this.pathGlow.style.opacity = '0'; this.dot.style.opacity = '0'; this.dotHalo.style.opacity = '0';
        }, 170));
      }
    };
    this.raf = requestAnimationFrame(step);
    return box;
  }

  hideLine() {
    this.path.style.opacity = '0'; this.pathGlow.style.opacity = '0'; this.dot.style.opacity = '0'; this.dotHalo.style.opacity = '0';
  }

  hide() {
    this.clearTimers(); this.active = null;
    this.card.classList.remove('show');
    this.hideLine();
  }

  openLightbox(media) {
    this.lightbox.classList.add('open'); this.lightbox.setAttribute('aria-hidden', 'false');
    this.lbStage.innerHTML = '';
    if (media.type === 'video') {
      const v = document.createElement('video');
      v.src = media.full; v.controls = true; v.autoplay = true; v.playsInline = true; v.loop = false; v.poster = media.thumb || '';
      this.lbStage.appendChild(v);
    } else {
      const img = document.createElement('img'); img.src = media.full; img.alt = media.title; img.draggable = false;
      this.lbStage.appendChild(img);
    }
    this.lbTitle.textContent = media.title;
    this.lbTime.textContent = media.local + (media.match === 'time' ? ' · 依拍摄时间定位' : '');
  }

  closeLightbox() {
    this.lightbox.classList.remove('open'); this.lightbox.setAttribute('aria-hidden', 'true');
    const v = this.lbStage.querySelector('video'); if (v) { v.pause(); }
    setTimeout(() => { if (!this.lightbox.classList.contains('open')) this.lbStage.innerHTML = ''; }, 260);
  }
  isLightboxOpen() { return this.lightbox.classList.contains('open'); }
}

/** Hover-to-play (muted, looping) / leave-to-pause for any video inside root. */
export function bindHoverVideos(root) {
  root.querySelectorAll('video').forEach((v) => {
    v.muted = true; v.loop = true; v.playsInline = true;
    const host = v.closest('.pc-media, .g-item') || v;
    const play = () => { v.muted = true; const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); };
    const pause = () => { v.pause(); };
    host.addEventListener('mouseenter', play);
    host.addEventListener('mouseleave', pause);
    host.addEventListener('focusin', play);
    host.addEventListener('focusout', pause);
  });
}
