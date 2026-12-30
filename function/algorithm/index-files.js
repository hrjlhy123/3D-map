import fs from "node:fs";
import path from "node:path";
import { extent, makeIndex } from "./spatial-index.js";

let cached;

// Only metadata and row numbers are retained. The original NDJSON remains authoritative.
export async function indexedFiles(directory, city, strategy, res, bbox, signal, progress) {
    const files = fs.readdirSync(directory).filter(file => file.endsWith(".ndjson")).sort();
    const signature = files.map(file => {
        const stat = fs.statSync(path.join(directory, file));
        return [file, stat.size, stat.mtimeMs];
    });
    const key = JSON.stringify([directory, strategy, res, signature]);
    if (cached?.key !== key) {
        const index = makeIndex(city, strategy, res);
        let processed = 0;
        for (const file of files) {
            const data = await fs.promises.readFile(path.join(directory, file), { encoding: "utf8", signal });
            let row = 0;
            for (const line of data.split("\n")) {
                if (!line) continue;
                const box = extent(JSON.parse(line));
                if (box) index.add(box, file.slice(0, -7), row);
                row++;
            }
            signal.throwIfAborted();
            progress?.(++processed, files.length);
        }
        cached = { key, index };
    }
    return cached.index.select(bbox);
}
