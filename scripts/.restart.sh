#!/bin/sh
S=/private/tmp/claude-501/-Users-vlad-Repos-sharpen/9541cd65-c165-48d4-8169-75f5a935cd17/scratchpad
P=$(lsof -ti :8831); [ -n "$P" ] && kill $P; sleep 2
(npx cf dev --port 8831 --host 127.0.0.1 > $S/cfdev.log 2>&1 &)
for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:8831/ && break; sleep 1; done
