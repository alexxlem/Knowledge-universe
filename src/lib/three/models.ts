import * as THREE from 'three';
import type {
  AtomStyle,
  BlackHoleStyle,
  DnaStyle,
  GalaxyStyle,
  GraphShapeMode,
  PlanetStyle,
  PortalStyle,
} from '../graphSettings.ts';
import { generateShapeGeometry, type ShapeGeometry } from '../morphShapes.ts';
import { createBrushedMetalTexture, createSoftDiscTexture } from './textures.ts';

/** Scales 2D-canvas morphShapes coordinates (~[-200, 200]) into Three.js world space (~[-3.5, 3.5]). */
export const NODE_WORLD_SCALE = 0.0175;

export interface HeroBuildOptions {
  shape: GraphShapeMode;
  blackHoleStyle: BlackHoleStyle;
  atomStyle: AtomStyle;
  dnaStyle: DnaStyle;
  planetStyle: PlanetStyle;
  galaxyStyle: GalaxyStyle;
  portalStyle: PortalStyle;
  stops: string[];
  accent: string;
  texSize: number;
  anisotropy: number;
  particleMultiplier: number;
  detailSegments: number;
  showStructure: boolean;
}

export interface HeroUpdateParams {
  time: number;
  dt: number;
  brightness: number;
  glowIntensity: number;
  spacing: number;
  showStructure: boolean;
  dpr?: number;
  mouseWorld?: THREE.Vector3;
  mouseActive?: number;
  pointerNdc?: THREE.Vector2;
  pointerVel?: THREE.Vector2;
  aspect?: number;
}

export interface HeroModelHandle {
  group: THREE.Group;
  defaultDistance: number;
  defaultPitch: number;
  centerY: number;
  isScientific: boolean;
  caption: string;
  update: (params: HeroUpdateParams) => void;
  dispose: () => void;
}

// Module-scope scratch math (zero GC inside render loop or particle builds)
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _c0 = new THREE.Color();
const _c1 = new THREE.Color();
const _cWhite = new THREE.Color('#ffffff');
const _cMid = new THREE.Color();
const _cOuter = new THREE.Color();

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeDisposer() {
  const fns: Array<() => void> = [];
  return {
    trackGeo<T extends THREE.BufferGeometry>(g: T): T {
      fns.push(() => g.dispose());
      return g;
    },
    trackMat<T extends THREE.Material>(m: T): T {
      fns.push(() => m.dispose());
      return m;
    },
    trackTex<T extends THREE.Texture>(t: T): T {
      fns.push(() => t.dispose());
      return t;
    },
    add(fn: () => void) {
      fns.push(fn);
    },
    disposeAll() {
      for (let i = fns.length - 1; i >= 0; i--) {
        try {
          fns[i]();
        } catch {
          // ignore double-dispose
        }
      }
      fns.length = 0;
    },
  };
}

function stopColor(stops: string[], t: number, out = _color): THREE.Color {
  if (!stops.length) return out.set('#22D3EE');
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  _c0.set(stops[idx]);
  _c1.set(stops[Math.min(stops.length - 1, idx + 1)]);
  return out.copy(_c0).lerp(_c1, frac);
}

/** Shared additive Fresnel rim shell material for atmospheres, horizons & subtle inner volumes. */
function createFresnelMaterial(
  colorHex: string | THREE.Color,
  power = 2.6,
  intensity = 0.85,
  side: THREE.Side = THREE.FrontSide
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uPower: { value: power },
      uIntensity: { value: intensity },
      uTime: { value: 0 },
      uPulse: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uIntensity;
      uniform float uTime;
      uniform float uPulse;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
        float fresnel = pow(max(0.0, 1.0 - ndv), uPower);
        float shimmer = 1.0 + uPulse * sin(uTime * 2.2);
        gl_FragColor = vec4(uColor * fresnel * uIntensity * shimmer, fresnel * uIntensity);
      }
    `,
  });
}

/** Shared uniform updater so every pixel cloud reacts identically to the cursor at 120+ FPS. */
function syncCursorUniforms(
  uniforms: Record<string, THREE.IUniform>,
  params: HeroUpdateParams
): void {
  if (uniforms.uMouse && params.mouseWorld) uniforms.uMouse.value.copy(params.mouseWorld);
  if (uniforms.uMouseActive) uniforms.uMouseActive.value = params.mouseActive ?? 0;
  if (uniforms.uPointerNdc && params.pointerNdc) uniforms.uPointerNdc.value.copy(params.pointerNdc);
  if (uniforms.uPointerVel && params.pointerVel) uniforms.uPointerVel.value.copy(params.pointerVel);
  if (uniforms.uAspect && params.aspect) uniforms.uAspect.value = params.aspect;
}

function syncFilamentUniforms(
  mat: THREE.ShaderMaterial | null,
  time: number,
  opacity: number,
  params: HeroUpdateParams
): void {
  if (!mat) return;
  mat.uniforms.uTime.value = time;
  mat.uniforms.uOpacity.value = opacity;
  syncCursorUniforms(mat.uniforms, params);
}

/** Shared view-space silky magnetic cursor breeze + delicate stardust spotlight GLSL snippet. */
const CURSOR_INTERACTION_GLSL = /* glsl */ `
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float sparkBoost = clamp((aSize - 1.65) * 0.36, 0.0, 0.65);
  float velMag = dot(uPointerVel, uPointerVel);
  if (uMouseActive > 0.002 || velMag > 0.0001) {
    vec4 clip0 = projectionMatrix * mv;
    vec2 ndc = clip0.xy / max(0.25, clip0.w);
    vec2 dScreen = (ndc - uPointerNdc) * vec2(uAspect, 1.0);
    float sDist = length(dScreen);
    float nearF = uMouseActive * exp(-sDist * sDist * 5.2);
    float wideF = uMouseActive * exp(-sDist * sDist * 0.75);
    vec2 safeDir = sDist > 0.002 ? (dScreen / sDist) : vec2(0.0, 1.0);
    float depthScale = clamp(-mv.z * 0.07, 0.25, 0.95);
    // Gentle silky parting + velocity drift (never violent or jittery)
    vec2 pushXY = (safeDir * nearF * 0.024 + uPointerVel * (0.016 + wideF * 0.028)) * depthScale;
    mv.xy += pushXY;
    mv.z += nearF * 0.018 * depthScale;
    float energy = clamp(nearF * 0.55 + wideF * 0.16 + sqrt(velMag) * 0.09, 0.0, 0.75);
    vec3 prism = mix(vec3(0.8, 0.95, 1.0), vec3(1.0, 0.96, 0.86), 0.5 + 0.5 * sin(phaseVal + uTime * 1.4));
    outCol = mix(outCol, prism, clamp(energy * 0.32, 0.0, 0.42));
    sizeMul += nearF * 0.22 + wideF * 0.06;
    tw += energy * 0.28;
    sparkBoost = clamp(sparkBoost + nearF * 0.45 + wideF * 0.12, 0.0, 1.0);
  }
`;

/** Crisp 4K-ready HDR star-pixel fragment shader: squared-distance discard + fast polynomial halo + branched diffraction glint. */
const KINETIC_PIXEL_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSpark;
  uniform float uGlow;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float r2 = dot(uv, uv);
    if (r2 > 0.25) discard;
    float core = exp(-r2 * 48.0);
    float inv = max(0.0, 1.0 - r2 * 4.0);
    float halo = inv * inv * 0.44;
    float crossRay = 0.0;
    if (vSpark > 0.02) {
      vec2 auv = abs(uv);
      crossRay = (exp(-auv.y * 26.0) * exp(-auv.x * 5.2) + exp(-auv.x * 26.0) * exp(-auv.y * 5.2)) * 0.46 * vSpark;
    }
    float a = clamp((core * 1.24 + halo + crossRay) * vAlpha * uGlow, 0.0, 1.0);
    vec3 col = mix(vColor, vec3(1.0), core * 0.58 + crossRay * 0.42) * (1.16 + core * 1.35 + vSpark * 0.35);
    gl_FragColor = vec4(col, a);
  }
`;

export type PixelMotionMode =
  | 'breathe_synapse'
  | 'planet_spin'
  | 'portal_wave'
  | 'layers_scan'
  | 'timeline_flow'
  | 'heart_beat'
  | 'swirl'
  | 'galaxy_spin'
  | 'orbital_pulse'
  | 'static_shimmer';

/**
 * Uploads any high-density ShapeGeometry (particles + filaments) from morphShapes.ts
 * directly into WebGL buffers in exact `NODE_WORLD_SCALE` space (with `-p.y` flip),
 * driven 100% on GPU with distance-compensated `uDpr` pixel crispness.
 */
