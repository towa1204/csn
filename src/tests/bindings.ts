import { env } from "cloudflare:workers";
import type { Env } from "../config/env.ts";

export const testEnv: Env = {
  CSN: (env as Env).CSN,
  ASSETS: (env as Env).ASSETS,
};
