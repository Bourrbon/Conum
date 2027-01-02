import { limitOrbit } from './scale.mjs';

// One cyclic scale from -π to π, shared by both renderers, the legend and
// the probe. Interpolate RGB, so the angle wrap never crosses the spectrum.
export const phaseStops = [
  [0,172,193], [41,101,234], [121,63,226], [219,50,166],
  [239,57,62], [247,139,22], [198,202,20], [34,179,93], [0,172,193],
];
export function phaseColor(angle, target = new Uint8ClampedArray(4), offset = 0) {
  return interpolate(phaseStops, (angle / Math.PI + 1)/2, target, offset);
}
export const imaginaryStops = [
  [1,0,6], [28,11,67], [78,14,108], [134,33,107], [187,55,84],
  [232,90,49], [251,147,10], [249,207,54], [252,255,164],
];
export function imaginaryColor(value, radius, target = new Uint8ClampedArray(4), offset = 0) {
  // Smooth saturation preserves the sign and keeps poles from washing out
  // the rest of the plot. Zero is always the middle of the scale.
  return interpolate(imaginaryStops, .5 + .5*Math.tanh(value/radius), target, offset);
}
function interpolate(stops, fraction, target, offset) {
  const n = stops.length - 1;
  const t = Math.max(0, Math.min(n, fraction*n));
  const a = Math.min(n-1, Math.floor(t));
  for (let c=0; c<3; c++) target[offset+c] = Number.isFinite(t) ?
    stops[a][c] * (1-(t-a)) + stops[a+1][c] * (t-a) : 150;
  target[offset+3] = 255;
  return target;
}
const colorCache = new WeakMap();
function vertexColors(mesh, radius) {
  const values = mesh.imaginary ?? mesh.angles;
  let colors = colorCache.get(values);
  if (!colors) {
    colors = new Uint8ClampedArray(values.length*4);
    for (let i=0; i<values.length; i++) {
      if (mesh.imaginary) imaginaryColor(values[i], radius, colors, i*4);
      else phaseColor(values[i], colors, i*4);
    }
    colorCache.set(values, colors);
  }
  return colors;
}

// All surfaces share an orthographic view in units of the input radius.
export function projection(view, orbit, top = Math.SQRT2) {
  const { width, height, dpr, complex = false, realImag = false,
    logX = false, logY = false, logZ = false } = view;
  const padding = Math.min(20, width*.045, height*.045);
  const legendRoom = complex && width < 680 && width >= 251 && height >= 155 ? 30 : 0;
  const available = height-legendRoom;
  // The floor can project down by a full cube diagonal. Above the centre
  // reserve only the rotation-invariant envelope of the mesh and axes.
  const fit = extent => Math.min((width-2*padding)/(2*Math.SQRT2), (available-2*padding)/(extent+Math.sqrt(3)));
  const scale = fit(top);
  // The graduated floor flips above the origin when looking from below.
  // Ease the shift around edge-on views without changing the scale.
  const fixedAxes = view.fixedAxes !== false;
  const side = fixedAxes || (complex && !realImag) ? 1 : Math.max(-1, Math.min(1, orbit.pitch*4));
  const centerY = (available + side*scale*(top-Math.sqrt(3)))/2;
  limitOrbit(orbit, view, fit(Math.SQRT2));
  const { yaw, pitch, zoom, zoomY, zoomZ, focus = [0,0,0] } = orbit;
  const c = Math.cos(yaw), s = Math.sin(yaw), u = Math.cos(pitch), v = Math.sin(pitch);
  const right = [c,s,0], up = [-s*v,c*v,u], depth = [s*u,-c*u,v];
  const logs = [logX, logY, logZ];
  const radii = [zoom, zoomY, zoomZ].map((z,i) => (logs[i] ? 2 : 5)/z);
  const centers = [...focus];
  if (complex && !realImag && !logZ) centers[2] += radii[2];
  const radius = 5 / zoom; // Reference range of the imaginary color legend.
  const xy = (x, y, z) => [width/2 + scale*(c*x+s*y), centerY - scale*(-s*v*x+c*v*y+u*z)];
  return { width, height, dpr, right, up, depth, radius, radii, centers, logs, scale, centerY, xy, complex, realImag, fixedAxes };
}