function createShapePixelCloud(
  shapeGeo: ShapeGeometry,
  opts: HeroBuildOptions,
  d: ReturnType<typeof makeDisposer>,
  motion: PixelMotionMode,
  options?: {
    filamentOpacity?: number;
    brightSparkRatio?: number;
    sizeBoost?: number;
  }
): {
  points: THREE.Points;
  filaments: THREE.LineSegments | null;
  pointMat: THREE.ShaderMaterial;
  filamentMat: THREE.ShaderMaterial | null;
} {
  const { particles, filaments } = shapeGeo;
  const total = particles.length;
  const step = opts.particleMultiplier >= 0.95 ? 1 : Math.max(1, Math.round(1 / Math.max(0.3, opts.particleMultiplier)));

  const sampledIndices: number[] = [];
  for (let i = 0; i < total; i++) {
    if (step === 1 || i % step === 0 || particles[i].size > 1.35) {
      sampledIndices.push(i);
    }
  }

  const count = sampledIndices.length;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const alphas = new Float32Array(count);
  const phases = new Float32Array(count);

  const rand = seededRand(13579 + total);
  const sparkRatio = options?.brightSparkRatio ?? 0.14;
  const sizeBoost = options?.sizeBoost ?? 1.0;

  for (let k = 0; k < count; k++) {
    const p = particles[sampledIndices[k]];
    pos[k * 3] = p.x * NODE_WORLD_SCALE;
    pos[k * 3 + 1] = -p.y * NODE_WORLD_SCALE;
    pos[k * 3 + 2] = p.z * NODE_WORLD_SCALE;

    stopColor(opts.stops, p.t, _color);
    if (rand() < sparkRatio) {
      _color.lerp(_cWhite, 0.58);
    }
    col[k * 3] = _color.r;
    col[k * 3 + 1] = _color.g;
    col[k * 3 + 2] = _color.b;

    sizes[k] = Math.max(0.75, p.size * 1.48 * sizeBoost);
    alphas[k] = Math.min(1, p.alpha * 1.08);
    phases[k] = p.t * 12.56 + rand() * 6.283;
  }

  const geo = d.trackGeo(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const modeId =
    motion === 'breathe_synapse'
      ? 1
      : motion === 'planet_spin'
        ? 2
        : motion === 'portal_wave'
          ? 3
          : motion === 'layers_scan'
            ? 4
            : motion === 'timeline_flow'
              ? 5
              : motion === 'heart_beat'
                ? 6
                : motion === 'galaxy_spin'
                  ? 7
                  : motion === 'orbital_pulse'
                    ? 8
                    : 0;

  const pointMat = d.trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 1.0 },
        uDpr: { value: 1.5 },
        uMode: { value: modeId },
        uMouse: { value: new THREE.Vector3() },
        uMouseActive: { value: 0 },
        uPointerNdc: { value: new THREE.Vector2() },
        uPointerVel: { value: new THREE.Vector2() },
        uAspect: { value: 1.77 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute float aPhase;
        attribute vec3 color;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSpark;
        uniform float uTime;
        uniform float uDpr;
        uniform float uMode;
        uniform vec3 uMouse;
        uniform float uMouseActive;
        uniform vec2 uPointerNdc;
        uniform vec2 uPointerVel;
        uniform float uAspect;

        vec3 rotY(vec3 v, float a) {
          float c = cos(a); float s = sin(a);
          return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
        }

        void main() {
          vec3 p = position;
          float tw = 0.78 + 0.22 * sin(uTime * 2.1 + aPhase);
          vec3 outCol = color;
          float sizeMul = 1.0;
          float phaseVal = aPhase;

          if (uMode > 0.5 && uMode < 1.5) {
            // Brain: subtle breathing + crisp traveling synaptic firing flashes
            p *= 1.0 + sin(uTime * 0.9) * 0.015;
            float wave = pow(max(0.0, sin(uTime * 2.8 - p.z * 1.4 + aPhase * 0.45)), 8.0);
            outCol = mix(outCol, vec3(1.0), wave * 0.65);
            tw = 0.72 + 0.28 * sin(uTime * 1.6 + aPhase) + wave * 0.55;
            sizeMul = 1.0 + wave * 0.45;
          } else if (uMode > 1.5 && uMode < 2.5) {
            // Planet: Keplerian differential rotation
            float rXZ = length(p.xz);
            float spinRate = rXZ > 2.75 ? (0.38 / pow(max(1.0, rXZ), 0.7)) : 0.16;
            p = rotY(p, uTime * spinRate);
          } else if (uMode > 2.5 && uMode < 3.5) {
            // Portal: liquid event-horizon ripple + hyperspace shimmer
            float r = length(p.xy);
            if (p.z < -0.3) {
              float zProg = fract(-p.z / 5.6 + uTime * 0.34);
              p.z = -zProg * 5.6;
              float ca = cos(0.35 * sin(uTime * 0.5));
              float sa = sin(0.35 * sin(uTime * 0.5));
              p.xy = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
              tw = smoothstep(0.0, 0.15, zProg) * smoothstep(1.0, 0.78, zProg) * 1.1;
            } else {
              p.z += sin(r * 4.2 - uTime * 4.0) * 0.08 * clamp(1.0 - r * 0.22, 0.0, 1.0);
              float pulse = pow(max(0.0, sin(uTime * 3.2 - r * 1.8 + aPhase * 0.3)), 5.0);
              outCol = mix(outCol, vec3(1.0), pulse * 0.42);
              sizeMul = 1.0 + pulse * 0.3;
            }
          } else if (uMode > 3.5 && uMode < 4.5) {
            // Layers (Strates): holographic scan wave rising across the 4 strata planes
            float scan = pow(max(0.0, sin(p.y * 1.75 - uTime * 2.2)), 6.0);
            outCol = mix(outCol, vec3(1.0), scan * 0.52);
            tw = 0.72 + scan * 0.48;
            sizeMul = 1.0 + scan * 0.35;
          } else if (uMode > 4.5 && uMode < 5.5) {
            // Timeline: glowing data pulses racing chronologically left-to-right
            float flow = pow(max(0.0, sin(p.x * 1.35 - uTime * 3.0 + aPhase * 0.2)), 6.0);
            outCol = mix(outCol, vec3(1.0), flow * 0.58);
            tw = 0.7 + flow * 0.55;
            sizeMul = 1.0 + flow * 0.45;
          } else if (uMode > 5.5 && uMode < 6.5) {
            // Heart: realistic ~72 BPM lub-dub double systole pulse
            float cyc = fract(uTime * 1.18);
            float lub = exp(-pow((cyc - 0.12) * 16.0, 2.0));
            float dub = 0.62 * exp(-pow((cyc - 0.31) * 18.0, 2.0));
            float beat = lub + dub;
            p *= 1.0 + beat * 0.085;
            outCol = mix(outCol, vec3(1.0, 0.85, 0.9), beat * 0.45);
            tw = 0.8 + beat * 0.55;
            sizeMul = 1.0 + beat * 0.32;
          } else if (uMode > 6.5 && uMode < 7.5) {
            // Galaxy: differential Keplerian galactic arm swirl
            float rXZ = length(p.xz);
            float omega = 0.14 / (0.45 + pow(rXZ, 0.55));
            p = rotY(p, uTime * omega);
          } else if (uMode > 7.5 && uMode < 8.5) {
            // Orbital / Atom quantum pulse
            float wave = pow(max(0.0, sin(uTime * 2.5 + length(p) * 1.5 - aPhase)), 5.0);
            outCol = mix(outCol, vec3(1.0), wave * 0.42);
            sizeMul = 1.0 + wave * 0.32;
          }

          ${CURSOR_INTERACTION_GLSL}

          vColor = outCol;
          vAlpha = aAlpha * tw;
          vSpark = sparkBoost;

          float distComp = 14.5 / pow(max(3.8, -mv.z), 0.66);
          gl_PointSize = clamp(aSize * sizeMul * uDpr * distComp, 1.35 * uDpr, 11.5 * uDpr);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: KINETIC_PIXEL_FRAG,
    })
  );

  const points = new THREE.Points(geo, pointMat);
  points.frustumCulled = false;

  let filamentLines: THREE.LineSegments | null = null;
  let filamentMat: THREE.ShaderMaterial | null = null;
  if (filaments.length > 0 && (options?.filamentOpacity ?? 0.25) > 0) {
    const fPos = new Float32Array(filaments.length * 6);
    const fCol = new Float32Array(filaments.length * 6);
    for (let i = 0; i < filaments.length; i++) {
      const f = filaments[i];
      const pa = particles[f.from];
      const pb = particles[f.to];
      if (!pa || !pb) continue;
      fPos[i * 6] = pa.x * NODE_WORLD_SCALE;
      fPos[i * 6 + 1] = -pa.y * NODE_WORLD_SCALE;
      fPos[i * 6 + 2] = pa.z * NODE_WORLD_SCALE;
      fPos[i * 6 + 3] = pb.x * NODE_WORLD_SCALE;
      fPos[i * 6 + 4] = -pb.y * NODE_WORLD_SCALE;
      fPos[i * 6 + 5] = pb.z * NODE_WORLD_SCALE;
      stopColor(opts.stops, pa.t, _color);
      fCol[i * 6] = _color.r;
      fCol[i * 6 + 1] = _color.g;
      fCol[i * 6 + 2] = _color.b;
      stopColor(opts.stops, pb.t, _color);
      fCol[i * 6 + 3] = _color.r;
      fCol[i * 6 + 4] = _color.g;
      fCol[i * 6 + 5] = _color.b;
    }
    const fGeo = d.trackGeo(new THREE.BufferGeometry());
    fGeo.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
    fGeo.setAttribute('color', new THREE.BufferAttribute(fCol, 3));
    filamentMat = d.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: options?.filamentOpacity ?? 0.24 },
          uMode: { value: modeId },
          uMouseActive: { value: 0 },
          uPointerNdc: { value: new THREE.Vector2() },
          uPointerVel: { value: new THREE.Vector2() },
          uAspect: { value: 1.77 },
        },
        vertexShader: /* glsl */ `
          attribute vec3 color;
          varying vec3 vColor;
          varying float vBoost;
          uniform float uTime;
          uniform float uMode;
          uniform float uMouseActive;
          uniform vec2 uPointerNdc;
          uniform vec2 uPointerVel;
          uniform float uAspect;
          vec3 rotY(vec3 v, float a) {
            float c = cos(a); float s = sin(a);
            return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
          }
          void main() {
            vec3 p = position;
            vec3 outCol = color;
            float phaseVal = (p.x + p.y + p.z) * 1.9;
            float tw = 1.0;
            float sizeMul = 1.0;
            float aSize = 1.5;
            if (uMode > 0.5 && uMode < 1.5) {
              p *= 1.0 + sin(uTime * 0.9) * 0.015;
            } else if (uMode > 1.5 && uMode < 2.5) {
              float rXZ = length(p.xz);
              p = rotY(p, uTime * (rXZ > 2.75 ? (0.38 / pow(max(1.0, rXZ), 0.7)) : 0.16));
            } else if (uMode > 5.5 && uMode < 6.5) {
              float cyc = fract(uTime * 1.18);
              float beat = exp(-pow((cyc - 0.12) * 16.0, 2.0)) + 0.62 * exp(-pow((cyc - 0.31) * 18.0, 2.0));
              p *= 1.0 + beat * 0.085;
            } else if (uMode > 6.5 && uMode < 7.5) {
              float rXZ = length(p.xz);
              p = rotY(p, uTime * (0.14 / (0.45 + pow(rXZ, 0.55))));
            }
            ${CURSOR_INTERACTION_GLSL}
            vColor = outCol;
            vBoost = tw;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying float vBoost;
          uniform float uOpacity;
          void main() {
            gl_FragColor = vec4(vColor * (0.95 + vBoost * 0.35), clamp(uOpacity * vBoost, 0.0, 0.9));
          }
        `,
      })
    );
    filamentLines = new THREE.LineSegments(fGeo, filamentMat);
    filamentLines.frustumCulled = false;
  }

  return { points, filaments: filamentLines, pointMat, filamentMat };
}

