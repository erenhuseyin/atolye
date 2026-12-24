#!/bin/sh
curl -s --max-time 1 -H 'content-type: application/json' --data-binary @- http://127.0.0.1:4321/api/hook >/dev/null 2>&1 || true
exit 0
