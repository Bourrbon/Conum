import { gridStep } from 'grid';

export const projectionTargets = dimension => dimension === 3 ? ['x','y','z','xy','xz','yz'] : ['x','y'];

function arrow(ctx, style, start, dx, dy, field) {
  const [x,y] = start, length = Math.hypot(dx,dy);
  if (![x,y,length].every(Number.isFinite)) return;
  const weight = field ? style.width*.58 : style.width;
  ctx.lineWidth = weight;
  ctx.strokeStyle = ctx.fillStyle = style.color;
  if (length < 1) {
    ctx.beginPath();
    ctx.arc(x,y,field ? 1.35 : weight+1,0,2*Math.PI);
    ctx.fill();
    return;
  }
  const head = Math.min(length*.6,field ? 4+weight*1.6 : 8+weight*2);
  const h = head*.43, ux = dx/length, uy = dy/length;
  const tx = x+dx, ty = y+dy, bx = tx-head*ux, by = ty-head*uy;
  ctx.setLineDash(style.lineType === 'solid' ? [] : style.lineType === 'dotted' ?
    [0,weight*2.35] : field ? [5,3] : [10,6]);
  ctx.beginPath();
  ctx.moveTo(x,y);
  ctx.lineTo(bx+ux*head*.25,by+uy*head*.25);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(tx,ty);
  ctx.lineTo(bx-uy*h,by+ux*h);
  ctx.lineTo(bx+ux*head*.18,by+uy*head*.18);
  ctx.lineTo(bx+uy*h,by-ux*h);
  ctx.closePath();
  ctx.fill();
}

// Use a single scale for the entire field. Normalizing each arrow separately
// would hide stretching along different axes and the kernel of the map.
function field(ctx, style, points, delta, maxLength) {
  const arrows = [];
  let longest = 0;
  for (const [p,start] of points) {
    const ap = style.data.map(row => row.reduce((sum,c,i) => sum+c*p[i],0));
    const [dx,dy] = delta(ap);
    const length = Math.hypot(dx,dy);
    if (!Number.isFinite(length)) continue;
    longest = Math.max(longest,length);
    arrows.push([start,dx,dy]);
  }
  const factor = maxLength/(longest || 1);
  ctx.globalAlpha = .72;
  for (const [start,dx,dy] of arrows) arrow(ctx,style,start,dx*factor,dy*factor,true);
}

function planeSamples(v) {
  const spacing = Math.max(43,Math.sqrt(v.width*v.height/650));
  const step = scale => gridStep(scale*47/spacing);
  const sx = step(v.sx)*v.sx, sy = step(v.sy)*v.sy;
  const points = [];
  if (!(sx > 0 && sy > 0)) return {points};
  for (let x = (v.ox%sx+sx)%sx; x<v.width; x+=sx)
    for (let y = (v.oy%sy+sy)%sy; y<v.height; y+=sy)
      points.push([[(x-v.ox)/v.sx,(v.oy-y)/v.sy],[x,y]]);
  return {points, maxLength: Math.min(sx,sy)*.8};
}

function spaceSamples(v) {
  const points = [], n = v.scale < 130 ? 1 : 2;
  for (let x=-n; x<=n; ++x) for (let y=-n; y<=n; ++y) for (let z=-n; z<=n; ++z) {
    const relative = [x/n,y/n,z/n];
    points.push([relative.map((t,i) => v.centers[i]+t*v.radii[i]),v.xy(...relative)]);
  }
  return {points, maxLength: Math.min(42,v.scale*.45/n)};
}

// Use the very same edge as the scale ticks. Clip the segment from zero to
// the component in data coordinates, before projecting it onto the screen.
function scaleSegment(v, data, name) {
  const index = name.length === 1 ? 'xyz'.indexOf(name) : -1;
  const axis = index >= 0 ? v.axes[index] : null;
  if (axis?.hidden) return;
  let first = 0, last = 1;
  for (let i=0; i<3; i++) {
    if (!name.includes('xyz'[i])) continue;
    const center = v.centers[i], radius = v.radii[i];
    if (data[i] === 0) {
      if (Math.abs(center) > radius) return;
      continue;
    }
    const low = (center-radius)/data[i], high = (center+radius)/data[i];
    first = Math.max(first,Math.min(low,high));
    last = Math.min(last,Math.max(low,high));
  }
  if (first > last) return;
  function point(t) {
    const position = i => (t*data[i]-v.centers[i])/v.radii[i];
    if (axis) return axis.point(position(index));
    return v.faces[name].point([position(0),position(1),position(2)]);
  }
  return { start:point(first), end:point(last), clipped:last < 1 };
}

