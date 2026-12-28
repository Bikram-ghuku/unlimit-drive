# Unlimited Drive

An endless open-world driving game in the browser: free driving with traffic, and circuit, sprint and time-trial races.

    npm install
    npm run dev      # play at the address it prints
    npm test         # world, race-rule and physics tests
    npm run build    # static site in dist/, host it anywhere

- `src/world`: seeded terrain, biomes, roads and scenery (runs in background threads)
- `src/sim`: physics, car, AI drivers and race rules; no rendering code, so it is tested headlessly
- `src/view`: Three.js rendering
- `src/game`: input, sound, traffic, race session, map and saved data

Change the car's feel at the top of `src/sim/car.ts`, gear ratios and the clutch in `src/sim/gearbox.ts`, AI difficulty in `src/sim/ai.ts`, and graphics presets in `src/view/world.ts`.
Road types are set in `ROADS` and `kind()` in `src/world/roads.ts`, fuel use in `BURN` in `src/sim/car.ts`.
Adding `?test` to the address exposes a `game` object in the console for debugging.

Surface photos in `public/tex` are from [ambientCG](https://ambientcg.com) (CC0). Lettering is [Overpass](https://overpassfont.org) (SIL OFL 1.1).

## Deploying

Every push to `main` runs the tests and publishes a Docker image to `ghcr.io/<owner>/<repo>`, which serves the game at `/car/`. `deploy/` holds the server's compose file and the nginx location that points to it. The public address used for search and social tags is in `.env`.

On the server: `cd ~/car && docker compose pull && docker compose up -d`
