import { createClientIp } from "@speicherstadt/auth-security";

/**
 * The address Better Auth's rate limit counts a client by (sign-in, sign-up: a few tries in ten
 * seconds). Better Auth takes it from a header (@better-auth/core utils/ip.mjs getIP); left at
 * `x-forwarded-for`, a client sets that itself, gets a new count with every value, or, without
 * the header, shares one count with everyone else. So the server resolves the client address
 * itself (walking from the peer past SCHREIBZEUG_TRUSTED_PROXIES), writes only that address into
 * this header, and drops whatever a client sent under that name.
 */
export const CLIENT_IP_HEADER = "x-schreibzeug-client-ip";

/**
 * Builds a marker that writes the resolved client address onto each incoming request, replacing
 * any copy the client sent. Bun's request is changed in place: its WebSocket upgrade needs the
 * request it was given.
 */
export const createClientAddressMarker = (trustedProxies: readonly string[]) => {
  const resolve = createClientIp({ trustedProxies });
  return (request: Request, peer: string | undefined): Request => {
    const address = resolve(request.headers, peer);
    if (address) request.headers.set(CLIENT_IP_HEADER, address);
    else request.headers.delete(CLIENT_IP_HEADER);
    return request;
  };
};

/** One-shot helper for tests and callers without a cached marker. */
export const markClientAddress = (
  request: Request,
  peer: string | undefined,
  trustedProxies: readonly string[],
): Request => createClientAddressMarker(trustedProxies)(request, peer);
