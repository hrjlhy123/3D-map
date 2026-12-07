// Infer the street side of a block from the open space around its neighbours.
// Work in metres on the merged exterior only. Courtyards keep their own rings.
const RADIUS = 3.6;
const MAX_INSET = 12;
const ACCESS_DEPTH = 17;
const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x);
const length = (a,b) => Math.hypot(b.x-a.x, b.y-a.y);
const dot = (p,n) => p.x*n.x + p.y*n.y;

function hull(points) {
    const sorted = points.slice().sort((a,b) => a.x-b.x || a.y-b.y);
    function chain() {
        const out = [];
        for (const p of sorted) {
            while (out.length > 1 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop();
            out.push(p);
        }
        out.pop();
        return out;
    }
    const lower = chain();
    sorted.reverse();
    return lower.concat(chain());
}

function range(points, n) {
    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
        const d = dot(p,n);
        lo = Math.min(lo,d);
        hi = Math.max(hi,d);
    }
    return { lo, hi };
}

// The axes of the minimum-area enclosing box follow a row of buildings
// even on a diagonal street. Each side has one shared support line.
function blockFrame(boundary) {
    let best = Infinity, frame;
    for (let i = 0; i < boundary.length; i++) {
        const a = boundary[i], b = boundary[(i+1) % boundary.length];
        const span = length(a,b);
        if (span < .01) continue;
        const u = { x:(b.x-a.x)/span, y:(b.y-a.y)/span };
        const v = { x:-u.y, y:u.x };
        const x = range(boundary,u), y = range(boundary,v);
        const area = (x.hi-x.lo)*(y.hi-y.lo);
        if (area >= best) continue;
        best = area;
        const point = (s,t) => ({ x:u.x*s + v.x*t, y:u.y*s + v.y*t });
        frame = [point(x.lo,y.lo), point(x.hi,y.lo), point(x.hi,y.hi), point(x.lo,y.hi)];
    }
    return frame;
}

// Intersect a proposed block with a street half-plane.
function clip(poly, n, limit) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i+1)%poly.length];
        const da = dot(a,n)-limit, db = dot(b,n)-limit;
        if (da <= 0) out.push(a);
        if ((da > 0) !== (db > 0)) {
            const t = da/(da-db);
            out.push({ x:a.x + t*(b.x-a.x), y:a.y + t*(b.y-a.y) });
        }
    }
    return out;
}

function prepare(ring) {
    const points = [];
    for (let i = 0; i < ring.length; i += 2) points.push({x:ring[i], y:ring[i+1], i:i/2});
    const boundary = hull(points);
    let poly = blockFrame(boundary);
    const axes = [];
    for (let i = 0; i < boundary.length; i++) {
        const a = boundary[i], b = boundary[(i+1)%boundary.length];
        const span = length(a,b);
        if (!span) continue;
        const n = { x:(b.y-a.y)/span, y:(a.x-b.x)/span };
        const limit = dot(n,a);
        axes.push({ n, limit });
        // A hull edge can span several buildings on either side of an
        // opening. Use the depth of the opening, not the hull edge length.
        for (let j = (a.i+1)%points.length; j !== b.i; j = (j+1)%points.length) {
            if (limit - dot(n,points[j]) > ACCESS_DEPTH) {
                poly = null;
                points[j].clearance = 1;
            }
        }
        // A cut-off corner can indicate a diagonal street through a grid.
        if (poly && span > 6 && range(poly,n).hi - limit > MAX_INSET) {
            poly = clip(poly,n,limit);
        }
    }
    return { points, boundary, axes, poly, neighbours: [], x:range(boundary,{x:1,y:0}), y:range(boundary,{x:0,y:1}) };
}

function distanceToSegment(p,u,v) {
    const dx = v.x-u.x, dy = v.y-u.y;
    const t = Math.min(1, Math.max(0, ((p.x-u.x)*dx+(p.y-u.y)*dy)/Math.max(1e-9,dx*dx+dy*dy)));
    return Math.hypot(p.x-u.x-t*dx, p.y-u.y-t*dy);
}

