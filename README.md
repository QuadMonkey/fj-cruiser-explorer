# FJ Cruiser Explorer

An interactive 3D explorer of the Toyota FJ Cruiser Final Edition (Japan, 2017/18, right-hand drive). Walk round it, open it, take it apart and build your own version, all in your browser.

It is the companion to the [1GR-FE Explorer](https://quadmonkey.github.io/1gr-fe-explorer/), which shows the engine in full.

![The complete vehicle](docs/images/vehicle.jpg)

## What it does

- **Opens up:** front and rear doors, windows, bonnet, rear door and rear glass. The steering turns the front wheels.
- **More than 200 named parts.** Click any of them to read what it does, how it works, where it sits and what it connects to.
- **Sit inside:** driver, passenger and rear seat views.
- **Customise:** paint, wheels, tyres, suspension height, window tint and accessories, with height and clearance figures. Pick anything: whatever it needs is added for you, with an undo. Save your builds, or export them as a file.
- **Compare** two builds side by side.
- **Exploded view** with a slider, plus isolate, hide and see-through for any part.

| Open | Inside | Exploded |
|---|---|---|
| ![Doors, bonnet and rear door open](docs/images/open.jpg) | ![Driver's view](docs/images/inside.jpg) | ![Exploded view](docs/images/exploded.jpg) |

| Customise | Part information |
|---|---|
| ![A customised build](docs/images/custom.jpg) | ![Part information panel](docs/images/info.jpg) |

## Run it on your own computer

You need [Python 3](https://www.python.org/downloads/) and a current version of Chrome, Edge or Brave. Nothing else to install, and it works offline.

1. Click **Code**, then **Download ZIP**, and unzip it.
2. **Windows:** double-click `start.bat`. **Mac or Linux:** run `python3 serve.py --open` in the folder (not tested).
3. Your browser opens at `http://localhost:8124`.

Opening `index.html` directly will not work, because browsers block 3D files loaded that way. The models are about 40 MB.

Tested on one Windows laptop in Chrome, Edge and Brave, at desktop, tablet and phone window sizes. Not yet tried in Firefox or Safari, or on a real phone or tablet.

## How accurate is it?

- **Overall size, wheelbase, ground clearance and tyre sizes** come from Toyota's published figures.
- **The body shape** was measured from photographs. It is accurate to about 3 mm along the sides and 5 to 10 mm at the nose and tail.
- **The interior, engine bay, chassis and suspension** follow photographs. Most of their sizes are estimates.
- **Lift heights, tyre fit warnings and accessories** are typical examples, not fitting advice. The accessories are generic designs.
- **Paint colours** are matched by eye.

Each part's panel says what is verified and what is estimated. **Do not use this for measurements, repairs or ordering parts.**

## How it is made

Modelled with Python scripts in [Blender](https://www.blender.org/) and shown with [Three.js](https://threejs.org/). It was built with an AI tool, Claude.

## Licence

Released under the [MIT licence](LICENSE). Three.js and its bundled add-ons in `lib/three/` belong to their authors and keep their own licences.

This is an unofficial project. It is not affiliated with, endorsed by or sponsored by Toyota. Toyota and FJ Cruiser are trademarks of Toyota Motor Corporation, used here only to identify the vehicle.
