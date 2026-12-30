import { metersPerDegree, studyBounds, viewBounds } from "../function/cities.js";

export function windows(city, density) {
    const [lon, lat] = city.center;
    const [mx, my] = metersPerDegree(lat);
    function window(name, x, y, side) {
        const center = [lon + x / mx, lat + y / my];
        return { name, center, side, bbox: viewBounds(center, side / (2 * Math.tan(Math.PI / 12)), 1) };
    }
    const result = [
        { name: "study", center: city.center, bbox: studyBounds(city) },
        window("center", 0, 0, 2520),
        window("center-small", 0, 0, 500),
        window("west", -1800, 500, 2520),
        window("east", 1800, -500, 500),
        window("north-edge", 0, 14800, 500),
        window("southwest-edge", -14500, -14500, 2520),
        window("outside", 17500, 17500, 500),
    ];
    if (density) {
        const ordered = [...density.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
        for (const [name, [cell, count]] of [["sparse", ordered[0]], ["dense", ordered.at(-1)]]) {
            const x = (cell % 30 - 14.5) * 1000;
            const y = (Math.floor(cell / 30) - 14.5) * 1000;
            result.push({ ...window(name, x, y, 500), cellCount: count });
        }
    }
    return result;
}