const shader = `
struct Scene {
  right: vec4f, up: vec4f, depth: vec4f, color: vec4f, style: vec4f, lines: vec4f, gridOffset: vec4f,
}
@group(0) @binding(0) var<uniform> scene: Scene;
struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
}
@vertex fn vertex(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) hue: vec4f) -> Vertex {
  let d = dot(p,scene.depth.xyz);
  let clip = vec4f(dot(p,scene.right.xyz)*scene.right.w, dot(p,scene.up.xyz)*scene.up.w+scene.style.x, 0.5-0.25*d, 1.);
  return Vertex(clip,p,n,select(scene.color.rgb,hue.rgb,scene.depth.w>0.));
}
fn shade(in: Vertex) -> vec3f {
  let p = in.position;
  let n = normalize(in.normal);
  let facing = dot(n,scene.depth.xyz);
  let light = dot(n,vec3f(-0.36,-0.48,0.8))*select(-1.,1.,facing>=0.);
  let lit = clamp(0.52+0.38*light+0.1*abs(facing),0.,1.);
  let color = in.color*(0.46+0.58*lit)+vec3f(select(0.32,0.15,scene.depth.w>0.)*lit*lit);
  let grid = p*scene.lines.xyz+scene.gridOffset.xyz;
  let slope = fwidth(grid);
  let offset = abs(fract(grid+0.5)-0.5);
  let dist = select(vec3f(100.), offset/max(vec3f(0.00001),slope), slope>vec3f(0.00001));
  let nearest = min(min(dist.x,dist.y),select(100.,dist.z,scene.style.w>0.));
  let width = scene.style.y;
  let phase = fract((grid.x+grid.y+grid.z)*select(3.,6.,scene.style.z>1.5));
  let dash = select(1.,select(0.,1.,phase<select(0.62,0.3,scene.style.z>1.5)),scene.style.z>0.);
  let ink = 0.36*dash*clamp(width+0.5-nearest,0.,1.);
  if (any(abs(p)>vec3f(1.00001))) { discard; }
  return min(color*(1.-ink),vec3f(1.));
}
@fragment fn fragment(in: Vertex) -> @location(0) vec4f {
  return vec4f(shade(in),1.);
}
// Weighted blended order-independent transparency. Accumulate color and
// weight additively, but combine coverage with ordinary alpha blending.
struct Layer {
  @location(0) color: vec4f,
  @location(1) weight: f32,
}
@fragment fn translucent(in: Vertex) -> Layer {
  let alpha = scene.color.a;
  let weight = alpha*exp2(3.*dot(in.position,scene.depth.xyz));
  return Layer(vec4f(shade(in)*weight,alpha),weight);
}`;

const compositeShader = `
@group(0) @binding(0) var colors: texture_multisampled_2d<f32>;
@group(0) @binding(1) var weights: texture_multisampled_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
  return vec4f(p[i],0,1);
}
@fragment fn fragment(@builtin(position) pos: vec4f, @builtin(sample_index) sample: u32) -> @location(0) vec4f {
  let xy = vec2i(pos.xy);
  let color = textureLoad(colors,xy,i32(sample));
  let weight = textureLoad(weights,xy,i32(sample)).r;
  return vec4f(color.rgb*(color.a/max(weight,0.00001)),color.a);
}`;

const rgb = hex => hex.slice(1).match(/../g).map(s => parseInt(s, 16));
const pattern = curve => curve.lineType === 'dotted' ? 2 : curve.lineType === 'dashed' ? 1 : 0;

