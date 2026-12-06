// Imported first by every test entry point. A test run may use the published
// dev sector secrets (src/config.mjs fails closed otherwise). An explicitly set
// NODE_ENV (e.g. production) is respected, not overridden.
process.env.NODE_ENV ??= 'test';
