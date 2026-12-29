import type {
  AtomStyle,
  BlackHoleStyle,
  DnaStyle,
  GalaxyStyle,
  GraphShapeMode,
  PlanetStyle,
  PortalStyle,
} from './graphSettings.ts';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface StructureParticle extends Vec3 {
  /** Normalized 0..1 gradient color index along palette stops */
  t: number;
  /** Visual radius multiplier */
  size: number;
  /** Base brightness 0..1 */
  alpha: number;
  /** Optional grouping for filament lines */
  group?: number;
}

export interface StructureFilament {
  from: number;
  to: number;
  alpha: number;
}

export interface ShapeGeometry {
  particles: StructureParticle[];
  filaments: StructureFilament[];
  /** Suggested default camera target Y offset and pitch for this form */
  centerY: number;
  defaultPitch: number;
  defaultDistance: number;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generates a big, clean, iconic 3D double-hemisphere Brain (~8,200 crisp stardust coordinates)
 * with a clear central fissure, smooth readable folds, arched inner bridge, and compact rear cerebellum.
 */
function generateBrainGeometry(spread: number): ShapeGeometry {
  const rand = seededRand(42071);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  // 1. Big sculpted double-hemisphere cerebral cortex (clean, unmistakable brain silhouette)
  const cortexCount = 6700;
  for (let i = 0; i < cortexCount; i++) {
    const hemi = i % 2 === 0 ? -1 : 1;
    // Uniform-ish surface shell bias for sharp clean outline
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const isSurface = i < cortexCount * 0.78;
    const shell = isSurface ? 0.94 + rand() * 0.06 : 0.62 + Math.pow(rand(), 0.55) * 0.32;

    const nx = Math.sin(phi) * Math.cos(theta);
    const ny = Math.cos(phi);
    const nz = Math.sin(phi) * Math.sin(theta);

    // Flatten inner faces sharply so the central longitudinal fissure reads instantly from every angle
    const medial = nx * hemi < 0;
    const fold = isSurface
      ? Math.sin(theta * 5.8 + phi * 3.8) * 0.036 + Math.cos(ny * 9.5 + nz * 7.2) * 0.028
      : 0;

    // Gentle classic brain rounding: wider laterally & front-to-back, slightly domed top, slightly tucked base
    const bottomTuck = ny > 0.35 ? 1 - (ny - 0.35) * 0.28 : 1;
    const frontRound = nz > 0 ? 1 - nz * 0.08 : 1;
    const rScale = (shell + fold) * bottomTuck * frontRound;

    const rx = 104 * rScale;
    const ry = 114 * rScale;
    const rz = 160 * rScale;

    let x: number;
    if (medial) {
      x = hemi * (11 + Math.abs(nx) * 20 * shell);
    } else {
      x = hemi * (14 + Math.abs(nx) * rx);
    }
    const y = -8 + ny * ry + Math.sin(nz * Math.PI) * 12;
    const z = nz * rz;

    const t = Math.min(1, Math.max(0, 0.08 + (hemi > 0 ? 0.32 : 0) + (ny + 1) * 0.24 + (nz + 1) * 0.08));
    particles.push({
      x: x * spread,
      y: y * spread,
      z: z * spread,
      t,
      size: isSurface ? 1.38 : 0.78 + rand() * 0.48,
      alpha: isSurface ? 0.9 : 0.44 + rand() * 0.28,
    });
  }

  // 2. Clean arched Corpus Callosum glowing core bridge connecting left & right hemispheres
  for (let i = 0; i < 420; i++) {
    const frac = i / 420;
    const a = -0.35 + frac * (Math.PI + 0.7);
    particles.push({
      x: (rand() - 0.5) * 32 * spread,
      y: (6 - Math.sin(a) * 44 + (rand() - 0.5) * 8) * spread,
      z: (Math.cos(a) * 68 + (rand() - 0.5) * 10) * spread,
      t: 0.06 + frac * 0.14,
      size: 1.05 + rand() * 0.4,
      alpha: 0.82,
    });
  }

  // 3. Compact rounded twin-lobed cerebellum tucked cleanly under the rear lobes
  for (let i = 0; i < 960; i++) {
    const hemi = i % 2 === 0 ? -1 : 1;
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const r = 0.78 + rand() * 0.22;
    const ridge = Math.sin(phi * 16) * 2.1;
    particles.push({
      x: hemi * (20 + Math.abs(Math.sin(phi) * Math.cos(theta)) * 42 * r) * spread,
      y: (84 + Math.cos(phi) * 30 * r + ridge * 0.35) * spread,
      z: (-82 + Math.sin(phi) * Math.sin(theta) * 44 * r) * spread,
      t: 0.76 + rand() * 0.22,
      size: 1.05 + rand() * 0.42,
      alpha: 0.72 + rand() * 0.22,
    });
  }

  // Clean subtle synaptic filaments linking nearby surface neurons within each hemisphere
  for (let i = 0; i < 520; i++) {
    const a = Math.floor(rand() * cortexCount);
    const b = (a + 2 + Math.floor(rand() * 180)) % cortexCount;
    const pa = particles[a];
    const pb = particles[b];
    if (pa.x * pb.x < 0) continue; // Keep left & right hemispheres cleanly separated across the fissure
    const d = Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
    if (d < 52 * spread) {
      filaments.push({ from: a, to: b, alpha: 0.16 });
    }
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.16,
    defaultDistance: 640,
  };
}

/**
 * Generates 6 unmistakably distinct, ultra-dense (~8,500-9,000 pixel) 3D Black Hole architectures.
 */
function generateBlackHoleGeometry(style: BlackHoleStyle, spread: number): ShapeGeometry {
  const rawStyle = style === 'gargantua' ? 'supermassive' : style === 'void' ? 'abyssal' : style;
  const rand = seededRand(
    rawStyle === 'supermassive'
      ? 99103
      : rawStyle === 'kerr'
        ? 99217
        : rawStyle === 'schwarzschild'
          ? 99331
          : rawStyle === 'quasar'
            ? 99449
            : rawStyle === 'lens'
              ? 99563
              : 99689
  );
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  if (rawStyle === 'quasar') {
    // 1. Thick clumpy relativistic accretion torus (~3,900)
    for (let i = 0; i < 3900; i++) {
      const frac = Math.pow(rand(), 0.72);
      const r = (66 + frac * 228) * spread;
      const a = rand() * Math.PI * 2;
      const swirl = frac * 3.1;
      const thickness = (1 - frac * 0.38) * 30 * spread;
      const y = (rand() - 0.5) * thickness;
      particles.push({
        x: Math.cos(a + swirl) * r,
        y,
        z: Math.sin(a + swirl) * r,
        t: Math.min(1, 0.24 + frac * 0.74),
        size: frac < 0.14 ? 1.7 : 0.72 + rand() * 0.85,
        alpha: (1 - frac * 0.48) * (0.55 + rand() * 0.42),
      });
    }

    // 2. Twin colossal collimated helical plasma jets (~4,600)
    for (const dir of [-1, 1]) {
      for (let i = 0; i < 2300; i++) {
        const frac = Math.pow(rand(), 0.86);
        const y = dir * (64 + frac * 305) * spread;
        const coneR = (5 + frac * 46) * spread * Math.pow(rand(), 0.62);
        const helixA = frac * 16 + rand() * Math.PI * 2;
        const isKnot = Math.sin(frac * Math.PI * 10) > 0.72;
        particles.push({
          x: Math.cos(helixA) * coneR,
          y,
          z: Math.sin(helixA) * coneR,
          t: Math.max(0, 0.22 - frac * 0.2 + (isKnot ? 0.05 : 0)),
          size: isKnot ? 1.7 : 0.7 + rand() * 0.8,
          alpha: (1 - frac * 0.42) * (isKnot ? 0.96 : 0.58 + rand() * 0.38),
        });
      }
      for (let ring = 0; ring < 7; ring++) {
        const rFrac = 0.14 + ring * 0.135;
        const ry = dir * (64 + rFrac * 270) * spread;
        const rr = (9 + rFrac * 36) * spread;
        const baseIdx = particles.length;
        const segs = 28;
        for (let s = 0; s < segs; s++) {
          const a = (s / segs) * Math.PI * 2;
          particles.push({
            x: Math.cos(a) * rr,
            y: ry,
            z: Math.sin(a) * rr,
            t: 0.12,
            size: 1.0,
            alpha: 0.62,
          });
          if (s > 0) filaments.push({ from: baseIdx + s - 1, to: baseIdx + s, alpha: 0.25 });
        }
        filaments.push({ from: baseIdx + segs - 1, to: baseIdx, alpha: 0.25 });
      }
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.24, defaultDistance: 720 };
  }

  if (rawStyle === 'kerr') {
    // 1. Tight frame-dragging ergosphere vortex (~2,500)
    for (let i = 0; i < 2500; i++) {
      const stream = i % 8;
      const frac = rand();
      const r = (56 + frac * 118) * spread;
      const phi = (rand() - 0.5) * Math.PI * 0.78;
      const twist = (stream / 8) * Math.PI * 2 + frac * 7.2 + Math.cos(phi) * 1.5;
      particles.push({
        x: Math.cos(phi) * Math.cos(twist) * r,
        y: Math.sin(phi) * r * 0.64,
        z: Math.cos(phi) * Math.sin(twist) * r,
        t: frac * 0.44,
        size: 0.75 + rand() * 0.95,
        alpha: (1 - frac * 0.34) * (0.58 + rand() * 0.38),
      });
    }

    // 2. Dual precessing tilted relativistic disks (~5,800)
    for (const tilt of [0.39, -0.32]) {
      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);
      for (let i = 0; i < 2900; i++) {
        const frac = Math.pow(rand(), 0.72);
        const r = (72 + frac * 248) * spread;
        const a = rand() * Math.PI * 2 + frac * 4.6;
        const lx = Math.cos(a) * r;
        const lz = Math.sin(a) * r;
        const ly = (rand() - 0.5) * 4.5 * spread;
        particles.push({
          x: lx,
          y: ly * cosT - lz * sinT,
          z: ly * sinT + lz * cosT,
          t: Math.min(1, (tilt > 0 ? 0.14 : 0.45) + frac * 0.55),
          size: frac < 0.18 ? 1.6 : 0.68 + rand() * 0.85,
          alpha: (1 - frac * 0.52) * (0.5 + rand() * 0.44),
        });
      }
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.28, defaultDistance: 680 };
  }

  if (rawStyle === 'schwarzschild') {
    // 1. Geodesic photon sphere cage (~1,400)
    const latCount = 11;
    const latSegs = 64;
    const sphereR = 84 * spread;
    for (let l = 0; l < latCount; l++) {
      const phi = ((l + 1) / (latCount + 1) - 0.5) * Math.PI * 0.9;
      const y = Math.sin(phi) * sphereR;
      const rr = Math.cos(phi) * sphereR;
      const baseIdx = particles.length;
      for (let s = 0; s < latSegs; s++) {
        const a = (s / latSegs) * Math.PI * 2;
        particles.push({
          x: Math.cos(a) * rr,
          y,
          z: Math.sin(a) * rr,
          t: 0.14,
          size: 0.88,
          alpha: 0.66,
        });
        if (s > 0 && s % 2 === 0) filaments.push({ from: baseIdx + s - 2, to: baseIdx + s, alpha: 0.22 });
      }
      filaments.push({ from: baseIdx + latSegs - 2, to: baseIdx, alpha: 0.22 });
    }

    // 2. Radial isotropic infalling starlight streams (~3,600)
    for (let i = 0; i < 3600; i++) {
      const u = rand();
      const v = rand();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const frac = Math.pow(rand(), 0.78);
      const r = (88 + frac * 228) * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * r,
        y: Math.cos(phi) * r,
        z: Math.sin(phi) * Math.sin(theta) * r,
        t: Math.min(1, 0.2 + frac * 0.78),
        size: 0.7 + (1 - frac) * 0.8,
        alpha: (1 - frac * 0.52) * (0.46 + rand() * 0.44),
      });
    }

    // 3. Razor-thin luminous equatorial photon ring (~3,600)
    for (let i = 0; i < 3600; i++) {
      const frac = Math.pow(rand(), 0.8);
      const r = (96 + frac * 208) * spread;
      const a = rand() * Math.PI * 2;
      particles.push({
        x: Math.cos(a) * r,
        y: (rand() - 0.5) * 1.4 * spread,
        z: Math.sin(a) * r,
        t: Math.min(1, frac * 0.82),
        size: frac < 0.14 ? 1.65 : 0.68 + rand() * 0.78,
        alpha: (1 - frac * 0.48) * (0.56 + rand() * 0.4),
      });
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.22, defaultDistance: 670 };
  }

  if (rawStyle === 'lens') {
    // 1. Four giant tilted concentric Einstein lensing rings (~5,400)
    const ringConfigs = [
      { r: 92 * spread, tiltX: 0.08, tiltZ: 0.05, count: 1100, t: 0.06 },
      { r: 136 * spread, tiltX: -0.18, tiltZ: 0.14, count: 1300, t: 0.28 },
      { r: 188 * spread, tiltX: 0.24, tiltZ: -0.16, count: 1500, t: 0.54 },
      { r: 248 * spread, tiltX: -0.3, tiltZ: 0.22, count: 1500, t: 0.8 },
    ];
    for (const rc of ringConfigs) {
      const cosX = Math.cos(rc.tiltX);
      const sinX = Math.sin(rc.tiltX);
      const cosZ = Math.cos(rc.tiltZ);
      const sinZ = Math.sin(rc.tiltZ);
      for (let i = 0; i < rc.count; i++) {
        const a = (i / rc.count) * Math.PI * 2 + (rand() - 0.5) * 0.04;
        const rad = rc.r + (rand() - 0.5) * 13 * spread;
        const lx = Math.cos(a) * rad;
        const ly = Math.sin(a) * rad;
        const lz = (rand() - 0.5) * 6 * spread;
        const y1 = ly * cosX - lz * sinX;
        const z1 = ly * sinX + lz * cosX;
        const x2 = lx * cosZ - y1 * sinZ;
        const y2 = lx * sinZ + y1 * cosZ;
        particles.push({
          x: x2,
          y: y2,
          z: z1,
          t: Math.min(1, rc.t + rand() * 0.14),
          size: i % 14 === 0 ? 1.75 : 0.72 + rand() * 0.8,
          alpha: 0.58 + rand() * 0.4,
        });
      }
    }

    // 2. Blazing 4-point Einstein Cross quadrupled mirage arcs (~3,000)
    for (let lobe = 0; lobe < 4; lobe++) {
      const baseA = (lobe / 4) * Math.PI * 2;
      for (let i = 0; i < 750; i++) {
        const arcOff = (rand() - 0.5) * 0.44;
        const rad = (134 + (rand() - 0.5) * 34) * spread;
        const a = baseA + arcOff;
        particles.push({
          x: Math.cos(a) * rad,
          y: Math.sin(a) * rad,
          z: (rand() - 0.5) * 34 * spread,
          t: 0.06 + Math.abs(arcOff) * 0.6,
          size: 0.95 + rand() * 1.05,
          alpha: (1 - Math.abs(arcOff) * 1.7) * (0.72 + rand() * 0.28),
        });
      }
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.08, defaultDistance: 670 };
  }

  if (rawStyle === 'abyssal') {
    // 1. Deep 4-arm hyperbolic spacetime gravity-well funnel (~6,400)
    for (let i = 0; i < 6400; i++) {
      const arm = i % 4;
      const frac = Math.pow(rand(), 0.72);
      const r = (92 + frac * 250) * spread;
      const spin = (arm / 4) * Math.PI * 2 + (1 - frac) * 5.6 + (rand() - 0.5) * (0.32 + frac * 0.48);
      const funnelDepth = -Math.pow(1 - frac, 2.2) * 190 * spread;
      const scatterY = (rand() - 0.5) * (7 + frac * 22) * spread;

      particles.push({
        x: Math.cos(spin) * r,
        y: funnelDepth + scatterY,
        z: Math.sin(spin) * r,
        t: Math.min(1, 0.36 + frac * 0.64),
        size: frac < 0.14 ? 1.55 : 0.68 + rand() * 0.82,
        alpha: (0.42 + frac * 0.26) * (0.48 + rand() * 0.48),
      });
    }

    // 2. Curved funnel ring contours + eerie dark mist halo (~2,100)
    for (let ring = 0; ring < 7; ring++) {
      const frac = ring / 6;
      const r = (98 + frac * 215) * spread;
      const funnelDepth = -Math.pow(1 - frac, 2.2) * 190 * spread;
      const segs = 120;
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        particles.push({
          x: Math.cos(a) * r,
          y: funnelDepth,
          z: Math.sin(a) * r,
          t: 0.42 + frac * 0.5,
          size: 0.78,
          alpha: 0.42,
        });
      }
    }
    for (let i = 0; i < 1260; i++) {
      const a = rand() * Math.PI * 2;
      const r = (105 + rand() * 215) * spread;
      particles.push({
        x: Math.cos(a) * r,
        y: (rand() - 0.5) * 95 * spread + 25 * spread,
        z: Math.sin(a) * r,
        t: 0.75 + rand() * 0.25,
        size: 0.65 + rand() * 0.6,
        alpha: 0.28 + rand() * 0.3,
      });
    }

    return { particles, filaments, centerY: -35, defaultPitch: 0.34, defaultDistance: 700 };
  }

  // Default: 'supermassive' (Gargantua — ultra-dense sheared disk + monumental vertical lensing arches, ~8,800)
  const diskCount = 4800;
  for (let i = 0; i < diskCount; i++) {
    const frac = Math.pow(rand(), 0.68);
    const radius = (62 + frac * 280) * spread;
    const angle = rand() * Math.PI * 2;
    const swirl = frac * 3.4;
    const bandWave = Math.sin(frac * 34) * 0.5 + 0.5;
    particles.push({
      x: Math.cos(angle + swirl) * radius,
      y: (rand() - 0.5) * (2.4 + frac * 4.5) * spread,
      z: Math.sin(angle + swirl) * radius,
      t: Math.min(1, frac * 0.94),
      size: frac < 0.14 ? 1.8 : 0.68 + rand() * 0.9 + bandWave * 0.35,
      alpha: (1 - frac * 0.5) * (0.5 + rand() * 0.46),
    });
  }

  const archCount = 3200;
  for (let i = 0; i < archCount; i++) {
    const frac = Math.pow(rand(), 0.74);
    const archR = (65 + frac * 102) * spread;
    const signY = i % 2 === 0 ? 1 : -1;
    const theta = rand() * Math.PI * 2;
    const phi = rand() * Math.PI * 0.47;
    const rx = Math.cos(phi) * Math.cos(theta) * archR;
    const ry = signY * (Math.sin(phi) * archR * 0.86 + 27 * spread);
    const rz = Math.cos(phi) * Math.sin(theta) * archR * 0.72;
    particles.push({
      x: rx,
      y: ry,
      z: rz,
      t: Math.min(1, 0.04 + frac * 0.38),
      size: frac < 0.2 ? 1.5 : 0.68 + rand() * 0.78,
      alpha: (1 - frac * 0.42) * (0.48 + rand() * 0.44),
    });
  }

  for (let i = 0; i < 760; i++) {
    const a = (i / 760) * Math.PI * 2;
    const r = (63 + (rand() - 0.5) * 3.8) * spread;
    particles.push({
      x: Math.cos(a) * r,
      y: (rand() - 0.5) * 2 * spread,
      z: Math.sin(a) * r,
      t: 0.03,
      size: 1.45,
      alpha: 0.92,
    });
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.22,
    defaultDistance: 670,
  };
}