// ============================================================================
// 1. BRAIN — Dense Glowing 3D Pixel Cortex + Corpus Callosum + Synaptic Filaments
// ============================================================================
function buildBrain(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const shapeGeo = generateShapeGeometry('brain', 1);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'breathe_synapse', {
    filamentOpacity: 0.28,
    brightSparkRatio: 0.16,
    sizeBoost: 1.08,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  // Subtle glowing inner neural aura (never obscures the razor-sharp cortical pixels)
  const accent = new THREE.Color(opts.accent);
  const auraMat = d.trackMat(createFresnelMaterial(accent, 3.4, 0.28));
  const aura = new THREE.Mesh(d.trackGeo(new THREE.SphereGeometry(2.35, 32, 24)), auraMat);
  aura.scale.set(0.84, 0.76, 1.16);
  group.add(aura);

  return {
    group,
    defaultDistance: 10.2,
    defaultPitch: 0.18,
    centerY: 0,
    isScientific: false,
    caption: 'Cortex pixelisé haute définition — deux hémisphères, corps calleux, cervelet et ondes synaptiques.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      const g = (0.76 + glowIntensity * 0.82) * brightness;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = g;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.2 + glowIntensity * 0.24) * brightness, params);
      auraMat.uniforms.uTime.value = time;
      auraMat.uniforms.uIntensity.value = (0.18 + glowIntensity * 0.28) * brightness;
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 2. HEART — Sculpted Pixel Heart + Meridian Ribs + Pulsing Inner Core
// ============================================================================
function buildHeart(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const shapeGeo = generateShapeGeometry('heart', 1);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'heart_beat', {
    filamentOpacity: 0.26,
    brightSparkRatio: 0.18,
    sizeBoost: 1.08,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  const coreMat = d.trackMat(createFresnelMaterial('#fb7185', 2.4, 0.45));
  const coreSphere = new THREE.Mesh(d.trackGeo(new THREE.SphereGeometry(1.1, 28, 22)), coreMat);
  coreSphere.scale.set(1.15, 1.05, 0.75);
  group.add(coreSphere);

  return {
    group,
    defaultDistance: 9.6,
    defaultPitch: 0.12,
    centerY: 0.1,
    isScientific: false,
    caption: 'Cœur lumineux en pixels 3D — double battement cardiaque synchronisé.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      const cyc = (time * 1.18) % 1;
      const lub = Math.exp(-Math.pow((cyc - 0.12) * 16, 2));
      const dub = 0.62 * Math.exp(-Math.pow((cyc - 0.31) * 18, 2));
      const beat = lub + dub;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = (0.76 + glowIntensity * 0.82) * brightness;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.18 + beat * 0.26 + glowIntensity * 0.18) * brightness, params);
      coreSphere.scale.set(1.15 * (1 + beat * 0.12), 1.05 * (1 + beat * 0.12), 0.75 * (1 + beat * 0.12));
      coreMat.uniforms.uIntensity.value = (0.3 + beat * 0.68) * (0.6 + glowIntensity * 0.6) * brightness;
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 3. TORNADO — Violent Supercell Rankine Vortex + Lightning + 11.5k Kinetic Pixels
// ============================================================================
function buildTornado(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const cLow = stopColor(opts.stops, 0.12);
  const cHigh = stopColor(opts.stops, 0.78);
  const accent = new THREE.Color(opts.accent);

  const funnelShader = (radiusScale: number, opacity: number, speed: number) => {
    const radialSeg = Math.max(40, opts.detailSegments);
    const heightSeg = 54;
    const geo = d.trackGeo(new THREE.CylinderGeometry(1, 0.16, 6.4, radialSeg, heightSeg, true));
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const h = (y + 3.2) / 6.4;
      const flare = (0.22 + Math.pow(h, 2.25) * 2.5 + Math.sin(h * Math.PI) * 0.18) * radiusScale;
      const baseR = Math.hypot(x, z) || 1;
      const bendX = Math.sin(h * 3.8) * 0.45;
      const bendZ = Math.cos(h * 3.1) * 0.28;
      pos.setXYZ(i, (x / baseR) * flare + bendX, y, (z / baseR) * flare + bendZ);
    }
    geo.computeVertexNormals();

    const mat = d.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uSpeed: { value: speed },
          uOpacity: { value: opacity },
          uColorLow: { value: cLow.clone() },
          uColorHigh: { value: cHigh.clone() },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying float vH;
          uniform float uTime;
          uniform float uSpeed;
          void main() {
            vUv = uv;
            vH = clamp((position.y + 3.2) / 6.4, 0.0, 1.0);
            vec3 p = position;
            float whip = (1.0 - vH * 0.55) * 0.22;
            p.x += sin(uTime * 4.8 + vH * 7.5) * whip + cos(uTime * 8.6 - vH * 12.0) * 0.06;
            p.z += cos(uTime * 4.2 + vH * 7.0) * whip + sin(uTime * 7.9 + vH * 11.0) * 0.06;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec2 vUv;
          varying float vH;
          uniform float uTime;
          uniform float uSpeed;
          uniform float uOpacity;
          uniform vec3 uColorLow;
          uniform vec3 uColorHigh;

          float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float noise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
          }
          void main() {
            float angle = vUv.x * 6.28318;
            float swirl = angle * 5.0 - vH * 20.0 - uTime * uSpeed * (7.8 - vH * 3.8);
            float bands = 0.42 + 0.58 * sin(swirl);
            float turb = noise(vec2(vUv.x * 16.0 + uTime * uSpeed * 2.6, vH * 18.0 - uTime * 3.6));
            float edge = smoothstep(0.0, 0.08, vH) * smoothstep(1.0, 0.72, vH);
            float flash = pow(max(0.0, sin(uTime * 11.5 + vH * 9.0 + angle * 2.0)), 14.0) * 0.65;
            float alpha = (0.24 + 0.76 * bands) * (0.4 + 0.6 * turb) * edge * uOpacity + flash * edge * 0.35;
            vec3 col = mix(uColorLow, uColorHigh, vH * 0.8 + turb * 0.22) + vec3(0.82, 0.94, 1.0) * flash;
            gl_FragColor = vec4(col * (1.1 + bands * 0.65), alpha);
          }
        `,
      })
    );
    const mesh = new THREE.Mesh(geo, mat);
    group.add(mesh);
    return mat;
  };

  const innerMat = funnelShader(0.5, 0.52, 2.35);
  const midMat = funnelShader(0.95, 0.34, 1.75);

  // Mesocyclone storm anvil cap churning overhead
  const capMat = d.trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uColor1: { value: cLow.clone().multiplyScalar(0.75) },
        uColor2: { value: cHigh.clone() },
        uGlow: { value: 1.0 },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uTime;
        uniform vec3 uColor1;
        uniform vec3 uColor2;
        uniform float uGlow;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float a = atan(p.y, p.x);
          float swirl = 0.5 + 0.5 * sin(a * 6.0 + r * 10.0 - uTime * 4.2);
          float lightning = pow(max(0.0, sin(uTime * 10.5 + a * 3.0)), 18.0) * smoothstep(0.9, 0.15, r);
          float mask = smoothstep(1.0, 0.22, r) * smoothstep(0.05, 0.45, r);
          vec3 col = mix(uColor1, uColor2, swirl) + vec3(0.9, 0.96, 1.0) * lightning * 1.4;
          gl_FragColor = vec4(col * uGlow, (0.24 + swirl * 0.32 + lightning * 0.55) * mask);
        }
      `,
    })
  );
  const stormCap = new THREE.Mesh(d.trackGeo(new THREE.CircleGeometry(3.85, 64)), capMat);
  stormCap.rotation.x = Math.PI / 2;
  stormCap.position.set(Math.sin(3.8) * 0.45, 3.12, Math.cos(3.1) * 0.28);
  group.add(stormCap);

  // Violent orbital debris chunks (100% GPU-animated InstancedMesh — zero CPU matrix loop)
  const debrisCount = Math.round(360 * opts.particleMultiplier);
  const debGeo = d.trackGeo(new THREE.OctahedronGeometry(0.068, 0));
  const debTimeUniform = { value: 0 };
  const debMat = d.trackMat(
    new THREE.MeshStandardMaterial({
      color: cHigh.clone().lerp(_cWhite, 0.4),
      roughness: 0.35,
      metalness: 0.4,
      emissive: accent.clone().multiplyScalar(0.65),
      emissiveIntensity: 0.85,
    })
  );
  debMat.onBeforeCompile = (shader) => {
    shader.uniforms.uDebTime = debTimeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aDebOrbit;
        attribute float aDebScale;
        uniform float uDebTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float dH = fract(aDebOrbit.x + uDebTime * 0.0714 * aDebOrbit.z);
        float dAng = aDebOrbit.y + uDebTime * aDebOrbit.z * (3.4 - dH * 1.65);
        float dFlare = (0.26 + pow(dH, 2.15) * 2.6) * aDebOrbit.w;
        float bendX = sin(dH * 3.8) * 0.45 + sin(uDebTime * 4.8 + dH * 7.5) * (1.0 - dH * 0.55) * 0.22;
        float bendZ = cos(dH * 3.1) * 0.28 + cos(uDebTime * 4.2 + dH * 7.0) * (1.0 - dH * 0.55) * 0.22;
        float rotA = uDebTime * aDebOrbit.z * 1.4;
        float rc = cos(rotA); float rs = sin(rotA);
        transformed *= aDebScale;
        transformed = vec3(transformed.x * rc - transformed.z * rs, transformed.y, transformed.x * rs + transformed.z * rc);
        transformed += vec3(cos(dAng) * dFlare + bendX, -3.15 + dH * 6.3, sin(dAng) * dFlare + bendZ);`
      );
  };
  const rand = seededRand(5150);
  const dOrbit = new Float32Array(debrisCount * 4);
  const dScale = new Float32Array(debrisCount);
  for (let i = 0; i < debrisCount; i++) {
    dOrbit[i * 4] = rand();
    dOrbit[i * 4 + 1] = rand() * Math.PI * 2;
    dOrbit[i * 4 + 2] = 2.8 + rand() * 4.0;
    dOrbit[i * 4 + 3] = 0.8 + rand() * 0.82;
    dScale[i] = 0.45 + rand() * 1.15;
  }
  debGeo.setAttribute('aDebOrbit', new THREE.InstancedBufferAttribute(dOrbit, 4));
  debGeo.setAttribute('aDebScale', new THREE.InstancedBufferAttribute(dScale, 1));
  const debris = new THREE.InstancedMesh(debGeo, debMat, debrisCount);
  _dummy.position.set(0, 0, 0);
  _dummy.rotation.set(0, 0, 0);
  _dummy.scale.setScalar(1);
  _dummy.updateMatrix();
  for (let i = 0; i < debrisCount; i++) debris.setMatrixAt(i, _dummy.matrix);
  debris.instanceMatrix.needsUpdate = true;
  debris.frustumCulled = false;
  group.add(debris);

  // Jagged crackling storm lightning bolts
  const boltVerts: number[] = [];
  for (let b = 0; b < 8; b++) {
    const ba = (b / 8) * Math.PI * 2 + rand() * 0.4;
    let prev = new THREE.Vector3(Math.cos(ba) * 2.2, 3.05, Math.sin(ba) * 2.2);
    for (let s = 1; s <= 9; s++) {
      const f = 1 - s / 9;
      const r = (0.28 + Math.pow(f, 2.1) * 2.2) * (0.9 + rand() * 0.35);
      const a = ba + s * 0.42 + (rand() - 0.5) * 0.35;
      const next = new THREE.Vector3(
        Math.cos(a) * r + Math.sin(f * 3.8) * 0.45,
        -3.0 + f * 6.0,
        Math.sin(a) * r + Math.cos(f * 3.1) * 0.28
      );
      boltVerts.push(prev.x, prev.y, prev.z, next.x, next.y, next.z);
      prev = next;
    }
  }
  const boltGeo = d.trackGeo(new THREE.BufferGeometry());
  boltGeo.setAttribute('position', new THREE.Float32BufferAttribute(boltVerts, 3));
  const boltMat = d.trackMat(
    new THREE.LineBasicMaterial({
      color: '#e0f2fe',
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const bolts = new THREE.LineSegments(boltGeo, boltMat);
  group.add(bolts);

  // 11,500 GPU-driven Violent Kinetic Pixels (corkscrew Rankine vortex + violent ground suction dust burst)
  const vCount = Math.round(11500 * opts.particleMultiplier);
  const vData = new Float32Array(vCount * 4);
  const vCol = new Float32Array(vCount * 3);
  const vSiz = new Float32Array(vCount);
  const vDummy = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const isGroundBurst = i >= vCount * 0.78;
    const h0 = isGroundBurst ? rand() * 0.09 : rand();
    vData[i * 4] = h0;
    vData[i * 4 + 1] = rand() * Math.PI * 2;
    vData[i * 4 + 2] = isGroundBurst ? 1.4 + rand() * 2.8 : 0.72 + rand() * 0.72;
    vData[i * 4 + 3] = isGroundBurst ? -(1.5 + rand() * 1.3) : 0.9 + rand() * 1.75;
    _color.copy(cLow).lerp(cHigh, isGroundBurst ? 0.15 : h0);
    if (rand() < 0.2) _color.lerp(_cWhite, 0.74);
    vCol[i * 3] = _color.r;
    vCol[i * 3 + 1] = _color.g;
    vCol[i * 3 + 2] = _color.b;
    vSiz[i] = rand() < 0.12 ? 3.2 + rand() * 2.0 : 1.05 + rand() * 1.5;
  }
  const vGeo = d.trackGeo(new THREE.BufferGeometry());
  vGeo.setAttribute('position', new THREE.BufferAttribute(vDummy, 3));
  vGeo.setAttribute('aData', new THREE.BufferAttribute(vData, 4));
  vGeo.setAttribute('color', new THREE.BufferAttribute(vCol, 3));
  vGeo.setAttribute('aSize', new THREE.BufferAttribute(vSiz, 1));

  const vMat = d.trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 1.0 },
        uDpr: { value: 1.5 },
        uMouse: { value: new THREE.Vector3() },
        uMouseActive: { value: 0 },
        uPointerNdc: { value: new THREE.Vector2() },
        uPointerVel: { value: new THREE.Vector2() },
        uAspect: { value: 1.77 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aData;
        attribute float aSize;
        attribute vec3 color;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSpark;
        uniform float uTime;
        uniform float uDpr;
        uniform vec3 uMouse;
        uniform float uMouseActive;
        uniform vec2 uPointerNdc;
        uniform vec2 uPointerVel;
        uniform float uAspect;
        void main() {
          vec3 outCol = color;
          float h0 = aData.x;
          float ang0 = aData.y;
          float rScale = aData.z;
          float spd = aData.w;
          float sizeMul = 1.0;
          float phaseVal = ang0 + h0 * 6.283;
          float tw = 0.0;

          vec3 p;
          if (spd < 0.0) {
            float gSpd = abs(spd);
            float prog = fract(h0 * 4.0 + uTime * 0.48 * gSpd);
            float r = mix(3.4 * rScale * 0.42, 0.24, prog);
            float a = ang0 + uTime * (7.2 / (0.35 + r));
            p = vec3(cos(a) * r, -3.14 + pow(prog, 2.2) * 0.72, sin(a) * r);
            tw = sin(prog * 3.14159) * 0.94;
          } else {
            float h = fract(h0 + uTime * 0.3 * spd);
            float flare = (0.24 + pow(h, 2.22) * 2.55) * rScale;
            float a = ang0 + uTime * spd * (7.2 - h * 3.2) - h * 9.5;
            float whipX = sin(h * 3.8) * 0.45 + sin(uTime * 4.8 + h * 7.5) * (1.0 - h * 0.55) * 0.22;
            float whipZ = cos(h * 3.1) * 0.28 + cos(uTime * 4.2 + h * 7.0) * (1.0 - h * 0.55) * 0.22;
            p = vec3(cos(a) * flare + whipX, -3.18 + h * 6.38, sin(a) * flare + whipZ);
            tw = smoothstep(0.0, 0.08, h) * smoothstep(1.0, 0.82, h) * 0.96;
          }

          ${CURSOR_INTERACTION_GLSL}

          vColor = outCol;
          vAlpha = tw;
          vSpark = sparkBoost;

          float distComp = 14.5 / pow(max(3.8, -mv.z), 0.66);
          gl_PointSize = clamp(aSize * sizeMul * uDpr * distComp, 1.35 * uDpr, 11.5 * uDpr);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: KINETIC_PIXEL_FRAG,
    })
  );
  const vortexPixels = new THREE.Points(vGeo, vMat);
  vortexPixels.frustumCulled = false;
  group.add(vortexPixels);

  return {
    group,
    defaultDistance: 12.6,
    defaultPitch: 0.18,
    centerY: 0,
    isScientific: false,
    caption: 'Supercellule violente — vortex Rankine, éclairs et 11 500 pixels cinétiques.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      const glow = 0.65 + glowIntensity * 0.95;
      innerMat.uniforms.uTime.value = time;
      innerMat.uniforms.uOpacity.value = 0.54 * glow * brightness;
      midMat.uniforms.uTime.value = time;
      midMat.uniforms.uOpacity.value = 0.36 * glow * brightness;
      capMat.uniforms.uTime.value = time;
      capMat.uniforms.uGlow.value = (0.76 + glowIntensity * 0.76) * brightness;
      debMat.emissiveIntensity = 0.88 * brightness + glowIntensity * 0.6;
      vMat.uniforms.uTime.value = time;
      vMat.uniforms.uGlow.value = (0.78 + glowIntensity * 0.88) * brightness;
      vMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(vMat.uniforms, params);

      const boltSpike = Math.pow(Math.max(0, Math.sin(time * 13.7) * Math.sin(time * 5.3)), 6);
      boltMat.opacity = boltSpike * (0.55 + glowIntensity * 0.45);
      bolts.rotation.y = Math.floor(time * 2.2) * 1.4;
      debTimeUniform.value = time;
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 4. TORUS — Machined Titanium Tokamak Coils + 7.5k Poloidal Kinetic Pixels
// ============================================================================
function buildTorus(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const metalTex = d.trackTex(createBrushedMetalTexture(opts.anisotropy));
  const c1 = stopColor(opts.stops, 0.2);
  const c2 = stopColor(opts.stops, 0.75);
  const majorR = 148 * NODE_WORLD_SCALE; // 2.59 — exact match with computeNodeTarget3D('torus')
  const minorR = 54 * NODE_WORLD_SCALE; // 0.945

  const metalMat = d.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      metalness: 0.92,
      roughness: 0.24,
      map: metalTex,
      bumpMap: metalTex,
      bumpScale: 0.02,
      transparent: true,
      opacity: 0.42,
    })
  );
  const core = new THREE.Mesh(d.trackGeo(new THREE.TorusGeometry(majorR, minorR * 0.52, 28, 72)), metalMat);
  core.rotation.x = Math.PI / 2;
  group.add(core);

  // 12 Toroidal field coils wrapped around the tokamak
  const coilMat = d.trackMat(
    new THREE.MeshStandardMaterial({
      color: '#64748b',
      metalness: 0.88,
      roughness: 0.26,
      emissive: c1.clone().multiplyScalar(0.45),
      emissiveIntensity: 0.45,
    })
  );
  const coilGeo = d.trackGeo(new THREE.TorusGeometry(minorR * 1.18, 0.055, 12, 36));
  const coilGroup = new THREE.Group();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const m = new THREE.Mesh(coilGeo, coilMat);
    m.position.set(Math.cos(a) * majorR, 0, Math.sin(a) * majorR);
    m.rotation.y = -a;
    coilGroup.add(m);
  }
  group.add(coilGroup);

  // Base filament pixel coils from morphShapes
  const shapeGeo = generateShapeGeometry('torus', 1);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'orbital_pulse', {
    filamentOpacity: 0.26,
    brightSparkRatio: 0.16,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  // Extra 6,500 fast-racing GPU poloidal plasma pixels inside the tokamak
  const trRand = seededRand(9001);
  const trN = Math.round(6500 * opts.particleMultiplier);
  const trData = new Float32Array(trN * 4);
  const trCol = new Float32Array(trN * 3);
  const trSiz = new Float32Array(trN);
  const trDummy = new Float32Array(trN * 3);
  for (let i = 0; i < trN; i++) {
    trData[i * 4] = trRand() * Math.PI * 2;
    trData[i * 4 + 1] = trRand() * Math.PI * 2;
    trData[i * 4 + 2] = minorR * (0.58 + trRand() * 0.52);
    trData[i * 4 + 3] = 0.75 + trRand() * 1.25;
    _color.copy(c1).lerp(c2, trRand());
    if (trRand() < 0.24) _color.lerp(_cWhite, 0.7);
    trCol[i * 3] = _color.r;
    trCol[i * 3 + 1] = _color.g;
    trCol[i * 3 + 2] = _color.b;
    trSiz[i] = trRand() < 0.14 ? 3.2 + trRand() * 1.8 : 0.95 + trRand() * 1.3;
  }
  const trGeo = d.trackGeo(new THREE.BufferGeometry());
  trGeo.setAttribute('position', new THREE.BufferAttribute(trDummy, 3));
  trGeo.setAttribute('aData', new THREE.BufferAttribute(trData, 4));
  trGeo.setAttribute('color', new THREE.BufferAttribute(trCol, 3));
  trGeo.setAttribute('aSize', new THREE.BufferAttribute(trSiz, 1));
  const trMat = d.trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 1.0 },
        uDpr: { value: 1.5 },
        uMajor: { value: majorR },
        uMouse: { value: new THREE.Vector3() },
        uMouseActive: { value: 0 },
        uPointerNdc: { value: new THREE.Vector2() },
        uPointerVel: { value: new THREE.Vector2() },
        uAspect: { value: 1.77 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aData;
        attribute float aSize;
        attribute vec3 color;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSpark;
        uniform float uTime;
        uniform float uDpr;
        uniform float uMajor;
        uniform vec3 uMouse;
        uniform float uMouseActive;
        uniform vec2 uPointerNdc;
        uniform vec2 uPointerVel;
        uniform float uAspect;
        void main() {
          vec3 outCol = color;
          float phi = aData.x + uTime * aData.w * 0.95;
          float theta = aData.y + uTime * aData.w * 2.4;
          float rr = aData.z;
          float R = uMajor + rr * cos(theta);
          vec3 p = vec3(cos(phi) * R, rr * sin(theta), sin(phi) * R);
          float sizeMul = 1.0;
          float phaseVal = aData.x + aData.y;
          float tw = 0.65 + 0.35 * sin(uTime * 3.0 + aData.y);

          ${CURSOR_INTERACTION_GLSL}

          vColor = outCol;
          vAlpha = tw;
          vSpark = sparkBoost;

          float distComp = 14.5 / pow(max(3.8, -mv.z), 0.66);
          gl_PointSize = clamp(aSize * sizeMul * uDpr * distComp, 1.35 * uDpr, 11.5 * uDpr);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: KINETIC_PIXEL_FRAG,
    })
  );
  const torusPixels = new THREE.Points(trGeo, trMat);
  torusPixels.frustumCulled = false;
  group.add(torusPixels);

  return {
    group,
    defaultDistance: 10.6,
    defaultPitch: 0.42,
    centerY: 0,
    isScientific: false,
    caption: 'Tore tokamak hybride — bobines métalliques, filaments et plasma pixelisé.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      const g = (0.76 + glowIntensity * 0.88) * brightness;
      coilMat.emissiveIntensity = (0.35 + glowIntensity * 0.65) * brightness;
      coilGroup.rotation.y = time * 0.14;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = g;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.2 + glowIntensity * 0.25) * brightness, params);
      trMat.uniforms.uTime.value = time;
      trMat.uniforms.uGlow.value = g;
      trMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(trMat.uniforms, params);
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 5. PORTAL — Dimensional Pixel Stargate / Chrono-Astrolabe / Spacetime Rift
// ============================================================================
function buildPortal(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const c1 = stopColor(opts.stops, 0.15);
  const c2 = stopColor(opts.stops, 0.65);
  const style = opts.portalStyle;

  // High-density iconic 3D pixel portal (Stargate chevrons + tunnel / Hyperring astrolabe / Spacetime Rift)
  const shapeGeo = generateShapeGeometry('portal', 1, opts.atomStyle, opts.dnaStyle, opts.blackHoleStyle, opts.planetStyle, opts.galaxyStyle, style);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'portal_wave', {
    filamentOpacity: 0.34,
    brightSparkRatio: 0.18,
    sizeBoost: 1.1,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  // Additional sci-fi sacred-geometry rotating mandala runes for Stargate & Hyperring (Doctor Strange / Sci-Fi flair!)
  const runeRings: THREE.LineSegments[] = [];
  if (style === 'stargate' || style === 'hyperring') {
    const runeConfigs = [
      { r: 2.55, sides: 8, color: c1 },
      { r: 2.08, sides: 12, color: c2 },
      { r: 1.38, sides: 6, color: new THREE.Color('#fde68a') },
    ];
    for (const rc of runeConfigs) {
      const verts: number[] = [];
      for (let i = 0; i < rc.sides; i++) {
        const a0 = (i / rc.sides) * Math.PI * 2;
        const a1 = ((i + 1) / rc.sides) * Math.PI * 2;
        const a2 = ((i + 3) / rc.sides) * Math.PI * 2;
        verts.push(
          Math.cos(a0) * rc.r, Math.sin(a0) * rc.r, 0.08,
          Math.cos(a1) * rc.r, Math.sin(a1) * rc.r, 0.08,
          Math.cos(a0) * rc.r, Math.sin(a0) * rc.r, 0.08,
          Math.cos(a2) * rc.r, Math.sin(a2) * rc.r, 0.08
        );
      }
      const rGeo = d.trackGeo(new THREE.BufferGeometry());
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      const rMat = d.trackMat(
        new THREE.LineBasicMaterial({
          color: rc.color,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const rLines = new THREE.LineSegments(rGeo, rMat);
      group.add(rLines);
      runeRings.push(rLines);
    }
  }

  // Extra 4,500 rushing hyperspace streaks streaming into/out of the dimensional portal
  const pRand = seededRand(4044 + style.length * 101);
  const pN = Math.round(4500 * opts.particleMultiplier);
  const pData = new Float32Array(pN * 4);
  const pCol = new Float32Array(pN * 3);
  const pSiz = new Float32Array(pN);
  const pDummy = new Float32Array(pN * 3);
  for (let i = 0; i < pN; i++) {
    pData[i * 4] = pRand();
    pData[i * 4 + 1] = pRand() * Math.PI * 2;
    pData[i * 4 + 2] = style === 'rift' ? (pRand() - 0.5) * 2.0 : 0.45 + pRand() * 0.72;
    pData[i * 4 + 3] = 0.7 + pRand() * 1.25;
    _color.copy(c1).lerp(c2, pRand());
    if (pRand() < 0.25) _color.lerp(_cWhite, 0.75);
    pCol[i * 3] = _color.r;
    pCol[i * 3 + 1] = _color.g;
    pCol[i * 3 + 2] = _color.b;
    pSiz[i] = pRand() < 0.14 ? 3.2 + pRand() * 1.8 : 0.95 + pRand() * 1.35;
  }
  const pGeo = d.trackGeo(new THREE.BufferGeometry());
  pGeo.setAttribute('position', new THREE.BufferAttribute(pDummy, 3));
  pGeo.setAttribute('aData', new THREE.BufferAttribute(pData, 4));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSiz, 1));
  const pMode = style === 'rift' ? 2 : style === 'hyperring' ? 1 : 0;
  const pMat = d.trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 1.0 },
        uDpr: { value: 1.5 },
        uMode: { value: pMode },
        uMouse: { value: new THREE.Vector3() },
        uMouseActive: { value: 0 },
        uPointerNdc: { value: new THREE.Vector2() },
        uPointerVel: { value: new THREE.Vector2() },
        uAspect: { value: 1.77 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aData;
        attribute float aSize;
        attribute vec3 color;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSpark;
        uniform float uTime;
        uniform float uDpr;
        uniform float uMode;
        uniform vec3 uMouse;
        uniform float uMouseActive;
        uniform vec2 uPointerNdc;
        uniform vec2 uPointerVel;
        uniform float uAspect;
        void main() {
          vec3 outCol = color;
          float prog = fract(aData.x + uTime * 0.28 * aData.w);
          vec3 p;
          if (uMode > 1.5) {
            float ny = prog * 2.0 - 1.0;
            float w = pow(max(0.0, 1.0 - ny * ny), 0.72) * 1.35;
            p = vec3(aData.y * 0.18 * sin(ny * 6.0 + uTime * 3.0) + aData.z * w, ny * 3.65, sin(uTime * 2.5 + aData.y) * 0.75 * (1.0 - abs(ny)));
          } else if (uMode > 0.5) {
            float r = 1.65 + aData.z * 1.85;
            float a = aData.y + uTime * aData.w * 1.3;
            float tilt = (aData.x - 0.5) * 2.4;
            p = vec3(cos(a) * r, sin(a) * r * cos(tilt), sin(a) * r * sin(tilt));
          } else {
            float r = mix(2.75, 0.28, prog) * aData.z;
            float a = aData.y + uTime * aData.w * 1.9 + prog * 6.5;
            float z = 0.2 - prog * 5.8;
            p = vec3(cos(a) * r, sin(a) * r, z);
          }
          float sizeMul = 1.0;
          float phaseVal = aData.y + aData.x * 6.283;
          float tw = smoothstep(0.0, 0.16, prog) * smoothstep(1.0, 0.72, prog);

          ${CURSOR_INTERACTION_GLSL}

          vColor = outCol;
          vAlpha = tw;
          vSpark = sparkBoost;

          float distComp = 14.5 / pow(max(3.8, -mv.z), 0.66);
          gl_PointSize = clamp(aSize * sizeMul * uDpr * distComp, 1.35 * uDpr, 11.5 * uDpr);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: KINETIC_PIXEL_FRAG,
    })
  );
  const portalPixels = new THREE.Points(pGeo, pMat);
  portalPixels.frustumCulled = false;
  group.add(portalPixels);

  return {
    group,
    defaultDistance: 11.2,
    defaultPitch: 0.16,
    centerY: 0,
    isScientific: false,
    caption:
      style === 'hyperring'
        ? 'Chrono-Astrolabe dimensionnel — anneaux sacrés gyroscopiques et cœur singulier en pixels 3D.'
        : style === 'rift'
          ? 'Faille spatio-temporelle verticale — rideau dimensionnel et décharge de pixels énergétiques.'
          : 'Portail tridimensionnel Stargate — chevrons, runes géométriques et tunnel hyperespace en pixels 3D.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      const g = (0.76 + glowIntensity * 0.88) * brightness;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = g;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.24 + glowIntensity * 0.28) * brightness, params);
      pMat.uniforms.uTime.value = time;
      pMat.uniforms.uGlow.value = g;
      pMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(pMat.uniforms, params);
      runeRings.forEach((rg, idx) => {
        const dir = idx % 2 === 0 ? 1 : -1;
        if (style === 'hyperring') {
          rg.rotation.set(time * 0.24 * dir, time * 0.32 * (idx + 1) * 0.4, time * 0.18);
        } else {
          rg.rotation.z = time * (0.22 + idx * 0.14) * dir;
        }
        rg.scale.setScalar(1 + Math.sin(time * 2.2 + idx * 1.1) * 0.025);
        (rg.material as THREE.LineBasicMaterial).opacity = (0.3 + glowIntensity * 0.38) * brightness;
      });
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 6. PLANET — 8 Distinct High-Density Pixel Worlds + Atmospheric Halo
// ============================================================================
function buildPlanet(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const style = opts.planetStyle === 'saturn' ? 'ringed' : opts.planetStyle === 'jupiter' ? 'gas' : opts.planetStyle;

  const shapeGeo = generateShapeGeometry('planet', 1, opts.atomStyle, opts.dnaStyle, opts.blackHoleStyle, style, opts.galaxyStyle, opts.portalStyle);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, style === 'binary' ? 'swirl' : 'planet_spin', {
    filamentOpacity: 0.26,
    brightSparkRatio: 0.15,
    sizeBoost: 1.05,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  // Subtle atmospheric Fresnel glow matching exact sphere size (never opaque, lets all 8.6k pixels shine!)
  let atmo: THREE.Mesh | null = null;
  let atmoMat: THREE.ShaderMaterial | null = null;
  if (style !== 'binary') {
    const atmoColorMap: Record<string, string> = {
      rocky: '#93c5fd',
      gas: '#fdba74',
      ice: '#7dd3fc',
      volcanic: '#fb923c',
      ocean: '#38bdf8',
      ringed: '#fde68a',
      dyson: '#fef08a',
    };
    const rWorld = (style === 'dyson' ? 96 : style === 'gas' ? 152 : style === 'ringed' ? 134 : 148) * NODE_WORLD_SCALE;
    atmoMat = d.trackMat(createFresnelMaterial(atmoColorMap[style] || '#38bdf8', 3.4, 0.36));
    atmo = new THREE.Mesh(d.trackGeo(new THREE.SphereGeometry(rWorld * 1.04, 32, 24)), atmoMat);
    if (style === 'gas') atmo.scale.y = 0.93;
    group.add(atmo);
  }

  const captions: Record<string, string> = {
    ringed: 'Saturne en pixels 3D — division de Cassini, tempête et lunes bergères.',
    gas: 'Géante gazeuse en pixels 3D — bandes convectives, Grande Tache Rouge et aurores polaires.',
    rocky: 'Planète rocheuse en pixels 3D — reliefs, cratères d’impact et ceinture d’astéroïdes.',
    ice: 'Monde glacé en pixels 3D — banquise fracturée et panaches cryovolcaniques.',
    volcanic: 'Planète volcanique en pixels 3D — croûte fissurée de magma incandescent.',
    ocean: 'Monde océanique en pixels 3D — océans, archipels et cyclones atmosphériques.',
    dyson: 'Sphère de Dyson en pixels 3D — étoile centrale et anneaux collecteurs orbitaux.',
    binary: 'Système binaire en pixels 3D — deux mondes jumelés reliés par un pont de plasma.',
  };

  return {
    group,
    defaultDistance: 11.4,
    defaultPitch: style === 'ringed' ? 0.28 : 0.22,
    centerY: 0,
    isScientific: style !== 'dyson',
    caption: captions[style] || captions.ringed,
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      const g = (0.76 + glowIntensity * 0.84) * brightness;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = g;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.2 + glowIntensity * 0.24) * brightness, params);
      if (atmoMat) {
        atmoMat.uniforms.uTime.value = time;
        atmoMat.uniforms.uIntensity.value = (0.22 + glowIntensity * 0.38) * brightness;
      }
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 7. GALAXY — Volumetric Stardust Pixels (Spiral / Barred / Hoag Ring)
// ============================================================================
function buildGalaxy(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const style = opts.galaxyStyle;
  const shapeGeo = generateShapeGeometry('galaxy', 1, opts.atomStyle, opts.dnaStyle, opts.blackHoleStyle, opts.planetStyle, style, opts.portalStyle);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'galaxy_spin', {
    brightSparkRatio: 0.18,
    sizeBoost: 1.06,
  });
  group.add(cloud.points);

  const softTex = d.trackTex(createSoftDiscTexture());
  const bulgeMat = d.trackMat(
    new THREE.SpriteMaterial({
      map: softTex,
      color: '#fff1cc',
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const bulge = new THREE.Sprite(bulgeMat);
  bulge.scale.set(style === 'ring' ? 2.8 : 4.1, style === 'ring' ? 2.4 : 2.8, 1);
  group.add(bulge);

  return {
    group,
    defaultDistance: 12.0,
    defaultPitch: 0.5,
    centerY: 0,
    isScientific: true,
    caption:
      style === 'ring'
        ? 'Objet de Hoag — noyau dense doré entouré d’un anneau d’étoiles bleues.'
        : style === 'barred'
          ? 'Galaxie spirale barrée — barre stellaire centrale et deux grands bras.'
          : 'Galaxie spirale à 4 bras — rotation différentielle et nébuleuses en pixels 3D.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = (0.78 + glowIntensity * 0.82) * brightness;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      bulgeMat.opacity = (0.35 + glowIntensity * 0.35) * brightness;
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 8. BLACK HOLE — Hybrid 3D Event Horizon + Doppler Disk + 6 Style Pixel Fields
// ============================================================================
function buildBlackHole(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const st = opts.blackHoleStyle === 'gargantua' ? 'supermassive' : opts.blackHoleStyle === 'void' ? 'abyssal' : opts.blackHoleStyle;

  const isAbyss = st === 'abyssal';
  const isKerr = st === 'kerr';
  const isQuasar = st === 'quasar';
  const isLens = st === 'lens';
  const isSchwarz = st === 'schwarzschild';

  const hotColor = isKerr ? '#e0f2fe' : isAbyss ? '#94a3b8' : isLens ? '#fef08a' : '#fff7ed';
  const midColor = isKerr ? '#38bdf8' : isAbyss ? '#6366f1' : isQuasar ? '#a78bfa' : isLens ? '#22d3ee' : '#f97316';
  const outerColor = isKerr ? '#1d4ed8' : isAbyss ? '#1e1b4b' : isQuasar ? '#ec4899' : '#9a3412';

  const bhRadius = isQuasar ? 0.96 : isAbyss ? 1.15 : isSchwarz ? 1.2 : 1.05;

  // Pitch-black 3D Event Horizon sphere + razor-thin photon ring
  group.add(new THREE.Mesh(d.trackGeo(new THREE.SphereGeometry(bhRadius, 48, 48)), d.trackMat(new THREE.MeshBasicMaterial({ color: '#000000' }))));
  const photonMat = d.trackMat(createFresnelMaterial(hotColor, 5.4, 1.3));
  group.add(new THREE.Mesh(d.trackGeo(new THREE.SphereGeometry(bhRadius * 1.08, 48, 48)), photonMat));

  // GLSL Relativistic Accretion Shader Disk(s) tailored to each of the 6 variants
  const makeAccretionShader = (tiltX: number, tiltZ: number, innerR: number, outerR: number, alphaScale: number) => {
    const geo = d.trackGeo(new THREE.RingGeometry(innerR, outerR, 128, 6));
    const mat = d.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uHot: { value: new THREE.Color(hotColor) },
          uMid: { value: new THREE.Color(midColor) },
          uOuter: { value: new THREE.Color(outerColor) },
          uInner: { value: innerR },
          uOuterR: { value: outerR },
          uAlpha: { value: alphaScale },
        },
        vertexShader: /* glsl */ `varying vec3 vLocal; void main() { vLocal = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          varying vec3 vLocal;
          uniform float uTime;
          uniform vec3 uHot;
          uniform vec3 uMid;
          uniform vec3 uOuter;
          uniform float uInner;
          uniform float uOuterR;
          uniform float uAlpha;

          float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float noise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
          }
          void main() {
            float r = length(vLocal.xy);
            float t = clamp((r - uInner) / max(0.001, uOuterR - uInner), 0.0, 1.0);
            float a = atan(vLocal.y, vLocal.x);
            float omega = uTime * (1.8 / (0.4 + t * 1.4));
            float spiral = a + log(r + 0.2) * 5.2 - omega;
            float n1 = noise(vec2(spiral * 2.5, t * 14.0));
            float density = (0.35 + 0.65 * n1) * (0.45 + 0.55 * sin(t * 22.0 + n1 * 4.0));
            float doppler = 0.72 + 0.58 * clamp(-vLocal.x / max(0.5, uOuterR * 0.65), -1.0, 1.0);
            float fade = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.16, t);
            vec3 col = mix(uHot, uMid, smoothstep(0.0, 0.38, t));
            col = mix(col, uOuter, smoothstep(0.32, 0.92, t));
            gl_FragColor = vec4(col * (1.15 * doppler + (1.0 - t) * 0.6), fade * density * uAlpha);
          }
        `,
      })
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.set(tiltX, 0, tiltZ);
    group.add(mesh);
    return mat;
  };

  const diskMats: THREE.ShaderMaterial[] = [];
  if (isKerr) {
    diskMats.push(makeAccretionShader(Math.PI / 2 - 0.38, 0.15, bhRadius * 1.15, 4.6, 0.62));
    diskMats.push(makeAccretionShader(Math.PI / 2 + 0.31, -0.15, bhRadius * 1.25, 4.3, 0.5));
  } else if (isLens) {
    diskMats.push(makeAccretionShader(0.08, 0.05, bhRadius * 1.1, 2.8, 0.62));
    diskMats.push(makeAccretionShader(-0.22, 0.14, bhRadius * 1.8, 4.3, 0.45));
  } else if (!isAbyss) {
    diskMats.push(makeAccretionShader(Math.PI / 2 - 0.16, 0, bhRadius * 1.15, 4.9, 0.68));
    diskMats.push(makeAccretionShader(0.18, 0, bhRadius * 1.08, bhRadius * 2.35, 0.5));
  }

  // Quasar twin polar plasma jets
  const jetMats: THREE.ShaderMaterial[] = [];
  if (isQuasar) {
    for (const dir of [-1, 1] as const) {
      const jm = d.trackMat(
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#c4b5fd') }, uGlow: { value: 1.0 } },
          vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
          fragmentShader: /* glsl */ `
            varying vec2 vUv;
            uniform float uTime;
            uniform vec3 uColor;
            uniform float uGlow;
            void main(){
              float fade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
              float stream = 0.55 + 0.45 * sin(vUv.y * 28.0 - uTime * 9.0 + vUv.x * 12.0);
              gl_FragColor = vec4(uColor * (1.1 + stream * 0.8), fade * stream * 0.42 * uGlow);
            }
          `,
        })
      );
      jetMats.push(jm);
      const jet = new THREE.Mesh(d.trackGeo(new THREE.CylinderGeometry(0.65, 0.1, 4.8, 24, 16, true)), jm);
      jet.position.y = dir * (bhRadius + 2.35);
      if (dir < 0) jet.rotation.x = Math.PI;
      group.add(jet);
    }
  }

  // 8,800 Style-Authentic Relativistic GPU Stardust Pixels (from generateBlackHoleGeometry) with Keplerian Doppler Spin!
  const shapeGeo = generateShapeGeometry('blackhole', 1, opts.atomStyle, opts.dnaStyle, st, opts.planetStyle, opts.galaxyStyle, opts.portalStyle);
  const { particles, filaments } = shapeGeo;
  const bhN = particles.length;
  const bhPos = new Float32Array(bhN * 3);
  const bhCol = new Float32Array(bhN * 3);
  const bhSiz = new Float32Array(bhN);
  const bhMeta = new Float32Array(bhN * 3); // (alpha, phase, spinWeight)
  const rand = seededRand(919);

  _cMid.set(midColor);
  _cOuter.set(outerColor);
  for (let i = 0; i < bhN; i++) {
    const p = particles[i];
    const x = p.x * NODE_WORLD_SCALE;
    const y = -p.y * NODE_WORLD_SCALE;
    const z = p.z * NODE_WORLD_SCALE;
    bhPos[i * 3] = x;
    bhPos[i * 3 + 1] = y;
    bhPos[i * 3 + 2] = z;

    _color.set(hotColor).lerp(_cMid, Math.min(1, p.t * 1.15));
    if (p.t > 0.6) _color.lerp(_cOuter, (p.t - 0.6) * 1.4);
    if (rand() < 0.16) _color.lerp(_cWhite, 0.62);
    bhCol[i * 3] = _color.r;
    bhCol[i * 3 + 1] = _color.g;
    bhCol[i * 3 + 2] = _color.b;

    bhSiz[i] = Math.max(0.85, p.size * 1.5);
    bhMeta[i * 3] = Math.min(1, p.alpha * 1.08);
    bhMeta[i * 3 + 1] = rand() * 6.283;
    const rXZ = Math.hypot(x, z);
    bhMeta[i * 3 + 2] = isQuasar && Math.abs(y) > 1.0 ? -1.0 : isLens ? 0.25 : 0.7 / (0.35 + Math.pow(Math.max(0.5, rXZ), 0.75));
  }
  const bhGeo = d.trackGeo(new THREE.BufferGeometry());
  bhGeo.setAttribute('position', new THREE.BufferAttribute(bhPos, 3));
  bhGeo.setAttribute('color', new THREE.BufferAttribute(bhCol, 3));
  bhGeo.setAttribute('aSize', new THREE.BufferAttribute(bhSiz, 1));
  bhGeo.setAttribute('aMeta', new THREE.BufferAttribute(bhMeta, 3));

  const bhPixelMat = d.trackMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 1.0 },
        uDpr: { value: 1.5 },
        uHot: { value: new THREE.Color(hotColor) },
        uMouse: { value: new THREE.Vector3() },
        uMouseActive: { value: 0 },
        uPointerNdc: { value: new THREE.Vector2() },
        uPointerVel: { value: new THREE.Vector2() },
        uAspect: { value: 1.77 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute vec3 aMeta;
        attribute vec3 color;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSpark;
        uniform float uTime;
        uniform float uDpr;
        uniform vec3 uHot;
        uniform vec3 uMouse;
        uniform float uMouseActive;
        uniform vec2 uPointerNdc;
        uniform vec2 uPointerVel;
        uniform float uAspect;

        void main() {
          vec3 p = position;
          float spin = aMeta.z;
          if (spin > 0.0) {
            float a = uTime * spin;
            float c = cos(a); float s = sin(a);
            p = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
          } else {
            float dir = sign(p.y);
            float f = fract((abs(p.y) - 1.1) / 5.4 + uTime * 0.48);
            p.y = dir * (1.1 + f * 5.4);
            float c = cos(uTime * 2.2); float s = sin(uTime * 2.2);
            p.xz = vec2(p.x * c - p.z * s, p.x * s + p.z * c);
          }

          float doppler = clamp(-p.x / 3.2, -0.45, 0.72);
          vec3 outCol = mix(color, uHot + vec3(0.22), max(0.0, doppler * 0.56));
          float tw = aMeta.x * (0.78 + 0.22 * sin(uTime * 2.0 + aMeta.y)) * clamp(0.8 + doppler * 0.44, 0.35, 1.18);
          float sizeMul = 0.92 + max(0.0, doppler) * 0.4;
          float phaseVal = aMeta.y;

          ${CURSOR_INTERACTION_GLSL}

          vColor = outCol;
          vAlpha = tw;
          vSpark = sparkBoost;

          float distComp = 14.5 / pow(max(3.8, -mv.z), 0.66);
          gl_PointSize = clamp(aSize * sizeMul * uDpr * distComp, 1.35 * uDpr, 11.5 * uDpr);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: KINETIC_PIXEL_FRAG,
    })
  );
  const bhPixels = new THREE.Points(bhGeo, bhPixelMat);
  bhPixels.frustumCulled = false;
  group.add(bhPixels);

  let bhFilamentsMat: THREE.ShaderMaterial | null = null;
  if (filaments.length > 0 && !isQuasar) {
    const fPos = new Float32Array(filaments.length * 6);
    const fSpin = new Float32Array(filaments.length * 2);
    for (let i = 0; i < filaments.length; i++) {
      const f = filaments[i];
      const pa = particles[f.from];
      const pb = particles[f.to];
      if (!pa || !pb) continue;
      const ax = pa.x * NODE_WORLD_SCALE;
      const ay = -pa.y * NODE_WORLD_SCALE;
      const az = pa.z * NODE_WORLD_SCALE;
      const bx = pb.x * NODE_WORLD_SCALE;
      const by = -pb.y * NODE_WORLD_SCALE;
      const bz = pb.z * NODE_WORLD_SCALE;
      fPos[i * 6] = ax;
      fPos[i * 6 + 1] = ay;
      fPos[i * 6 + 2] = az;
      fPos[i * 6 + 3] = bx;
      fPos[i * 6 + 4] = by;
      fPos[i * 6 + 5] = bz;
      fSpin[i * 2] = isLens ? 0.25 : 0.7 / (0.35 + Math.pow(Math.max(0.5, Math.hypot(ax, az)), 0.75));
      fSpin[i * 2 + 1] = isLens ? 0.25 : 0.7 / (0.35 + Math.pow(Math.max(0.5, Math.hypot(bx, bz)), 0.75));
    }
    const fGeo = d.trackGeo(new THREE.BufferGeometry());
    fGeo.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
    fGeo.setAttribute('aSpin', new THREE.BufferAttribute(fSpin, 1));
    bhFilamentsMat = d.trackMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(midColor) },
          uOpacity: { value: 0.18 },
          uMouseActive: { value: 0 },
          uPointerNdc: { value: new THREE.Vector2() },
          uPointerVel: { value: new THREE.Vector2() },
          uAspect: { value: 1.77 },
        },
        vertexShader: /* glsl */ `
          attribute float aSpin;
          varying float vBoost;
          uniform float uTime;
          uniform float uMouseActive;
          uniform vec2 uPointerNdc;
          uniform vec2 uPointerVel;
          uniform float uAspect;
          void main() {
            float a = uTime * aSpin;
            float c = cos(a); float s = sin(a);
            vec3 p = vec3(position.x * c + position.z * s, position.y, -position.x * s + position.z * c);
            vec3 outCol = vec3(1.0);
            float phaseVal = (p.x + p.y + p.z) * 1.5;
            float tw = 1.0;
            float sizeMul = 1.0;
            float aSize = 1.4;
            ${CURSOR_INTERACTION_GLSL}
            vBoost = tw;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          varying float vBoost;
          uniform vec3 uColor;
          uniform float uOpacity;
          void main() {
            gl_FragColor = vec4(uColor * (0.95 + vBoost * 0.25), clamp(uOpacity * vBoost, 0.0, 0.75));
          }
        `,
      })
    );
    const bhFilaments = new THREE.LineSegments(fGeo, bhFilamentsMat);
    bhFilaments.frustumCulled = false;
    group.add(bhFilaments);
  }

  return {
    group,
    defaultDistance: 12.2,
    defaultPitch: isAbyss ? 0.34 : isLens ? 0.1 : 0.24,
    centerY: isAbyss ? -0.55 : 0,
    isScientific: true,
    caption: isQuasar
      ? 'Quasar relativiste — disque d’accrétion, jets polaires et pixels képlériens.'
      : isAbyss
        ? 'Puits gravitationnel hyperbolique et pixels entraînés dans la singularité.'
        : isLens
          ? 'Lentille gravitationnelle — anneaux d’Einstein multiples en 3D et pixels.'
          : 'Trou noir hybride 3D + pixels — horizon des événements, effet Doppler et anneau d’Einstein.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      const g = (0.78 + glowIntensity * 0.88) * brightness;
      diskMats.forEach((dm, i) => {
        dm.uniforms.uTime.value = time * (i % 2 === 0 ? 1 : -0.75);
        dm.uniforms.uAlpha.value = (isAbyss ? 0.48 : 0.65) * g;
      });
      photonMat.uniforms.uIntensity.value = (1.25 + glowIntensity * 0.95) * brightness;
      bhPixelMat.uniforms.uTime.value = time;
      bhPixelMat.uniforms.uGlow.value = g;
      bhPixelMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(bhPixelMat.uniforms, params);
      syncFilamentUniforms(bhFilamentsMat, time, (0.14 + glowIntensity * 0.18) * brightness, params);
      jetMats.forEach((jm) => {
        jm.uniforms.uTime.value = time;
        jm.uniforms.uGlow.value = g;
      });
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 9. ATOM — Hybrid Luminous Nucleon Core + All 4 Styles in 8.5k GPU Pixels
// ============================================================================
function buildAtom(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const c1 = stopColor(opts.stops, 0.2);
  const c2 = stopColor(opts.stops, 0.72);

  // Sculpted 3D Nucleus cluster (protons + neutrons)
  const nucMatA = d.trackMat(new THREE.MeshPhysicalMaterial({ color: c1, roughness: 0.22, clearcoat: 0.8, emissive: c1, emissiveIntensity: 0.75 }));
  const nucMatB = d.trackMat(new THREE.MeshPhysicalMaterial({ color: '#e2e8f0', metalness: 0.55, roughness: 0.25 }));
  const nucGeo = d.trackGeo(new THREE.SphereGeometry(0.16, 18, 14));
  const nuc = new THREE.Group();
  const rand = seededRand(11);
  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(nucGeo, i % 2 === 0 ? nucMatA : nucMatB);
    m.position.set((rand() - 0.5) * 0.38, (rand() - 0.5) * 0.38, (rand() - 0.5) * 0.38);
    nuc.add(m);
  }
  group.add(nuc);

  // Full 8,400+ pixel cloud & filaments for the selected AtomStyle (bohr / quantum / rutherford / fusion)
  const shapeGeo = generateShapeGeometry('atom', 1, opts.atomStyle, opts.dnaStyle, opts.blackHoleStyle, opts.planetStyle, opts.galaxyStyle, opts.portalStyle);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'orbital_pulse', {
    filamentOpacity: 0.28,
    brightSparkRatio: 0.18,
    sizeBoost: 1.08,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  // Fast orbiting 3D electrons on non-quantum modes for crisp 3D + pixel contrast
  const electrons: Array<{ mesh: THREE.Mesh; r: number; speed: number; tiltX: number; tiltZ: number; phase: number }> = [];
  if (opts.atomStyle !== 'quantum') {
    const eMat = d.trackMat(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    const eGeo = d.trackGeo(new THREE.SphereGeometry(0.085, 12, 10));
    const shellRadii = [72, 136, 202, 268];
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(eGeo, eMat);
      group.add(m);
      const r = (opts.atomStyle === 'fusion' ? 182 : shellRadii[i % 4]) * NODE_WORLD_SCALE;
      const tiltX = opts.atomStyle === 'rutherford' ? (i % 2 === 0 ? 0.58 : -0.58) : 0;
      const tiltZ = opts.atomStyle === 'rutherford' ? (i % 2 === 0 ? 0.22 : -0.58) : 0;
      electrons.push({ mesh: m, r, speed: (1.4 + (i % 4) * 0.45) * (i % 2 === 0 ? 1 : -1), tiltX, tiltZ, phase: i * 1.1 });
    }
  }

  return {
    group,
    defaultDistance: 11.4,
    defaultPitch: 0.28,
    centerY: 0,
    isScientific: opts.atomStyle === 'quantum',
    caption:
      opts.atomStyle === 'quantum'
        ? 'Orbitales quantiques en pixels 3D — nuages de probabilité 1s, 2p et 3dz².'
        : opts.atomStyle === 'fusion'
          ? 'Réacteur tokamak en pixels 3D — confinement magnétique toroïdal.'
          : opts.atomStyle === 'rutherford'
            ? 'Modèle de Rutherford — orbites elliptiques gyroscopiques et noyau dense.'
            : 'Modèle de Bohr — couches électroniques K/L/M/N en pixels 3D et noyau.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      const g = (0.76 + glowIntensity * 0.84) * brightness;
      nuc.rotation.set(time * 0.35, time * 0.55, 0);
      nucMatA.emissiveIntensity = (0.55 + glowIntensity * 0.65) * brightness;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = g;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.2 + glowIntensity * 0.25) * brightness, params);
      for (const el of electrons) {
        const a = el.phase + time * el.speed;
        const lx = Math.cos(a) * el.r;
        const lz = Math.sin(a) * el.r;
        const ly = lz * Math.sin(el.tiltX);
        const z1 = lz * Math.cos(el.tiltX);
        el.mesh.position.set(lx * Math.cos(el.tiltZ) - ly * Math.sin(el.tiltZ), lx * Math.sin(el.tiltZ) + ly * Math.cos(el.tiltZ), z1);
      }
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 10. HELIX (DNA) — All 4 Variants Rendered in Dense 8.4k Molecular Pixels
// ============================================================================
function buildHelix(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const shapeGeo = generateShapeGeometry('helix', 1, opts.atomStyle, opts.dnaStyle, opts.blackHoleStyle, opts.planetStyle, opts.galaxyStyle, opts.portalStyle);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'timeline_flow', {
    filamentOpacity: 0.32,
    brightSparkRatio: 0.16,
    sizeBoost: 1.05,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  return {
    group,
    defaultDistance: 10.8,
    defaultPitch: 0.16,
    centerY: 0,
    isScientific: true,
    caption:
      opts.dnaStyle === 'quadruplex'
        ? 'G-Quadruplex à 4 brins en pixels moléculaires 3D.'
        : opts.dnaStyle === 'chromatin'
          ? 'Chromatine & nucléosomes enroulés en pixels 3D.'
          : opts.dnaStyle === 'origami'
            ? 'Nanostructure origami ADN en faisceaux hexagonaux.'
            : 'Double hélice B-DNA en pixels 3D et ponts hydrogène.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = (0.76 + glowIntensity * 0.82) * brightness;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.22 + glowIntensity * 0.26) * brightness, params);
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 11. SPHERE — Celestial Armillary Sphere in 8.4k Crisp Pixels + Inner Crystal
// ============================================================================
function buildSphere(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const c1 = stopColor(opts.stops, 0.2);
  const c2 = stopColor(opts.stops, 0.72);
  const shapeGeo = generateShapeGeometry('sphere', 1);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'orbital_pulse', {
    filamentOpacity: 0.28,
    brightSparkRatio: 0.15,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  // Compact translucent crystalline core suspended at the center of the armillary sphere
  const core = new THREE.Mesh(
    d.trackGeo(new THREE.IcosahedronGeometry(0.85, 1)),
    d.trackMat(new THREE.MeshPhysicalMaterial({ color: c1, roughness: 0.15, metalness: 0.3, clearcoat: 1, emissive: c2, emissiveIntensity: 0.55, transparent: true, opacity: 0.65 }))
  );
  group.add(core);

  return {
    group,
    defaultDistance: 10.6,
    defaultPitch: 0.24,
    centerY: 0,
    isScientific: false,
    caption: 'Sphère armillaire céleste — méridiens, écliptique zodiacale et noyau cristallin.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      core.rotation.y = -time * 0.35;
      core.rotation.x = time * 0.22;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = (0.76 + glowIntensity * 0.84) * brightness;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.18 + glowIntensity * 0.24) * brightness, params);
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 12. LAYERS (STRATES) — Holographic 4-Tier Circuit Matrix in 8.4k Crisp Pixels
// ============================================================================
function buildLayers(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const shapeGeo = generateShapeGeometry('layers', 1);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'layers_scan', {
    filamentOpacity: 0.32,
    brightSparkRatio: 0.16,
    sizeBoost: 1.06,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  return {
    group,
    defaultDistance: 11.4,
    defaultPitch: 0.38,
    centerY: 0,
    isScientific: false,
    caption: 'Strates holographiques en pixels 3D — 4 matrices de données et balayage vertical.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = (0.76 + glowIntensity * 0.84) * brightness;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.22 + glowIntensity * 0.26) * brightness, params);
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 13. TESSERACT — 4D Hypercube Pixel Lattice + Strut Filaments + Singularity Core
// ============================================================================
function buildTesseract(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const c1 = stopColor(opts.stops, 0.25);
  const c2 = stopColor(opts.stops, 0.78);

  const shapeGeo = generateShapeGeometry('tesseract', 1);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'orbital_pulse', {
    filamentOpacity: 0.34,
    brightSparkRatio: 0.16,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  const core = new THREE.Mesh(
    d.trackGeo(new THREE.OctahedronGeometry(0.55, 0)),
    d.trackMat(new THREE.MeshPhysicalMaterial({ color: c2, metalness: 0.85, roughness: 0.15, emissive: c1, emissiveIntensity: 0.75 }))
  );
  group.add(core);

  return {
    group,
    defaultDistance: 10.6,
    defaultPitch: 0.3,
    centerY: 0,
    isScientific: false,
    caption: 'Hypercube 4D (tesseract) en pixels lumineux et cœur octaédrique.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      core.rotation.set(-time * 0.65, time * 0.45, 0);
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = (0.76 + glowIntensity * 0.84) * brightness;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.24 + glowIntensity * 0.28) * brightness, params);
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 14. TIMELINE — Dual Braided Temporal Pixel Ribbons & Milestone Vortex Rings
// ============================================================================
function buildTimeline(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const shapeGeo = generateShapeGeometry('timeline', 1);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'timeline_flow', {
    filamentOpacity: 0.28,
    brightSparkRatio: 0.18,
    sizeBoost: 1.08,
  });
  group.add(cloud.points);
  if (cloud.filaments) group.add(cloud.filaments);

  return {
    group,
    defaultDistance: 11.4,
    defaultPitch: 0.2,
    centerY: 0,
    isScientific: false,
    caption: 'Chronologie tressée en pixels 3D — double ruban temporel et anneaux jalons.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = (0.76 + glowIntensity * 0.84) * brightness;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
      syncFilamentUniforms(cloud.filamentMat, time, (0.2 + glowIntensity * 0.25) * brightness, params);
    },
    dispose: d.disposeAll,
  };
}

// ============================================================================
// 15. CLUSTERS — Multi-Ring Cosmic Constellation Pixel Field
// ============================================================================
function buildClusters(opts: HeroBuildOptions): HeroModelHandle {
  const d = makeDisposer();
  const group = new THREE.Group();
  const shapeGeo = generateShapeGeometry('clusters', 1);
  const cloud = createShapePixelCloud(shapeGeo, opts, d, 'orbital_pulse', {
    brightSparkRatio: 0.18,
    sizeBoost: 1.05,
  });
  group.add(cloud.points);

  return {
    group,
    defaultDistance: 11.2,
    defaultPitch: 0.26,
    centerY: 0,
    isScientific: false,
    caption: 'Constellation orbitale en pixels 3D — grappes thématiques et anneaux d’étoiles.',
    update(params) {
      const { time, brightness, glowIntensity, dpr = 1.5 } = params;
      cloud.pointMat.uniforms.uTime.value = time;
      cloud.pointMat.uniforms.uGlow.value = (0.74 + glowIntensity * 0.82) * brightness;
      cloud.pointMat.uniforms.uDpr.value = dpr;
      syncCursorUniforms(cloud.pointMat.uniforms, params);
    },
    dispose: d.disposeAll,
  };
}

export function buildHeroModel(opts: HeroBuildOptions): HeroModelHandle {
  switch (opts.shape) {
    case 'brain':
      return buildBrain(opts);
    case 'heart':
      return buildHeart(opts);
    case 'tornado':
      return buildTornado(opts);
    case 'torus':
      return buildTorus(opts);
    case 'portal':
      return buildPortal(opts);
    case 'planet':
      return buildPlanet(opts);
    case 'galaxy':
      return buildGalaxy(opts);
    case 'blackhole':
      return buildBlackHole(opts);
    case 'atom':
      return buildAtom(opts);
    case 'helix':
      return buildHelix(opts);
    case 'sphere':
      return buildSphere(opts);
    case 'layers':
      return buildLayers(opts);
    case 'tesseract':
      return buildTesseract(opts);
    case 'timeline':
      return buildTimeline(opts);
    case 'clusters':
    default:
      return buildClusters(opts);
  }
}