async function gpuPipeline(canvas, lost) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) return;
  const device = await adapter.requestDevice();
  device.lost.then(lost);
  const format = navigator.gpu.getPreferredCanvasFormat();
  const module = device.createShaderModule({ code: shader });
  const uniforms = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
  ] });
  const geometry = {
    layout: device.createPipelineLayout({ bindGroupLayouts: [uniforms] }),
    vertex: { module, entryPoint: 'vertex', buffers: [{ arrayStride: 24, attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 12, format: 'float32x3' },
    ] }, { arrayStride: 4, attributes: [
      { shaderLocation: 2, offset: 0, format: 'unorm8x4' },
    ] }] },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
    multisample: { count: 4 },
  };
  const sum = { srcFactor: 'one', dstFactor: 'one' };
  const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
  const composite = device.createShaderModule({ code: compositeShader });
  const [opaque, translucent, combine] = await Promise.all([
    device.createRenderPipelineAsync({ ...geometry,
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
    }),
    device.createRenderPipelineAsync({ ...geometry,
      depthStencil: { ...geometry.depthStencil, depthWriteEnabled: false },
      fragment: { module, entryPoint: 'translucent', targets: [
        { format: 'rgba16float', blend: { color: sum, alpha: over } },
        { format: 'r16float', blend: { color: sum, alpha: sum } },
      ] },
    }),
    device.createRenderPipelineAsync({
      layout: 'auto', multisample: geometry.multisample,
      vertex: { module: composite, entryPoint: 'vertex' },
      fragment: { module: composite, entryPoint: 'fragment',
        targets: [{ format, blend: { color: over, alpha: over } }] },
    }),
  ]);
  const context = canvas.getContext('webgpu');
  context.configure({ device, format, alphaMode: 'premultiplied' });
  let color, depth, layers;
  const slots = [];
  function buffer(size, usage) {
    return device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
  }
  function createSlot() {
    const uniform = buffer(112, GPUBufferUsage.UNIFORM);
    const group = device.createBindGroup({ layout: uniforms,
      entries: [{ binding: 0, resource: { buffer: uniform } }] });
    return { uniform, group };
  }
  return function draw(v, meshes) {
    const { width, height } = canvas;
    const transparent = meshes.some(({ curve }) => curve.opacity < 1);
    const resize = width !== color?.width || height !== color?.height;
    const texture = (format, usage = 0) => device.createTexture({ format, size: [width,height], sampleCount: 4,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | usage });
    if (resize) {
      color?.destroy();
      depth?.destroy();
      color = texture(format);
      depth = texture('depth24plus');
    }
    if (layers && (resize || !transparent)) {
      for (const t of layers.textures) t.destroy();
      layers = undefined;
    }
    if (transparent && !layers) {
      const textures = ['rgba16float','r16float'].map(f => texture(f, GPUTextureUsage.TEXTURE_BINDING));
      const views = textures.map(t => t.createView());
      const group = device.createBindGroup({ layout: combine.getBindGroupLayout(0),
        entries: views.map((resource, binding) => ({ binding, resource })) });
      layers = { textures, views, group };
    }
    while (slots.length > meshes.length) {
      const slot = slots.pop();
      slot.uniform.destroy();
      slot.vertices.destroy();
      slot.colors?.destroy();
      slot.indices.destroy();
    }
    const encoder = device.createCommandEncoder();
    const target = { view: color.createView(), resolveTarget: context.getCurrentTexture().createView(),
      loadOp: 'clear', storeOp: 'discard' };
    const pass = encoder.beginRenderPass({
      colorAttachments: [transparent ? { view: target.view, loadOp: 'clear', storeOp: 'store' } : target],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear',
        depthStoreOp: transparent ? 'store' : 'discard' },
    });
    pass.setPipeline(opaque);
    function drawSlot(pass, slot) {
      pass.setBindGroup(0, slot.group);
      pass.setVertexBuffer(0, slot.vertices);
      // The shader ignores the color attribute for a solid material.
      pass.setVertexBuffer(1, slot.mesh.angles || slot.mesh.imaginary ? slot.colors : slot.vertices);
      pass.setIndexBuffer(slot.indices, 'uint32');
      pass.drawIndexed(slot.mesh.indices.length);
    }
    meshes.forEach(({ mesh, curve }, i) => {
      const slot = slots[i] ??= createSlot();
      // Rotating the camera only changes the uniform, not the vertex buffers.
      if (slot.mesh !== mesh) {
        for (const [key, usage] of [['vertices', GPUBufferUsage.VERTEX], ['indices', GPUBufferUsage.INDEX]]) {
          if (!slot[key] || slot[key].size < mesh[key].byteLength) {
            slot[key]?.destroy();
            slot[key] = buffer(2 ** Math.ceil(Math.log2(mesh[key].byteLength)), usage);
          }
          device.queue.writeBuffer(slot[key], 0, mesh[key]);
        }
        if (mesh.angles || mesh.imaginary) {
          const colors = vertexColors(mesh, v.radius);
          if (!slot.colors || slot.colors.size < colors.byteLength) {
            slot.colors?.destroy();
            slot.colors = buffer(colors.byteLength, GPUBufferUsage.VERTEX);
          }
          device.queue.writeBuffer(slot.colors, 0, colors);
        }
        slot.mesh = mesh;
      }
      device.queue.writeBuffer(slot.uniform, 0, new Float32Array([
        ...v.right, 2*v.scale/v.width, ...v.up, 2*v.scale/v.height, ...v.depth, curve.phase ? 1 : 0,
        ...rgb(curve.color).map(n => n/255), curve.opacity ?? 1,
        1-2*v.centerY/v.height, curve.width*.2*v.dpr, pattern(curve), +curve.implicit, ...v.lines, 0, ...v.gridOffset, 0,
      ]));
      if ((curve.opacity ?? 1) === 1) drawSlot(pass, slot);
    });
    pass.end();
    if (transparent) {
      const accumulation = encoder.beginRenderPass({
        colorAttachments: layers.views.map(view => ({ view, loadOp: 'clear', storeOp: 'store' })),
        depthStencilAttachment: { view: depth.createView(), depthReadOnly: true },
      });
      accumulation.setPipeline(translucent);
      meshes.forEach(({ curve }, i) => {
        if (curve.opacity < 1) drawSlot(accumulation, slots[i]);
      });
      accumulation.end();
      const overlay = encoder.beginRenderPass({ colorAttachments: [{ ...target, loadOp: 'load' }] });
      overlay.setPipeline(combine);
      overlay.setBindGroup(0, layers.group);
      overlay.draw(3);
      overlay.end();
    }
    device.queue.submit([encoder.finish()]);
  };
}