/**
 * Generates a Galaxy with 3 distinct cosmic styles (~8,600 stardust pixels): spiral, ring (Hoag's Object), or barred.
 */
function generateGalaxyGeometry(spread: number, style: GalaxyStyle = 'spiral'): ShapeGeometry {
  const rand = seededRand(style === 'ring' ? 55801 : style === 'barred' ? 55923 : 55123);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  if (style === 'ring') {
    // Hoag's Object: blazing dense golden core detached inside a wide luminous blue star-forming ring
    for (let i = 0; i < 2400; i++) {
      const frac = Math.pow(rand(), 1.65);
      const phi = Math.acos(2 * rand() - 1);
      const theta = rand() * Math.PI * 2;
      const r = frac * 76 * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * r,
        y: Math.cos(phi) * r * 0.72,
        z: Math.sin(phi) * Math.sin(theta) * r,
        t: frac * 0.24,
        size: frac < 0.2 ? 1.8 : 0.8 + rand() * 0.72,
        alpha: (1 - frac * 0.35) * 0.9,
      });
    }
    // Wide crisp detached outer ring (205..288) with luminous H-II star knots
    for (let i = 0; i < 5200; i++) {
      const a = rand() * Math.PI * 2;
      const isKnot = i % 16 === 0;
      const rad = (205 + Math.pow(rand(), 0.92) * 84) * spread;
      const y = (rand() - 0.5) * (isKnot ? 18 : 26) * spread;
      particles.push({
        x: Math.cos(a) * rad,
        y,
        z: Math.sin(a) * rad,
        t: isKnot ? 0.08 : Math.min(1, 0.52 + (rad / (290 * spread)) * 0.44),
        size: isKnot ? 1.8 : 0.72 + rand() * 0.78,
        alpha: isKnot ? 0.95 : 0.48 + rand() * 0.42,
      });
    }
    // Faint bridge halo wisps
    for (let i = 0; i < 1000; i++) {
      const a = rand() * Math.PI * 2;
      const rad = (88 + rand() * 120) * spread;
      particles.push({
        x: Math.cos(a) * rad,
        y: (rand() - 0.5) * 38 * spread,
        z: Math.sin(a) * rad,
        t: 0.38 + rand() * 0.24,
        size: 0.65,
        alpha: 0.14 + rand() * 0.18,
      });
    }
    return {
      particles,
      filaments,
      centerY: 0,
      defaultPitch: 0.52,
      defaultDistance: 690,
    };
  }

  if (style === 'barred') {
    // Iconic Barred Spiral Galaxy: strong elongated central stellar bar launching 2 grand sweeping arms
    for (let i = 0; i < 2600; i++) {
      const along = (rand() - 0.5) * 2;
      const width = (rand() - 0.5) * 2 * (1 - Math.abs(along) * 0.42);
      const bx = along * 118 * spread;
      const bz = width * 26 * spread;
      const by = (rand() - 0.5) * (34 * (1 - Math.abs(along) * 0.65) + 8) * spread;
      particles.push({
        x: bx,
        y: by,
        z: bz,
        t: Math.min(0.32, Math.abs(along) * 0.3),
        size: Math.abs(along) < 0.28 ? 1.65 : 0.8 + rand() * 0.75,
        alpha: (1 - Math.abs(along) * 0.28) * 0.9,
      });
    }
    for (let i = 0; i < 5200; i++) {
      const arm = i & 1;
      const frac = Math.pow(rand(), 0.74);
      const startAng = arm * Math.PI;
      const radius = (106 + frac * 198) * spread;
      const spin = frac * 3.1;
      const a = startAng + spin + (rand() - 0.5) * (0.18 + frac * 0.52);
      const isKnot = i % 15 === 0;
      particles.push({
        x: Math.cos(a) * radius,
        y: (rand() - 0.5) * (18 * (1 - frac * 0.55) + 5) * spread,
        z: Math.sin(a) * radius,
        t: isKnot ? 0.08 : Math.min(1, 0.25 + frac * 0.72),
        size: isKnot ? 1.75 : 0.72 + rand() * 0.82,
        alpha: (1 - frac * 0.42) * (isKnot ? 0.96 : 0.5 + rand() * 0.44),
      });
    }
    for (let i = 0; i < 800; i++) {
      const a = rand() * Math.PI * 2;
      const r = (140 + rand() * 190) * spread;
      particles.push({
        x: Math.cos(a) * r,
        y: (rand() - 0.5) * 130 * spread,
        z: Math.sin(a) * r,
        t: 0.7 + rand() * 0.3,
        size: 0.7,
        alpha: 0.28 + rand() * 0.28,
      });
    }
    return {
      particles,
      filaments,
      centerY: 0,
      defaultPitch: 0.5,
      defaultDistance: 690,
    };
  }

  // 1. Blazing elliptical central bulge & galactic bar (~1,800)
  for (let i = 0; i < 1800; i++) {
    const frac = Math.pow(rand(), 1.35);
    const r = frac * 78 * spread;
    const a = rand() * Math.PI * 2;
    const barStretch = 1.45;
    particles.push({
      x: Math.cos(a) * r * barStretch,
      y: (rand() - 0.5) * 44 * (1 - frac * 0.65) * spread,
      z: Math.sin(a) * r * 0.72,
      t: frac * 0.22,
      size: frac < 0.25 ? 1.75 : 0.8 + rand() * 0.8,
      alpha: (1 - frac * 0.35) * (0.62 + rand() * 0.36),
    });
  }

  // 2. 4 sweeping spiral arms + glowing H-II star-forming knots (~5,600)
  const arms = 4;
  for (let i = 0; i < 5600; i++) {
    const arm = i % arms;
    const frac = Math.pow(rand(), 0.72);
    const radius = (26 + frac * 285) * spread;
    const spin = frac * 4.3;
    const armAngle = (arm / arms) * Math.PI * 2 + spin;
    const isKnot = i % 19 === 0;
    const scatter = (rand() - 0.5) * (isKnot ? 0.14 : 0.34 + frac * 0.68);
    const a = armAngle + scatter;
    const y = (rand() - 0.5) * (frac < 0.2 ? 42 * (1 - frac * 2) : 22 * (1 - frac * 0.55)) * spread;

    particles.push({
      x: Math.cos(a) * radius,
      y,
      z: Math.sin(a) * radius,
      t: Math.min(1, 0.12 + frac * 0.86),
      size: isKnot ? 1.75 : 0.68 + rand() * 0.88,
      alpha: (1 - frac * 0.45) * (isKnot ? 0.94 : 0.48 + rand() * 0.48),
    });
  }

  // 3. Outer globular star clusters & faint galactic halo (~1,200)
  for (let i = 0; i < 1200; i++) {
    const a = rand() * Math.PI * 2;
    const r = (140 + rand() * 190) * spread;
    const y = (rand() - 0.5) * 145 * spread;
    particles.push({
      x: Math.cos(a) * r,
      y,
      z: Math.sin(a) * r,
      t: 0.65 + rand() * 0.35,
      size: 0.65 + rand() * 0.65,
      alpha: 0.25 + rand() * 0.35,
    });
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.5,
    defaultDistance: 690,
  };
}

/**
 * Generates a Planet with 8 distinct cosmic styles (~8,600 pixels): ringed (saturn), gas (jupiter), rocky, ice, volcanic, ocean, dyson, binary.
 */
