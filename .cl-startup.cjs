'use strict';

/**
 * CloudLinux / cPanel Phusion Passenger startup file.
 * CommonJS (.cjs) is required because package.json sets "type": "module".
 * Configure this file as the "Application startup file" in cPanel -> Setup Node.js App.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

// Default to production mode on shared hosting unless explicitly overridden
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

// Keep stdout/stderr working safely in CloudLinux Passenger
process.chdir(__dirname);

// Load .env from app root if dotenv is installed (non-fatal if absent)
try {
  const dotenv = require('dotenv');
  dotenv.config({ path: path.join(__dirname, '.env') });
} catch {
  // dotenv may be loaded inside server.js or env vars may be set via cPanel UI
}

const serverEntry = path.resolve(__dirname, 'server.js');
const distIndex = path.resolve(__dirname, 'dist', 'index.html');

if (!fs.existsSync(serverEntry)) {
  console.error(
    '[.cl-startup.cjs] Compiled server bundle "server.js" not found. Run "npm run build" (or "npm run build:cpanel") before starting the application.'
  );
  process.exit(1);
}

if (!fs.existsSync(distIndex)) {
  console.warn(
    '[.cl-startup.cjs] Warning: "dist/index.html" not found. Static frontend assets will not be served until "npm run build" completes.'
  );
}

import(pathToFileURL(serverEntry).href).catch((err) => {
  console.error('[.cl-startup.cjs] Failed to start server:', err);
  process.exit(1);
});
