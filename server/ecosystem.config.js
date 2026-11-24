module.exports = {
  apps: [
    {
      name: 'studysync-server',
      script: './dist/index.js',
      // Single instance required because room state is stored in-memory
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: 8080,
        AZURE_REGION: 'centralindia',
      },
      error_file: './logs/err.log',
      out_file: './logs/out.log',
      merge_logs: true,
      time: true,
    },
  ],
};
