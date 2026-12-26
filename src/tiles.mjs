// Names of the source tiles. A tile covers one degree and is named after its south-west corner.

/** Longitude in -180..179, so that both sides of the date line find each other. */
export const wrapLongitude = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

export const cellKey = (lat, lon) => `${lat},${wrapLongitude(lon)}`;

export function tileName(lat, lon) {
  const ns = `${lat < 0 ? "S" : "N"}${String(Math.abs(lat)).padStart(2, "0")}`;
  const ew = `${lon < 0 ? "W" : "E"}${String(Math.abs(lon)).padStart(3, "0")}`;
  return `Copernicus_DSM_COG_30_${ns}_00_${ew}_00_DEM`;
}

/** Reads a tile list, one name per line: [{ name, lat, lon }]. */
export function parseTileList(text) {
  const names = text.split("\n").map((line) => line.trim()).filter(Boolean);
  return names.map((name) => {
    const m = /^Copernicus_DSM_COG_30_([NS])(\d\d)_00_([EW])(\d{3})_00_DEM$/.exec(name);
    // A skipped name would turn land into sea without a word.
    if (!m) throw new Error(`unexpected name in the tile list: ${name}`);
    return { name, lat: m[1] === "S" ? -Number(m[2]) : Number(m[2]), lon: m[3] === "W" ? -Number(m[4]) : Number(m[4]) };
  });
}
