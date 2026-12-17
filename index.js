import express from 'express';
// Vercel recognizes this Express entrypoint and serves the generated site and API
// through the same function. dist/ is included by vercel.json.
export { default } from './scripts/dev.mjs';
