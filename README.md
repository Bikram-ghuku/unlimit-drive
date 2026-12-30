<a id="readme-top"></a>

<div align="center">

<img src="docs/images/logo.svg" alt="Unlimited Drive logo, a road running to the horizon" width="96">

# Unlimited Drive

**A driving game in your browser, on a road network that never ends**

**[Play it live](https://129-154-33-115.sslip.io/car/)** &middot; [Quick start](#getting-started) &middot; [Controls](#controls) &middot; [How it works](#how-it-works)

[![build](https://github.com/Bikram-ghuku/unlimit-drive/actions/workflows/build.yml/badge.svg)](https://github.com/Bikram-ghuku/unlimit-drive/actions/workflows/build.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-111111?logo=threedotjs&logoColor=white)
![Rapier](https://img.shields.io/badge/Rapier-physics-6B4F3A)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)

</div>

<details>
  <summary><strong>Table of contents</strong></summary>
  <ol>
    <li><a href="#about-the-project">About the project</a></li>
    <li>
      <a href="#getting-started">Getting started</a>
      <ul>
        <li><a href="#prerequisites">Prerequisites</a></li>
        <li><a href="#installation">Installation</a></li>
        <li><a href="#deploy-on-a-server">Deploy on a server</a></li>
      </ul>
    </li>
    <li><a href="#controls">Controls</a></li>
    <li><a href="#features">Features</a></li>
    <li><a href="#screenshots">Screenshots</a></li>
    <li><a href="#how-it-works">How it works</a></li>
    <li><a href="#project-structure">Project structure</a></li>
    <li><a href="#tuning">Tuning</a></li>
    <li><a href="#testing">Testing</a></li>
    <li><a href="#troubleshooting">Troubleshooting</a></li>
    <li><a href="#acknowledgments">Acknowledgments</a></li>
  </ol>
</details>

---

## About the project

<a href="https://129-154-33-115.sslip.io/car/"><img src="docs/images/title.jpg" alt="The title screen: a red car parked on a road beside pine woods, with the Drive button and the list of keys" width="100%"></a>

Pick a direction and drive. Forest, grassland, desert and snow go by, the road keeps going, and you
can stop for fuel or join a race on the way. There is nothing to download and no account.

> **The core idea.** The world is not stored anywhere. Every hill, road, house and fuel station is
> worked out from the world's name as you approach it, so the same name always gives the same world,
> and there is no edge to reach.

**Live:** https://129-154-33-115.sslip.io/car/

### Highlights

| Highlight | What it means |
|---|---|
| **Endless world** | Built in 256 m squares around the car by background threads, then dropped behind it |
| **Four kinds of road** | 4-lane highways that never dead-end, main roads, narrow country roads and gravel tracks |
| **IIT Kharagpur** | The real campus roads, halls and departments, at [`/car/iitkgp`](https://129-154-33-115.sslip.io/car/iitkgp/) or by naming a world `iitkgp` |
| **Real gears** | Automatic, manual, or manual with a clutch that stalls if you get it wrong; engine braking in all three |
| **Fuel** | The tank empties as you drive; stations stand along the road and on the map |
| **Racing** | Circuits and sprints against up to 7 AI drivers, or time trials against your own ghost |

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Getting started

### Prerequisites

| Requirement | Notes |
|---|---|
| **[Node.js](https://nodejs.org) 24** | The version the build uses |
| **A browser with WebGL 2** | Tested in Chrome. A keyboard or a gamepad to drive with |

### Installation

```sh
git clone https://github.com/Bikram-ghuku/unlimit-drive.git
cd unlimit-drive
npm install
npm run dev
```

Open the address it prints and press **Drive**.

| Command | Effect |
|---|---|
| `npm run dev` | Runs the game with live reload |
| `npm test` | Runs the world, road, race, gearbox and driving tests |
| `npm run build` | Writes a static site to `dist/`, which works under any path |
| `docker build -t unlimited-drive .` | Builds the image that serves the game at `/car/` on port 80 |

### Deploy on a server

Every push to `main` runs the tests, then publishes `ghcr.io/bikram-ghuku/unlimit-drive`
(x86 only). The container needs about 4 MB of memory, so it fits beside other apps on a small
server.

<details>
<summary><strong>Run it behind an existing nginx</strong></summary>
<br />

These files expect an nginx container on a Docker network called `deploy_default`, as set up by
[Setu](https://github.com/Bikram-ghuku/sarvam-hackathon#deploy-on-a-server).

1. Copy `deploy/compose.yml` to `~/car/` on the server and start it.
   ```sh
   cd ~/car
   echo "CAR_IMAGE=ghcr.io/bikram-ghuku/unlimit-drive:latest" > .env
   docker compose up -d
   ```
2. Include `deploy/car.location` in the `server` block of your nginx, then check and reload.
   ```sh
   docker exec deploy-nginx-1 nginx -t && docker exec deploy-nginx-1 nginx -s reload
   ```
3. To update after a push: `cd ~/car && docker compose pull && docker compose up -d`

</details>

For another domain, change `VITE_SITE_URL` in `.env`. The canonical link, social preview and
sitemap all use it.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Steer | <kbd>A</kbd> <kbd>D</kbd> or <kbd>←</kbd> <kbd>→</kbd> | Left stick |
| Throttle, brake and reverse | <kbd>W</kbd> <kbd>S</kbd> or <kbd>↑</kbd> <kbd>↓</kbd> | Right and left trigger |
| Handbrake | <kbd>Space</kbd> | B |
| Gear up, gear down | <kbd>E</kbd> <kbd>Q</kbd> (in automatic, <kbd>Q</kbd> holds a lower gear) | Right and left bumper |
| Clutch | <kbd>Shift</kbd> | Right stick down |
| Map and races | <kbd>M</kbd> | View |
| Join the race you are parked at | <kbd>Enter</kbd> | A |
| Back to the road, or a tow when out of fuel | <kbd>R</kbd> | X |
| Camera | <kbd>C</kbd> | Y |
| Headlights | <kbd>L</kbd> | D-pad up |
| Pause and settings | <kbd>Esc</kbd> | Menu |

**Setting off with the clutch:** hold <kbd>Shift</kbd>, press <kbd>E</kbd> for first, rev up, then let
go of <kbd>Shift</kbd>. Too few revs, or stopping in gear, and the engine stalls.

**Filling up:** stop beside the pumps. A full tank takes about 7 seconds.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Features

| Feature | What it does |
|---|---|
| **Landscapes** | Grassland, forest, desert and snow blend into each other, with mountains, lakes and villages |
| **Traffic** | Cars keep to their lane at a speed that suits the road |
| **Races** | Routes are found on the road network itself; pick laps, opponents and one of three difficulties |
| **Ghost** | Your best time trial drives beside you next time |
| **Shared races** | A link opens the same race in the same world for someone else |
| **Named worlds** | Type any name in the pause menu to drive somewhere new |
| **Weather and time** | Rain makes the road wet and slippery; a full day lasts 24 minutes, or stays at the hour you choose |
| **Graphics levels** | Low, Medium and High, from fast on a laptop to long views and full shadows |
| **Saved locally** | Position, fuel, settings and records stay in your browser |

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/images/highway.jpg" alt="A four-lane highway through pine forest"></td>
<td width="50%"><img src="docs/images/country.jpg" alt="A narrow, patched country road through a meadow"></td>
</tr>
<tr>
<td align="center">Highway</td>
<td align="center">Country road</td>
</tr>
<tr>
<td><img src="docs/images/desert.jpg" alt="A main road through desert with cacti"></td>
<td><img src="docs/images/track.jpg" alt="A gravel track at sunset"></td>
</tr>
<tr>
<td align="center">Main road in the desert</td>
<td align="center">Gravel track at sunset</td>
</tr>
<tr>
<td><img src="docs/images/race.jpg" alt="Racing seven AI cars through a desert village"></td>
<td><img src="docs/images/station.jpg" alt="Filling up beside the pumps at a fuel station"></td>
</tr>
<tr>
<td align="center">A race against seven others</td>
<td align="center">Filling up</td>
</tr>
<tr>
<td colspan="2"><img src="docs/images/map.jpg" alt="The map, with highways in orange, gravel tracks dashed, fuel stations and named races"></td>
</tr>
<tr>
<td colspan="2" align="center">The map: highways in orange, gravel tracks dashed, pumps for fuel and flags for races</td>
</tr>
<tr>
<td><img src="docs/images/campus.jpg" alt="Driving up to the IIT Kharagpur Main Building and its tower"></td>
<td><img src="docs/images/campus-map.jpg" alt="Map of the IIT Kharagpur campus with halls and departments named"></td>
</tr>
<tr>
<td align="center">Main Building, IIT Kharagpur</td>
<td align="center">The campus map</td>
</tr>
</table>

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## How it works

```mermaid
flowchart LR
  NAME["World name"] --> SEED["Seed"]
  subgraph W["Background threads"]
    ROADS["Road network"] --> GROUND["Ground shaped<br/>to the roads"]
    GROUND --> THINGS["Trees, houses,<br/>fuel stations"]
  end
  subgraph M["Main thread"]
    PHYS["Rapier physics<br/>60 steps a second"]
    VIEW["Three.js view"]
    AI["Traffic and<br/>race drivers"]
  end
  SEED --> ROADS
  THINGS -- "solid ground" --> PHYS
  THINGS -- "meshes" --> VIEW
  AI -- "steering and pedals" --> PHYS
  PHYS -- "car positions" --> VIEW
```

- **Roads first.** There is one junction in every 600 m cell, joined to its neighbours by curves.
  Every fifth line of that grid is a highway. The land is then shaped to meet each road's edge.
- **No limit on distance.** The physics and view move their origin along with the car, so numbers
  stay small and nothing shakes however far you go.
- **One fixed place.** The world named `iitkgp` is drawn from OpenStreetMap instead of a seed.
  `scripts/campus.mjs` turned that data into `src/world/campus.json`, which ships with the game and
  is only downloaded by players who go there. Building heights, trees, lamps and fuel stations are
  made up, since the map has little or nothing on them.
- **Fair opponents.** AI drivers use the same steering and pedals as you, on the same car.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Project structure

```text
src/
  world/   seeded terrain, roads, fuel stations and scenery; runs in background threads
  sim/     physics, car, gearbox, AI drivers and race rules; no rendering code
  view/    Three.js world, car, sky, tyre marks and textures
  game/    input, sound, traffic, race sessions, map, dial and saved data
  main.ts  menus and the main loop
scripts/   turns OpenStreetMap data into the campus map
test/      tests for the world, campus, roads, races, gearbox and driving
deploy/    container nginx config, server compose file and nginx location
public/    icons, social preview and surface photos
```

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Tuning

| To change | Look at |
|---|---|
| Power, grip, steering and fuel use | `src/sim/car.ts` (`BURN` for fuel) |
| Gear ratios, stalling and engine braking | `src/sim/gearbox.ts` |
| AI difficulty | `SKILLS` in `src/sim/ai.ts` |
| Road widths, traffic speeds and how common each road is | `ROADS` and `kind()` in `src/world/roads.ts` |
| Campus races and building heights | `scripts/campus.mjs`, then run it again as its first lines explain |
| Graphics levels | `QUALITY` in `src/view/world.ts` |

Add `?test` to the address to get a `game` object in the browser console, for example
`game.teleport(5000, 2000)`.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Testing

`npm test` runs 48 tests without a browser. Among other things, they check that:

- the same name always gives the same world, and neighbouring squares meet exactly
- highways never break, and every fuel station stands on level paving
- AI drivers finish full races, alone and in a grid of eight, dry and wet
- the campus roads are all connected, clear of buildings, and an AI driver can finish its races
- the car stays on its wheels, stalls when it should, and stops when the tank is empty

GitHub Actions runs them on every push and pull request, then builds the image and checks that it
serves the game.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Troubleshooting

| Problem | Try |
|---|---|
| Low frame rate | Menu, Graphics, **Low**. A hot laptop slows its processor, so check the vents too |
| Stuck on "Building the road…" | Check that WebGL 2 and hardware acceleration are on in the browser |
| The engine will not start | Out of fuel: press <kbd>R</kbd>. Stalled: hold <kbd>Shift</kbd> and press the throttle |

<p align="right">(<a href="#readme-top">back to top</a>)</p>

---

## Acknowledgments

- [Three.js](https://threejs.org) for rendering and [Rapier](https://rapier.rs) for physics
- [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) for the campus map data (ODbL)
- [ambientCG](https://ambientcg.com) for the surface photos (CC0)
- [Overpass](https://overpassfont.org) for the lettering (SIL OFL 1.1)

<p align="right">(<a href="#readme-top">back to top</a>)</p>
