// A pixel must still separate two doubles at the focus. Reserve room for
// the sampler's off-screen margin, the reciprocal scale and the full box.
const max = Number.MAX_VALUE;
const logMin = Math.log10(Number.MIN_VALUE), logMax = Math.log10(max)-1e-13;
const logRadius = (logMax-logMin)/2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function limitCenter(value, log) {
  return log ? clamp(value, logMin, logMax) : clamp(value, -max/2, max/2);
}

export function axisZoom(zoom, center, log, pixels, unit) {
  // unit is the number of pixels per coordinate unit at zoom 1.
  const radius = log ? logRadius : max/4;
  const minimum = (pixels / radius) / unit;
  const resolution = Math.max(Math.abs(center)*Number.EPSILON,
    log ? Math.max(Number.EPSILON, Number.MIN_VALUE / (10 ** center)) / Math.LN10 : 0);
  const maximum = Math.min(max, Math.min(max/2, 1/resolution) / unit);
  return clamp(zoom, minimum, maximum);
}

export function planeScale(width, height, cam, settings) {
  const base = Math.min(width / (width < 560 ? 10 : 15), height / 10.5);
  const { logX, logY } = settings;
  const x = base*(logX ? 2.5 : 1), y = base*(logY ? 2.5 : 1);
  cam.zoomY = axisZoom(cam.zoomY ?? cam.zoom, cam.y, logY, height/2+8, y);
  cam.zoom = axisZoom(cam.zoom, cam.x, logX, width/2+8, x);
  return { sx: x*cam.zoom, sy: y*cam.zoomY };
}

export function limitOrbit(cam, settings, scale) {
  const logs = [settings.logX, settings.logY, settings.logZ];
  const pixels = Math.max(125, scale*1.15);
  const values = [cam.zoom, cam.zoomY ?? cam.zoom, cam.zoomZ ?? cam.zoom];
  [cam.zoom, cam.zoomY, cam.zoomZ] = values.map((value,i) =>
    axisZoom(value, cam.focus?.[i] ?? 0, logs[i], pixels, pixels/(logs[i] ? 2 : 5)));
}
