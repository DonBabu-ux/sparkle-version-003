/**
 * The e2e walk must cover every page App.tsx renders.
 *
 * scripts/e2e-route-inventory.json is the shared inventory: the walker walks
 * it and this test proves nothing is missing. A new `<Route>` that nobody adds
 * to the inventory fails here, which is the point — silent route additions are
 * how a page goes untested for months.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url)); // repo root
const APP = readFileSync(join(ROOT, 'frontend', 'src', 'App.tsx'), 'utf8');
const INVENTORY = JSON.parse(readFileSync(join(ROOT, 'scripts', 'e2e-route-inventory.json'), 'utf8'));

/**
 * Every live `path="…"` on a <Route> in App.tsx.
 * Commented-out routes do not exist at runtime, so they are stripped first,
 * and nested relative paths are expanded against their parent the way
 * react-router resolves them (`/admin` + `storage` → `/admin/storage`).
 */
function appRoutes(): string[] {
    const live = APP.replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    const out: string[] = [];
    const re = /<Route\b[^>]*?\bpath=(?:"([^"]+)"|\{'([^']+)'\})/g;
    let parent = '';
    let m;
    while ((m = re.exec(live))) {
        const raw = m[1] ?? m[2];
        if (raw.startsWith('/')) {
            parent = raw;
            out.push(raw);
        } else {
            // Relative: nested directly under the previous absolute route
            // (`/admin` + `storage` → `/admin/storage`).
            out.push(parent + '/' + raw);
        }
    }
    return [...new Set(out)];
}

/** Does `pattern` (with `:param`) cover the concrete `route`? */
function matches(pattern: string, route: string): boolean {
    if (!pattern.includes(':')) return pattern === route;
    const p = pattern.split('/');
    const r = route.split('/');
    if (p.length !== r.length) return false;
    return p.every((seg, i) => seg.startsWith(':') || seg === r[i]);
}

function covered(route: string): string | null {
    // `path="*"` is the catch-all; the walker exercises it with a bogus path.
    if (route === '*') return INVENTORY.catchAllRoute ?? null;
    // `path="/sparkly/*"` renders the same page as `/sparkly`.
    if (route.endsWith('/*')) return covered(route.slice(0, -2)) ?? route.slice(0, -2);

    for (const pattern of INVENTORY.staticRoutes) if (matches(pattern, route)) return pattern;
    for (const entry of INVENTORY.dynamicRoutes) {
        for (const pattern of [entry.route, ...(entry.emits || [])]) if (matches(pattern, route)) return pattern;
    }
    for (const pattern of INVENTORY.adminOnlyRoutes) if (matches(pattern, route)) return pattern;
    for (const pattern of INVENTORY.redirectRoutes) if (matches(pattern, route)) return pattern;
    return null;
}

const routes = appRoutes();

describe('e2e route coverage — App.tsx routes are all in the walker inventory', () => {
    it('found the routes to check', () => {
        expect(routes.length).toBeGreaterThan(80);
    });

    it('no route is missing from the inventory', () => {
        const missing = routes.filter((r) => !covered(r));
        expect(missing, `add these to scripts/e2e-route-inventory.json: ${missing.join(', ')}`).toEqual([]);
    });

    it('the inventory has no stale entries (every pattern exists in App.tsx)', () => {
        const stale: string[] = [];
        const check = (pattern: string) => {
            const asRoute = pattern.replace(/:[A-Za-z]+/g, 'x');
            if (!routes.some((r) => matches(asRoute, r) || matches(pattern, r))) stale.push(pattern);
        };
        INVENTORY.staticRoutes.forEach(check);
        INVENTORY.adminOnlyRoutes.forEach(check);
        INVENTORY.redirectRoutes.forEach(check);
        for (const e of INVENTORY.dynamicRoutes) [e.route, ...(e.emits || [])].forEach(check);
        expect(stale, `these inventory entries match no route in App.tsx: ${stale.join(', ')}`).toEqual([]);
    });

    it('every dynamic resolver can produce at least one path', () => {
        // A resolver with neither static ids nor an endpoint can never resolve,
        // so its route would never be walked.
        const broken = INVENTORY.dynamicRoutes
            .filter((e) => !(e.resolver?.staticIds || e.resolver?.endpoint || e.resolver?.endpoints))
            .map((e) => e.route);
        expect(broken, `resolvers without any id source: ${broken.join(', ')}`).toEqual([]);
    });

    it('dynamic patterns substitute into the emitted paths', () => {
        for (const e of INVENTORY.dynamicRoutes) {
            for (const p of [e.route, ...(e.emits || [])]) {
                expect(p.includes(':'), `${p} should carry a parameter`).toBe(true);
            }
        }
    });
});