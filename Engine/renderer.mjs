// Marching squares emits segments in cell order. Pair the coincident endpoints
// and walk open paths first, then the remaining loops, without changing the
// original sample buffer used for hit testing.
function walkContours(data, segment) {
  const pending = new Map();
  const next = new Int32Array(data.length / 2).fill(-1);
  const used = new Uint8Array(data.length / 4);
  for (let i = 0; i < next.length; i++) {
    const key = data[2*i] + ',' + data[2*i+1];
    const other = pending.get(key);
    if (other === undefined) pending.set(key, i);
    else {
      next[i] = other;
      next[other] = i;
      pending.delete(key);
    }
  }
  function walk(i) {
    let first = true;
    while (i >= 0 && !used[i >> 1]) {
      used[i >> 1] = 1;
      const j = i ^ 1;
      segment(data[2*i], data[2*i+1], data[2*j], data[2*j+1], first);
      first = false;
      i = next[j];
    }
  }
  for (const i of pending.values()) walk(i);
  for (let i = 0; i < next.length; i += 2) if (!used[i >> 1]) walk(i);
}

// Split once in CSS pixels for WebGPU, Canvas and PNG. Round caps turn
// a very short nonzero stroke into a dot on both rendering backends.
export function styledSegments(data, { lineType, width, implicit }) {
  if (!data.length || !lineType || lineType === 'solid') return data;
  const dotted = lineType === 'dotted';
  const ink = dotted ? 0.02 : 10;
  const gap = width + (dotted ? 4 : 6);
  let out = new Float32Array(Math.max(32, data.length)), count = 0;
  let drawing, remaining;
  function segment(x, y, x2, y2, first) {
    if (first) { drawing = true; remaining = ink; }
    const dx = x2 - x, dy = y2 - y;
    const length = Math.hypot(dx, dy);
    let start = 0;
    while (start < length) {
      const step = Math.min(remaining, length - start);
      const end = start + step;
      if (drawing) {
        if (count === out.length) {
          const larger = new Float32Array(count * 2);
          larger.set(out);
          out = larger;
        }
        out[count++] = x + dx * (start / length);
        out[count++] = y + dy * (start / length);
        out[count++] = x + dx * (end / length);
        out[count++] = y + dy * (end / length);
      }
      remaining -= step;
      if (remaining < 1e-6) {
        drawing = !drawing;
        remaining = drawing ? ink : gap;
      }
      start = end;
    }
  }
  if (implicit) walkContours(data, segment);
  else for (let i = 0; i < data.length; i += 4) {
    const first = !i || data[i] !== data[i-2] || data[i+1] !== data[i-1];
    segment(data[i], data[i+1], data[i+2], data[i+3], first);
  }
  return out.subarray(0, count);
}

export function strokeSegments(ctx, raw, curve) {
  const data = styledSegments(raw, curve);
  const { color, width } = curve;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < data.length; i += 4) {
    if (!i || data[i] !== data[i-2] || data[i+1] !== data[i-1])
      ctx.moveTo(data[i], data[i+1]);
    ctx.lineTo(data[i+2], data[i+3]);
  }
  ctx.stroke();
}

// Limit the extra curve layer to 16 megapixels. Large canvases keep native AA.
function canSupersample(width, height) {
  return Math.max(width, height) <= 4096 && width * height <= 4 * 1024 * 1024;
}

function drawCurves(ctx, view, curves, sample, dpr) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const curve of curves)
    strokeSegments(ctx, sample(curve, view), curve);
}

export function exportCurves(ctx, view, curves, sample) {
  const { width, height } = ctx.canvas;
  if (!curves.length) return;
  if (!canSupersample(width, height)) return drawCurves(ctx, view, curves, sample, view.dpr);
  const layer = document.createElement('canvas');
  layer.width = width * 2;
  layer.height = height * 2;
  drawCurves(layer.getContext('2d'), view, curves, sample, view.dpr * 2);
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(layer, 0, 0, width, height);
  ctx.restore();
}

function canvasRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  return {
    name: 'Canvas 2D',
    render(view, curves, sample, dpr) {
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawCurves(ctx, view, curves, sample, dpr);
    },
  };
}

