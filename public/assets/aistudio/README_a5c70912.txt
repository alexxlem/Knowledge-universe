Knowledge Universe — Three.js procedural black-hole models

This pack contains source code, not binary 3D assets. Gemini can read/edit the JavaScript file as a normal text/code attachment.

File:
- blackhole-models.js

It exports:
- createBlackHole(THREE, type, options)
- BLACK_HOLE_TYPES

Supported types:
schwarzschild, kerr, supermassive, quasar, lens, abyssal

Integration:
import { createBlackHole } from "./blackhole-models.js";
const model = createBlackHole(THREE, "kerr", { scale: 1 });
scene.add(model);

// In the animation loop:
model.userData.update?.(deltaSeconds);

Pass the existing Three.js namespace into the factory. Do not create a second Three.js renderer if the app already has one.
