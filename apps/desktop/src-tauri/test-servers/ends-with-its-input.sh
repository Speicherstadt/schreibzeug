#!/bin/sh
# Stands in for the local server in the tests of local.rs: as apps/local/src/main.ts, it saves and ends
# once its input closes, here after the half second an editor may take.
echo "SCHREIBZEUG_LOCAL_READY http://127.0.0.1:1"
cat > /dev/null
sleep 0.5
echo saved > "$SCHREIBZEUG_LOCAL_ROOT/saved"
