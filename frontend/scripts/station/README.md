# Station artwork

The 21 objects in `public/station` are transparent stills of local Three.js
models. The hero and all eight weights on the rack use IronVane’s existing
`src/first-rep/model.js` geometry and seeded surface maps. The remaining shapes,
lighting, reflections and lettering are built here. No downloaded models,
photographs, external textures or exercise catalogue files are needed.

## Rebuild

From `frontend` with its dependencies and Playwright Chromium installed, run

```sh
node scripts/station/bake.mjs
node node_modules/vitest/vitest.mjs run scripts/station/station.test.mjs
```

Supply names to rebuild a subset, e.g. `node scripts/station/bake.mjs mat bag`.
Set `STATION_PREVIEW` to a writable PNG path outside the checkout to preview all
available poses in a contact sheet. The browser loads the model sources and
Three.js through a local Playwright route, aborts other requests, and closes
after the bake. A system font fallback on the dumbbell stamp or a different
browser build may produce small pixel differences.

## Design and delivery

- The model origin is the product center, with Y up and Z toward the camera.
  Use `parts.mjs` for shared materials and shapes, `equipment.mjs` and
  `objects.mjs` for the Home models, `accessories.mjs` for the secondary page
  models and `studio.mjs` for camera elevation and lighting.
- Declare dimensions and whether a second pose is available in `catalog.mjs`.
  Both poses share a bounding rectangle calculated from their alpha masks.
  The renderer rejects empty and clipped geometry. Inspect the contact sheet at
  card size after a change, especially hinges, readable silhouettes and shadows.
- Only the baked WebPs ship as imagery. The hero is 896 × 560. Other products
  are 384 × 320. Keep the original aspect ratio with `object-fit: contain`.
  The optional `-active` image is aligned with the resting image and can be
  omitted for reduced motion. Keep each label and action on the parent control.
- The combined 680 KiB budget includes all eleven extra poses. The tests check
  dimensions, declared transparency, filenames, distinct poses and total size.
