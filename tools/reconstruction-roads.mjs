// Optional offline preparation. Extract ONLY the two roads members from each
// dated public OSM archive, never the building data or any online tile service.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { crc32, inflateRawSync } from "node:zlib";
import { cities, metersPerDegree } from "../function/cities.js";

for (const city of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(cities)) {
    if (!Object.hasOwn(cities,city)) throw Error("Unknown city");
    const file = "function/reconstruction/roads/" + city + ".json";
    if (fs.existsSync(file)) continue;
    const { source, snapshot, asOf, center:[lon,lat] } = JSON.parse(fs.readFileSync("data_hex_tiles/cities/"+city+"/summary.json"));
    if (snapshot !== "261228" || !source.startsWith("https://download.geofabrik.de/") || !source.endsWith("-261228-free.shp.zip")) throw Error("Wrong source");
    const range = bytes => execFileSync(process.platform === "win32" ? "curl.exe" : "curl",
        ["-fsSL","--range",bytes,"--retry","2","--max-time","360",source], {maxBuffer: 300*1024*1024});
    const tail = range("-65557"), end = tail.lastIndexOf(Buffer.from("504b0506","hex"));
    if(end < 0) throw Error("No ZIP index");
    const entries = new Map();
    for(let i=end-tail.readUInt32LE(end+12);i<end;){
        const n=tail.readUInt16LE(i+28), name=tail.toString("utf8",i+46,i+46+n);
        entries.set(name, i);
        i+=46+n+tail.readUInt16LE(i+30)+tail.readUInt16LE(i+32);
    }
    function extract(name) {
        const i=entries.get(name);
        if (i == null || tail.readUInt16LE(i+10)!==8) throw Error("Expected deflated "+name);
        const start=tail.readUInt32LE(i+42), compressed=tail.readUInt32LE(i+20);
        const head=range(start+"-"+(start+29));
        const offset=start+30+head.readUInt16LE(26)+head.readUInt16LE(28);
        const data=inflateRawSync(range(offset+"-"+(offset+compressed-1)));
        if(data.length!==tail.readUInt32LE(i+24)||crc32(data)!==tail.readUInt32LE(i+16)) throw Error("Failed ZIP verification");
        return data;
    }
    if (!extract("README").toString().includes(asOf)) throw Error("Wrong timestamp");
    console.log("Extracting",city);
    const dbf=extract("gis_osm_roads_free_1.dbf"), shp=extract("gis_osm_roads_free_1.shp");
    const count=dbf.readUInt32LE(4), start=dbf.readUInt16LE(8), stride=dbf.readUInt16LE(10);
    let field=1, length;
    for(let i=32;i<start;i+=32){
        length=dbf[i+16];
        if(dbf.toString("ascii",i,i+6)==="fclass")break;
        field+=length;
    }
    const [mx,my]=metersPerDegree(lat);
    const x=t=>Math.round((shp.readDoubleLE(t)-lon)*mx*10);
    const y=t=>Math.round((shp.readDoubleLE(t)-lat)*my*10);
    const lines=[];
    for(let i=0,a=100;i<count;i++){
        if(shp.readUInt32BE(a)!==i+1) throw Error("Row mismatch");
        const b=a+8;
        a=b+2*shp.readUInt32BE(a+4);
        if(shp.readUInt32LE(b)!==3 || x(b+4)>49000 || y(b+12)>28000 || x(b+20)<-49000 || y(b+28)<-28000)continue;
        const off=start+i*stride+field, type=dbf.toString("ascii",off,off+length).trim();
        if(!/^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service)/.test(type))continue;
        const tier=/^(motorway|trunk|primary)/.test(type)?3:/^(secondary|tertiary)/.test(type)?2:type==="service"?0:1;
        const parts=shp.readUInt32LE(b+36), total=shp.readUInt32LE(b+40);
        for(let p=0;p<parts;p++){
            const from=shp.readUInt32LE(b+44+p*4),to=p===parts-1?total:shp.readUInt32LE(b+48+p*4);
            let line;
            for(let j=from+1;j<to;j++){
                const k=b+44+4*parts+16*j;
                const x0=x(k-16),y0=y(k-8),x1=x(k),y1=y(k+8);
                if(Math.min(x0,x1)>49000||Math.max(x0,x1)<-49000||Math.min(y0,y1)>28000||Math.max(y0,y1)<-28000){line=null;continue}
                if(!line){line=[tier,x0,y0];lines.push(line)}
                line.push(x1,y1);
            }
        }
    }
    if(!lines.length)throw Error("No roads");
    fs.writeFileSync(file,JSON.stringify({city,snapshot,asOf,source,attribution:"© OpenStreetMap contributors · ODbL 1.0",units:"local decimetres east/north",lines}));
    console.log(city, lines.length,fs.statSync(file).size);
}
