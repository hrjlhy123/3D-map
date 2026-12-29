import * as h3 from "h3-js";

function bboxToGeoJsonPolygon(b) {
    // h3-js 通常吃 GeoJSON polygon： [ [ [lon,lat], ... ] ]
    return {
        type: "Polygon",
        coordinates: [[
            [b.minLon, b.minLat],
            [b.maxLon, b.minLat],
            [b.maxLon, b.maxLat],
            [b.minLon, b.maxLat],
            [b.minLon, b.minLat],
        ]],
    };
}

function h3idsForBbox(bbox, res) {
    const poly = bboxToGeoJsonPolygon(bbox);

    // polygonToCells 需要的是 coordinates（数组），不是 {type,coordinates} 对象
    if (h3.polygonToCells) {
        // 第3个参数 true：表示输入是 GeoJSON 格式（[lon,lat]）
        return h3.polygonToCells(poly.coordinates, res, true);
    }

    // 旧版本兼容（一般 polyfill 接受 GeoJSON 对象）
    return h3.polyfill(poly, res, true);
}

export function footprintOverlaps(feature, bbox) {
    const geometry = feature.geometry;
    const polygons = geometry?.type === "MultiPolygon" ? geometry.coordinates
        : geometry?.type === "Polygon" ? [geometry.coordinates] : [];
    return polygons.some(([ring]) => {
        if (!ring) return false;
        let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
        for (const [lon, lat] of ring) {
            minLon = Math.min(minLon, lon);
            minLat = Math.min(minLat, lat);
            maxLon = Math.max(maxLon, lon);
            maxLat = Math.max(maxLat, lat);
        }
        return minLon <= bbox.maxLon && maxLon >= bbox.minLon &&
            minLat <= bbox.maxLat && maxLat >= bbox.minLat;
    });
}

export function selectTiles(bbox, res, clipped) {
    const pad = 0.003;
    const padded = {
        minLon: bbox.minLon - pad, maxLon: bbox.maxLon + pad,
        minLat: bbox.minLat - pad, maxLat: bbox.maxLat + pad,
    };
    return clipped
        ? h3.polygonToCellsExperimental(bboxToGeoJsonPolygon(bbox).coordinates, res,
            h3.POLYGON_TO_CELLS_FLAGS.containmentOverlapping, true)
        : h3idsForBbox(padded, res);
}
