// All quantities below are artificial UI fixtures. No coefficient estimates
// a real building's structure, original construction process or market price.
export const METHODS = Object.freeze([
    ["original", "Original Construction"],
    ["standard", "Standardized On-site"],
    ["prefab", "Prefabricated Components"],
    ["modular", "Modular Construction"],
    ["printing", "3D Printing-assisted"],
    ["hybrid", "Hybrid Optimization"],
].map(([id, label]) => Object.freeze({ id, label })));

export const DEFAULTS = Object.freeze({
    budget: 500000000, skilled: 12000, helpers: 18000, materials: 300000, equipment: 1600, factory: 180000,
});

export const SCHEMA = "city-reconstruction/v1";
export const DEMO_SOURCE = "Demonstration / Simulated data · model-v1";
export const MAX_DAY = 2500000;
export const MATERIALS = ["concrete", "steel", "other"];
export const BASE_METHODS = METHODS.slice(0, 5).map(m => m.id);
const fields = ["usd", "skilledHours", "helperHours", "machineDays", "concrete", "steel", "other", "factory", "setup"];
const rates = [
    [1800, 5, 6.5, .20, .52, .045, .09, 0, 12],
    [1550, 4, 5, .18, .50, .042, .08, 0, 10],
    [1620, 3, 3.2, .21, .45, .060, .08, .55, 8],
    [1750, 2.1, 2.3, .25, .32, .100, .12, 1, 6],
    [1600, 4.5, 2.2, .14, .57, .035, .07, 0, 9],
];
export const DEMO_RATES = Object.freeze(Object.fromEntries(BASE_METHODS.map((method, i) =>
    [method, Object.freeze(Object.fromEntries(fields.map((field, j) => [field, rates[i][j]])))])));

export function config(resources, overrides = {}) {
    const capacity = { ...DEFAULTS, ...resources };
    for (const k of Object.keys(capacity)) {
        const n = capacity[k];
        if (!Object.hasOwn(DEFAULTS, k) || !Number.isFinite(n) || n < 0 ||
            (["skilled","helpers","equipment"].includes(k) && !Number.isSafeInteger(n))) {
            throw Error("Invalid resource: " + k);
        }
    }
    const model = {};
    for (const id of Object.keys(overrides)) if (!BASE_METHODS.includes(id)) throw Error("Unknown rate model " + id);
    for (const id of BASE_METHODS) {
        model[id] = { ...DEMO_RATES[id], ...overrides[id] };
        for (const [field, n] of Object.entries(model[id])) {
            if (!fields.includes(field) || !Number.isFinite(n) || n < 0 || n > 1e7) throw Error("Invalid rate " + field);
        }
    }
    return { capacity, model };
}

export function validateMeta(meta) {
    if (!meta || !/^[a-z][a-z0-9-]{0,40}$/.test(meta.city ?? "") || typeof meta.snapshot !== "string" ||
        !/^\d{6}$/.test(meta.snapshot)) throw Error("Expected city and snapshot");
    const {minLat,maxLat,minLon,maxLon} = meta.bounds ?? {};
    if (![minLat,maxLat,minLon,maxLon].every(Number.isFinite) || minLon >= maxLon || minLat >= maxLat ||
        minLat < -90 || maxLat > 90 || minLon < -180 || maxLon > 180) throw Error("Invalid study bounds");
}

export function checkedBuildings(buildings) {
    if (!Array.isArray(buildings) || !buildings.length) throw Error("No buildings in study area");
    const seen = new Set();
    for (const b of buildings) {
        if (typeof b.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,79}$/.test(b.id) || seen.has(b.id)) {
            throw Error("Missing, invalid or duplicate building ID " + b.id);
        }
        seen.add(b.id);
    }
    return [...buildings].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function buildingType(b) {
    const type = String(b.type ?? "").trim().toLowerCase();
    return !type || ["yes","building","null","unknown","other"].includes(type) ||
        Object.hasOwn(Object.prototype, type) || /^[=+@-]/.test(type) ? "unknown" : type;
}

export function blocked(b, type, method, status, reason, source = DEMO_SOURCE) {
    return { id:b.id, gpuId:b.gpuId, type, method, status, reason, source,
        start:null, end:null, stages:[], cost:null, materials:null, skilled:null, helpers:null,
        equipment:null, skilledHours:null, helperHours:null, factoryM2:null };
}