function generatePlanetGeometry(spread: number, style: PlanetStyle = 'saturn'): ShapeGeometry {
  const normStyle = style === 'saturn' ? 'ringed' : style === 'jupiter' ? 'gas' : style;
  const seedMap: Record<string, number> = {
    gas: 12491,
    binary: 12613,
    dyson: 12799,
    rocky: 12821,
    ice: 12917,
    volcanic: 13007,
    ocean: 13121,
    ringed: 12377,
  };
  const rand = seededRand(seedMap[normStyle] || 12377);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  if (normStyle === 'rocky') {
    // Cratered terrestrial world with rugged highland reliefs, impact crater rims & rocky asteroid moonlet ring
    const sphereCount = 6600;
    const r = 148 * spread;
    const craters = [
      { phi: 1.1, theta: 0.9, rad: 0.34 },
      { phi: 1.9, theta: 2.8, rad: 0.28 },
      { phi: 0.85, theta: 4.5, rad: 0.24 },
      { phi: 2.15, theta: 5.2, rad: 0.3 },
    ];
    for (let i = 0; i < sphereCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / sphereCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const lon = theta % (Math.PI * 2);
      let elev = Math.sin(phi * 7 + Math.cos(lon * 5)) * 3.8 + Math.cos(phi * 13 - lon * 9) * 2.2;
      let isRim = false;
      for (const c of craters) {
        const dAng = Math.hypot(phi - c.phi, Math.atan2(Math.sin(lon - c.theta), Math.cos(lon - c.theta)));
        if (dAng < c.rad) {
          const cf = dAng / c.rad;
          if (cf > 0.78) {
            elev += 6.5;
            isRim = true;
          } else {
            elev -= (1 - cf * cf) * 7.5;
          }
        }
      }
      const pr = r + elev * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * pr,
        y: Math.cos(phi) * pr,
        z: Math.sin(phi) * Math.sin(theta) * pr,
        t: isRim ? 0.14 : Math.min(1, Math.max(0.2, 0.45 + elev * 0.032)),
        size: isRim ? 1.55 : 0.8 + rand() * 0.65,
        alpha: isRim ? 0.95 : 0.52 + rand() * 0.4,
      });
    }
    // Sparse rocky debris / moonlet orbit
    for (let i = 0; i < 1800; i++) {
      const rad = (196 + rand() * 58) * spread;
      const a = rand() * Math.PI * 2;
      const inc = Math.sin(a) * rad * 0.14;
      particles.push({
        x: Math.cos(a) * rad,
        y: inc + (rand() - 0.5) * 14 * spread,
        z: Math.sin(a) * rad,
        t: 0.35 + rand() * 0.45,
        size: i % 22 === 0 ? 1.75 : 0.72 + rand() * 0.6,
        alpha: i % 22 === 0 ? 0.92 : 0.34 + rand() * 0.32,
      });
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.22, defaultDistance: 650 };
  }

  if (normStyle === 'ice') {
    // Frozen Europa-style world with crystalline glacier crust, glowing cyan cryovolcanic rift fractures & frost halo
    const sphereCount = 6400;
    const r = 148 * spread;
    for (let i = 0; i < sphereCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / sphereCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const lat = Math.cos(phi);
      const lon = theta % (Math.PI * 2);
      const line1 = Math.abs(Math.sin(phi * 5.2 + lon * 3.1));
      const line2 = Math.abs(Math.cos(phi * 7.8 - lon * 4.4));
      const isRift = line1 < 0.08 || line2 < 0.07;
      const pr = r + (isRift ? -2.2 : 1.5 + Math.sin(phi * 14) * 1.4) * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * pr,
        y: lat * pr,
        z: Math.sin(phi) * Math.sin(theta) * pr,
        t: isRift ? 0.04 : 0.32 + Math.abs(lat) * 0.35,
        size: isRift ? 1.65 : 0.8 + rand() * 0.6,
        alpha: isRift ? 0.98 : 0.5 + rand() * 0.38,
      });
    }
    // Glistening diamond ice-crystal ring & cryovolcanic plumes
    for (let i = 0; i < 2000; i++) {
      const isPlume = i < 400;
      if (isPlume) {
        const ang = (i % 3) * 2.1 + 0.4;
        const pFrac = rand();
        const pr = (150 + pFrac * 56) * spread;
        const j = (rand() - 0.5) * 0.16 * (0.4 + pFrac);
        particles.push({
          x: Math.cos(ang + j) * pr,
          y: (rand() - 0.5) * 26 * pFrac * spread,
          z: Math.sin(ang + j) * pr,
          t: 0.08,
          size: 1.2 + rand() * 0.6,
          alpha: (1 - pFrac * 0.5) * 0.88,
        });
      } else {
        const rad = (182 + rand() * 64) * spread;
        const a = rand() * Math.PI * 2;
        particles.push({
          x: Math.cos(a) * rad,
          y: (rand() - 0.5) * 12 * spread + Math.cos(a) * rad * 0.18,
          z: Math.sin(a) * rad,
          t: 0.2 + rand() * 0.3,
          size: rand() < 0.15 ? 1.55 : 0.72 + rand() * 0.55,
          alpha: 0.38 + rand() * 0.42,
        });
      }
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.24, defaultDistance: 650 };
  }

  if (normStyle === 'volcanic') {
    // Io-inspired volcanic crust sliced by incandescent molten lava fissures & eruptive ember halo
    const sphereCount = 6200;
    const r = 148 * spread;
    for (let i = 0; i < sphereCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / sphereCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const lon = theta % (Math.PI * 2);
      const crackA = Math.abs(Math.sin(phi * 4.5 + Math.sin(lon * 3.0) * 1.4));
      const crackB = Math.abs(Math.cos(lon * 5.2 - Math.cos(phi * 6.0) * 1.2));
      const isLava = crackA < 0.14 || crackB < 0.11;
      const pr = r + (isLava ? 2.5 : -1.2 + (rand() - 0.5) * 2.4) * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * pr,
        y: Math.cos(phi) * pr,
        z: Math.sin(phi) * Math.sin(theta) * pr,
        t: isLava ? 0.94 - rand() * 0.14 : 0.55 + rand() * 0.25,
        size: isLava ? 1.72 : 0.75 + rand() * 0.55,
        alpha: isLava ? 0.98 : 0.38 + rand() * 0.28,
      });
    }
    // Erupting magma plumes & glowing ember aura
    for (let i = 0; i < 2200; i++) {
      const phi = Math.acos(2 * rand() - 1);
      const theta = rand() * Math.PI * 2;
      const dist = (154 + Math.pow(rand(), 1.6) * 86) * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * dist,
        y: Math.cos(phi) * dist,
        z: Math.sin(phi) * Math.sin(theta) * dist,
        t: 0.78 + rand() * 0.22,
        size: 0.9 + rand() * 0.85,
        alpha: 0.45 + rand() * 0.45,
      });
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.2, defaultDistance: 650 };
  }

  if (normStyle === 'ocean') {
    // Deep oceanic exoplanet with archipelagos, polar ice caps & swirling atmospheric cyclone cloud bands
    const sphereCount = 5600;
    const r = 148 * spread;
    for (let i = 0; i < sphereCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / sphereCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const lat = Math.cos(phi);
      const lon = theta % (Math.PI * 2);
      const islandNoise = Math.sin(phi * 5 + lon * 4) * Math.cos(phi * 7 - lon * 3);
      const isIceCap = Math.abs(lat) > 0.84;
      const isIsland = !isIceCap && islandNoise > 0.48;
      const pr = r + (isIsland ? 3.2 : 0) * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * pr,
        y: lat * pr,
        z: Math.sin(phi) * Math.sin(theta) * pr,
        t: isIceCap ? 0.04 : isIsland ? 0.18 : 0.36 + (lat + 1) * 0.14,
        size: isIceCap || isIsland ? 1.4 : 0.82 + rand() * 0.55,
        alpha: isIceCap ? 0.94 : 0.56 + rand() * 0.36,
      });
    }
    // Outer translucent swirling cloud shell + ocean moon
    for (let i = 0; i < 2400; i++) {
      const phi = Math.acos(2 * rand() - 1);
      const lon = rand() * Math.PI * 2;
      const swirl = Math.sin(phi * 6 + lon * 2.5);
      if (swirl < -0.15) continue;
      const cr = 158 * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(lon) * cr,
        y: Math.cos(phi) * cr,
        z: Math.sin(phi) * Math.sin(lon) * cr,
        t: 0.08 + swirl * 0.12,
        size: 0.88 + rand() * 0.5,
        alpha: 0.44 + swirl * 0.35,
      });
    }
    for (let i = 0; i < 260; i++) {
      const phi = Math.acos(2 * rand() - 1);
      const th = rand() * Math.PI * 2;
      const mr = Math.cbrt(rand()) * 16 * spread;
      particles.push({
        x: 226 * spread + Math.sin(phi) * Math.cos(th) * mr,
        y: 26 * spread + Math.cos(phi) * mr,
        z: 42 * spread + Math.sin(phi) * Math.sin(th) * mr,
        t: 0.14,
        size: 1.05,
        alpha: 0.86,
      });
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.22, defaultDistance: 650 };
  }

  if (normStyle === 'gas') {
    // Massive turbulent Jovian giant with dramatic swirling Great Red Spot, glowing polar auroras & faint gossamer ring
    const sphereCount = 6400;
    const r = 152 * spread;
    for (let i = 0; i < sphereCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / sphereCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const lat = Math.cos(phi);
      const lon = theta % (Math.PI * 2);
      const dLat = lat + 0.28;
      const dLon = lon - 1.4;
      const spotDist = Math.sqrt((dLat * dLat) / (0.14 * 0.14) + (dLon * dLon) / (0.42 * 0.42));
      const inSpot = spotDist < 1;
      const swirl = inSpot ? Math.sin(spotDist * 11) * 4.5 : Math.sin(lat * 22 + Math.sin(lon * 3) * 0.45) * 2.8;
      const isAurora = Math.abs(lat) > 0.87 && Math.abs(Math.sin(lon * 4)) > 0.22;
      const pr = r + swirl * spread + (rand() - 0.5) * 1.8 * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * pr,
        y: lat * pr * 0.93, // Authentic oblate gas giant flattening
        z: Math.sin(phi) * Math.sin(theta) * pr,
        t: isAurora ? 0.06 : inSpot ? 0.84 + spotDist * 0.12 : Math.min(1, Math.max(0.12, (lat + 1) * 0.42 + (swirl > 0 ? 0.1 : -0.06))),
        size: isAurora ? 1.55 : inSpot ? 1.42 : 0.82 + rand() * 0.68,
        alpha: isAurora ? 0.96 : inSpot ? 0.94 : 0.52 + rand() * 0.42,
      });
    }
    // Ultra-delicate gossamer ring
    for (let s = 0; s < 1400; s++) {
      const rad = (192 + rand() * 52) * spread;
      const a = rand() * Math.PI * 2;
      particles.push({
        x: Math.cos(a) * rad,
        y: (rand() - 0.5) * 2 * spread + Math.sin(a) * rad * 0.08,
        z: Math.sin(a) * rad,
        t: 0.4 + rand() * 0.2,
        size: 0.68,
        alpha: 0.22 + rand() * 0.2,
      });
    }
    // 4 Galilean moons on outer ring
    for (let m = 0; m < 4; m++) {
      const ang = m * 1.6 + 0.4;
      const mRad = (232 + m * 24) * spread;
      const mx = Math.cos(ang) * mRad;
      const mz = Math.sin(ang) * mRad;
      for (let i = 0; i < 180; i++) {
        const phi = Math.acos(2 * rand() - 1);
        const theta = rand() * Math.PI * 2;
        const rr = Math.cbrt(rand()) * 11 * spread;
        particles.push({
          x: mx + Math.sin(phi) * Math.cos(theta) * rr,
          y: Math.cos(phi) * rr,
          z: mz + Math.sin(phi) * Math.sin(theta) * rr,
          t: m % 2 === 0 ? 0.12 : 0.72,
          size: 1.05,
          alpha: 0.9,
        });
      }
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.18, defaultDistance: 650 };
  }

  if (normStyle === 'binary') {
    // Dramatic twin exoplanets orbiting a shared barycenter connected by a glowing tidal plasma stream
    const worlds = [
      { cx: -112 * spread, cy: 14 * spread, cz: -18 * spread, rad: 82 * spread, tBase: 0.14, count: 2900 },
      { cx: 118 * spread, cy: -16 * spread, cz: 18 * spread, rad: 64 * spread, tBase: 0.68, count: 2300 },
    ];
    for (const w of worlds) {
      for (let i = 0; i < w.count; i++) {
        const phi = Math.acos(1 - (2 * (i + 0.5)) / w.count);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const lat = Math.cos(phi);
        const band = Math.sin(phi * 14) * 1.8 * spread;
        const pr = w.rad + band + (rand() - 0.5) * 1.6 * spread;
        particles.push({
          x: w.cx + Math.sin(phi) * Math.cos(theta) * pr,
          y: w.cy + lat * pr,
          z: w.cz + Math.sin(phi) * Math.sin(theta) * pr,
          t: Math.min(1, Math.max(0.05, w.tBase + lat * 0.18)),
          size: 0.8 + rand() * 0.65,
          alpha: 0.58 + rand() * 0.36,
        });
      }
    }
    // Glowing tidal plasma arc bridging the twin worlds
    for (let i = 0; i < 1200; i++) {
      const f = rand();
      const arcY = Math.sin(f * Math.PI) * 32 * spread;
      const spreadR = (4 + Math.sin(f * Math.PI) * 18) * spread;
      const a = rand() * Math.PI * 2;
      particles.push({
        x: (-112 + f * 230) * spread,
        y: (14 - f * 30) * spread + arcY + Math.cos(a) * spreadR,
        z: (-18 + f * 36) * spread + Math.sin(a) * spreadR,
        t: 0.08 + f * 0.8,
        size: 0.95 + rand() * 0.6,
        alpha: 0.72,
      });
    }
    // Shared circumbinary dust ring framing both worlds
    for (let i = 0; i < 2000; i++) {
      const rad = (228 + rand() * 68) * spread;
      const a = rand() * Math.PI * 2;
      particles.push({
        x: Math.cos(a) * rad,
        y: (rand() - 0.5) * 6 * spread + Math.sin(a) * rad * 0.22,
        z: Math.sin(a) * rad,
        t: 0.32 + rand() * 0.45,
        size: 0.72 + rand() * 0.5,
        alpha: 0.38 + rand() * 0.35,
      });
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.26, defaultDistance: 680 };
  }

  if (normStyle === 'dyson') {
    // Sci-fi Dyson megastructure: glowing star/planet core encased by 3 angled interlocking metallic orbital arcs + energy grid
    const coreR = 96 * spread;
    for (let i = 0; i < 2600; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / 2600);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const pr = coreR + (rand() - 0.5) * 3 * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * pr,
        y: Math.cos(phi) * pr,
        z: Math.sin(phi) * Math.sin(theta) * pr,
        t: Math.min(0.28, (Math.cos(phi) + 1) * 0.14),
        size: 1.0 + rand() * 0.55,
        alpha: 0.72 + rand() * 0.24,
      });
    }
    // 3 huge angled Dyson orbital ring bands with structural rib filaments
    const ringTilts = [
      { rx: 0.28, rz: 0.0, r: 168 * spread, t: 0.36 },
      { rx: -0.68, rz: 0.85, r: 196 * spread, t: 0.62 },
      { rx: 0.92, rz: -0.55, r: 222 * spread, t: 0.86 },
    ];
    for (const ring of ringTilts) {
      const cx = Math.cos(ring.rx), sx = Math.sin(ring.rx);
      const cz = Math.cos(ring.rz), sz = Math.sin(ring.rz);
      const steps = 320;
      const bands = 5;
      for (let b = 0; b < bands; b++) {
        const yOff = ((b - 2) * 7) * spread;
        const ringStart = particles.length;
        for (let k = 0; k < steps; k++) {
          const a = (k / steps) * Math.PI * 2;
          // Crisp segmented panel gaps for authentic megastructure silhouette
          if (k % 40 > 33) continue;
          const lx = Math.cos(a) * ring.r;
          const lz = Math.sin(a) * ring.r;
          const y1 = yOff * cx - lz * sx;
          const z1 = yOff * sx + lz * cx;
          const x2 = lx * cz - y1 * sz;
          const y2 = lx * sz + y1 * cz;
          const idx = particles.length;
          particles.push({
            x: x2,
            y: y2,
            z: z1,
            t: ring.t,
            size: k % 8 === 0 ? 1.45 : 0.92,
            alpha: 0.88,
          });
          if (idx > ringStart && k % 4 === 0 && (k - 4) % 40 <= 33) {
            filaments.push({ from: idx - 1, to: idx, alpha: 0.28 });
          }
        }
      }
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.24, defaultDistance: 670 };
  }

  // 1. High-resolution banded sphere + Great Storm oval (~4,400)
  const sphereCount = 4400;
  const r = 134 * spread;
  for (let i = 0; i < sphereCount; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / sphereCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const latNorm = Math.cos(phi); // -1..1
    const band = Math.sin(phi * 18) * 2.4;
    const isAurora = Math.abs(latNorm) > 0.88;
    const isStorm = Math.abs(latNorm + 0.25) < 0.14 && Math.abs(((theta % (Math.PI * 2)) - 1.2)) < 0.38;
    const jitter = (rand() - 0.5) * 2.6 * spread;
    const pr = r + jitter + band;
    particles.push({
      x: Math.sin(phi) * Math.cos(theta) * pr,
      y: latNorm * pr,
      z: Math.sin(phi) * Math.sin(theta) * pr,
      t: isAurora ? 0.08 : isStorm ? 0.18 : Math.min(1, Math.max(0, (latNorm + 1) * 0.5 + band * 0.015)),
      size: isAurora || isStorm ? 1.45 : 0.78 + rand() * 0.75,
      alpha: isAurora ? 0.92 : isStorm ? 0.88 : 0.48 + rand() * 0.46,
    });
  }

  // 2. Crisp tilted planetary ring system with dark Cassini Division gap (~3,800)
  const tilt = 0.36;
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);
  // Inner C/B rings (168..210) and Outer A/F rings (224..266) leaving sharp dark Cassini gap (210..224)
  const ringZones = [
    { minR: 168, maxR: 209, count: 2200, tStart: 0.2, tSpan: 0.35 },
    { minR: 224, maxR: 266, count: 1600, tStart: 0.62, tSpan: 0.35 },
  ];
  for (const rz of ringZones) {
    for (let s = 0; s < rz.count; s++) {
      const f = rand();
      const rad = (rz.minR + f * (rz.maxR - rz.minR)) * spread;
      const a = rand() * Math.PI * 2;
      const lx = Math.cos(a) * rad;
      const lz = Math.sin(a) * rad;
      const ly = (rand() - 0.5) * 1.8 * spread;
      particles.push({
        x: lx,
        y: ly * cosT + lz * sinT,
        z: lz * cosT - ly * sinT,
        t: rz.tStart + f * rz.tSpan,
        size: 0.68 + rand() * 0.65,
        alpha: 0.45 + rand() * 0.45,
      });
    }
  }

  // 3. Two orbiting shepherd moons (~400)
  for (const moon of [
    { angle: 0.8, rad: 217 * spread, mR: 9 * spread, t: 0.1 },
    { angle: 3.9, rad: 284 * spread, mR: 12 * spread, t: 0.85 },
  ]) {
    const mx = Math.cos(moon.angle) * moon.rad;
    const mz0 = Math.sin(moon.angle) * moon.rad;
    const my = mz0 * sinT;
    const mz = mz0 * cosT;
    for (let i = 0; i < 200; i++) {
      const phi = Math.acos(2 * rand() - 1);
      const theta = rand() * Math.PI * 2;
      const rr = Math.cbrt(rand()) * moon.mR;
      particles.push({
        x: mx + Math.sin(phi) * Math.cos(theta) * rr,
        y: my + Math.cos(phi) * rr,
        z: mz + Math.sin(phi) * Math.sin(theta) * rr,
        t: moon.t,
        size: 1.05,
        alpha: 0.88,
      });
    }
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.22,
    defaultDistance: 660,
  };
}