// Project once per view on demand. The software renderer and point probe
// both intersect exactly the triangles submitted to WebGPU.
function project(v, item) {
  if (item.screen) return item.screen;
  const p = item.mesh.vertices, screen = new Float32Array(p.length / 2);
  const { right, up, depth, scale } = v;
  for (let k = 0, j = 0; k < p.length; k += 6, j += 3) {
    const x = p[k], y = p[k+1], z = p[k+2];
    screen[j+2] = x*depth[0]+y*depth[1]+z*depth[2];
    screen[j] = v.width/2 + scale*(x*right[0]+y*right[1]);
    screen[j+1] = v.centerY - scale*(x*up[0]+y*up[1]+z*up[2]);
  }
  return item.screen = screen;
}

// Sparse depth test for intersection strokes. Bucket their midpoints instead
// of reading the GPU buffer or rasterizing another full-resolution image.
export function markOccluded(v, meshes, strokes) {
  const cells = new Map(), tile = x => Math.floor(x/12);
  for (const stroke of strokes) {
    const { a,b } = stroke;
    const x = (a[0]+b[0])/2, y = (a[1]+b[1])/2;
    const key = tile(x)+65536*tile(y);
    if (!cells.has(key)) cells.set(key,[]);
    cells.get(key).push({ x,y,z:(a[2]+b[2])/2,stroke });
  }
  for (const item of meshes) {
    if (item.curve.opacity<1) continue;
    const p = project(v,item), idx = item.mesh.indices;
    for (let k=0; k<idx.length; k+=3) {
      const i = 3*idx[k], j = 3*idx[k+1], l = 3*idx[k+2];
      const x = p[i], y = p[i+1], u = p[j]-x, w = p[l]-x, s = p[j+1]-y, t = p[l+1]-y;
      const det = u*t-w*s;
      if (!det) continue;
      const left = tile(Math.min(x,p[j],p[l])), right = tile(Math.max(x,p[j],p[l]));
      const top = tile(Math.max(0,Math.min(y,p[j+1],p[l+1])));
      const bottom = tile(Math.min(v.height,Math.max(y,p[j+1],p[l+1])));
      for (let col=left; col<=right; col++) for (let row=top; row<=bottom; row++) {
        const bucket = cells.get(col+65536*row);
        if (!bucket) continue;
        for (const sample of bucket) {
          if (sample.stroke.hidden) continue;
          const dx = sample.x-x, dy = sample.y-y;
          const b = (dx*t-dy*w)/det, c = (dy*u-dx*s)/det;
          if (b<0 || c<0 || b+c>1) continue;
          const z = (1-b-c)*p[i+2]+b*p[j+2]+c*p[l+2];
          if (z <= sample.z+.025) continue;
          const vertices = item.mesh.vertices;
          const height = (1-b-c)*vertices[2*i+2]+b*vertices[2*j+2]+c*vertices[2*l+2];
          if (Math.abs(height)<=1.00001) sample.stroke.hidden = true;
        }
      }
    }
  }
}

