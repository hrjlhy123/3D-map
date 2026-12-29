// WGS84 anchors in [longitude, latitude] order. Seattle keeps both original views.
export const cities = {
    seattle: {
        name: "Seattle, WA",
        center: [-122.29499816894531, 47.575477600097656],
        mysteryOrigin: [-122.3204, 47.6145],
    },
    detroit: { name: "Detroit, MI", center: [-83.046, 42.3315], mysteryOrigin: [-83.046, 42.3315] },
    phoenix: { name: "Phoenix, AZ", center: [-112.074, 33.4484], mysteryOrigin: [-112.074, 33.4484] },
    "new-york": { name: "New York, NY", center: [-73.9855, 40.758], mysteryOrigin: [-73.9855, 40.758] },
    boston: { name: "Boston, MA", center: [-71.0589, 42.3601], mysteryOrigin: [-71.0589, 42.3601] },
    barcelona: { name: "Barcelona, Spain", center: [2.1701, 41.387], mysteryOrigin: [2.1701, 41.387] },
    tokyo: { name: "Tokyo, Japan", center: [139.7006, 35.6909], mysteryOrigin: [139.7006, 35.6909] },
};

export function cityById(id) {
    return Object.hasOwn(cities, id) ? cities[id] : cities.seattle;
}

export function cityId(id) {
    return Object.hasOwn(cities, id) ? id : "seattle";
}

export function metersPerDegree(latitude) {
    const angle = latitude * Math.PI / 180;
    return [
        111412.84 * Math.cos(angle) - 93.5 * Math.cos(3 * angle),
        111132.92 - 559.82 * Math.cos(2 * angle) + 1.175 * Math.cos(4 * angle),
    ];
}

export function viewBounds([lon, lat], distance, aspect, fov = Math.PI / 6) {
    const [mx, my] = metersPerDegree(lat);
    const halfHeight = Math.tan(fov / 2) * distance;
    const dx = halfHeight * aspect / mx, dy = halfHeight / my;
    return { minLon: lon - dx, minLat: lat - dy, maxLon: lon + dx, maxLat: lat + dy };
}

export function studyBounds(city) {
    return viewBounds(city.center, 10000, 16 / 9);
}