// Use the widest separating strip between two blocks as the inferred
// carriageway. Both sides use the same line direction and keep the gap open.
function separate(a,b) {
    if (a.x.lo > b.x.hi+25 || b.x.lo > a.x.hi+25 ||
        a.y.lo > b.y.hi+25 || b.y.lo > a.y.hi+25) return;
    let gap = -Infinity, axis;
    for (const [from,to] of [[a,b],[b,a]]) {
        for (const { n, limit } of from.axes) {
            const d = range(to.boundary,n).lo - limit;
            if (d > gap) {
                gap = d;
                axis = from === a ? n : {x:-n.x, y:-n.y};
            }
        }
    }
    if (gap <= 0) {
        // No single separator fits. Retain the bend and reduce the allowed
        // displacement where either block faces the other at close range.
        a.poly = b.poly = null;
        for (const [from,to] of [[a,b],[b,a]]) {
            from.neighbours.push(to.points);
            for (const p of from.points) {
                let distance = MAX_INSET*3;
                for (let i = 0; i < to.points.length; i++) {
                    const u = to.points[i], v = to.points[(i+1)%to.points.length];
                    distance = Math.min(distance, distanceToSegment(p,u,v));
                }
                p.clearance = Math.min(p.clearance ?? ACCESS_DEPTH, distance*.48);
            }
        }
        return;
    }
    const margin = Math.max(0, Math.min(6, (gap-5)*.4));
    const opposite = {x:-axis.x,y:-axis.y};
    if (a.poly) a.poly = clip(a.poly, axis, range(a.boundary,axis).hi + margin);
    if (b.poly) b.poly = clip(b.poly, opposite, range(b.boundary,opposite).hi + margin);
}

// Fit separate straight sections around access roads and staggered junctions.
// Allow extra paving in recesses but keep a buffer in front of projecting doors.
function bentFrontage({ points, boundary, neighbours }) {
    const out = [], n = points.length;
    function deviation(i,j) {
        const a = points[i%n], b = points[j%n], span = length(a,b);
        // Close a short notch if its mouth leaves clear space all the way
        // across to the opposite side of the lane.
        const bridge = span < 13 && neighbours.length &&
            neighbours.every(row => row.every(p => distanceToSegment(p,a,b) > 4));
        let worst = 1, split = -1;
        for (let k = i+1; k < j; k++) {
            const p = points[k%n], d = cross(a,b,p)/span;
            const allowance = bridge ? 10 : p.clearance ?? ACCESS_DEPTH;
            const error = d < 0 ? -d/.8 : d / Math.max(.25, allowance);
            if (error > worst) { worst = error; split = k; }
        }
        return split;
    }
    function fit(i,j) {
        const split = deviation(i,j);
        if (split < 0) out.push(points[i%n]);
        else { fit(i,split); fit(split,j); }
    }
    const a = boundary[0];
    const b = boundary.reduce((far,p) => length(a,p) > length(a,far) ? p : far);
    const start = Math.min(a.i,b.i), mid = Math.max(a.i,b.i);
    fit(start,mid);
    fit(mid,start+n);
    // A split chosen for a whole row can be redundant after subdividing
    // its neighbours. Recheck the original spans across each remaining bend.
    for (let i = 0; i < out.length && out.length > 3;) {
        const prev = out[(i+out.length-1)%out.length].i, next = out[(i+1)%out.length].i;
        if (deviation(prev, next > prev ? next : next+n) < 0) {
            out.splice(i,1);
            i = Math.max(0,i-1);
        } else i++;
    }
    return out;
}

// Circular fillets are tangent to both adjoining straight runs. Cap each
// tangent by half of its street length so neighbouring turns cannot cross.
function rounded(poly) {
    const ring = [];
    for (let i = 0; i < poly.length; i++) {
        const a = poly[(i+poly.length-1)%poly.length], p = poly[i], b = poly[(i+1)%poly.length];
        const la = length(a,p), lb = length(p,b);
        if (Math.min(la,lb) < .001) continue;
        const ux = (p.x-a.x)/la, uy = (p.y-a.y)/la;
        const vx = (b.x-p.x)/lb, vy = (b.y-p.y)/lb;
        const turn = Math.atan2(ux*vy-uy*vx, ux*vx+uy*vy);
        if (Math.abs(turn) < .01) continue;
        const slope = Math.tan(.5*turn);
        const d = Math.min(RADIUS*Math.abs(slope), .48*la, .48*lb);
        const r = d/slope, cx = p.x-ux*d-uy*r, cy = p.y-uy*d+ux*r;
        const steps = Math.ceil(Math.abs(turn)/(Math.PI/18));
        for (let j = 0; j <= steps; j++) {
            const angle = turn*j/steps;
            const x = r*Math.cos(angle), y = r*Math.sin(angle);
            ring.push(cx + uy*x + ux*y, cy - ux*x + uy*y);
        }
    }
    return ring;
}

export function alignStreetFrontages(shells, left, bottom, right, top) {
    const blocks = shells.map(shell => prepare(shell.ring));
    for (const block of blocks) {
        block.visible = block.x.hi >= left && block.x.lo <= right && block.y.hi >= bottom && block.y.lo <= top;
    }
    for (let i = 0; i < blocks.length; i++) {
        for (let j = i+1; j < blocks.length; j++) {
            if (blocks[i].visible || blocks[j].visible) separate(blocks[i],blocks[j]);
        }
    }
    for (let i = blocks.length-1; i >= 0; i--) {
        if (!blocks[i].visible) {
            shells.splice(i, 1);
            continue;
        }
        const ring = rounded(blocks[i].poly ?? bentFrontage(blocks[i]));
        if (ring.length >= 6) shells[i].ring = ring;
    }
}