/**
 * Generates ultra-dense orbital & timeline structures (~7,600 pixels).
 */
function generateAmbientGeometry(mode: 'clusters' | 'timeline', spread: number): ShapeGeometry {
  const rand = seededRand(mode === 'clusters' ? 30011 : 70041);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  if (mode === 'timeline') {
    const spineLen = 500 * spread;
    // Dual braided temporal ribbons + milestone ring bursts
    for (let i = 0; i < 5200; i++) {
      const frac = i / 5200;
      const x = (frac - 0.5) * spineLen;
      const strand = i % 2 === 0 ? 0 : Math.PI;
      const angle = frac * Math.PI * 8 + strand + (rand() - 0.5) * 0.45;
      const r = (20 + Math.sin(frac * Math.PI) * 82) * spread * (0.72 + rand() * 0.35);
      particles.push({
        x,
        y: Math.sin(angle) * r,
        z: Math.cos(angle) * r,
        t: frac,
        size: i % 10 === 0 ? 1.45 : 0.7 + rand() * 0.5,
        alpha: 0.4 + rand() * 0.46,
      });
      if (i > 0 && i % 12 === 0) {
        filaments.push({ from: i - 2, to: i, alpha: 0.16 });
      }
    }
    for (let m = 0; m < 7; m++) {
      const mf = m / 6;
      const mx = (mf - 0.5) * spineLen * 0.88;
      const mr = (34 + Math.sin(mf * Math.PI) * 58) * spread;
      for (let s = 0; s < 320; s++) {
        const a = (s / 320) * Math.PI * 2;
        particles.push({
          x: mx + (rand() - 0.5) * 4 * spread,
          y: Math.sin(a) * mr,
          z: Math.cos(a) * mr,
          t: mf,
          size: 0.9,
          alpha: 0.65,
        });
      }
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.2, defaultDistance: 680 };
  }

  // Dense multi-ring clusters constellation cosmos (~7,600)
  for (let i = 0; i < 7600; i++) {
    const a = rand() * Math.PI * 2;
    const rad = (85 + rand() * 245) * spread;
    const band = i % 3 === 0 ? (rand() - 0.5) * 28 : (rand() - 0.5) * 220;
    particles.push({
      x: Math.cos(a) * rad,
      y: band * spread,
      z: Math.sin(a) * rad,
      t: rand(),
      size: 0.68 + rand() * 0.78,
      alpha: 0.32 + rand() * 0.42,
    });
  }
  return { particles, filaments, centerY: 0, defaultPitch: 0.26, defaultDistance: 680 };
}

/**
 * Generates an ultra-crisp 3D celestial Armillary Sphere with tilted ecliptic zodiac band,
 * dense latitude/meridian wireframe arcs, and luminous astronomical core (~8,400 pixels).
 */
function generateSphereGeometry(spread: number): ShapeGeometry {
  const rand = seededRand(88211);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];
  const R = 218 * spread;

  // 1. Latitude parallels
  const latitudes = [-75, -60, -45, -30, -15, 0, 15, 30, 45, 60, 75];
  const latSegs = 128;
  for (let l = 0; l < latitudes.length; l++) {
    const phi = (latitudes[l] * Math.PI) / 180;
    const y = Math.sin(phi) * R;
    const rr = Math.cos(phi) * R;
    const baseIdx = particles.length;
    const isEq = latitudes[l] === 0;
    for (let s = 0; s < latSegs; s++) {
      const a = (s / latSegs) * Math.PI * 2;
      particles.push({
        x: Math.cos(a) * rr,
        y,
        z: Math.sin(a) * rr,
        t: isEq ? 0.1 : 0.42 + Math.abs(latitudes[l]) / 180,
        size: isEq ? 1.5 : 0.85,
        alpha: isEq ? 0.9 : 0.52,
      });
      if (s > 0 && s % 2 === 0) {
        filaments.push({ from: baseIdx + s - 2, to: baseIdx + s, alpha: isEq ? 0.36 : 0.16 });
      }
    }
    filaments.push({ from: baseIdx + latSegs - 2, to: baseIdx, alpha: isEq ? 0.36 : 0.16 });
  }

  // 2. Longitude meridians
  const meridians = 18;
  const merSegs = 96;
  for (let m = 0; m < meridians; m++) {
    const theta = (m / meridians) * Math.PI;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const baseIdx = particles.length;
    for (let s = 0; s < merSegs; s++) {
      const a = (s / merSegs) * Math.PI * 2;
      const rr = Math.cos(a) * R;
      particles.push({
        x: rr * cosT,
        y: Math.sin(a) * R,
        z: rr * sinT,
        t: 0.25 + (m / meridians) * 0.55,
        size: 0.8,
        alpha: 0.42,
      });
      if (s > 0 && s % 2 === 0) {
        filaments.push({ from: baseIdx + s - 2, to: baseIdx + s, alpha: 0.13 });
      }
    }
    filaments.push({ from: baseIdx + merSegs - 2, to: baseIdx, alpha: 0.13 });
  }

  // 3. Tilted Ecliptic Zodiac Band (23.4° obliquity)
  const eclObl = 0.41;
  const cosE = Math.cos(eclObl);
  const sinE = Math.sin(eclObl);
  for (let i = 0; i < 1400; i++) {
    const a = (i / 1400) * Math.PI * 2;
    const bandW = (rand() - 0.5) * 20 * spread;
    const er = R * 1.04;
    const lx = Math.cos(a) * er;
    const lz = Math.sin(a) * er;
    const ly = bandW;
    particles.push({
      x: lx,
      y: ly * cosE - lz * sinE,
      z: ly * sinE + lz * cosE,
      t: 0.08 + (i % 12) * 0.07,
      size: i % 15 === 0 ? 1.55 : 0.78,
      alpha: 0.68,
    });
  }

  // 4. Inner celestial constellation stardust
  for (let i = 0; i < 3600; i++) {
    const u = rand();
    const v = rand();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const rad = (42 + Math.cbrt(rand()) * 168) * spread;
    particles.push({
      x: Math.sin(phi) * Math.cos(theta) * rad,
      y: Math.cos(phi) * rad,
      z: Math.sin(phi) * Math.sin(theta) * rad,
      t: rand(),
      size: 0.72 + rand() * 0.85,
      alpha: 0.36 + rand() * 0.44,
    });
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.22,
    defaultDistance: 660,
  };
}

/**
 * Generates an ultra-crisp 3D stacked architectural hologram with multi-tier circuit matrices (~8,400 pixels).
 */
function generateLayersGeometry(spread: number): ShapeGeometry {
  const rand = seededRand(44329);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];
  const half = 180 * spread;
  const layerCount = 4;
  const heightSpan = 240 * spread;
  const gridSteps = 10;

  const cornerIdxs: number[][] = [];
  for (let l = 0; l < layerCount; l++) {
    const frac = l / (layerCount - 1);
    const y = (frac - 0.5) * heightSpan;
    const rowCorners: number[] = [];
    const corners: Array<[number, number]> = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ];
    for (const [cx, cz] of corners) {
      rowCorners.push(particles.length);
      particles.push({ x: cx, y, z: cz, t: frac, size: 1.75, alpha: 0.9 });
    }
    for (let c = 0; c < 4; c++) {
      filaments.push({ from: rowCorners[c], to: rowCorners[(c + 1) % 4], alpha: 0.36 });
    }
    cornerIdxs.push(rowCorners);

    // Dense holographic grid lines & glowing perimeter pixels
    for (let g = 0; g <= gridSteps; g++) {
      const gf = -1 + (g / gridSteps) * 2;
      const offset = gf * half;
      if (g > 0 && g < gridSteps) {
        const a1 = particles.length;
        particles.push({ x: offset, y, z: -half, t: frac, size: 0.85, alpha: 0.45 });
        const b1 = particles.length;
        particles.push({ x: offset, y, z: half, t: frac, size: 0.85, alpha: 0.45 });
        filaments.push({ from: a1, to: b1, alpha: 0.16 });

        const a2 = particles.length;
        particles.push({ x: -half, y, z: offset, t: frac, size: 0.85, alpha: 0.45 });
        const b2 = particles.length;
        particles.push({ x: half, y, z: offset, t: frac, size: 0.85, alpha: 0.45 });
        filaments.push({ from: a2, to: b2, alpha: 0.16 });
      }

      for (let sub = 0; sub <= 20; sub++) {
        const sf = (-1 + (sub / 20) * 2) * half;
        particles.push({ x: offset, y, z: sf, t: frac, size: 0.78 + rand() * 0.4, alpha: 0.48 + rand() * 0.35 });
        particles.push({ x: sf, y, z: offset, t: frac, size: 0.78 + rand() * 0.4, alpha: 0.48 + rand() * 0.35 });
      }
    }

    // Concentric radial target hub ring on each plane
    for (let r = 0; r < 140; r++) {
      const a = (r / 140) * Math.PI * 2;
      const rad = half * 0.42;
      particles.push({ x: Math.cos(a) * rad, y, z: Math.sin(a) * rad, t: frac, size: 1.0, alpha: 0.75 });
    }

    for (let d = 0; d < 950; d++) {
      particles.push({
        x: (rand() - 0.5) * 2 * half,
        y: y + (rand() - 0.5) * 7 * spread,
        z: (rand() - 0.5) * 2 * half,
        t: Math.min(1, Math.max(0, frac + (rand() - 0.5) * 0.15)),
        size: 0.7 + rand() * 0.65,
        alpha: 0.36 + rand() * 0.4,
      });
    }
  }

  for (let l = 0; l < layerCount - 1; l++) {
    for (let c = 0; c < 4; c++) {
      const pA = particles[cornerIdxs[l][c]];
      const pB = particles[cornerIdxs[l + 1][c]];
      filaments.push({ from: cornerIdxs[l][c], to: cornerIdxs[l + 1][c], alpha: 0.28 });
      for (let k = 1; k < 24; k++) {
        const kf = k / 24;
        particles.push({
          x: pA.x + (pB.x - pA.x) * kf,
          y: pA.y + (pB.y - pA.y) * kf,
          z: pA.z + (pB.z - pA.z) * kf,
          t: l / (layerCount - 1),
          size: 0.9,
          alpha: 0.6,
        });
      }
    }
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.38,
    defaultDistance: 680,
  };
}

/**
 * Generates an Atom with 4 high-density physics & quantum models (~8,200-8,600 pixels each).
 */
