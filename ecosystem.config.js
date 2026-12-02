export const exports = {
  apps: [
    {
      name: "workshop",
      script: "./src/server.js",
      cwd: "/home/workshop",
      interpreter: "node",
      exec_mode: "cluster",
      watch: false,
      ignore_watch: ["node_modules", "logs", ".git"],
      autorestart: true,
      max_memory_restart: "1G",
      min_uptime: "10s",
      max_restarts: 5,
      env_production: {
        NODE_ENV: "production",
        PORT: 5000,
      },
    },
  ],
};
