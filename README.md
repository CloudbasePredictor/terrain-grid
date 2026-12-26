# terrain-grid

Terrain heights of the world for [Cloudbase Predictor](https://github.com/CloudbasePredictor/CloudbasePredictor),
made from Copernicus DEM GLO-90 and published at <https://cloudbasepredictor.github.io/terrain-grid/>.

The app needs the heights within 10 km around a place to correct its thermal forecast for valleys and crests. The
grid has a height about every 550 m, in steps of 10 m, from 60° S to 84° N.

## Files

| Address | Content |
|---|---|
| `https://cloudbasepredictor.github.io/terrain-grid/v1/index.json` | which cells have a file |
| `https://cloudbasepredictor.github.io/terrain-grid/v1/<south>/<west>.json` | the heights of one cell, for example `v1/46/11.json` or `v1/-17/-180.json` |

A cell covers one degree and is named after its south-west corner. Its file also holds a margin of 10 km, with
111.195 km per degree of latitude, so a place needs only the file of its own cell. The whole version has 10,668 cell
files with 407 MB. A file has about 15 kB on average as it is sent, compressed with gzip.

### Find the file of a place

1. Turn a longitude of 180 into -180. `south` is the latitude and `west` the longitude, both rounded down. Latitude 90
   is not covered.
2. Read the character `cells[(south + 90) * 360 + west + 180]` of `index.json`:
   - `#`: the cell has a file. If it cannot be loaded, that is an error, not flat land.
   - `.`: flat land or sea without a file. No point of the cell lies 500 m deep in a valley or 150 m high on a crest.
   - `?`: not covered (Antarctica and the far north).

The files under `v1` never change. An app can ship the index and keep every file it has loaded.

### Read a file

```json
{"south":45.9079167,"west":10.8629167,"rowsPerDegree":200,"columnsPerDegree":150,"rows":238,"columns":192,"stepM":10,"heights":"WOOOPOT..."}
```

`south` and `west` are the position of the first height. Rows go north, columns go east. There are 150 columns per
degree up to 50° of latitude, then 100, 75 (from 60°), 50 (from 70°) and 30 (from 80°).

`heights` holds one character per height: its change in steps of `stepM` against the height below it, in the first
row against the one to the left. Code 79 (`O`) is no change. `~` and two more characters stand for a change
of more than 44 steps, and for the change of 13 steps, which would be a backslash.

```js
function decode({ rows, columns, stepM, heights }) {
  const steps = new Int16Array(rows * columns);
  let at = 0;
  for (let i = 0; i < steps.length; i++) {
    let change = heights.charCodeAt(at++) - 79;
    if (heights[at - 1] === "~") {
      change = (heights.charCodeAt(at) - 35) * 55 + heights.charCodeAt(at + 1) - 35 - 2000;
      at += 2;
    }
    steps[i] = change + (i >= columns ? steps[i - columns] : i > 0 ? steps[i - 1] : 0);
  }
  return Array.from(steps, (step) => step * stepM); // metres
}
```

Height number `row * columns + column` lies at `south + row / rowsPerDegree`, `west + column / columnsPerDegree`.
Interpolate between the four heights around a place.

Read the points around a place from the file of the place, and do not wrap their longitudes: 10 km east of 179.95 is
180.04 in the file `v1/-17/179.json`, not -179.96.

## Source and accuracy

- The source is the public bucket `copernicus-dem-90m`. The builder reads the smallest image inside each file, with
  a pixel of about 370 m: 4 GB instead of 71 GB. Its pixels are exact means of the full image.
- A row of the grid covers one and a half rows of that image, so the centre of its heights lies up to 31 m north or south
  of the stated latitude, in turns. The accuracy below includes this.
- A height is the mean of a block of about 550 m, not the height of a point. Narrow summits come out lower. The
  source is a surface model: it includes forests and buildings.
- A cell without a source tile is sea, with height 0. This also affects 21 cells with tiny islands.
- Compared with the full source at 1,328 launch sites in the Alps, the valley depth differs by 14 m in the median and
  by 83 m at the 95th percentile, the crest height by 9 m and 28 m. The weight that the app gives to the terrain, from
  0 to 1, changes by more than 0.1 at 7.1 % of these sites and by more than 0.3 at 0.2 %.
- In 126 cells without a file, 21 of 5.6 million points have a weight above 0 in the full source, and none above 0.3.

## Build and check

Node 20 or later, no packages. The source takes 4 GB of disk space.

```sh
npm test          # seconds, no network
npm run download  # into source/, about 15 minutes; run it again to continue after an interruption
npm run build     # into build/v1/, some minutes; delete an earlier build/v1/ first
npm run check     # of build/v1/, seconds
```

The check compares the index with the one of the published version and with the files, decodes every file, compares
the margins with the neighbours and some known places with their heights, and keeps the number and the size of the
files within the limits of GitHub Pages.
Margin heights beside cells without files, about one in seven, have nothing to be compared with.

## Release and deploy

Both workflows are started by hand on `master`, with the tag `v1`:

1. **Build and release** (`build.yml`) downloads, builds and checks the grid, and creates the release `v1` with one
   archive and its SHA-256. It refuses when the release or the tag exists: published data does not change.
2. **Deploy to GitHub Pages** (`pages.yml`) verifies and checks the archive of the release, adds the start page and the
   licence of the data, and deploys them. The Pages source of the repository has to be "GitHub Actions".

A later format gets its own folder and tag, `v2`. Each deployment replaces the whole site, so `pages.yml` then has to
unpack the archives of both releases side by side into `build/`, and to check each with the scripts of its own tag. Both
versions together must stay below the 1 GB that GitHub Pages allows.

## Licence

- Scripts, and the code in this README: [MIT](LICENSE).
- Data: the terms of the Copernicus licence, see [LICENSE-DATA.md](LICENSE-DATA.md). This project adds no conditions
  of its own. Show these two sentences when you use the data:

> produced using Copernicus WorldDEM™-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved

> The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM™-90
