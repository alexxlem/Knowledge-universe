# Knowledge Universe — Black Hole 3D Asset Pack

Six independent `.glb` models generated as editable, real 3D mesh assets:
1. `01_schwarzschild.glb` — classical event horizon, photon ring and thin accretion disk.
2. `02_kerr_rotating.glb` — twisted/warped disk and orbital particles.
3. `03_supermassive.glb` — broad disk, inner corona and outer ring.
4. `04_quasar.glb` — luminous disk and bipolar jet geometry.
5. `05_gravitational_lens.glb` — concentric Einstein/lensing rings.
6. `06_abyssal.glb` — artistic layered orbital rings and particles.

## Import
Use Three.js `GLTFLoader` to load each GLB. These are static 3D assets; animate rotation, particle motion and emissive intensity in the application at runtime for best performance.

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
loader.load('/models/02_kerr_rotating.glb', (gltf) => {
  const model = gltf.scene;
  scene.add(model);
});
```

Notes:
- Models are centered at the origin; approximate overall dimensions vary by model.
- Materials include PBR base colors and emissive accents. Some visual variation depends on the renderer's tone mapping and color space.
- Keep the black event horizon visible against the application's dark background.
- These are stylized scientific/creative representations, not physically accurate simulations.
