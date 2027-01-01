import { z } from "zod";

// Zod probiert beim Bau eines Schemas `new Function`, um zu sehen, ob es seine Prüfungen übersetzen
// darf. Die Content-Security-Policy führt keine Zeichenketten als Code aus
// (apps/server/src/security-headers.ts), also prüft es ohne und fragt nicht erst; main.tsx lädt dies
// vor allem anderen.
z.config({ jitless: true });
