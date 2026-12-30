import { execFile } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, openSync, readSync, closeSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { createInflateRaw, crc32 } from "node:zlib";

const run = promisify(execFile);
const curl = process.platform === "win32" ? "curl.exe" : "curl";
const cache = path.resolve("node_modules/.cache/osm-buildings");
const regions = {
    seattle: "north-america/us/washington",
    detroit: "north-america/us/michigan",
    ontario: "north-america/canada/ontario",
    "new-jersey": "north-america/us/new-jersey",
    phoenix: "north-america/us/arizona",
    "new-york": "north-america/us/new-york",
    boston: "north-america/us/massachusetts",
    barcelona: "europe/spain/cataluna",
    tokyo: "asia/japan/kanto",
};

async function range(url, bytes, file) {
    const { stdout } = await run(curl, ["-fsSL", "--retry", "2", "--max-time", "420", "--range", bytes,
        "--output", file ?? "-", "--write-out", "%{http_code}", url], { encoding: "buffer", maxBuffer: 2 ** 20 });
    if (stdout.subarray(-3).toString() !== "206") throw new Error("Geofabrik did not return a partial ZIP response");
    return stdout.subarray(0, -3);
}

// The regional ZIP is a standard single-volume archive. Read its index first,
// then request only the compressed building members, never the other layers.
async function directory(url) {
    const tail = await range(url, "-65557");
    const end = tail.lastIndexOf(Buffer.from("504b0506", "hex"));
    if (end < 0 || end + 22 > tail.length) throw new Error("Missing ZIP directory");
    const size = tail.readUInt32LE(end + 12);
    const offset = tail.readUInt32LE(end + 16);
    const index = size <= end ? tail.subarray(end - size, end) : await range(url, `${offset}-${offset + size - 1}`);
    const entries = new Map();
    for (let i = 0; i < index.length;) {
        if (index.readUInt32LE(i) !== 0x02014b50) throw new Error("Invalid ZIP directory");
        const length = index.readUInt16LE(i + 28);
        const name = index.toString("utf8", i + 46, i + 46 + length);
        entries.set(name, {
            method: index.readUInt16LE(i + 10), crc: index.readUInt32LE(i + 16),
            size: index.readUInt32LE(i + 24), compressed: index.readUInt32LE(i + 20),
            offset: index.readUInt32LE(i + 42),
        });
        i += 46 + length + index.readUInt16LE(i + 30) + index.readUInt16LE(i + 32);
    }
    return entries;
}

function dataStart(file, name) {
    const fd = openSync(file, "r");
    try {
        const header = Buffer.alloc(30);
        if (readSync(fd, header) !== 30 || header.readUInt32LE(0) !== 0x04034b50) throw new Error("Invalid ZIP member");
        const filename = Buffer.alloc(header.readUInt16LE(26));
        if (readSync(fd, filename) !== filename.length || filename.toString() !== name) throw new Error("Wrong ZIP member");
        return 30 + filename.length + header.readUInt16LE(28);
    } finally {
        closeSync(fd);
    }
}

async function* unpack(file, name, entry) {
    const start = dataStart(file, name);
    const input = createReadStream(file, { start, end: start + entry.compressed - 1 });
    const stream = entry.method === 8 ? input.pipe(createInflateRaw()) : input;
    let size = 0, crc = 0;
    for await (const chunk of stream) {
        size += chunk.length;
        crc = crc32(chunk, crc);
        yield chunk;
    }
    if (size !== entry.size || crc !== entry.crc) throw new Error(`ZIP integrity check failed for ${name}`);
}

export async function buildingSource(city, snapshot) {
    const regional = regions[city];
    const filename = regional.split("/").at(-1);
    const url = `https://download.geofabrik.de/${regional}/${filename}-${snapshot}-free.shp.zip`;
    const entries = await directory(url);
    const layers = [...entries.keys()].filter(name => /^gis_osm_buildings_a_free_\d+\.shp$/.test(name));
    if (!layers.length) throw new Error(`No building layers in ${url}`);
    mkdirSync(cache, { recursive: true });
    const files = [];
    async function member(name, key) {
        const entry = entries.get(name);
        if (!entry || ![0, 8].includes(entry.method)) throw new Error(`Missing or unsupported member ${name}`);
        const file = path.join(cache, `${city}-${snapshot}-${key}.range`);
        if (!existsSync(file) || statSync(file).size < entry.compressed + 30 ||
            statSync(file).size > entry.compressed + 1024) {
            const header = await range(url, `${entry.offset}-${entry.offset + 29}`);
            const size = 30 + header.readUInt16LE(26) + header.readUInt16LE(28) + entry.compressed;
            await range(url, `${entry.offset}-${entry.offset + size - 1}`, file);
        }
        files.push(file);
        return unpack(file, name, entry);
    }
    const data = [];
    for (const name of layers) {
        const prefix = name.slice(0, -4);
        const suffix = prefix.endsWith("_1") ? "" : "-" + prefix.split("_").at(-1);
        const shp = await member(name, "shp" + suffix);
        const dbf = await member(prefix + ".dbf", "dbf" + suffix);
        data.push({ shp, dbf });
    }
    let readme = "";
    for await (const chunk of await member("README", "readme")) readme += chunk.toString();
    const asOf = readme.match(/as of ([\dT:-]+Z)/)?.[1];
    return { url, asOf, data, cleanup: () => files.forEach(file => unlinkSync(file)) };
}
