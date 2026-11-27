import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { BETTER_AUTH_SECRET, BETTER_AUTH_URL } from './constants';
import { pool } from './db';

export const authOptions = {
  database: pool,
  secret: BETTER_AUTH_SECRET,
  baseURL: BETTER_AUTH_URL,
  emailAndPassword: {
    enabled: true,
    // Nadie puede registrarse desde la web: el boss se crea con `bun run boss:create`
    disableSignUp: true,
  },
} satisfies BetterAuthOptions;

export const auth = betterAuth(authOptions);
