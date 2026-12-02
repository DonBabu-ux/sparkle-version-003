/**
 * e2e-route-resolver.cjs — turns id-bearing inventory entries into concrete paths.
 *
 * The walker walks every route in e2e-route-inventory.json. Routes like
 * /post/:id need a real id first, so a resolver hits the API with the QA
 * token and pulls one out of whatever shape the endpoint returned. Endpoints
 * in this codebase are not consistent (bare array, { posts: [...] }, { data:
 * { ... } }), so the resolver accepts a list of candidate containers and id
 * fields and takes the first thing that looks like an id.
 *
 * Anything that cannot be resolved is reported as skipped — a brand-new QA
 * account has no orders, chats or listings, and that must be visible in the
 * report rather than silently dropping the route.
 */

/** GET a JSON body, or null when the endpoint is missing, fails or 404s. */
async function apiGet(apiBase, pathname, token) {
    try {
        const res = await fetch(apiBase + pathname, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        return await res.json();
    } catch {
        return null;
    }
}

/** The list of rows inside a payload, whatever envelope the endpoint used. */
function rowsFrom(payload, keys) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== 'object') return [];
    // A named list may sit at the top level or one envelope deeper
    // ({ data: { groups: [...] } } is common here).
    const containers = [payload, ...Object.values(payload).filter((v) => v && typeof v === 'object' && !Array.isArray(v))];
    for (const key of keys || []) {
        for (const c of containers) if (Array.isArray(c[key])) return c[key];
    }
    for (const c of containers) {
        for (const value of Object.values(c)) if (Array.isArray(value)) return value;
    }
    return [];
}

/**
 * Objects worth reading an id from a single-resource response: the payload
 * itself plus its nested objects, so `{ ticket: { ticket_id } }` works.
 */
function idCandidates(payload) {
    if (!payload || typeof payload !== 'object') return [];
    const nested = Object.values(payload).filter((v) => v && typeof v === 'object' && !Array.isArray(v));
    return [payload, ...nested];
}

/** First non-empty value among `fields`, scanning rows in order. */
function firstId(rows, fields) {
    for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        for (const field of fields || []) {
            const v = row[field];
            if (v !== undefined && v !== null && String(v).length) return String(v);
        }
    }
    return null;
}

/**
 * @param entry   inventory dynamicRoutes entry
 * @param placeholders  map of `$token` → value (e.g. $username)
 * @param ctx     { apiBase, token }
 * @returns {{ walked: string[], skipped: string[] }}
 */
async function resolveDynamic(entry, placeholders, ctx) {
    const r = (entry && entry.resolver) || {};
    let ids = [];

    if (Array.isArray(r.staticIds)) {
        ids = r.staticIds.map((s) => placeholders?.[s] ?? s);
    } else if (r.method === 'POST') {
        let json = null;
        try {
            const res = await fetch(ctx.apiBase + r.endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.token}` },
                body: JSON.stringify(r.body || {}),
                signal: AbortSignal.timeout(10000),
            });
            if (res.ok) json = await res.json().catch(() => null);
        } catch { /* unresolvable */ }
        if (json) {
            const id = firstId(idCandidates(json), r.pickId || ['id']);
            if (id) ids = [id];
        }
    } else {
        for (const endpoint of r.endpoints || []) {
            const payload = await apiGet(ctx.apiBase, endpoint, ctx.token);
            const id = firstId(rowsFrom(payload, r.pickRows || []), r.pickId || ['id']);
            if (id) { ids = [id]; break; }
        }
    }

    if (!ids.length) return { walked: [], skipped: [entry.route] };

    const patterns = entry.emits || [entry.route];
    const walked = [];
    const skipped = [];
    for (const id of ids) {
        for (const pattern of patterns) {
            // A pattern without a parameter cannot hold this id; it is a
            // same-page alias the resolver was asked to emit alongside.
            if (pattern.includes(':')) walked.push(pattern.replace(/:[A-Za-z]+/, encodeURIComponent(id)));
            else skipped.push(pattern);
        }
    }
    return { walked, skipped };
}

module.exports = { apiGet, rowsFrom, idCandidates, firstId, resolveDynamic };