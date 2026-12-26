import { gridStep } from 'grid';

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

export function drawArrows(ctx,v,curves) {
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
  ctx.globalAlpha = 1;
  for (const item of items) if (!item.matrix) {
    const [dx,dy] = delta(item.data);
    arrow(ctx,item,origin,dx,dy,false);
  }
  ctx.restore();
}
