#!/bin/sh
# Steht in den Tests für einen lokalen Server, der hängt: Er merkt nicht, dass seine Eingabe schließt.
echo "SCHREIBZEUG_LOCAL_READY http://127.0.0.1:1"
exec sleep 60