const shader = `
struct Style {
  size: vec2f,
  radius: f32,
  dpr: f32,
  color: vec4f,
}
@group(0) @binding(0) var<uniform> style: Style;
// Space the edge transition over one quarter of a physical pixel per sample.
const ramp = 0.25;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(linear, sample) local: vec2f,
  @location(1) length: f32,
}
@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) segment: vec4f) -> Vertex {
  let a = segment.xy;
  let b = segment.zw;
  let len = max(0.00001, length(b - a));
  let tangent = (b - a) / len;
  let normal = vec2f(-tangent.y, tangent.x);
  // Include the outer half of the coverage ramp in the rasterized quad.
  let extent = style.radius + 0.5 * ramp / style.dpr;
  let u = select(-extent, len + extent, (i & 1u) != 0u);
  let v = select(-extent, extent, i >= 2u);
  let p = a + tangent * u + normal * v;
  let clip = p / style.size * vec2f(2, -2) + vec2f(-1, 1);
  return Vertex(vec4f(clip, 0, 1), vec2f(u, v), len);
}
@fragment fn fragment(in: Vertex) -> @location(0) vec4f {
  let nearest = vec2f(clamp(in.local.x, 0, in.length), 0);
  let inside = (style.radius - distance(in.local, nearest)) * style.dpr;
  let coverage = clamp(0.5 + inside / ramp, 0.0, 1.0);
  return style.color * coverage;
}`;

async function gpuRenderer(canvas, onLost) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  const format = navigator.gpu.getPreferredCanvasFormat();
  const module = device.createShaderModule({ code: shader });
  const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: {
      module, entryPoint: 'vertex',
      buffers: [{ arrayStride: 16, stepMode: 'instance',
        attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }],
    },
    fragment: { module, entryPoint: 'fragment', targets: [{ format, blend: { color: over, alpha: over } }] },
    primitive: { topology: 'triangle-strip' },
    multisample: { count: 4 },
  });
  const ctx = canvas.getContext('webgpu');
  ctx.configure({ device, format, alphaMode: 'premultiplied' });
  device.lost.then(onLost);
  let texture;
  const slots = [];
  function createSlot() {
    const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }],
    });
    return { uniform, bindGroup };
  }

  return {
    name: 'WebGPU',
    render(view, curves, sample) {
      if (texture?.width !== canvas.width || texture?.height !== canvas.height) {
        texture?.destroy();
        texture = device.createTexture({
          format, size: [canvas.width, canvas.height], sampleCount: 4,
          usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
      }
      while (slots.length > curves.length) {
        const slot = slots.pop();
        slot.uniform.destroy();
        slot.buffer?.destroy();
      }
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{
        view: texture.createView(), resolveTarget: ctx.getCurrentTexture().createView(),
        clearValue: [0,0,0,0], loadOp: 'clear', storeOp: 'discard',
      }] });
      pass.setPipeline(pipeline);
      curves.forEach((curve, i) => {
        const slot = slots[i] ??= createSlot();
        const data = styledSegments(sample(curve, view), curve);
        if (!data.length) return;
        if (!slot.buffer || slot.buffer.size < data.byteLength) {
          slot.buffer?.destroy();
          slot.buffer = device.createBuffer({
            size: 2 ** Math.ceil(Math.log2(data.byteLength)),
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          });
        }
        const rgb = curve.color.slice(1).match(/../g).map(v => parseInt(v, 16)/255);
        device.queue.writeBuffer(slot.uniform, 0, new Float32Array([
          view.width, view.height, curve.width/2, view.dpr, ...rgb, 1,
        ]));
        device.queue.writeBuffer(slot.buffer, 0, data);
        pass.setBindGroup(0, slot.bindGroup);
        pass.setVertexBuffer(0, slot.buffer);
        pass.draw(4, data.length/4);
      });
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
  };
}

// A canvas cannot switch context types. Keep the 2D canvas alive during
// asynchronous GPU setup and restore it if the device is lost.
export function createRenderer(host, refresh) {
  const fallback = host.querySelector('canvas');
  const cpu = canvasRenderer(fallback);
  let active = cpu;
  const gpu = document.createElement('canvas');
  function restore() {
    gpu.remove();
    fallback.hidden = false;
    active = cpu;
    refresh();
  }
  gpuRenderer(gpu, restore).then(renderer => {
    if (!renderer) return;
    host.append(gpu);
    active = renderer;
    fallback.hidden = true;
    fallback.width = fallback.height = 1;
    refresh();
  }).catch(restore);
  return {
    get name() { return active.name; },
    render(view, curves, sample) {
      const canvas = active === cpu ? fallback : gpu;
      // The compositor downsamples only the curves, leaving grid and text sharp.
      const dpr = active === cpu && view.dpr < 2 && canSupersample(view.width, view.height)
        ? 2 : view.dpr;
      const w = Math.round(view.width * dpr), h = Math.round(view.height * dpr);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      try {
        active.render(view, curves, sample, dpr);
      } catch (error) {
        if (active === cpu) throw error;
        restore();
      }
    },
  };
}
