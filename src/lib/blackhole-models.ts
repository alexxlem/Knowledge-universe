import * as THREE from 'three';

export const BLACK_HOLE_TYPES = [
  'schwarzschild',
  'kerr',
  'supermassive',
  'quasar',
  'lens',
  'abyssal',
] as const;

export type BlackHoleType = (typeof BLACK_HOLE_TYPES)[number];

export interface BlackHoleOptions {
  scale?: number;
  diskRadius?: number;
  horizonRadius?: number;
  glowColor?: string | number;
  dustCount?: number;
}

/**
 * Creates a complete procedural 3D Black Hole model using Three.js.
 * Built according to the Knowledge Universe Procedural Black-Hole specification.
 */
export function createBlackHole(
  threeInstance: typeof THREE,
  type: BlackHoleType | string = 'supermassive',
  options: BlackHoleOptions = {}
): THREE.Group {
  const T = threeInstance || THREE;
  const root = new T.Group();
  root.name = `BlackHole_${type}`;

  const scale = options.scale ?? 1.0;
  const rHorizon = (options.horizonRadius ?? 2.8) * scale;
  const rDiskInner = rHorizon * 1.5;
  const rDiskOuter = (options.diskRadius ?? 10.5) * scale;

  // 1. Central Event Horizon Sphere (absolute zero light)
  const horizonGeo = new T.SphereGeometry(rHorizon, 64, 48);
  const horizonMat = new T.MeshBasicMaterial({
    color: 0x000000,
  });
  const horizonMesh = new T.Mesh(horizonGeo, horizonMat);
  horizonMesh.renderOrder = 2;
  root.add(horizonMesh);

  // 2. Photon Sphere Ring (relativistic boundary)
  const photonRingGeo = new T.TorusGeometry(rHorizon * 1.05, 0.05 * scale, 16, 128);
  const photonRingMat = new T.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
  });
  const photonRing = new T.Mesh(photonRingGeo, photonRingMat);
  photonRing.rotation.x = Math.PI / 2;
  root.add(photonRing);

  // 3. Gravitational Lensing Arc (bent accretion disk behind shadow)
  const lensGeo = new T.TorusGeometry(rHorizon * 1.6, 0.45 * scale, 32, 128, Math.PI * 1.15);
  const lensMat = new T.MeshBasicMaterial({
    color: 0xffaa33,
    transparent: true,
    opacity: 0.85,
    side: T.DoubleSide,
  });
  const lensArcTop = new T.Mesh(lensGeo, lensMat);
  lensArcTop.rotation.z = Math.PI * 0.92;
  lensArcTop.renderOrder = 1;
  root.add(lensArcTop);

  const lensArcBottom = new T.Mesh(lensGeo.clone(), lensMat);
  lensArcBottom.rotation.z = -Math.PI * 0.08;
  lensArcBottom.renderOrder = 1;
  root.add(lensArcBottom);

  // 4. Equatorial Accretion Disk (front and sides)
  const diskGeo = new T.RingGeometry(rDiskInner, rDiskOuter, 128, 16);
  const diskMat = new T.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColorInner: { value: new T.Color(0xffffff) },
      uColorMid: { value: new T.Color(0xffaa22) },
      uColorOuter: { value: new T.Color(0xff4400) },
      uInnerRadius: { value: rDiskInner },
      uOuterRadius: { value: rDiskOuter },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vPos;
      void main() {
        vUv = uv;
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColorInner;
      uniform vec3 uColorMid;
      uniform vec3 uColorOuter;
      uniform float uInnerRadius;
      uniform float uOuterRadius;
      varying vec3 vPos;

      void main() {
        float dist = length(vPos.xy);
        float t = clamp((dist - uInnerRadius) / (uOuterRadius - uInnerRadius), 0.0, 1.0);
        float angle = atan(vPos.y, vPos.x);
        
        // Doppler beaming (approaching side is brighter)
        float doppler = 1.0 + 0.45 * sin(angle);
        
        // Swirling spiral plasma bands
        float swirl = sin(angle * 5.0 - uTime * 3.5 + dist * 1.8);
        float noise = 0.85 + 0.15 * swirl;
        
        vec3 col = mix(uColorInner, uColorMid, smoothstep(0.0, 0.35, t));
        col = mix(col, uColorOuter, smoothstep(0.35, 1.0, t));
        col *= doppler * noise;
        
        float alpha = (1.0 - t * 0.75) * smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.92, t);
        gl_FragColor = vec4(col, alpha * 0.92);
      }
    `,
    transparent: true,
    side: T.DoubleSide,
    depthWrite: false,
  });

  const diskMesh = new T.Mesh(diskGeo, diskMat);
  diskMesh.rotation.x = Math.PI / 2;
  diskMesh.renderOrder = 3;
  root.add(diskMesh);

  // 5. Orbital Particles / Accretion Dust Field
  const particleCount = options.dustCount ?? 800;
  const pPos = new Float32Array(particleCount * 3);
  const pSpeed = new Float32Array(particleCount);
  const pRadius = new Float32Array(particleCount);
  const pAngle = new Float32Array(particleCount);

  for (let i = 0; i < particleCount; i++) {
    const frac = Math.pow(Math.random(), 0.7);
    const r = rDiskInner + frac * (rDiskOuter * 1.3 - rDiskInner);
    const a = Math.random() * Math.PI * 2;
    pRadius[i] = r;
    pAngle[i] = a;
    pSpeed[i] = (2.2 / Math.sqrt(r)) * (0.85 + Math.random() * 0.3);

    pPos[i * 3] = Math.cos(a) * r;
    pPos[i * 3 + 1] = (Math.random() - 0.5) * 0.4 * scale;
    pPos[i * 3 + 2] = Math.sin(a) * r;
  }

  const pGeo = new T.BufferGeometry();
  pGeo.setAttribute('position', new T.BufferAttribute(pPos, 3));
  const pMat = new T.PointsMaterial({
    color: 0xffdd88,
    size: 0.12 * scale,
    transparent: true,
    opacity: 0.85,
    blending: T.AdditiveBlending,
    depthWrite: false,
  });
  const dustPoints = new T.Points(pGeo, pMat);
  root.add(dustPoints);

  // 6. Quasar Relativistic Bipolar Jets (if quasar type)
  let jetGroup: THREE.Group | null = null;
  if (type === 'quasar') {
    jetGroup = new T.Group();
    const jetGeo = new T.CylinderGeometry(0.15 * scale, 1.8 * scale, 18 * scale, 16, 1, true);
    const jetMat = new T.MeshBasicMaterial({
      color: 0x88ccff,
      transparent: true,
      opacity: 0.65,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
      depthWrite: false,
    });
    const jetTop = new T.Mesh(jetGeo, jetMat);
    jetTop.position.y = 9 * scale;
    jetGroup.add(jetTop);

    const jetBottom = new T.Mesh(jetGeo.clone(), jetMat);
    jetBottom.position.y = -9 * scale;
    jetBottom.rotation.x = Math.PI;
    jetGroup.add(jetBottom);
    root.add(jetGroup);
  }

  // Animation Update Loop Hook
  root.userData.update = (deltaSeconds: number) => {
    const dt = Math.min(deltaSeconds, 0.1);
    const time = (diskMat.uniforms.uTime.value += dt);

    // Update orbiting dust particles
    const positions = pGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < particleCount; i++) {
      pAngle[i] += pSpeed[i] * dt;
      const r = pRadius[i];
      const a = pAngle[i];
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }
    pGeo.attributes.position.needsUpdate = true;

    // Pulsate photon ring gently
    photonRing.scale.setScalar(1.0 + Math.sin(time * 2.5) * 0.015);

    if (jetGroup) {
      jetGroup.rotation.y += dt * 0.45;
    }
  };

  return root;
}