function generateAtomGeometry(style: AtomStyle, spread: number): ShapeGeometry {
  const rand = seededRand(style === 'bohr' ? 10427 : style === 'quantum' ? 20431 : style === 'rutherford' ? 30449 : 40471);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  if (style === 'quantum') {
    // 1. 1s core probability cloud (~1,300)
    for (let i = 0; i < 1300; i++) {
      const u = rand();
      const v = rand();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = Math.pow(rand(), 1.35) * 58 * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * r,
        y: Math.cos(phi) * r,
        z: Math.sin(phi) * Math.sin(theta) * r,
        t: 0.08 + (r / (58 * spread)) * 0.25,
        size: 0.78 + rand() * 0.85,
        alpha: (1 - r / (60 * spread)) * (0.58 + rand() * 0.4),
      });
    }

    // 2. 2px, 2py, 2pz sculpted dumbbell lobes (~5,400)
    const lobeCount = 1800;
    const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];
    for (const axis of axes) {
      const tBase = axis === 'x' ? 0.35 : axis === 'y' ? 0.65 : 0.9;
      for (let i = 0; i < lobeCount; i++) {
        const sign = i % 2 === 0 ? 1 : -1;
        const frac = Math.pow(rand(), 0.75);
        const dist = (22 + frac * 155) * spread;
        const envelope = Math.sin(frac * Math.PI) * 50 * spread;
        const radialAngle = rand() * Math.PI * 2;
        const radR = Math.sqrt(rand()) * envelope;
        const off1 = Math.cos(radialAngle) * radR;
        const off2 = Math.sin(radialAngle) * radR;

        let px = 0;
        let py = 0;
        let pz = 0;
        if (axis === 'x') {
          px = sign * dist;
          py = off1;
          pz = off2;
        } else if (axis === 'y') {
          py = sign * dist;
          px = off1;
          pz = off2;
        } else {
          pz = sign * dist;
          px = off1;
          py = off2;
        }

        particles.push({
          x: px,
          y: py,
          z: pz,
          t: tBase + (rand() - 0.5) * 0.14,
          size: 0.7 + rand() * 0.9,
          alpha: (1 - frac * 0.4) * (0.48 + rand() * 0.44),
        });
      }
    }

    // 3. Nodal 3dz² equatorial orbital torus + boundary reference rings (~1,600)
    for (let i = 0; i < 1200; i++) {
      const a = rand() * Math.PI * 2;
      const rad = (115 + (rand() - 0.5) * 28) * spread;
      particles.push({
        x: Math.cos(a) * rad,
        y: (rand() - 0.5) * 14 * spread,
        z: Math.sin(a) * rad,
        t: 0.5 + (rand() - 0.5) * 0.15,
        size: 0.72 + rand() * 0.65,
        alpha: 0.45 + rand() * 0.35,
      });
    }
    for (const axis of axes) {
      const ringIdx = particles.length;
      const segs = 96;
      const r = 175 * spread;
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const c = Math.cos(a) * r;
        const sn = Math.sin(a) * r;
        particles.push({
          x: axis === 'x' ? 0 : c,
          y: axis === 'y' ? 0 : axis === 'x' ? c : sn,
          z: axis === 'z' ? 0 : sn,
          t: axis === 'x' ? 0.35 : axis === 'y' ? 0.65 : 0.9,
          size: 0.75,
          alpha: 0.35,
        });
        if (s > 0 && s % 2 === 0) {
          filaments.push({ from: ringIdx + s - 2, to: ringIdx + s, alpha: 0.14 });
        }
      }
      filaments.push({ from: ringIdx + segs - 2, to: ringIdx, alpha: 0.14 });
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.24, defaultDistance: 660 };
  }

  if (style === 'rutherford') {
    // Dense atomic nucleus (~1,100)
    for (let i = 0; i < 1100; i++) {
      const u = rand();
      const v = rand();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = Math.pow(rand(), 0.6) * 28 * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * r,
        y: Math.cos(phi) * r,
        z: Math.sin(phi) * Math.sin(theta) * r,
        t: i % 2 === 0 ? 0.08 : 0.92,
        size: 1.25 + rand() * 0.75,
        alpha: 0.75 + rand() * 0.25,
      });
    }

    // 4 gyroscopic elliptical orbits (~7,200)
    const orbits = [
      { rx: 0.58, ry: 0, rz: 0.22, t: 0.2 },
      { rx: -0.58, ry: 0, rz: -0.22, t: 0.45 },
      { rx: 0, ry: 0.58, rz: -0.58, t: 0.7 },
      { rx: 0, ry: -0.58, rz: 0.58, t: 0.95 },
    ];
    const majorR = 218 * spread;
    const minorR = 98 * spread;
    const segs = 900;

    for (const orb of orbits) {
      const cosX = Math.cos(orb.rx);
      const sinX = Math.sin(orb.rx);
      const cosY = Math.cos(orb.ry);
      const sinY = Math.sin(orb.ry);
      const cosZ = Math.cos(orb.rz);
      const sinZ = Math.sin(orb.rz);
      const baseIdx = particles.length;
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        for (let band = 0; band < 2; band++) {
          const jitterR = (rand() - 0.5) * 7 * spread;
          const lx = Math.cos(a) * (majorR + jitterR);
          const lz = Math.sin(a) * (minorR + jitterR);
          const ly = (Math.sin(a) * 0.3) * minorR + (rand() - 0.5) * 5 * spread;

          const x1 = lx * cosY - lz * sinY;
          const z1 = lx * sinY + lz * cosY;
          const y2 = ly * cosX - z1 * sinX;
          const z2 = ly * sinX + z1 * cosX;
          const x3 = x1 * cosZ - y2 * sinZ;
          const y3 = x1 * sinZ + y2 * cosZ;

          particles.push({
            x: x3,
            y: y3,
            z: z2,
            t: orb.t,
            size: band === 0 && s % 225 === 0 ? 1.85 : 0.72 + rand() * 0.45,
            alpha: band === 0 && s % 225 === 0 ? 0.96 : 0.48 + rand() * 0.38,
          });
        }
        if (s > 0 && s % 10 === 0) {
          filaments.push({ from: baseIdx + (s - 10) * 2, to: baseIdx + s * 2, alpha: 0.2 });
        }
      }
      filaments.push({ from: baseIdx + (segs - 10) * 2, to: baseIdx, alpha: 0.2 });
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.3, defaultDistance: 670 };
  }

  if (style === 'fusion') {
    // Tokamak magnetic confinement torus (24 helical plasma strands × 270 pts = 6,480 + coils + pinch)
    const R = 182 * spread;
    const r = 65 * spread;
    const strands = 24;
    const ptsPerStrand = 270;

    for (let st = 0; st < strands; st++) {
      const strandOffset = (st / strands) * Math.PI * 2;
      const baseIdx = particles.length;
      for (let s = 0; s < ptsPerStrand; s++) {
        const theta = (s / ptsPerStrand) * Math.PI * 2;
        const phi = theta * 3.0 + strandOffset;
        const rad = R + r * Math.cos(phi);
        const px = Math.cos(theta) * rad + (rand() - 0.5) * 3.5 * spread;
        const pz = Math.sin(theta) * rad + (rand() - 0.5) * 3.5 * spread;
        const py = r * Math.sin(phi) + (rand() - 0.5) * 3.5 * spread;

        particles.push({
          x: px,
          y: py,
          z: pz,
          t: (st / strands + s / (ptsPerStrand * 2)) % 1,
          size: s % 30 === 0 ? 1.5 : 0.76 + rand() * 0.44,
          alpha: 0.52 + (Math.sin(phi) > 0 ? 0.34 : 0.1),
        });

        if (s > 0 && s % 6 === 0) {
          filaments.push({ from: baseIdx + s - 6, to: baseIdx + s, alpha: 0.2 });
        }
      }
      filaments.push({ from: baseIdx + ptsPerStrand - 6, to: baseIdx, alpha: 0.2 });
    }

    // D-shaped toroidal magnet confinement coil rings (~960)
    const coils = 12;
    const coilSegs = 80;
    for (let c = 0; c < coils; c++) {
      const theta = (c / coils) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      for (let s = 0; s < coilSegs; s++) {
        const phi = (s / coilSegs) * Math.PI * 2;
        const rad = R + (r + 12 * spread) * Math.cos(phi);
        particles.push({
          x: cosT * rad,
          y: (r + 12 * spread) * Math.sin(phi),
          z: sinT * rad,
          t: 0.1,
          size: 0.85,
          alpha: 0.48,
        });
      }
    }

    // Super-hot central magnetic plasma pinch column (~900)
    const pinchCount = 900;
    for (let i = 0; i < pinchCount; i++) {
      const frac = i / (pinchCount - 1);
      const py = (frac - 0.5) * 195 * spread;
      const pr = (1 - Math.pow(Math.abs(frac - 0.5) * 2, 2)) * 24 * spread * rand();
      const a = rand() * Math.PI * 2;
      particles.push({
        x: Math.cos(a) * pr,
        y: py,
        z: Math.sin(a) * pr,
        t: 0.04 + rand() * 0.16,
        size: 1.25 + rand() * 0.8,
        alpha: 0.86,
      });
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.38, defaultDistance: 680 };
  }

  // Default: 'bohr' (~8,200 crisp pixels)
  const nucCount = 1100;
  for (let i = 0; i < nucCount; i++) {
    const u = rand();
    const v = rand();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const r = Math.pow(rand(), 0.65) * 27 * spread;
    particles.push({
      x: Math.sin(phi) * Math.cos(theta) * r,
      y: Math.cos(phi) * r,
      z: Math.sin(phi) * Math.sin(theta) * r,
      t: i % 2 === 0 ? 0.1 : 0.88,
      size: 1.35 + rand() * 0.75,
      alpha: 0.8 + rand() * 0.2,
    });
  }

  const shells = [
    { r: 72 * spread, count: 960, electrons: 2, t: 0.24 },
    { r: 136 * spread, count: 1600, electrons: 8, t: 0.48 },
    { r: 202 * spread, count: 2160, electrons: 18, t: 0.72 },
    { r: 268 * spread, count: 2400, electrons: 8, t: 0.94 },
  ];

  for (const shell of shells) {
    const baseIdx = particles.length;
    const step = Math.max(1, Math.floor(shell.count / shell.electrons));
    for (let s = 0; s < shell.count; s++) {
      const a = (s / shell.count) * Math.PI * 2;
      const isElectron = s % step === 0;
      const radJ = shell.r + (rand() - 0.5) * 4.5 * spread;
      particles.push({
        x: Math.cos(a) * radJ,
        y: (rand() - 0.5) * 4.5 * spread,
        z: Math.sin(a) * radJ,
        t: shell.t,
        size: isElectron ? 1.9 : 0.72 + rand() * 0.42,
        alpha: isElectron ? 0.96 : 0.44 + rand() * 0.34,
      });
      if (s > 0 && s % 16 === 0) {
        filaments.push({ from: baseIdx + s - 16, to: baseIdx + s, alpha: 0.2 });
      }
    }
    filaments.push({ from: baseIdx + shell.count - 16, to: baseIdx, alpha: 0.2 });
  }

  return { particles, filaments, centerY: 0, defaultPitch: 0.25, defaultDistance: 680 };
}

/**
 * Generates DNA molecular structures (~8,200-8,600 crisp structural pixels per variant).
 */
function generateHelixGeometry(style: DnaStyle, spread: number): ShapeGeometry {
  const rand = seededRand(style === 'double' ? 90123 : style === 'chromatin' ? 80145 : style === 'quadruplex' ? 70167 : 60189);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  if (style === 'chromatin') {
    const spools = 9;
    const heightSpan = 370 * spread;
    let prevDnaEnd = -1;

    for (let sp = 0; sp < spools; sp++) {
      const spFrac = sp / (spools - 1);
      const cy = (spFrac - 0.5) * heightSpan;
      const cx = Math.sin(spFrac * Math.PI * 2.5) * 70 * spread;
      const cz = Math.cos(spFrac * Math.PI * 2.5) * 50 * spread;

      const coreCount = 380;
      for (let c = 0; c < coreCount; c++) {
        const u = rand();
        const v = rand();
        const th = u * Math.PI * 2;
        const ph = Math.acos(2 * v - 1);
        const cr = Math.pow(rand(), 0.6) * 26 * spread;
        particles.push({
          x: cx + Math.sin(ph) * Math.cos(th) * cr,
          y: cy + Math.cos(ph) * cr,
          z: cz + Math.sin(ph) * Math.sin(th) * cr,
          t: 0.8 + rand() * 0.18,
          size: 1.0 + rand() * 0.5,
          alpha: 0.62 + rand() * 0.34,
        });
      }

      const loopPts = 460;
      const loopR = 37 * spread;
      const spoolStartIdx = particles.length;
      for (let p = 0; p < loopPts; p++) {
        const pf = p / (loopPts - 1);
        const ang = pf * Math.PI * 2 * 1.85;
        const px = cx + Math.cos(ang) * loopR;
        const pz = cz + Math.sin(ang) * loopR;
        const py = cy + (pf - 0.5) * 24 * spread;

        const idx = particles.length;
        particles.push({
          x: px,
          y: py,
          z: pz,
          t: spFrac * 0.8,
          size: 1.05,
          alpha: 0.86,
        });

        if (p > 0 && p % 12 === 0) {
          filaments.push({ from: idx - 12, to: idx, alpha: 0.3 });
        }
      }

      if (prevDnaEnd >= 0) {
        const pA = particles[prevDnaEnd];
        const pB = particles[spoolStartIdx];
        filaments.push({ from: prevDnaEnd, to: spoolStartIdx, alpha: 0.3 });
        for (let k = 1; k < 80; k++) {
          const kf = k / 80;
          particles.push({
            x: pA.x + (pB.x - pA.x) * kf + (rand() - 0.5) * 4 * spread,
            y: pA.y + (pB.y - pA.y) * kf,
            z: pA.z + (pB.z - pA.z) * kf + (rand() - 0.5) * 4 * spread,
            t: spFrac * 0.75,
            size: 0.88,
            alpha: 0.68,
          });
        }
      }
      prevDnaEnd = spoolStartIdx + loopPts - 1;
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.16, defaultDistance: 660 };
  }

  if (style === 'quadruplex') {
    const plates = 36;
    const heightSpan = 360 * spread;
    const w = 52 * spread;
    const strandIdxs: number[][] = [[], [], [], []];
    const corners = [
      [-w, -w],
      [w, -w],
      [w, w],
      [-w, w],
    ];

    for (let pl = 0; pl < plates; pl++) {
      const frac = pl / (plates - 1);
      const y = (frac - 0.5) * heightSpan;
      const twist = frac * Math.PI * 1.5;
      const plateCorners: number[] = [];
      const cornerCoords: Array<[number, number]> = [];

      for (let c = 0; c < 4; c++) {
        const [bx, bz] = corners[c];
        const rx = bx * Math.cos(twist) - bz * Math.sin(twist);
        const rz = bx * Math.sin(twist) + bz * Math.cos(twist);
        const idx = particles.length;
        plateCorners.push(idx);
        cornerCoords.push([rx, rz]);
        strandIdxs[c].push(idx);
        particles.push({
          x: rx,
          y,
          z: rz,
          t: frac * 0.6 + (c / 4) * 0.35,
          size: 1.5,
          alpha: 0.92,
        });
      }

      for (let c = 0; c < 4; c++) {
        const nextC = (c + 1) % 4;
        filaments.push({ from: plateCorners[c], to: plateCorners[nextC], alpha: 0.3 });
        const [x1, z1] = cornerCoords[c];
        const [x2, z2] = cornerCoords[nextC];
        for (let k = 1; k < 20; k++) {
          const kf = k / 20;
          particles.push({
            x: x1 + (x2 - x1) * kf,
            y,
            z: z1 + (z2 - z1) * kf,
            t: frac * 0.6 + (c / 4) * 0.3,
            size: 0.85,
            alpha: 0.68,
          });
        }
      }

      // Coordinated central potassium ion axis
      for (let k = 0; k < 6; k++) {
        particles.push({
          x: (rand() - 0.5) * 4 * spread,
          y: y + (rand() - 0.5) * 4 * spread,
          z: (rand() - 0.5) * 4 * spread,
          t: 0.08,
          size: 1.4,
          alpha: 0.88,
        });
      }
    }

    for (let c = 0; c < 4; c++) {
      const list = strandIdxs[c];
      for (let i = 0; i < list.length - 1; i++) {
        const pA = particles[list[i]];
        const pB = particles[list[i + 1]];
        filaments.push({ from: list[i], to: list[i + 1], alpha: 0.35 });
        for (let k = 1; k < 36; k++) {
          const kf = k / 36;
          particles.push({
            x: pA.x + (pB.x - pA.x) * kf,
            y: pA.y + (pB.y - pA.y) * kf,
            z: pA.z + (pB.z - pA.z) * kf,
            t: (i / list.length) * 0.6 + (c / 4) * 0.35,
            size: 0.92,
            alpha: 0.74,
          });
        }
      }
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.22, defaultDistance: 660 };
  }

  if (style === 'origami') {
    const helices = 6;
    const ptsPerHelix = 1100;
    const bundleR = 82 * spread;
    const heightSpan = 365 * spread;
    const allHelixPts: number[][] = [];

    for (let h = 0; h < helices; h++) {
      const hAngle = (h / helices) * Math.PI * 2;
      const hx = Math.cos(hAngle) * bundleR;
      const hz = Math.sin(hAngle) * bundleR;
      const hList: number[] = [];

      for (let p = 0; p < ptsPerHelix; p++) {
        const frac = p / (ptsPerHelix - 1);
        const y = (frac - 0.5) * heightSpan;
        const localSpin = frac * Math.PI * 2 * 4.5;
        const subR = 16 * spread;
        const px = hx + Math.cos(localSpin) * subR;
        const pz = hz + Math.sin(localSpin) * subR;

        const idx = particles.length;
        hList.push(idx);
        particles.push({
          x: px,
          y,
          z: pz,
          t: (h / helices + frac * 0.4) % 1,
          size: p % 12 === 0 ? 1.35 : 0.82,
          alpha: 0.78,
        });

        if (p > 0 && p % 20 === 0) {
          filaments.push({ from: idx - 20, to: idx, alpha: 0.28 });
        }
      }
      allHelixPts.push(hList);
    }

    for (let p = 40; p < ptsPerHelix - 40; p += 95) {
      for (let h = 0; h < helices; h++) {
        const nextH = (h + 1) % helices;
        const idxA = allHelixPts[h][p];
        const idxB = allHelixPts[nextH][p];
        const pA = particles[idxA];
        const pB = particles[idxB];
        filaments.push({ from: idxA, to: idxB, alpha: 0.28 });
        for (let k = 1; k < 28; k++) {
          const kf = k / 28;
          particles.push({
            x: pA.x + (pB.x - pA.x) * kf,
            y: pA.y + (pB.y - pA.y) * kf,
            z: pA.z + (pB.z - pA.z) * kf,
            t: (h / helices + 0.2) % 1,
            size: 0.88,
            alpha: 0.68,
          });
        }
      }
    }

    return { particles, filaments, centerY: 0, defaultPitch: 0.28, defaultDistance: 670 };
  }

  // Default: 'double' — Authentic major/minor groove (138° offset) B-DNA molecular crystal (~8,400 pixels)
  const pairs = 280;
  const heightSpan = 395 * spread;
  const radius = 94 * spread;
  const turns = 3.4;
  const grooveOffset = 2.41; // 138° authentic B-DNA minor/major groove asymmetry

  let prevA = -1;
  let prevB = -1;
  for (let i = 0; i < pairs; i++) {
    const frac = i / (pairs - 1);
    const y = (frac - 0.5) * heightSpan;
    const angle = frac * Math.PI * 2 * turns;
    const ax = Math.cos(angle) * radius;
    const az = Math.sin(angle) * radius;
    const bx = Math.cos(angle + grooveOffset) * radius;
    const bz = Math.sin(angle + grooveOffset) * radius;

    const idxA = particles.length;
    particles.push({ x: ax, y, z: az, t: frac * 0.5, size: 1.45, alpha: 0.94 });
    const idxB = particles.length;
    particles.push({ x: bx, y, z: bz, t: 0.5 + frac * 0.5, size: 1.45, alpha: 0.94 });

    // Rich sugar-phosphate molecular backbone ribbons
    for (let s = 0; s < 6; s++) {
      particles.push({
        x: ax + (rand() - 0.5) * 9 * spread,
        y: y + (rand() - 0.5) * 5 * spread,
        z: az + (rand() - 0.5) * 9 * spread,
        t: frac * 0.5,
        size: 0.78 + rand() * 0.35,
        alpha: 0.58 + rand() * 0.28,
      });
      particles.push({
        x: bx + (rand() - 0.5) * 9 * spread,
        y: y + (rand() - 0.5) * 5 * spread,
        z: bz + (rand() - 0.5) * 9 * spread,
        t: 0.5 + frac * 0.5,
        size: 0.78 + rand() * 0.35,
        alpha: 0.58 + rand() * 0.28,
      });
    }

    if (prevA >= 0) {
      filaments.push({ from: prevA, to: idxA, alpha: 0.34 });
      filaments.push({ from: prevB, to: idxB, alpha: 0.34 });
    }
    prevA = idxA;
    prevB = idxB;

    if (i % 3 === 0) {
      filaments.push({ from: idxA, to: idxB, alpha: 0.26 });
      for (let k = 1; k <= 36; k++) {
        const kf = k / 37;
        const isHBond = Math.abs(kf - 0.5) < 0.06;
        particles.push({
          x: ax + (bx - ax) * kf,
          y,
          z: az + (bz - az) * kf,
          t: isHBond ? 0.08 : (frac + kf * 0.35) % 1,
          size: isHBond ? 1.25 : 0.85,
          alpha: isHBond ? 0.9 : 0.68,
        });
      }
    }
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.14,
    defaultDistance: 660,
  };
}