// Simulated compatibility classes. Missing evidence is never converted to
// observed structural facts. Explicit project exclusions take precedence.
const housing = new Set(["residential","house","apartments","detached","terrace","semidetached_house","bungalow","dormitory","hotel"]);
const repetitive = new Set([...housing,"office","retail","commercial","industrial","school","warehouse","garage","garages","shed"]);
function eligibility(b, type, method) {
    if (b.excludedMethods?.includes(method) || (b.allowedMethods && !b.allowedMethods.includes(method))) {
        return ["infeasible","Explicit function, structure or site exclusion"];
    }
    if (!Number.isFinite(b.footprintM2) || !(b.footprintM2 > 0)) return ["unknown","Missing footprint area"];
    if (method === "original") return null;
    if (b.heritage === true || b.year > 0 && b.year < 1900) return ["unknown","Conservation review required"];
    if (method === "standard") return null;
    if (b.structure && !["unknown","concrete","steel","masonry","wood","timber"].includes(b.structure)) {
        return ["unknown","Structure not represented in demonstration"];
    }
    if (type === "unknown") return ["unknown","Missing use for this process"];
    if (!repetitive.has(type)) return ["unknown","Special use needs review"];
    if (method === "modular" && (b.footprintM2 > 2000 || b.heightM > 36 || !housing.has(type))) {
        return ["infeasible","Outside modular housing fixture"];
    }
    if (method === "printing" && (b.footprintM2 > 320 || b.heightM > 12 ||
        !["house","detached","bungalow","shed","garage","garages","residential"].includes(type))) {
        return ["infeasible","Outside small-building printing fixture"];
    }
    if (["modular","prefab"].includes(method) && b.craneAccess === false) {
        return ["infeasible","No lifting access"];
    }
    return null;
}

function candidate(b, type, method, capacity, rate) {
    const problem = eligibility(b, type, method);
    if (problem) return { problem };
    // Area is an explicit scenario proxy. Render-only heights are never used.
    const area = b.footprintM2 * (Number.isFinite(b.heightM) && b.heightM > 0 ? Math.max(1, Math.round(b.heightM / 3.2)) : 1);
    if (!Number.isFinite(area) || area > 1e8) return { problem:["unknown","Area proxy outside fixture range"] };
    const skilled = Math.min(capacity.skilled, Math.ceil(Math.sqrt(area) / 4));
    const helpers = Math.min(capacity.helpers, Math.ceil(Math.sqrt(area) / 3));
    const equipment = Math.min(capacity.equipment, Math.ceil(Math.sqrt(area) / 20));
    const cost = Math.round(area * rate.usd);
    const materials = { concrete:area*rate.concrete, steel:area*rate.steel, other:area*rate.other };
    const mass = materials.concrete + materials.steel + materials.other;
    const skilledHours = area * rate.skilledHours, helperHours = area * rate.helperHours;
    const factoryM2 = area * rate.factory;
    const demand = [cost, skilledHours, helperHours, mass, area * rate.machineDays, factoryM2];
    const supply = [capacity.budget/30, skilled*8, helpers*8, capacity.materials/30, equipment, capacity.factory/30];
    const days = Math.ceil(rate.setup + Math.max(1, ...demand.map((n,i) => n ? n / supply[i] : 0)));
    if (!Number.isFinite(days) || days > MAX_DAY) {
        return { problem:["infeasible","Insufficient capacity for this process"] };
    }
    const load = [cost * 30 / days, skilled, helpers, mass * 30 / days, equipment, factoryM2 * 30 / days];
    // A transparent proxy for dispatch testing, not a Pareto solver.
    const pressure = Math.max(...Object.keys(DEFAULTS).map((k,i) => load[i] ? load[i]/capacity[k] : 0));
    const score = days + cost / area / 200 + pressure * days;
    return { score, days, load, method, cost, materials, skilled, helpers, equipment, skilledHours, helperHours, factoryM2 };
}

export function choose(b, type, method, { capacity, model }, selector) {
    if (method !== "hybrid") return candidate(b, type, method, capacity, model[method]);
    const candidates = BASE_METHODS.map(id => candidate(b,type,id,capacity,model[id]));
    const viable = candidates.filter(c => !c.problem);
    if (!viable.length) return candidates.find(c => c.problem[0] === "unknown") ?? candidates[0];
    if (selector) {
        const selected = selector(b, viable.map(({method,score,days,cost,load}) => ({method,score,days,cost,load:[...load]})), {...capacity});
        const found = viable.find(c => c.method === selected);
        if (!found) throw Error("Hybrid selector returned an unavailable method for " + b.id);
        return found;
    }
    return viable.reduce((a,b) => a.score <= b.score ? a : b);
}
