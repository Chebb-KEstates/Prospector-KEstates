// Production pm2 config — low-memory. Build first:
//   npm run build                           (frontend → build/; API address from .env.production)
//   cd server && npm run build              (backend  → server/dist/)
//   cd server && npm run migrate
// then: pm2 delete prospector-frontend prospector-backend
//       pm2 start ecosystem.production.config.js && pm2 save
//
// The dev config (ecosystem.config.js) runs webpack-dev-server + tsx watch,
// which together need well over 1.5 GB and recompile on every file change.
module.exports = {
  apps: [
    {
      // Serves build/ and proxies /api → backend. Optional: the live domain
      // serves build/ as static files and the app calls the API's own address
      // (.env.production); phones work via the Authorization header.
      name: "prospector-frontend",
      cwd: __dirname,
      script: "serve-frontend.js",
      env: { PORT: 3023, API_TARGET: "http://127.0.0.1:4023" },
      max_memory_restart: "200M",
    },
    {
      name: "prospector-backend",
      cwd: __dirname + "/server",
      script: "dist/server/src/server.js",
      // -r dotenv/config loads server/.env (cwd) before any app code, so the
      // env is there whichever env.ts version is deployed.
      // NODE_ENV stays whatever server/.env says: flipping it to production also
      // turns on trustProxy, which changes req.ip for rate limits and IP locks.
      node_args: "-r dotenv/config --max-old-space-size=768",
      max_memory_restart: "900M",
    },
  ],
};