function drawProjections(ctx, v, item, origin, delta, labelBackground, labels) {
  const [ox,oy] = origin;
  const [dx,dy] = delta(item.data);
  const tip = [ox+dx,oy+dy];
  const points = new Map();
  for (const target of projectionTargets(item.data.length)) {
    if (!item.projections.includes(target)) continue;
    const segment = v.xy ? scaleSegment(v,item.data,target) :
      { start:origin, end:target === 'x' ? [tip[0],oy] : [ox,tip[1]] };
    if (segment) points.set(target,segment);
  }
  const guide = ([x,y],[x2,y2]) => {
    if (![x,y,x2,y2].every(Number.isFinite) || Math.hypot(x2-x,y2-y) < 1) return;
    ctx.moveTo(x,y);
    ctx.lineTo(x2,y2);
  };
  ctx.globalAlpha = .62;
  ctx.strokeStyle = item.color;
  ctx.lineWidth = Math.max(1,item.width*.42);
  ctx.setLineDash([4,5]);
  ctx.beginPath();
  for (const [name,{end,clipped}] of points) {
    if (clipped) continue;
    let connected = false;
    for (const [plane,face] of points) {
      if (name.length === 1 && !face.clipped && v.faces?.[plane]?.axes.includes(name)) {
        guide(end,face.end);
        connected = true;
      }
    }
    if (!connected) guide(end,tip);
  }
  ctx.stroke();
  const style = { color:item.color, lineType:'solid', width:Math.max(1.4,item.width*.7) };
  for (const [name,{start,end,clipped}] of points) {
    const dx = end[0]-start[0], dy = end[1]-start[1];
    const length = Math.hypot(dx,dy);
    if (!Number.isFinite(length) || (!v.xy && Math.hypot(end[0]-tip[0],end[1]-tip[1]) < 1)) continue;
    ctx.globalAlpha = name.length === 1 ? .9 : .72;
    if (clipped) {
      // The true tip lies beyond the scale. Do not mark the boundary as its value.
      ctx.setLineDash([]);
      ctx.lineWidth = style.width;
      ctx.beginPath();
      guide(start,end);
      ctx.stroke();
      continue;
    }
    arrow(ctx,style,start,dx,dy,false);
    if (labelBackground && name.length === 2 && length > 14) {
      const x = end[0]+16*dx/length, y = end[1]+16*dy/length;
      if (!labels.some(p => Math.abs(x-p.x)<23 && Math.abs(y-p.y)<15))
        labels.push({ x,y,name,color:item.color });
    }
  }
}

export function drawArrows(ctx,v,curves,labelBackground) {
  const items = curves.filter(c => c.data);
  if (!items.length || v.logX || v.logY || v.logs?.some(Boolean)) return;
  ctx.save();
  ctx.setTransform(v.dpr,0,0,v.dpr,0,0);
  ctx.lineCap = 'round';
  const origin = v.xy ? v.xy(...v.centers.map((x,i) => -x/v.radii[i])) : [v.ox,v.oy];
  const delta = v.xy ? p => {
    const q = p.map((x,i) => x/v.radii[i]);
    const along = axis => axis.reduce((s,x,i) => s + x*q[i],0)*v.scale;
    return [along(v.right),-along(v.up)];
  } : ([x,y]) => [x*v.sx,-y*v.sy];
  let samples;
  for (const item of items) if (item.matrix) {
    samples ??= v.xy ? spaceSamples(v) : planeSamples(v);
    field(ctx,item,samples.points,delta,samples.maxLength);
  }
  const labels = [];
  for (const item of items) if (!item.matrix && item.projections?.length)
    drawProjections(ctx,v,item,origin,delta,labelBackground,labels);
  ctx.globalAlpha = 1;
  for (const item of items) if (!item.matrix) {
    const [dx,dy] = delta(item.data);
    arrow(ctx,item,origin,dx,dy,false);
  }
  if (labels.length) {
    ctx.setLineDash([]);
    ctx.font = '600 12px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = labelBackground;
    for (const {x,y,name,color} of labels) {
      ctx.fillStyle = color;
      ctx.strokeText(name.toUpperCase(),x,y);
      ctx.fillText(name.toUpperCase(),x,y);
    }
  }
  ctx.restore();
}