export function pickSurface(v, meshes, { x, y }) {
  let best = -Infinity, match;
  for (const item of meshes) {
    if (item.curve.opacity === 0) continue;
    const a = project(v, item), idx = item.mesh.indices;
    for (let k = 0; k < idx.length; k += 3) {
      const i = idx[k]*3, j = idx[k+1]*3, l = idx[k+2]*3;
      const u = a[j]-a[i], w = a[l]-a[i], s = a[j+1]-a[i+1], t = a[l+1]-a[i+1];
      const det = u*t - w*s;
      if (!det) continue;
      const b = ((x-a[i])*t-(y-a[i+1])*w)/det, c = ((y-a[i+1])*u-(x-a[i])*s)/det;
      if (b < 0 || c < 0 || b+c > 1) continue;
      const d = (1-b-c)*a[i+2] + b*a[j+2] + c*a[l+2];
      if (d < best) continue;
      const p = item.mesh.vertices;
      const coords = [0,1,2].map(m => (1-b-c)*p[2*i+m]+b*p[2*j+m]+c*p[2*l+m]);
      if (coords.some(n => Math.abs(n) > 1.00001)) continue;
      best = d;
      const position = coords.map((n,i) => v.centers[i] + n*v.radii[i]);
      match = { px: x, py: y, position, coords: position.map((n,i) => v.logs[i] ? 10**n : n),
        color: item.curve.color, curve: item.curve };
    }
  }
  return match;
}

