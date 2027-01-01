#!/bin/sh
# Steht in den Tests von local.rs für den lokalen Server: Wie apps/local/src/main.ts speichert und endet er,
# sobald seine Eingabe schließt, hier nach der halben Sekunde, die ein Editor brauchen darf.
echo "SCHREIBZEUG_LOCAL_READY http://127.0.0.1:1"
cat > /dev/null
sleep 0.5
echo saved > "$SCHREIBZEUG_LOCAL_ROOT/saved"
