export type MedusaConfig = {
  /** Without a trailing slash. */
  backendUrl: string;
  /** Selects the sales channel. Public, but only the server uses it. */
  publishableKey: string;
};

type Environment = Readonly<Record<string, string | undefined>>;

function required(env: Environment, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required when DATA_SOURCE=medusa.`);
  }
  return value;
}

/**
 * The Medusa connection settings. Throws an Error that names the variable (and
 * never prints a key) when one is missing or malformed.
 */
export function readMedusaConfig(env: Environment = process.env): MedusaConfig {
  const backendUrl = required(env, "MEDUSA_BACKEND_URL").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(backendUrl) || !URL.canParse(backendUrl)) {
    throw new Error("MEDUSA_BACKEND_URL must be an http(s) URL.");
  }
  const publishableKey = required(env, "MEDUSA_PUBLISHABLE_KEY");
  if (!publishableKey.startsWith("pk_")) {
    throw new Error("MEDUSA_PUBLISHABLE_KEY must start with pk_.");
  }
  return { backendUrl, publishableKey };
}
