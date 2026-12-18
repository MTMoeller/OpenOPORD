import { z } from 'zod';

// The app is served with a Content-Security-Policy that forbids eval. Zod's JIT probes for eval with `Function('')` and
// falls back when the policy blocks it, but the probe still raises a CSP violation on every page, so turn the JIT off.
// Imported first in main.tsx, before any schema parses.
z.config({ jitless: true });
