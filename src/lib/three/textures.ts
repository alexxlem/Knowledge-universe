import * as THREE from 'three';

/** Deterministic PRNG for repeatable, zero-404 procedural PBR maps. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 2D value noise tiled seamlessly along X (longitude). */
function makeSeamlessNoise2D(seed: number, periodX = 16) {
  const rand = mulberry32(seed);
  const gridSize = 256;
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  const sample = (ix: number, iy: number) => {
    const x = ((ix % periodX) + periodX) % periodX;
    const y = ((iy % gridSize) + gridSize) % gridSize;
    return grid[y * periodX + x];
  };
  return (u: number, v: number, freqX: number, freqY: number) => {
    const px = u * freqX;
    const py = v * freqY;
    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const fx = px - x0;
    const fy = py - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const n00 = sample(x0 % freqX, y0);
    const n10 = sample((x0 + 1) % freqX, y0);
    const n01 = sample(x0 % freqX, y0 + 1);
    const n11 = sample((x0 + 1) % freqX, y0 + 1);
    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sy;
  };
}

function fbm(
  n: ReturnType<typeof makeSeamlessNoise2D>,
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  octaves: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let o = 0; o < octaves; o++) {
    sum += n(u, v, fx, fy) * amp;
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / (norm || 1);
}

function finalizeColorTex(canvas: HTMLCanvasElement, anisotropy: number, wrapX = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = wrapX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.needsUpdate = true;
  return tex;
}

function finalizeDataTex(canvas: HTMLCanvasElement, anisotropy: number, wrapX = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = wrapX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.needsUpdate = true;
  return tex;
}

export interface PlanetTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
  dispose: () => void;
}

export type ProceduralPlanetKind = 'rocky' | 'gas' | 'ice' | 'volcanic' | 'ocean' | 'ringed' | 'dyson';

