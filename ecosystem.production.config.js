// Production pm2 config — low-memory. Build first:
//   npm ci && npm run build                 (frontend → build/, reads REACT_APP_API_URL from .env)
//   cd server && npm ci && npm run build    (backend  → server/dist/)
//   cd server && npm run migrate
// then: pm2 delete prospector-frontend prospector-backend
//       pm2 start ecosystem.production.config.js && pm2 save
//
// The dev config (ecosystem.config.js) runs webpack-dev-server + tsx watch,
// which together need well over 1.5 GB and recompile on every file change.
module.exports = {
  apps: [
    {
      // Static files only — pm2's built-in server, a few tens of MB.
      name: "prospector-frontend",
      script: "serve",
      env: {
        PM2_SERVE_PATH: __dirname + "/build",
        PM2_SERVE_PORT: 3023,
        PM2_SERVE_SPA: "true",
      },
      max_memory_restart: "200M",
    },
    {
      name: "prospector-backend",
      cwd: __dirname + "/server",
      script: "dist/server/src/server.js",
      // -r dotenv/config loads server/.env (cwd) before any app code, so the
      // env is there whichever env.ts version is deployed.
      node_args: "-r dotenv/config --max-old-space-size=768",
      // NODE_ENV stays whatever server/.env says: flipping it to production also
      // turns on trustProxy, which changes req.ip for rate limits and IP locks.
      max_memory_restart: "900M",
    },
  ],
};
