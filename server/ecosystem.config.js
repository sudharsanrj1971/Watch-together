const hasRedis = Boolean(process.env.REDIS_URL && process.env.REDIS_URL.trim());

module.exports = {
  apps: [
    {
      name: 'watch-together-server',
      script: './dist/index.js',
      // Use cluster mode across all CPU cores when REDIS_URL is configured for Socket.IO Redis Adapter + atomic admission.
      // Without REDIS_URL, stay on 1 fork instance using the built-in in-memory coordinator.
      instances: hasRedis ? 'max' : 1,
      exec_mode: hasRedis ? 'cluster' : 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: 8080,
      },
      error_file: './logs/err.log',
      out_file: './logs/out.log',
      merge_logs: true,
      time: true,
    },
  ],
};
