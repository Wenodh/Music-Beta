const SECRET_KEY = /(?:access.?token|refresh.?token|authorization|password|passwd|secret|api.?key|apikey|cookie|set-cookie|private.?key|client.?secret|user.?id|email|phone|sender.?name|display.?name)/i;
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const SENSITIVE_QUERY = /([?&](?:token|access_token|refresh_token|api_key|apikey|key|secret|code)=)[^&#\s]+/gi;

export const redactDiagnosticText = (input: string): string => input
    .replace(BEARER, 'Bearer [REDACTED]')
    .replace(JWT, '[REDACTED_JWT]')
    .replace(SENSITIVE_QUERY, '$1[REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/((?:password|authorization|cookie|secret|api[_-]?key)\s*[:=]\s*)["']?[^\s,"'}]+/gi, '$1[REDACTED]')
    .slice(0, 1200);

/** Redacts sensitive structured fields before values are flattened into log text. */
export const sanitizeDiagnosticValue = (value: unknown): unknown => {
    const seen = new WeakSet<object>();
    const visit = (item: unknown, depth: number): unknown => {
        if (typeof item === 'string') return redactDiagnosticText(item);
        if (typeof item === 'bigint') return item.toString();
        if (item === null || typeof item !== 'object') return item;
        if (depth >= 5) return '[MaxDepth]';
        if (seen.has(item)) return '[Circular]';
        seen.add(item);

        if (item instanceof Error) {
            return {
                name: redactDiagnosticText(item.name),
                message: redactDiagnosticText(item.message),
                stack: item.stack ? redactDiagnosticText(item.stack) : undefined,
            };
        }
        if (Array.isArray(item)) return item.slice(0, 20).map((entry) => visit(entry, depth + 1));
        if (item instanceof URL) {
            const safe = new URL(item.toString());
            for (const key of Array.from(safe.searchParams.keys())) {
                if (SECRET_KEY.test(key)) safe.searchParams.set(key, '[REDACTED]');
            }
            return redactDiagnosticText(safe.toString());
        }
        const output: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(item).slice(0, 50)) {
            output[key] = SECRET_KEY.test(key) ? '[REDACTED]' : visit(child, depth + 1);
        }
        return output;
    };
    return visit(value, 0);
};
