#!/bin/bash
# Serves the app on this computer only: http://localhost:8048
cd "$(dirname "$0")" && exec python3 -m http.server "${1:-8048}" --bind 127.0.0.1