/** Generates paired SRGB albedo + linear bump + roughness (+ optional emissive) PBR maps for each planet style. */
export function createPlanetTextures(
  kind: ProceduralPlanetKind,
  texSize: number,
  anisotropy: number
): PlanetTextureSet {
  const w = Math.max(256, Math.min(1024, texSize));
  const h = Math.max(128, Math.round(w / 2));

  const cMap = document.createElement('canvas');
  cMap.width = w;
  cMap.height = h;
  const ctxMap = cMap.getContext('2d')!;
  const imgMap = ctxMap.createImageData(w, h);

  const cBump = document.createElement('canvas');
  cBump.width = w;
  cBump.height = h;
  const ctxBump = cBump.getContext('2d')!;
  const imgBump = ctxBump.createImageData(w, h);

  const cRough = document.createElement('canvas');
  cRough.width = w;
  cRough.height = h;
  const ctxRough = cRough.getContext('2d')!;
  const imgRough = ctxRough.createImageData(w, h);

  const needsEmissive = kind === 'volcanic' || kind === 'ice' || kind === 'ocean' || kind === 'dyson';
  let cEmissive: HTMLCanvasElement | undefined;
  let imgEmissive: ImageData | undefined;
  let ctxEmissive: CanvasRenderingContext2D | undefined;
  if (needsEmissive) {
    cEmissive = document.createElement('canvas');
    cEmissive.width = w;
    cEmissive.height = h;
    ctxEmissive = cEmissive.getContext('2d')!;
    imgEmissive = ctxEmissive.createImageData(w, h);
  }

  const seedMap: Record<ProceduralPlanetKind, number> = {
    rocky: 1103,
    gas: 2207,
    ice: 3313,
    volcanic: 4409,
    ocean: 5501,
    ringed: 6607,
    dyson: 7703,
  };
  const n1 = makeSeamlessNoise2D(seedMap[kind], 128);
  const n2 = makeSeamlessNoise2D(seedMap[kind] + 97, 128);

  const dm = imgMap.data;
  const db = imgBump.data;
  const dr = imgRough.data;
  const de = imgEmissive?.data;

  const mixC = (a: number, b: number, t: number) => a + (b - a) * Math.max(0, Math.min(1, t));

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = Math.abs(v * 2 - 1); // 0 equator .. 1 pole
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const idx = (y * w + x) * 4;

      let r = 128,
        g = 128,
        b = 128,
        bump = 128,
        rough = 180,
        er = 0,
        eg = 0,
        eb = 0;

      if (kind === 'rocky') {
        const elev = fbm(n1, u, v, 8, 4, 4);
        const detail = fbm(n2, u, v, 24, 12, 3);
        const height = elev * 0.72 + detail * 0.28;
        const crater = Math.sin(height * 28) * 0.5 + 0.5;
        const polar = lat > 0.8 + (elev - 0.5) * 0.14;
        if (polar) {
          r = mixC(205, 238, detail);
          g = mixC(212, 242, detail);
          b = mixC(220, 248, detail);
          rough = 165;
          bump = 155;
        } else {
          r = mixC(92, 186, height);
          g = mixC(62, 118, height);
          b = mixC(48, 86, height * 0.85);
          if (crater < 0.22 && height < 0.52) {
            r *= 0.72;
            g *= 0.72;
            b *= 0.74;
          }
          rough = mixC(210, 242, 1 - detail);
          bump = mixC(40, 235, height);
        }
      } else if (kind === 'gas' || kind === 'ringed') {
        const turb = fbm(n1, u, v, 10, 6, 4);
        const bandCoord = v * (kind === 'gas' ? 18 : 14) + (turb - 0.5) * (kind === 'gas' ? 1.4 : 0.7);
        const band = Math.sin(bandCoord * Math.PI) * 0.5 + 0.5;
        const fine = Math.sin(bandCoord * Math.PI * 3.1 + turb * 4.0) * 0.5 + 0.5;
        if (kind === 'gas') {
          r = mixC(128, 226, band * 0.75 + fine * 0.25);
          g = mixC(94, 178, band * 0.72 + fine * 0.22);
          b = mixC(72, 134, band * 0.55 + fine * 0.28);
          // Great Red Spot oval at southern mid-latitude
          const du = (u - 0.36) * 2.2;
          const dv = (v - 0.64) * 5.2;
          const dSpot = Math.sqrt(du * du + dv * dv);
          if (dSpot < 0.28) {
            const sf = 1 - dSpot / 0.28;
            const swirl = Math.sin(dSpot * 36 + turb * 5) * 0.5 + 0.5;
            r = mixC(r, mixC(176, 228, swirl), sf * 0.92);
            g = mixC(g, mixC(66, 106, swirl), sf * 0.92);
            b = mixC(b, mixC(46, 68, swirl), sf * 0.92);
          }
          // Cool slate polar hoods
          if (lat > 0.78) {
            const pf = (lat - 0.78) / 0.22;
            r = mixC(r, 98, pf * 0.65);
            g = mixC(g, 114, pf * 0.65);
            b = mixC(b, 138, pf * 0.65);
          }
        } else {
          // Saturn warm champagne-gold bands
          r = mixC(176, 232, band * 0.7 + fine * 0.3);
          g = mixC(156, 210, band * 0.7 + fine * 0.26);
          b = mixC(118, 168, band * 0.64 + fine * 0.24);
          if (lat > 0.8) {
            const pf = (lat - 0.8) / 0.2;
            r = mixC(r, 128, pf * 0.5);
            g = mixC(g, 146, pf * 0.5);
            b = mixC(b, 132, pf * 0.5);
          }
        }
        rough = mixC(170, 218, band);
        bump = mixC(102, 154, fine);
      } else if (kind === 'ice') {
        const base = fbm(n1, u, v, 8, 4, 4);
        const ridge = Math.abs(fbm(n2, u, v, 16, 8, 3) * 2 - 1);
        const crack = Math.pow(Math.max(0, 1 - ridge * 6.5), 2.2);
        r = mixC(172, 234, base) - crack * 90;
        g = mixC(204, 244, base) - crack * 40;
        b = mixC(228, 255, base);
        if (crack > 0.15) {
          er = 28 * crack;
          eg = 158 * crack;
          eb = 232 * crack;
        }
        rough = mixC(65, 168, 1 - crack * 0.65);
        bump = mixC(195, 25, crack);
      } else if (kind === 'volcanic') {
        const crust = fbm(n1, u, v, 10, 5, 4);
        const vein = Math.abs(fbm(n2, u, v, 16, 8, 3) * 2 - 1);
        const lava = Math.pow(Math.max(0, 1 - vein * 5.2), 2.0) * (0.45 + 0.55 * Math.max(0, 0.72 - crust));
        r = mixC(26, 62, crust) + lava * 225;
        g = mixC(24, 52, crust) + lava * 92;
        b = mixC(28, 56, crust) + lava * 14;
        er = Math.min(255, lava * 320);
        eg = Math.min(255, lava * 112);
        eb = Math.min(255, lava * 18);
        rough = mixC(228, 92, Math.min(1, lava * 1.4));
        bump = mixC(220, 35, Math.min(1, lava * 1.3));
      } else if (kind === 'ocean') {
        const land = fbm(n1, u, v, 6, 3, 4);
        const detail = fbm(n2, u, v, 20, 10, 3);
        const polar = lat > 0.84 + (detail - 0.5) * 0.08;
        if (polar) {
          r = 222;
          g = 234;
          b = 244;
          rough = 148;
          bump = 165;
        } else if (land > 0.63) {
          const lf = (land - 0.63) / 0.37;
          r = mixC(42, 118, lf);
          g = mixC(96, 134, lf * 0.8 + detail * 0.2);
          b = mixC(58, 86, lf);
          rough = 205;
          bump = mixC(150, 230, lf);
          if (lf < 0.14 && detail > 0.58) {
            er = 250 * 0.32;
            eg = 212 * 0.32;
            eb = 132 * 0.32;
          }
        } else {
          const df = land / 0.63;
          r = mixC(8, 22, df);
          g = mixC(38, 102, df);
          b = mixC(96, 168, df);
          if (df > 0.84) {
            // Shallow turquoise reefs
            const rf = (df - 0.84) / 0.16;
            r = mixC(r, 24, rf);
            g = mixC(g, 168, rf);
            b = mixC(b, 196, rf);
          }
          rough = mixC(36, 72, detail);
          bump = mixC(116, 132, detail);
        }
      } else if (kind === 'dyson') {
        const gran = fbm(n1, u, v, 14, 7, 4);
        const flare = fbm(n2, u, v, 28, 14, 2);
        const heat = gran * 0.65 + flare * 0.35;
        r = mixC(215, 255, heat);
        g = mixC(108, 226, heat);
        b = mixC(24, 152, heat * heat);
        er = Math.min(255, r * 0.92);
        eg = Math.min(255, g * 0.86);
        eb = Math.min(255, b * 0.72);
        rough = 180;
        bump = mixC(100, 180, heat);
      }

      dm[idx] = Math.max(0, Math.min(255, r));
      dm[idx + 1] = Math.max(0, Math.min(255, g));
      dm[idx + 2] = Math.max(0, Math.min(255, b));
      dm[idx + 3] = 255;

      db[idx] = db[idx + 1] = db[idx + 2] = Math.max(0, Math.min(255, bump));
      db[idx + 3] = 255;

      dr[idx] = dr[idx + 1] = dr[idx + 2] = Math.max(0, Math.min(255, rough));
      dr[idx + 3] = 255;

      if (de) {
        de[idx] = Math.max(0, Math.min(255, er));
        de[idx + 1] = Math.max(0, Math.min(255, eg));
        de[idx + 2] = Math.max(0, Math.min(255, eb));
        de[idx + 3] = 255;
      }
    }
  }

  ctxMap.putImageData(imgMap, 0, 0);
  ctxBump.putImageData(imgBump, 0, 0);
  ctxRough.putImageData(imgRough, 0, 0);
  if (ctxEmissive && imgEmissive) ctxEmissive.putImageData(imgEmissive, 0, 0);

  const map = finalizeColorTex(cMap, anisotropy);
  const bumpMap = finalizeDataTex(cBump, anisotropy);
  const roughnessMap = finalizeDataTex(cRough, anisotropy);
  const emissiveMap = cEmissive ? finalizeColorTex(cEmissive, anisotropy) : undefined;

  return {
    map,
    bumpMap,
    roughnessMap,
    emissiveMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
      emissiveMap?.dispose();
    },
  };
}

