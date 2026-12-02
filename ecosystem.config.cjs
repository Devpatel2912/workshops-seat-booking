module.exports = {
  apps: [
    {
      name: "workshop",
      cwd: "/home/workshop/src",
      script: "server.js",
      interpreter: "node",
      exec_mode: "cluster",
      node_args: "--env-file=/home/workshop/.env",
      watch: false,
      ignore_watch: ["node_modules", "logs", ".git"],
      autorestart: true,
      max_memory_restart: "1G",
      min_uptime: "10s",
      max_restarts: 5,
      env_production: {
        NODE_ENV: "production",
        PORT: 5000,
        BETTER_AUTH_SECRET: "vRA6mv+Ho9TaoENIguXPcbbarYa1mYOnE2AfCYcjmw8=",
        BETTER_AUTH_URL: "https://32-236-240-169.sslip.io",
      },
    },
  ],
};
