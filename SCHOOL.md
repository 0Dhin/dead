# School playtest

This branch adds an optional School map to Dead, based on main `33a89f8`.
The School entry opens in daylight. The default Dead map and its modes stay available at the normal URL.

## Open it

Use Node 24 or newer. From a checkout of this branch:

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5187
```

Open **http://127.0.0.1:5187/school.html**, then **Enter School**.
The direct game link is http://127.0.0.1:5187/?map=school&play&horde=0&gfx=low&tod=0.5.
Brave, Chrome or Edge with WebGPU enabled is required. The first load downloads
about 155 MB of map resources and prepares shaders; allow the loading screen to finish.

For a production build, run `npm run build`, then
`npx vite preview site --host 127.0.0.1 --port 5189` and use the same paths on port 5189.
Once this branch is hosted, `/school.html` and `/?map=school&play&horde=0&gfx=low&tod=0.5`
work on that host. A localhost link is only accessible on the computer serving it.

## What to try

- Explore all three School floors with Dead's avatar and movement controller.
- Aim at doors or moving window sections and press **E**. There are 73 doors
  and 232 window sections, with matching animated collision.
- Walk beside either side of the scooter and press **E**, without aiming.
  **W** pushes off and accelerates; **S** reverses; **A/D** steer;
  **Space** brakes; **F** toggles the headlight. Stop and press **E** to step off.
- Test the staged pistols, rifle, axe and jetpack. **Left click** fires,
  **right click** aims, **R** reloads and **Q** holsters/draws.
- Use **Settings → Graphics → Time → Noon / Night** to compare lighting.
  A menu choice overrides a starting `tod` value in the URL.
- Add `horde=6` for six outdoor combat targets. The School playtest has no
  survival director or School mystery/game modes. Sports activities, wardrobe
  and furniture interactions are not included.

Indoor lighting uses a soft per-floor room/corridor fill. Individual lamp
switches and lamp shadows are not implemented. Other avatar sizes, uneven
scooter terrain, every doorway and multiplayer need further testing.

## Assets and validation

`site/public/school` contains losslessly extracted glTF geometry/textures.
All resources are below 25 MiB; the original over-100-MB GLB is not committed.
Only the School route downloads the map. Notices are in `docs/school-credits`.
The portable scooter fitting viewer remains at
`/@fs/<absolute-checkout-path>/docs/scooter-fit.html` on the Vite development server.

School checks: `npx vitest run -c docs/school-vitest.config.ts`.
The same tests also run as part of `npm test`. Run `npm run typecheck`,
`npm run check` and `npm run build` before sharing changes.
