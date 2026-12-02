#!/bin/bash
# Clear only dash's own config on :443. No global `tailscale serve reset` /
# `funnel reset`: those would also drop other serves on this Mac (e.g.
# agent-console's bridge on :8443).
tailscale funnel --https=443 off 2>/dev/null
tailscale serve --https=443 off 2>/dev/null

# Dashboard at root → tailnet only
tailscale serve --bg http://localhost:3001

# Keep alive so pm2 doesn't restart
while true; do sleep 86400; done
