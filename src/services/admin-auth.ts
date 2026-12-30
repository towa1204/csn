import { HTTPException } from "hono/http-exception";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Env } from "../config/env.ts";

const TEAM_DOMAIN =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export async function requireAdmin(request: Request, env: Env): Promise<void> {
  const issuer = env.CF_ACCESS_TEAM_DOMAIN;
  const audience = env.CF_ACCESS_AUD;
  if (!issuer || !TEAM_DOMAIN.test(issuer) || !audience) {
    throw new HTTPException(503, {
      message: "Cloudflare Access is not configured",
    });
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    throw new HTTPException(401, {
      message: "Cloudflare Access sign-in is required",
    });
  }

  let keys = keySets.get(issuer);
  if (!keys) {
    keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
    keySets.set(issuer, keys);
  }

  try {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ["RS256"],
      issuer,
      audience,
      requiredClaims: ["exp", "sub", "email"],
    });
    if (typeof payload.email === "string" && payload.email.length > 0) {
      return;
    }
  } catch {
    // The origin must also authenticate requests that bypass the Access routes.
  }
  throw new HTTPException(401, {
    message: "Invalid Cloudflare Access session",
  });
}