/** Procedural soft translucent cloud deck alpha map for Ocean / Rocky / Gas worlds. */
export function createCloudTexture(texSize: number, anisotropy: number): THREE.CanvasTexture {
  const w = Math.max(256, Math.min(512, texSize));
  const h = Math.round(w / 2);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const n = makeSeamlessNoise2D(9923, 128);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const val = fbm(n, u, v, 8, 4, 4);
      const alpha = Math.max(0, Math.min(1, (val - 0.48) * 3.1));
      const idx = (y * w + x) * 4;
      d[idx] = d[idx + 1] = d[idx + 2] = 246;
      d[idx + 3] = Math.round(alpha * 210);
    }
  }
  ctx.putImageData(img, 0, 0);
  return finalizeColorTex(c, anisotropy);
}

/** Radial Saturnian multi-band ring texture with crisp Cassini & Encke gaps. */
export function createRingTexture(anisotropy: number, hueTint: 'gold' | 'ice' = 'gold'): THREE.CanvasTexture {
  const w = 512;
  const h = 4;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(hueTint === 'gold' ? 8811 : 8822);
  for (let x = 0; x < w; x++) {
    const t = x / (w - 1);
    let alpha = 0;
    if (t > 0.04 && t < 0.2) alpha = 0.25 * Math.sin(((t - 0.04) / 0.16) * Math.PI);
    else if (t >= 0.2 && t < 0.56) alpha = 0.72 + 0.2 * Math.sin(t * 95) + (rand() - 0.5) * 0.12;
    else if (t >= 0.56 && t < 0.62) alpha = 0.04; // Cassini Division
    else if (t >= 0.62 && t < 0.9) {
      alpha = 0.58 + 0.18 * Math.cos(t * 120) + (rand() - 0.5) * 0.1;
      if (t > 0.81 && t < 0.83) alpha = 0.06; // Encke gap
    } else if (t >= 0.9 && t < 0.96) alpha = 0.22 * (1 - (t - 0.9) / 0.06);

    const tone = 0.72 + 0.28 * Math.sin(t * 70 + rand() * 0.8);
    const r = Math.round((hueTint === 'gold' ? 232 : 192) * tone);
    const g = Math.round((hueTint === 'gold' ? 206 : 226) * tone);
    const b = Math.round((hueTint === 'gold' ? 162 : 246) * tone);
    ctx.fillStyle = `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
    ctx.fillRect(x, 0, 1, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.needsUpdate = true;
  return tex;
}

/** Subtle radial soft glow sprite texture for shader-free highlights or background flares. */
export function createSoftDiscTexture(): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Brushed anodized titanium / metallic streak texture for Torus, Portal & Dyson rings. */
export function createBrushedMetalTexture(anisotropy: number): THREE.CanvasTexture {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9aa3b2';
  ctx.fillRect(0, 0, s, s);
  const rand = mulberry32(4242);
  for (let y = 0; y < s; y++) {
    const shade = 136 + Math.round((rand() - 0.5) * 44);
    ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 10})`;
    ctx.fillRect(0, y, s, 1);
  }
  return finalizeColorTex(c, anisotropy);
}

/** Pre-rendered soft deep-space nebula dome texture (1 GPU texture fetch instead of heavy per-pixel 3D noise). */
export function createNebulaBackdropTexture(colorA: string, colorB: string): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter';
  const rand = mulberry32(9753);

  for (let i = 0; i < 28; i++) {
    const cx = rand() * w;
    const cy = (0.14 + rand() * 0.72) * h;
    const r = (0.16 + rand() * 0.26) * w;
    const col = i % 2 === 0 ? colorA : colorB;
    const alpha = 0.045 + rand() * 0.065;
    for (const ox of [cx, cx - w, cx + w]) {
      if (ox + r < 0 || ox - r > w) continue;
      const g = ctx.createRadialGradient(ox, cy, 0, ox, cy, r);
      g.addColorStop(0, col);
      g.addColorStop(0.48, `${col}55`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = alpha;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(ox, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
