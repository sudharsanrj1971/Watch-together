# Changelog

All notable changes to the Watch Together application and Chrome Extension are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-11-29

### Added
- **Multi-Instance Redis Cluster Sync**: Distributed pub/sub bus (`wt:cluster:bus`) allowing playback synchronization, presence, and WebRTC signaling across multiple server replicas.
- **Manifest V3 Background Service Worker Engine**: Migrated from offscreen document to native service worker with `chrome.alarms` keepalive and pong heartbeat watchdog.
- **Precision NTP Synchronization**: 8-round burst NTP clock calibration, median-of-lowest-RTT filtering, and continuous drift correction with hysteresis.
- **Real-Time Collaboration Features**: Live chat with typing indicators, emoji reaction bursts, spoiler tag support, timestamped shared notes, and anonymous doubt flags.
- **Multi-Stage Docker Architecture**: Root production `Dockerfile` with non-root user execution, `/health` health checks, and hardened `deploy/docker-compose.yml`.
- **Automated CI/CD Pipelines**: GitHub Actions workflows for continuous integration (`ci.yml`) and automated versioned GitHub Releases (`release.yml`).
- **Comprehensive Documentation**: Complete installation guide for manual Chrome Developer Mode loading, deployment manual, security policy, and troubleshooting guide.

### Security
- Enforced minimum 32-character `AUTH_SECRET` in production environments.
- Hardened WebSocket and CORS origin checking to reject unauthorized extension IDs and wildcard domains.
- Added IP sliding-window rate limiting on REST endpoints and WebSocket handshakes.
- Protected REST API endpoints with Bearer authentication and room membership checks.