// Transparent layer with a depth buffer for Canvas 2D and PNG. Barycentric
// weights interpolate the same position, lighting and lattice as the shader.
export function rasterize(ctx, v, meshes) {
  const { width, height } = ctx.canvas;
  const frame = ctx.createImageData(width,height), pixels = frame.data;
  const depth = new Float32Array(width*height).fill(-Infinity);
  // Only opaque surfaces write depth. The other fragments use the same
  // weighted color, coverage and occlusion rules as the WebGPU passes.
  const transparent = meshes.filter(({ curve }) => curve.opacity > 0 && curve.opacity < 1);
  const layers = transparent.length ? new Float32Array(width*height*5) : null;
  for (const item of meshes) if ((item.curve.opacity ?? 1) === 1) draw(item, 1);
  for (const item of transparent) draw(item, item.curve.opacity);
  if (layers) {
    for (let k=0, i=0; k<layers.length; k+=5, i+=4) {
      const weight = layers[k+3], alpha = layers[k+4];
      if (!weight) continue;
      const behind = pixels[i+3] ? 1-alpha : 0;
      const factor = alpha / ((alpha+behind)*weight);
      for (let m=0; m<3; m++) pixels[i+m] = layers[k+m]*factor + pixels[i+m]*behind;
      pixels[i+3] = 255*(alpha+behind);
    }
  }
  ctx.putImageData(frame,0,0);

  function draw(item, alpha) {
    const { curve, mesh: { vertices: p, indices } } = item;
    const a = project(v, item);
    const colors = curve.phase ? vertexColors(item.mesh, v.radius) : null;
    let [r,g,b] = rgb(curve.color);
    const line = curve.width*.2*v.dpr+.5, style = pattern(curve);
    const light = new Float32Array(p.length/6);
    for (let k=0; k<p.length; k+=6) {
      const x=p[k+3], y=p[k+4], z=p[k+5];
      const f=x*v.depth[0]+y*v.depth[1]+z*v.depth[2];
      light[k/6] = .52+.38*(f<0?-1:1)*(-.36*x-.48*y+.8*z)+.1*Math.abs(f);
    }
    const slope = [0,0,0];
    for (let k=0; k<indices.length; k+=3) {
      const i=indices[k]*3, j=indices[k+1]*3, l=indices[k+2]*3;
      const ci=indices[k]*4, cj=indices[k+1]*4, cl=indices[k+2]*4;
      const x=a[i]*v.dpr, y=a[i+1]*v.dpr;
      const x1=a[j]*v.dpr, y1=a[j+1]*v.dpr, x2=a[l]*v.dpr, y2=a[l+1]*v.dpr;
      const det=(x1-x)*(y2-y)-(x2-x)*(y1-y);
      if (!det) continue;
      const dx1=(y2-y)/det, dy1=(x-x2)/det, dx2=(y-y1)/det, dy2=(x1-x)/det;
      // Include a shared edge in only one triangle to avoid double opacity.
      const edge0 = edgeLimit(-dx1-dx2,-dy1-dy2);
      const edge1 = edgeLimit(dx1,dy1), edge2 = edgeLimit(dx2,dy2);
      for (let m=0;m<3;m++) {
        const u=p[2*j+m]-p[2*i+m], w=p[2*l+m]-p[2*i+m];
        const grad=Math.abs(dx1*u+dx2*w)+Math.abs(dy1*u+dy2*w);
        slope[m] = grad*v.lines[m]>.00001 ? 1/(grad*v.lines[m]) : Infinity;
      }
      const x0=Math.max(0,Math.floor(Math.min(x,x1,x2))), xmax=Math.min(width,Math.ceil(Math.max(x,x1,x2)));
      const y0=Math.max(0,Math.floor(Math.min(y,y1,y2))), ymax=Math.min(height,Math.ceil(Math.max(y,y1,y2)));
      for (let py=y0; py<ymax; py++) for (let px=x0; px<xmax; px++) {
        const h=px+.5-x, t=py+.5-y;
        const v1=h*dx1+t*dy1, v2=h*dx2+t*dy2, v0=1-v1-v2;
        if (v0 < edge0 || v1 < edge1 || v2 < edge2) continue;
        const at=py*width+px, d=a[i+2]*v0+a[j+2]*v1+a[l+2]*v2;
        if (d < depth[at]) continue;
        let nearest=100, phase=0, clip=false;
        for (let m=0;m<3;m++) {
          const coord=v0*p[2*i+m]+v1*p[2*j+m]+v2*p[2*l+m];
          if (Math.abs(coord)>1.00001) { clip=true; break; }
          const grid=coord*v.lines[m]+(v.gridOffset?.[m] ?? 0);
          phase+=grid;
          if ((curve.implicit || m<2) && slope[m]!==Infinity)
            nearest=Math.min(nearest,Math.abs(grid-Math.round(grid))*slope[m]);
        }
        if (clip) continue;
        phase*=style===2?6:3;
        const gap=style && phase-Math.floor(phase)>(style===2?.3:.62);
        const ink=gap?1:1-.36*Math.max(0,Math.min(1,line-nearest));
        const lit=light[i/3]*v0+light[j/3]*v1+light[l/3]*v2;
        const dark=(.46+.58*lit)*ink, white=(colors ? 38.25 : 81.6)*lit*lit*ink;
        if (colors) {
          r=colors[ci]*v0+colors[cj]*v1+colors[cl]*v2;
          g=colors[ci+1]*v0+colors[cj+1]*v1+colors[cl+1]*v2;
          b=colors[ci+2]*v0+colors[cj+2]*v1+colors[cl+2]*v2;
        }
        if (alpha < 1) {
          const base = at*5, weight = alpha*2**(3*d);
          layers[base] += Math.min(255,r*dark+white)*weight;
          layers[base+1] += Math.min(255,g*dark+white)*weight;
          layers[base+2] += Math.min(255,b*dark+white)*weight;
          layers[base+3] += weight;
          layers[base+4] += (1-layers[base+4])*alpha;
          continue;
        }
        depth[at]=d;
        pixels[at*4]=r*dark+white;
        pixels[at*4+1]=g*dark+white;
        pixels[at*4+2]=b*dark+white;
        pixels[at*4+3]=255;
      }
    }
  }
}

function edgeLimit(dx,dy) {
  return dx > 0 || (dx === 0 && dy > 0) ? -1e-10 : 1e-10;
}

export function surfaceRenderer(host, refresh) {
  const fallback = host.querySelector('canvas'), gpu = document.createElement('canvas');
  let renderGPU;
  function restore() {
    renderGPU = undefined;
    gpu.remove();
    fallback.hidden = false;
    refresh();
  }
  gpuPipeline(gpu, restore).then(draw => {
    if (!draw) return;
    renderGPU = draw;
    host.append(gpu);
    fallback.hidden = true;
    fallback.width = fallback.height = 1;
    refresh();
  }).catch(restore);
  return {
    get name() { return renderGPU ? 'WebGPU' : 'Canvas 2D'; },
    draw(v, meshes) {
      const canvas = renderGPU ? gpu : fallback;
      const w = Math.round(v.width*v.dpr), h = Math.round(v.height*v.dpr);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      if (renderGPU) {
        try { renderGPU(v, meshes); } catch { restore(); return; }
      } else rasterize(canvas.getContext('2d'), v, meshes);
      return canvas;
    },
  };
}
