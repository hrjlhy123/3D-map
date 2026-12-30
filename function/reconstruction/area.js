import { metersPerDegree, studyBounds } from "../cities.js";

// Preserve the exact bounds of v1 study windows for existing imported plans.
const h = 20000 * Math.tan(Math.PI / 12);
export const AREAS = [
    ["900", "900 × 900 m", 900, 900],
    ["1800", "1.8 × 1.2 km", 1800, 1200],
    ["2520", "2.52 × 2.52 km", 2520, 2520],
    ["4800", "4.8 × 3.2 km", 4800, 3200],
    ["7200", "7.2 × 4.5 km", 7200, 4500],
    ["study", "9.53 × 5.36 km", h * 16 / 9, h],
    ["18000", "18 × 12 km", 18000, 12000],
    ["all", "All · 30 × 30 km", 30000, 30000],
].map(([id,label,width,height]) => ({id,label,width,height,regional:width>10000}));

export function studyArea(city, id) {
    const area = AREAS.find(a=>a.id===id);
    if (!area) throw Error("Unknown study area");
    const [lon,lat] = city.center;
    const [mx,my] = metersPerDegree(lat);
    const x=area.width/(2*mx), y=area.height/(2*my);
    const bounds=id==="study" ? studyBounds(city) : {minLon:lon-x,minLat:lat-y,maxLon:lon+x,maxLat:lat+y};
    return {...area,bounds};
}

// Straight edges in the map's local east/north coordinates. Intersect the
// entire segment, including crossings with both endpoints outside.
export function addRoad(segments, area, x,y,u,v,width) {
    let min=0,max=1;
    const dx=u-x,dy=v-y;
    if (!dx && !dy) return;
    for (const [start,delta,half] of [[x,dx,area.width/2],[y,dy,area.height/2]]) {
        if (!delta) {
            if (Math.abs(start)>half) return;
        } else {
            const t=(-half-start)/delta, s=(half-start)/delta;
            min=Math.max(min,Math.min(t,s));
            max=Math.min(max,Math.max(t,s));
        }
    }
    if (min<max) segments.push(x+dx*min,y+dy*min,x+dx*max,y+dy*max,width);
}

export function boundary(segments, {width,height}) {
    const x=width/2,y=height/2,w=-Math.max(1.5,width/550);
    segments.push(-x,-y,x,-y,w, x,-y,x,y,w, x,y,-x,y,w, -x,y,-x,-y,w);
}