/**
 * Generates an ultra-crisp 4D Tesseract with dense crystalline hypercube edges & inner lattice (~8,400 pixels).
 */
function generateTesseractGeometry(spread: number): ShapeGeometry {
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];
  const outer = 162 * spread;
  const inner = 82 * spread;
  const rand = seededRand(61619);

  const cubeCorners = (s: number, tBase: number, size: number) => {
    const start = particles.length;
    for (let x = -1; x <= 1; x += 2) {
      for (let y = -1; y <= 1; y += 2) {
        for (let z = -1; z <= 1; z += 2) {
          particles.push({
            x: x * s,
            y: y * s,
            z: z * s,
            t: tBase + (y > 0 ? 0.12 : 0),
            size,
            alpha: 0.95,
          });
        }
      }
    }
    const edges: Array<[number, number]> = [
      [0, 1], [0, 2], [0, 4],
      [1, 3], [1, 5],
      [2, 3], [2, 6],
      [3, 7],
      [4, 5], [4, 6],
      [5, 7],
      [6, 7],
    ];
    for (const [a, b] of edges) {
      const pA = particles[start + a];
      const pB = particles[start + b];
      filaments.push({ from: start + a, to: start + b, alpha: 0.36 });
      for (let k = 1; k < 140; k++) {
        const kf = k / 140;
        particles.push({
          x: pA.x + (pB.x - pA.x) * kf,
          y: pA.y + (pB.y - pA.y) * kf,
          z: pA.z + (pB.z - pA.z) * kf,
          t: tBase + kf * 0.15,
          size: 0.88,
          alpha: 0.72,
        });
      }
    }
    return start;
  };

  const outStart = cubeCorners(outer, 0.18, 2.0);
  const inStart = cubeCorners(inner, 0.72, 1.8);

  for (let i = 0; i < 8; i++) {
    const pA = particles[outStart + i];
    const pB = particles[inStart + i];
    filaments.push({ from: outStart + i, to: inStart + i, alpha: 0.28 });
    for (let k = 1; k < 90; k++) {
      const kf = k / 90;
      particles.push({
        x: pA.x + (pB.x - pA.x) * kf,
        y: pA.y + (pB.y - pA.y) * kf,
        z: pA.z + (pB.z - pA.z) * kf,
        t: 0.2 + kf * 0.55,
        size: 0.88,
        alpha: 0.68,
      });
    }
  }

  for (let i = 0; i < 4200; i++) {
    const axis = i % 3;
    const u = (rand() - 0.5) * 2 * outer;
    const v = (rand() - 0.5) * 2 * outer;
    const sign = rand() < 0.5 ? -1 : 1;
    const x = axis === 0 ? sign * outer : u;
    const y = axis === 1 ? sign * outer : axis === 0 ? u : v;
    const z = axis === 2 ? sign * outer : v;
    particles.push({ x, y, z, t: rand(), size: 0.7 + rand() * 0.5, alpha: 0.34 + rand() * 0.32 });
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.32,
    defaultDistance: 670,
  };
}

/**
 * Generates an iconic sculpted 3D Heart (~8,300 crisp stardust coordinates) with glowing meridian ribs.
 */
function generateHeartGeometry(spread: number): ShapeGeometry {
  const rand = seededRand(77411);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  const ribs = 48;
  const steps = 110;
  const ribStart: number[][] = [];
  for (let r = 0; r < ribs; r++) {
    const depthFrac = r / (ribs - 1);
    const depthAng = depthFrac * Math.PI; // 0..PI front-to-back fullness
    const scaleXY = 0.22 + 0.78 * Math.sin(depthAng);
    const zPos = Math.cos(depthAng) * 86 * spread;
    const list: number[] = [];

    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const sinA = Math.sin(a);
      const hx = 16 * sinA * sinA * sinA;
      const hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a));
      const x = hx * 10.6 * scaleXY * spread;
      const y = (hy * 10.6 - 12) * scaleXY * spread;
      const idx = particles.length;
      list.push(idx);
      particles.push({
        x,
        y,
        z: zPos * (0.45 + 0.55 * Math.max(0.2, 1 - Math.abs(hy) / 22)),
        t: Math.min(1, Math.max(0, 0.12 + ((hy + 17) / 34) * 0.65 + (Math.cos(depthAng) + 1) * 0.1)),
        size: k % 4 === 0 ? 1.4 : 0.92,
        alpha: 0.55 + Math.sin(depthAng) * 0.4,
      });
      if (k > 0 && k % 3 === 0) {
        filaments.push({ from: idx - 3, to: idx, alpha: 0.2 });
      }
    }
    ribStart.push(list);
  }

  // Luminous pulsing heart core cluster + sparkling outer halo
  for (let i = 0; i < 1600; i++) {
    const a = rand() * Math.PI * 2;
    const fill = Math.pow(rand(), 0.45);
    const sinA = Math.sin(a);
    const hx = 16 * sinA * sinA * sinA;
    const hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a));
    const zThickness = (rand() - 0.5) * 120 * Math.sqrt(Math.max(0.04, 1 - fill * 0.72));
    particles.push({
      x: hx * 10.8 * fill * spread,
      y: (hy * 10.8 - 12) * fill * spread,
      z: zThickness * spread,
      t: fill < 0.45 ? 0.08 : 0.35 + fill * 0.55,
      size: fill < 0.4 ? 1.5 : 0.8 + rand() * 0.5,
      alpha: fill < 0.4 ? 0.88 : 0.48 + rand() * 0.32,
    });
  }

  // Cross-ribs along contour for sleek wireframe depth
  for (let r = 2; r < ribs - 2; r += 4) {
    for (let k = 0; k < steps; k += 8) {
      filaments.push({ from: ribStart[r][k], to: ribStart[r + 2][k], alpha: 0.16 });
    }
  }

  return {
    particles,
    filaments,
    centerY: -6,
    defaultPitch: 0.1,
    defaultDistance: 610,
  };
}

/**
 * Generates a towering 3D Cosmic Tornado Vortex (~8,400 crisp pixels) rising from a tight blazing eye into a storm anvil.
 */
function generateTornadoGeometry(spread: number): ShapeGeometry {
  const rand = seededRand(88317);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  // 1. Main spiraling funnel wall (~5,800 pixels)
  const rings = 96;
  const perRing = 60;
  let prevRingIdx = -1;
  for (let r = 0; r < rings; r++) {
    const frac = r / (rings - 1); // 0 = ground tip, 1 = upper storm anvil
    const y = (195 - frac * 390) * spread;
    const rad = (14 + Math.pow(frac, 1.85) * 195) * spread;
    const swayX = Math.sin(frac * Math.PI * 2.2) * 28 * spread * (1 - frac * 0.4);
    const swayZ = Math.cos(frac * Math.PI * 1.9) * 22 * spread * (1 - frac * 0.4);
    const ringStart = particles.length;

    for (let k = 0; k < perRing; k++) {
      const a = (k / perRing) * Math.PI * 2 + frac * 11.5;
      const jitterR = (rand() - 0.5) * (6 + frac * 22) * spread;
      const idx = particles.length;
      particles.push({
        x: swayX + Math.cos(a) * (rad + jitterR),
        y: y + (rand() - 0.5) * 6 * spread,
        z: swayZ + Math.sin(a) * (rad + jitterR),
        t: Math.min(1, 0.08 + frac * 0.85),
        size: k % 6 === 0 ? 1.45 : 0.86 + rand() * 0.4,
        alpha: 0.48 + (1 - Math.abs(frac - 0.5)) * 0.42,
      });
      if (k > 0 && k % 3 === 0) {
        filaments.push({ from: idx - 3, to: idx, alpha: 0.2 });
      }
      if (prevRingIdx >= 0 && k % 10 === 0) {
        filaments.push({ from: prevRingIdx + k, to: idx, alpha: 0.24 });
      }
    }
    prevRingIdx = ringStart;
  }

  // 2. Swirling debris cloud & ascending electric eye column (~2,400 pixels)
  for (let i = 0; i < 1600; i++) {
    const frac = Math.pow(rand(), 0.72);
    const y = (195 - frac * 390) * spread;
    const rad = (24 + Math.pow(frac, 1.55) * 245) * (0.85 + rand() * 0.35) * spread;
    const a = rand() * Math.PI * 2;
    particles.push({
      x: Math.cos(a) * rad,
      y,
      z: Math.sin(a) * rad,
      t: Math.min(1, frac * 0.92 + 0.05),
      size: 0.75 + rand() * 0.75,
      alpha: 0.36 + rand() * 0.42,
    });
  }
  for (let i = 0; i < 800; i++) {
    const frac = rand();
    const y = (195 - frac * 375) * spread;
    const r = (rand() * 14 + frac * 18) * spread;
    const a = rand() * Math.PI * 2;
    particles.push({
      x: Math.sin(frac * Math.PI * 2.2) * 28 * spread * (1 - frac * 0.4) + Math.cos(a) * r,
      y,
      z: Math.cos(frac * Math.PI * 1.9) * 22 * spread * (1 - frac * 0.4) + Math.sin(a) * r,
      t: 0.04 + frac * 0.22,
      size: 1.2 + rand() * 0.5,
      alpha: 0.85,
    });
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.14,
    defaultDistance: 680,
  };
}

/**
 * Generates a hypnotic 3D Magnetic Flux Torus (~8,400 pixels) with braided helical plasma coils.
 */
function generateTorusGeometry(spread: number): ShapeGeometry {
  const rand = seededRand(55213);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  const majorR = 148 * spread;
  const minorR = 66 * spread;
  const coils = 28;
  const steps = 220;

  for (let c = 0; c < coils; c++) {
    const basePhi = (c / coils) * Math.PI * 2;
    const twist = c % 2 === 0 ? 1 : -1;
    let prev = -1;
    for (let k = 0; k < steps; k++) {
      const u = (k / steps) * Math.PI * 2;
      const v = basePhi + u * 3.0 * twist;
      const rad = majorR + Math.cos(v) * minorR;
      const idx = particles.length;
      particles.push({
        x: Math.cos(u) * rad,
        y: Math.sin(v) * minorR,
        z: Math.sin(u) * rad,
        t: (c / coils + k / steps) % 1,
        size: k % 4 === 0 ? 1.38 : 0.88,
        alpha: 0.56 + (Math.cos(v) + 1) * 0.22,
      });
      if (prev >= 0 && k % 3 === 0) {
        filaments.push({ from: prev, to: idx, alpha: 0.24 });
      }
      if (k % 3 === 0) prev = idx;
    }
  }

  // Blazing central plasma core ring inside the torus tube
  for (let i = 0; i < 1800; i++) {
    const u = rand() * Math.PI * 2;
    const innerR = (rand() * 26) * spread;
    const v = rand() * Math.PI * 2;
    const rad = majorR + Math.cos(v) * innerR;
    particles.push({
      x: Math.cos(u) * rad,
      y: Math.sin(v) * innerR,
      z: Math.sin(u) * rad,
      t: 0.04 + rand() * 0.16,
      size: 1.05 + rand() * 0.55,
      alpha: 0.72 + rand() * 0.24,
    });
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.42,
    defaultDistance: 610,
  };
}

/**
 * Generates a Portal with 3 distinct sci-fi styles (~8,400 pixels): stargate, hyperring (nested gyroscopic astrolabe), or rift (vertical dimensional tear).
 */
