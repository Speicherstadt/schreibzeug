#!/bin/sh
# Stands in for a local server that hangs: it does not notice that its input closes.
echo "SCHREIBZEUG_LOCAL_READY http://127.0.0.1:1"
exec sleep 60