function generatePortalGeometry(spread: number, style: PortalStyle = 'stargate'): ShapeGeometry {
  const rand = seededRand(style === 'hyperring' ? 67103 : style === 'rift' ? 67411 : 66923);
  const particles: StructureParticle[] = [];
  const filaments: StructureFilament[] = [];

  if (style === 'hyperring') {
    // Celestial Astrolabe: 3 nested gyroscopic energy rings surrounding a glowing singularity core
    const rings = [
      { rad: 214 * spread, rx: 0.12, rz: 0.0, t: 0.82, bands: 5, count: 440 },
      { rad: 162 * spread, rx: 1.02, rz: 0.45, t: 0.48, bands: 5, count: 380 },
      { rad: 112 * spread, rx: -0.78, rz: 1.12, t: 0.18, bands: 4, count: 320 },
    ];
    for (const rg of rings) {
      const cx = Math.cos(rg.rx), sx = Math.sin(rg.rx);
      const cz = Math.cos(rg.rz), sz = Math.sin(rg.rz);
      for (let b = 0; b < rg.bands; b++) {
        const off = ((b - (rg.bands - 1) * 0.5) * 6.5) * spread;
        let prev = -1;
        for (let k = 0; k < rg.count; k++) {
          const a = (k / rg.count) * Math.PI * 2;
          const tick = k % 36 === 0 ? 1.07 : 1.0;
          const lx = Math.cos(a) * rg.rad * tick;
          const lz = Math.sin(a) * rg.rad * tick;
          const y1 = off * cx - lz * sx;
          const z1 = off * sx + lz * cx;
          const x2 = lx * cz - y1 * sz;
          const y2 = lx * sz + y1 * cz;
          const idx = particles.length;
          particles.push({
            x: x2,
            y: y2,
            z: z1,
            t: tick > 1 ? 0.06 : rg.t,
            size: tick > 1 ? 1.7 : 0.92,
            alpha: 0.86,
          });
          if (prev >= 0 && k % 4 === 0) {
            filaments.push({ from: prev, to: idx, alpha: 0.25 });
          }
          if (k % 4 === 0) prev = idx;
        }
      }
    }
    // Pulsing central singularity vortex orb
    for (let i = 0; i < 1800; i++) {
      const phi = Math.acos(2 * rand() - 1);
      const theta = rand() * Math.PI * 2;
      const rr = Math.pow(rand(), 0.72) * 58 * spread;
      particles.push({
        x: Math.sin(phi) * Math.cos(theta) * rr,
        y: Math.cos(phi) * rr,
        z: Math.sin(phi) * Math.sin(theta) * rr,
        t: 0.04 + (rr / (58 * spread)) * 0.22,
        size: 1.05 + rand() * 0.55,
        alpha: 0.85,
      });
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.22, defaultDistance: 640 };
  }

  if (style === 'rift') {
    // Dramatic vertical Dimensional Spacetime Rift tearing open a shimmering curtain
    const height = 225 * spread;
    for (let side of [-1, 1]) {
      let prev = -1;
      for (let i = 0; i < 900; i++) {
        const f = i / 899; // 0 bottom .. 1 top
        const y = (f * 2 - 1) * height;
        const openProfile = Math.sin(f * Math.PI);
        const jag = Math.sin(f * 27) * 9 + Math.cos(f * 43) * 5;
        const x = (side * (openProfile * 76 + 4) + jag * (0.4 + openProfile * 0.6)) * spread;
        const z = (rand() - 0.5) * 18 * spread;
        const idx = particles.length;
        particles.push({
          x,
          y,
          z,
          t: 0.06 + Math.abs(f - 0.5) * 0.38,
          size: i % 8 === 0 ? 1.65 : 1.05,
          alpha: 0.92,
        });
        if (prev >= 0 && i % 4 === 0) {
          filaments.push({ from: prev, to: idx, alpha: 0.32 });
        }
        if (i % 4 === 0) prev = idx;
      }
    }
    // Glowing inner dimensional vortex curtain & fleeing energy arcs
    for (let i = 0; i < 4800; i++) {
      const f = rand();
      const y = (f * 2 - 1) * height;
      const openProfile = Math.sin(f * Math.PI);
      const u = (rand() - 0.5) * 2;
      const x = u * openProfile * 76 * spread;
      const z = (rand() - 0.5) * (16 + openProfile * 44) * spread;
      particles.push({
        x,
        y,
        z,
        t: Math.min(1, 0.25 + Math.abs(u) * 0.68),
        size: 0.78 + rand() * 0.75,
        alpha: 0.48 + (1 - Math.abs(u)) * 0.42,
      });
    }
    // Escaping dimensional sparks fanning out from the tear
    for (let i = 0; i < 1800; i++) {
      const f = rand();
      const side = rand() < 0.5 ? -1 : 1;
      const y = (f * 2 - 1) * height * 0.92;
      const dist = (Math.sin(f * Math.PI) * 84 + Math.pow(rand(), 1.3) * 135) * spread;
      particles.push({
        x: side * dist,
        y: y + (rand() - 0.5) * 24 * spread,
        z: (rand() - 0.5) * 110 * spread,
        t: 0.55 + rand() * 0.42,
        size: 0.75 + rand() * 0.65,
        alpha: 0.32 + rand() * 0.38,
      });
    }
    return { particles, filaments, centerY: 0, defaultPitch: 0.12, defaultDistance: 640 };
  }

  // 1. Heavy layered outer Stargate ring (~3,600 pixels)
  const rings = 5;
  for (let r = 0; r < rings; r++) {
    const rad = (172 + r * 14) * spread;
    const zOff = ((r - 2) * 11) * spread;
    const count = 720;
    const ringStart = particles.length;
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2;
      const chevron = k % 80 < 8 ? 1.08 : 1.0;
      const idx = particles.length;
      particles.push({
        x: Math.cos(a) * rad * chevron,
        y: Math.sin(a) * rad * chevron,
        z: zOff + (rand() - 0.5) * 6 * spread,
        t: r === 0 ? 0.08 : Math.min(1, 0.2 + r * 0.16 + (chevron > 1 ? 0.18 : 0)),
        size: chevron > 1 ? 1.65 : r % 2 === 0 ? 1.32 : 0.9,
        alpha: chevron > 1 ? 0.96 : 0.72,
      });
      if (k > 0 && k % 6 === 0) {
        filaments.push({ from: idx - 6, to: idx, alpha: 0.28 });
      }
    }
    filaments.push({ from: particles.length - 1, to: ringStart, alpha: 0.28 });
  }

  // 2. 9 Luminous radial chevron pylons anchored around the portal ring
  for (let ch = 0; ch < 9; ch++) {
    const a = (ch / 9) * Math.PI * 2 - Math.PI * 0.5;
    for (let s = 0; s < 32; s++) {
      const sf = s / 31;
      const rr = (158 + sf * 84) * spread;
      const w = (1 - sf * 0.55) * 14 * spread;
      for (const side of [-1, 1]) {
        particles.push({
          x: Math.cos(a) * rr - Math.sin(a) * side * w,
          y: Math.sin(a) * rr + Math.cos(a) * side * w,
          z: (rand() - 0.5) * 28 * spread,
          t: 0.05 + sf * 0.15,
          size: 1.35,
          alpha: 0.9,
        });
      }
    }
  }

  // 3. Rippling liquid Wormhole Event Horizon aperture + streaming depth tunnel (~4,200 pixels)
  for (let i = 0; i < 2400; i++) {
    const frac = Math.sqrt(rand());
    const rad = frac * 166 * spread;
    const a = rand() * Math.PI * 2;
    const ripple = Math.sin(frac * 18) * 10 * spread;
    particles.push({
      x: Math.cos(a) * rad,
      y: Math.sin(a) * rad,
      z: ripple,
      t: Math.min(1, 0.14 + frac * 0.72),
      size: 0.8 + rand() * 0.65,
      alpha: 0.45 + (1 - frac * 0.4) * 0.45,
    });
  }
  for (let i = 0; i < 1800; i++) {
    const depth = rand();
    const z = -depth * 320 * spread;
    const rad = (24 + Math.pow(depth, 0.62) * 148) * (0.9 + rand() * 0.18) * spread;
    const a = rand() * Math.PI * 2 + depth * 6.5;
    particles.push({
      x: Math.cos(a) * rad,
      y: Math.sin(a) * rad,
      z,
      t: Math.min(1, 0.08 + depth * 0.85),
      size: 0.9 + rand() * 0.55,
      alpha: (1 - depth * 0.68) * 0.78,
    });
  }

  return {
    particles,
    filaments,
    centerY: 0,
    defaultPitch: 0.16,
    defaultDistance: 650,
  };
}

const SHAPE_GEO_CACHE = new Map<string, ShapeGeometry>();
const SHAPE_GEO_CACHE_MAX = 18;

function buildUncachedShapeGeometry(
  shape: GraphShapeMode,
  spread: number,
  atomStyle: AtomStyle,
  dnaStyle: DnaStyle,
  blackHoleStyle: BlackHoleStyle,
  planetStyle: PlanetStyle,
  galaxyStyle: GalaxyStyle,
  portalStyle: PortalStyle
): ShapeGeometry {
  switch (shape) {
    case 'brain':
      return generateBrainGeometry(spread);
    case 'heart':
      return generateHeartGeometry(spread);
    case 'tornado':
      return generateTornadoGeometry(spread);
    case 'torus':
      return generateTorusGeometry(spread);
    case 'portal':
      return generatePortalGeometry(spread, portalStyle);
    case 'atom':
      return generateAtomGeometry(atomStyle, spread);
    case 'helix':
      return generateHelixGeometry(dnaStyle, spread);
    case 'sphere':
      return generateSphereGeometry(spread);
    case 'layers':
      return generateLayersGeometry(spread);
    case 'blackhole':
      return generateBlackHoleGeometry(blackHoleStyle, spread);
    case 'galaxy':
      return generateGalaxyGeometry(spread, galaxyStyle);
    case 'planet':
      return generatePlanetGeometry(spread, planetStyle);
    case 'tesseract':
      return generateTesseractGeometry(spread);
    case 'timeline':
      return generateAmbientGeometry('timeline', spread);
    case 'clusters':
    default:
      return generateAmbientGeometry('clusters', spread);
  }
}

export function generateShapeGeometry(
  shape: GraphShapeMode,
  spread: number,
  atomStyle: AtomStyle = 'bohr',
  dnaStyle: DnaStyle = 'double',
  blackHoleStyle: BlackHoleStyle = 'supermassive',
  planetStyle: PlanetStyle = 'saturn',
  galaxyStyle: GalaxyStyle = 'spiral',
  portalStyle: PortalStyle = 'stargate'
): ShapeGeometry {
  const key = `${shape}|${spread.toFixed(2)}|${
    shape === 'atom'
      ? atomStyle
      : shape === 'helix'
        ? dnaStyle
        : shape === 'blackhole'
          ? blackHoleStyle
          : shape === 'planet'
            ? planetStyle
            : shape === 'galaxy'
              ? galaxyStyle
              : shape === 'portal'
                ? portalStyle
                : ''
  }`;
  const cached = SHAPE_GEO_CACHE.get(key);
  if (cached) {
    SHAPE_GEO_CACHE.delete(key);
    SHAPE_GEO_CACHE.set(key, cached);
    return cached;
  }
  const built = buildUncachedShapeGeometry(
    shape,
    spread,
    atomStyle,
    dnaStyle,
    blackHoleStyle,
    planetStyle,
    galaxyStyle,
    portalStyle
  );
  if (SHAPE_GEO_CACHE.size >= SHAPE_GEO_CACHE_MAX) {
    const oldest = SHAPE_GEO_CACHE.keys().next().value;
    if (oldest !== undefined) SHAPE_GEO_CACHE.delete(oldest);
  }
  SHAPE_GEO_CACHE.set(key, built);
  return built;
}

/** Maps a real Notion node into a target 3D position matching the selected macro form. */
export function computeNodeTarget3D(
  shape: GraphShapeMode,
  index: number,
  total: number,
  seed: number,
  clusterCenter: Vec3,
  spread: number,
  chronologyFrac: number,
  layerIndex = 0,
  layerCount = 1,
  atomStyle: AtomStyle = 'bohr',
  dnaStyle: DnaStyle = 'double',
  blackHoleStyle: BlackHoleStyle = 'supermassive',
  planetStyle: PlanetStyle = 'saturn',
  galaxyStyle: GalaxyStyle = 'spiral',
  portalStyle: PortalStyle = 'stargate'
): Vec3 {
  const safeTotal = Math.max(total, 1);
  const r1 = (Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const r2 = (Math.sin(seed * 78.233) * 43758.5453) % 1;
  const u = Math.abs(r1);
  const v = Math.abs(r2);

  switch (shape) {
    case 'brain': {
      const hemi = index % 2 === 0 ? -1 : 1;
      const phi = Math.acos(2 * u - 1);
      const theta = v * Math.PI * 2;
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(theta);
      const bottomTuck = ny > 0.35 ? 1 - (ny - 0.35) * 0.28 : 1;
      const frontRound = nz > 0 ? 1 - nz * 0.08 : 1;
      const shell = (0.34 + (index % 5) * 0.09) * bottomTuck * frontRound;
      const x = hemi * (16 + Math.abs(Math.sin(phi) * Math.cos(theta)) * 76 * shell);
      const y = -8 + ny * 92 * shell;
      const z = nz * 122 * shell;
      return { x: x * spread, y: y * spread, z: z * spread };
    }
    case 'heart': {
      const a = (index / safeTotal) * Math.PI * 2;
      const fill = 0.28 + (index % 5) * 0.085;
      const sinA = Math.sin(a);
      const hx = 16 * sinA * sinA * sinA;
      const hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a));
      const zTaper = Math.max(0.22, 1 - Math.abs(hy) / 24) * (1 - fill * 0.42);
      return {
        x: hx * 9.2 * fill * spread,
        y: (hy * 9.2 - 12) * fill * spread,
        z: (u - 0.5) * 68 * zTaper * spread,
      };
    }
    case 'tornado': {
      const frac = 0.08 + 0.84 * (index / Math.max(1, safeTotal - 1));
      const y = (165 - frac * 330) * spread;
      const hNorm = 1 - frac; // 0 = bottom tip, 1 = upper funnel
      const bendX = Math.sin(hNorm * 3.8) * 25.7 * spread;
      const bendZ = Math.cos(hNorm * 3.1) * 16.0 * spread;
      const funnelR = (14 + Math.pow(hNorm, 2.2) * 125) * (0.28 + (index % 4) * 0.16) * spread;
      const a = frac * Math.PI * 8 + u * 0.6;
      return { x: bendX + Math.cos(a) * funnelR, y, z: bendZ + Math.sin(a) * funnelR };
    }
    case 'torus': {
      const majorR = 148 * spread;
      const minorR = 34 * spread;
      const angU = (index / safeTotal) * Math.PI * 2 * 2;
      const angV = index * 2.39996;
      const rad = majorR + Math.cos(angV) * minorR;
      return { x: Math.cos(angU) * rad, y: Math.sin(angV) * minorR, z: Math.sin(angU) * rad };
    }
    case 'portal': {
      if (portalStyle === 'rift') {
        const f = 0.14 + 0.72 * ((index + 0.5) / safeTotal);
        const y = (f * 2 - 1) * 185 * spread;
        const x = (u - 0.5) * 2 * Math.sin(f * Math.PI) * 52 * spread;
        const z = (v - 0.5) * 22 * spread;
        return { x, y, z };
      }
      if (portalStyle === 'hyperring') {
        if (index < safeTotal * 0.25) {
          const phi = Math.acos(2 * u - 1);
          const theta = v * Math.PI * 2;
          const rr = (14 + (index % 4) * 8) * spread;
          return {
            x: Math.sin(phi) * Math.cos(theta) * rr,
            y: Math.cos(phi) * rr,
            z: Math.sin(phi) * Math.sin(theta) * rr,
          };
        }
        const configs = [
          { rad: 214 * spread, rx: 0.12, rz: 0.0 },
          { rad: 162 * spread, rx: 1.02, rz: 0.45 },
          { rad: 112 * spread, rx: -0.78, rz: 1.12 },
        ];
        const rg = configs[index % 3];
        const a = (index / safeTotal) * Math.PI * 2 * 3 + u * 0.4;
        const lx = Math.cos(a) * rg.rad;
        const lz = Math.sin(a) * rg.rad;
        const y1 = -lz * Math.sin(rg.rx);
        const z1 = lz * Math.cos(rg.rx);
        return {
          x: lx * Math.cos(rg.rz) - y1 * Math.sin(rg.rz),
          y: lx * Math.sin(rg.rz) + y1 * Math.cos(rg.rz),
          z: z1,
        };
      }
      // Stargate: nodes embedded inside the glowing Event Horizon face & ring chevrons
      const isRing = index % 4 === 0;
      const a = (index / safeTotal) * Math.PI * 2 * 3 + u * 0.35;
      const rad = isRing ? 182 * spread : (24 + Math.sqrt((index + 1) / safeTotal) * 124) * spread;
      const z = isRing ? (v - 0.5) * 10 * spread : Math.sin(rad * 0.05) * 8 * spread;
      return { x: Math.cos(a) * rad, y: Math.sin(a) * rad, z };
    }
    case 'atom': {
      // Core nucleus receives important/root nodes (first 20%)
      const isCore = index < Math.max(2, safeTotal * 0.2);
      if (isCore) {
        const phi = Math.acos(2 * u - 1);
        const theta = v * Math.PI * 2;
        const nr = (6 + (index % 4) * 3.8) * spread;
        return {
          x: Math.sin(phi) * Math.cos(theta) * nr,
          y: Math.cos(phi) * nr,
          z: Math.sin(phi) * Math.sin(theta) * nr,
        };
      }

      if (atomStyle === 'quantum') {
        const axis = index % 3;
        const sign = index % 2 === 0 ? 1 : -1;
        const frac = 0.22 + ((index % safeTotal) / safeTotal) * 0.7;
        const dist = (32 + frac * 116) * spread * sign;
        const rad = Math.sin(frac * Math.PI) * 24 * spread * u;
        const a = v * Math.PI * 2;
        const off1 = Math.cos(a) * rad;
        const off2 = Math.sin(a) * rad;
        return {
          x: axis === 0 ? dist : off1,
          y: axis === 1 ? dist : axis === 0 ? off1 : off2,
          z: axis === 2 ? dist : off2,
        };
      }

      if (atomStyle === 'rutherford') {
        const orb = index % 4;
        const a = (index / safeTotal) * Math.PI * 2 * 2 + u * 0.5;
        const majorR = 205 * spread;
        const minorR = 92 * spread;
        const lx = Math.cos(a) * majorR;
        const lz = Math.sin(a) * minorR;
        const ly = Math.sin(a) * 0.3 * minorR;

        const rx = orb === 0 ? 0.58 : orb === 1 ? -0.58 : 0;
        const ry = orb === 2 ? 0.58 : orb === 3 ? -0.58 : 0;
        const rz = orb === 0 ? 0.22 : orb === 1 ? -0.22 : orb === 2 ? -0.58 : 0.58;

        const cosX = Math.cos(rx);
        const sinX = Math.sin(rx);
        const cosY = Math.cos(ry);
        const sinY = Math.sin(ry);
        const cosZ = Math.cos(rz);
        const sinZ = Math.sin(rz);

        const x1 = lx * cosY - lz * sinY;
        const z1 = lx * sinY + lz * cosY;
        const y2 = ly * cosX - z1 * sinX;
        const z2 = ly * sinX + z1 * cosX;
        const x3 = x1 * cosZ - y2 * sinZ;
        const y3 = x1 * sinZ + y2 * cosZ;
        return { x: x3, y: y3, z: z2 };
      }

      if (atomStyle === 'fusion') {
        const R = 182 * spread;
        const r = (24 + (index % 3) * 10) * spread;
        const theta = (index / safeTotal) * Math.PI * 2;
        const phi = theta * 3.0 + (index % 4) * (Math.PI / 2);
        const rad = R + r * Math.cos(phi);
        return {
          x: Math.cos(theta) * rad,
          y: r * Math.sin(phi),
          z: Math.sin(theta) * rad,
        };
      }

      // Default Bohr: nodes sit directly along K, L, M, N electron shells
      const shellIdx = index % 4;
      const shellRadii = [72, 136, 202, 268];
      const rad = shellRadii[shellIdx] * spread;
      const angle = (index / safeTotal) * Math.PI * 2 * 3 + u * 0.3;
      return {
        x: Math.cos(angle) * rad,
        y: (v - 0.5) * 4 * spread,
        z: Math.sin(angle) * rad,
      };
    }
    case 'sphere': {
      // Enclosed cleanly inside the celestial armillary sphere (R = 218)
      const phi = Math.acos(2 * u - 1);
      const theta = v * Math.PI * 2;
      const burstR = (24 + (index % 5) * 9) * spread;
      const cx = clusterCenter.x * 0.56;
      const cy = clusterCenter.y * 0.56;
      const cz = clusterCenter.z * 0.56;
      const tx = cx + Math.sin(phi) * Math.cos(theta) * burstR;
      const ty = cy + Math.cos(phi) * burstR;
      const tz = cz + Math.sin(phi) * Math.sin(theta) * burstR;
      const mag = Math.hypot(tx, ty, tz) || 1;
      const maxR = 165 * spread;
      if (mag > maxR) {
        const s = maxR / mag;
        return { x: tx * s, y: ty * s, z: tz * s };
      }
      return { x: tx, y: ty, z: tz };
    }
    case 'layers': {
      // Directly locked onto the 4 stacked holographic strata circuit planes
      const strataCount = 4;
      const strataIdx = (layerIndex + (layerCount > 4 ? 0 : 0)) % strataCount;
      const frac = strataIdx / (strataCount - 1);
      const y = (frac - 0.5) * 240 * spread;
      const angle = index * 2.39996 + u * 0.5;
      const rad = (20 + Math.sqrt((index + 1) / safeTotal) * 126) * spread;
      return {
        x: Math.cos(angle) * rad,
        y,
        z: Math.sin(angle) * rad,
      };
    }
    case 'blackhole': {
      const bh = blackHoleStyle === 'gargantua' ? 'supermassive' : blackHoleStyle === 'void' ? 'abyssal' : blackHoleStyle;
      const frac = 0.1 + (index / safeTotal) * 0.84;
      if (bh === 'quasar') {
        if (index % 4 === 0) {
          const dir = index % 8 === 0 ? 1 : -1;
          const jFrac = index / safeTotal;
          const y = dir * (78 + jFrac * 225) * spread;
          const r = (10 + jFrac * 28) * spread;
          const a = index * 1.9 + u * Math.PI;
          return { x: Math.cos(a) * r, y, z: Math.sin(a) * r };
        }
        const r = (74 + frac * 185) * spread;
        const a = (index / safeTotal) * Math.PI * 2 * 3 + u * 0.4;
        return { x: Math.cos(a) * r, y: (v - 0.5) * 18 * spread, z: Math.sin(a) * r };
      }
      if (bh === 'kerr') {
        const tilt = index % 2 === 0 ? 0.38 : -0.31;
        const cosT = Math.cos(tilt);
        const sinT = Math.sin(tilt);
        const r = (82 + frac * 185) * spread;
        const a = (index / safeTotal) * Math.PI * 2 * 3 + u * 0.5;
        const lx = Math.cos(a) * r;
        const lz = Math.sin(a) * r;
        return { x: lx, y: -lz * sinT, z: lz * cosT };
      }
      if (bh === 'lens') {
        const ringRadii = [110, 175, 245];
        const tilts = [0.12, -0.22, 0.3];
        const pick = index % 3;
        const r = ringRadii[pick] * spread;
        const a = (index / safeTotal) * Math.PI * 2 * 3;
        const lx = Math.cos(a) * r;
        const ly = Math.sin(a) * r;
        return { x: lx, y: ly * Math.cos(tilts[pick]), z: ly * Math.sin(tilts[pick]) };
      }
      if (bh === 'abyssal') {
        const r = (98 + frac * 195) * spread;
        const a = (index / safeTotal) * Math.PI * 2 * 4 + (1 - frac) * 3.8;
        const funnelY = -Math.pow(1 - frac, 2.1) * 165 * spread;
        return { x: Math.cos(a) * r, y: funnelY + (v - 0.5) * 10 * spread, z: Math.sin(a) * r };
      }
      if (bh === 'schwarzschild') {
        if (index % 3 === 0) {
          const phi = Math.acos(2 * u - 1);
          const theta = v * Math.PI * 2;
          const sr = (92 + frac * 115) * spread;
          return {
            x: Math.sin(phi) * Math.cos(theta) * sr,
            y: Math.cos(phi) * sr,
            z: Math.sin(phi) * Math.sin(theta) * sr,
          };
        }
        const r = (100 + frac * 175) * spread;
        const a = (index / safeTotal) * Math.PI * 2 * 3 + u * 0.4;
        return { x: Math.cos(a) * r, y: (v - 0.5) * 4 * spread, z: Math.sin(a) * r };
      }
      // Supermassive (Gargantua) — embedded strictly inside the luminous accretion disk & photon arch
      if (index % 5 === 0) {
        const archR = (76 + frac * 62) * spread;
        const signY = index % 10 === 0 ? 1 : -1;
        const a = (index / safeTotal) * Math.PI * 2 * 2;
        return { x: Math.cos(a) * archR, y: signY * (32 + Math.abs(Math.sin(a)) * 56) * spread, z: Math.sin(a) * archR * 0.68 };
      }
      const r = (76 + frac * 190) * spread;
      const a = (index / safeTotal) * Math.PI * 2 * 3 + u * 0.4;
      const y = (v - 0.5) * 6 * spread;
      return { x: Math.cos(a) * r, y, z: Math.sin(a) * r };
    }
    case 'galaxy': {
      if (galaxyStyle === 'ring') {
        const inCore = index < safeTotal * 0.32;
        const a = (index / safeTotal) * Math.PI * 2 * (inCore ? 2 : 1.5);
        const r = (inCore ? 16 + u * 48 : 216 + u * 62) * spread;
        const y = (v - 0.5) * (inCore ? 28 : 18) * spread;
        return { x: Math.cos(a) * r, y, z: Math.sin(a) * r };
      }
      if (galaxyStyle === 'barred') {
        const inBar = index < safeTotal * 0.28;
        if (inBar) {
          const along = ((index + 0.5) / Math.max(1, safeTotal * 0.28)) * 2 - 1;
          return { x: along * 108 * spread, y: (v - 0.5) * 16 * spread, z: (u - 0.5) * 24 * spread };
        }
        const arm = index & 1;
        const frac = Math.pow(u, 0.78);
        const r = (108 + frac * 180) * spread;
        const a = arm * Math.PI + frac * 3.0 + (v - 0.5) * 0.22;
        return { x: Math.cos(a) * r, y: (v - 0.5) * 18 * spread, z: Math.sin(a) * r };
      }
      const arm = index % 4;
      const frac = Math.pow((index + 1) / (safeTotal + 1), 0.78);
      const r = (34 + frac * 230) * spread;
      const a = (arm / 4) * Math.PI * 2 + frac * 3.7 + (u - 0.5) * 0.35;
      const y = (v - 0.5) * 24 * spread;
      return { x: Math.cos(a) * r, y, z: Math.sin(a) * r };
    }
    case 'planet': {
      const pStyle = planetStyle === 'saturn' ? 'ringed' : planetStyle === 'jupiter' ? 'gas' : planetStyle;
      if (pStyle === 'binary') {
        const worldIdx = index % 2;
        const cx = (worldIdx === 0 ? -112 : 118) * spread;
        const cy = (worldIdx === 0 ? 14 : -16) * spread;
        const cz = (worldIdx === 0 ? -18 : 18) * spread;
        const rad = (worldIdx === 0 ? 64 : 50) * spread * (0.36 + (index % 4) * 0.13);
        const phi = Math.acos(2 * u - 1);
        const theta = v * Math.PI * 2;
        return {
          x: cx + Math.sin(phi) * Math.cos(theta) * rad,
          y: cy + Math.cos(phi) * rad,
          z: cz + Math.sin(phi) * Math.sin(theta) * rad,
        };
      }
      if (pStyle === 'dyson') {
        if (index % 3 === 0) {
          const phi = Math.acos(2 * u - 1);
          const theta = v * Math.PI * 2;
          const r = (34 + (index % 4) * 12) * spread;
          return {
            x: Math.sin(phi) * Math.cos(theta) * r,
            y: Math.cos(phi) * r,
            z: Math.sin(phi) * Math.sin(theta) * r,
          };
        }
        const ringTilts = [
          { rx: 0.28, rz: 0.0, r: 168 * spread },
          { rx: -0.68, rz: 0.85, r: 196 * spread },
          { rx: 0.92, rz: -0.55, r: 222 * spread },
        ];
        const ring = ringTilts[index % 3];
        const a = (index / safeTotal) * Math.PI * 2 * 3 + u * 0.3;
        const lx = Math.cos(a) * ring.r;
        const lz = Math.sin(a) * ring.r;
        const y1 = -lz * Math.sin(ring.rx);
        const z1 = lz * Math.cos(ring.rx);
        return {
          x: lx * Math.cos(ring.rz) - y1 * Math.sin(ring.rz),
          y: lx * Math.sin(ring.rz) + y1 * Math.cos(ring.rz),
          z: z1,
        };
      }
      if (pStyle === 'ringed' && index % 3 === 0) {
        const tilt = 0.36;
        const rad = (176 + u * 78) * spread;
        const a = (index / safeTotal) * Math.PI * 2 * 3 + v * 0.4;
        const lx = Math.cos(a) * rad;
        const lz = Math.sin(a) * rad;
        return { x: lx, y: lz * Math.sin(tilt), z: lz * Math.cos(tilt) };
      }
      // Interior planetary core/mantle embedding (never pokes awkwardly out of crust)
      const phi = Math.acos(1 - (2 * (index + 0.5)) / safeTotal);
      const theta = Math.PI * (1 + Math.sqrt(5)) * index;
      const baseR = pStyle === 'gas' ? 136 : pStyle === 'ringed' ? 120 : 132;
      const r = baseR * (0.36 + (index % 5) * 0.11) * spread;
      return {
        x: Math.sin(phi) * Math.cos(theta) * r,
        y: Math.cos(phi) * r * (pStyle === 'gas' ? 0.93 : 1),
        z: Math.sin(phi) * Math.sin(theta) * r,
      };
    }
    case 'helix': {
      if (dnaStyle === 'chromatin') {
        const spool = index % 9;
        const spFrac = spool / 8;
        const cy = (spFrac - 0.5) * 350 * spread;
        const cx = Math.sin(spFrac * Math.PI * 2.5) * 70 * spread;
        const cz = Math.cos(spFrac * Math.PI * 2.5) * 50 * spread;
        const a = (index / safeTotal) * Math.PI * 2 * 2;
        const r = (18 + (index % 3) * 7) * spread;
        return {
          x: cx + Math.cos(a) * r,
          y: cy + ((index % 5) - 2) * 4 * spread,
          z: cz + Math.sin(a) * r,
        };
      }
      if (dnaStyle === 'quadruplex') {
        const corner = index % 4;
        const frac = 0.06 + 0.88 * (index / safeTotal);
        const y = (frac - 0.5) * 340 * spread;
        const twist = frac * Math.PI * 1.5;
        const w = 48 * spread;
        const bx = corner === 0 || corner === 3 ? -w : w;
        const bz = corner === 0 || corner === 1 ? -w : w;
        return {
          x: bx * Math.cos(twist) - bz * Math.sin(twist),
          y,
          z: bx * Math.sin(twist) + bz * Math.cos(twist),
        };
      }
      if (dnaStyle === 'origami') {
        const h = index % 6;
        const hAngle = (h / 6) * Math.PI * 2;
        const bundleR = 82 * spread;
        const frac = 0.06 + 0.88 * (index / safeTotal);
        const y = (frac - 0.5) * 340 * spread;
        return {
          x: Math.cos(hAngle) * bundleR + (u - 0.5) * 10 * spread,
          y,
          z: Math.sin(hAngle) * bundleR + (v - 0.5) * 10 * spread,
        };
      }
      // Default B-DNA double helix (matches 138° groove asymmetry & 3.4 turns)
      const strand = index % 2 === 0 ? 0 : 2.41;
      const frac = 0.06 + 0.88 * (index / Math.max(1, safeTotal - 1));
      const y = (frac - 0.5) * 370 * spread;
      const a = frac * Math.PI * 2 * 3.4 + strand;
      const r = 88 * spread;
      return { x: Math.cos(a) * r, y, z: Math.sin(a) * r };
    }
    case 'tesseract': {
      const useInner = index % 3 === 0;
      const s = (useInner ? 68 : 132) * spread;
      const phi = Math.acos(2 * u - 1);
      const theta = v * Math.PI * 2;
      const cx = Math.sin(phi) * Math.cos(theta);
      const cy = Math.cos(phi);
      const cz = Math.sin(phi) * Math.sin(theta);
      const maxAxis = Math.max(Math.abs(cx), Math.abs(cy), Math.abs(cz)) || 1;
      return {
        x: (cx / maxAxis) * s,
        y: (cy / maxAxis) * s,
        z: (cz / maxAxis) * s,
      };
    }
    case 'timeline': {
      const x = (chronologyFrac - 0.5) * 440 * spread;
      const a = chronologyFrac * Math.PI * 8 + (index % 2 === 0 ? 0 : Math.PI);
      const r = (10 + Math.sin(chronologyFrac * Math.PI) * 56) * (0.38 + u * 0.48) * spread;
      return { x, y: Math.sin(a) * r, z: Math.cos(a) * r };
    }
    case 'clusters':
    default: {
      const phi = Math.acos(2 * u - 1);
      const theta = v * Math.PI * 2;
      const r = 54 * spread * (0.42 + (index % 4) * 0.14);
      return {
        x: clusterCenter.x + Math.sin(phi) * Math.cos(theta) * r,
        y: clusterCenter.y + Math.cos(phi) * r,
        z: clusterCenter.z + Math.sin(phi) * Math.sin(theta) * r,
      };
    }
  }
}

export function samplePalette(stops: string[], t: number): string {
  if (stops.length === 0) return '#7AA2F7';
  const clamped = Math.min(1, Math.max(0, t));
  const scaled = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  return stops[Math.max(0, Math.min(stops.length - 1, Math.round(idx + (scaled - idx))))] || stops[0];
}
