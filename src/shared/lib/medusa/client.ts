import * as z from "zod";
import type { MedusaConfig } from "./config";

const TIMEOUT_MS = 10_000;

type QueryValue = string | number | readonly string[] | undefined;

type GetOptions<Schema extends z.ZodType> = {
  /** Validates the answer; keys it does not name are dropped. */
  schema: Schema;
  /** Arrays are sent as `key[]=a&key[]=b`; undefined values are left out. */
  query?: Readonly<Record<string, QueryValue>>;
  /** Next.js data cache lifetime. Without it the answer is never cached. */
  revalidateSeconds?: number;
  /** E.g. the session cookie. Never together with `revalidateSeconds`. */
  headers?: Readonly<Record<string, string>>;
};

type ChangeOptions<Schema extends z.ZodType> = {
  schema: Schema;
  headers?: Readonly<Record<string, string>>;
  /** 10 seconds by default. */
  timeoutMs?: number;
  /** Sees a successful answer before its body is read (e.g. for cookies). */
  onResponse?: (response: Response) => void;
};

/** Changes are never cached. */
export type MedusaClient = {
  get<Schema extends z.ZodType>(
    path: string,
    options: GetOptions<Schema>,
  ): Promise<z.infer<Schema>>;
  post<Schema extends z.ZodType>(
    path: string,
    options: ChangeOptions<Schema> & { body: object },
  ): Promise<z.infer<Schema>>;
  delete<Schema extends z.ZodType>(
    path: string,
    options: ChangeOptions<Schema>,
  ): Promise<z.infer<Schema>>;
};

/**
 * Medusa answered with an HTTP error. Callers map `code` to customer copy.
 * Medusa's own message is left out: it is internal and must never be shown.
 */
export class MedusaRequestError extends Error {
  constructor(
    route: string,
    readonly status: number,
    readonly code: string | null,
    readonly type: string | null,
  ) {
    super(`Medusa ${route} answered ${status} (${code ?? type ?? "no code"})`);
    this.name = "MedusaRequestError";
  }
}

/** Medusa could not be reached or did not answer in time. */
export class MedusaUnavailableError extends Error {
  constructor(route: string, cause: unknown) {
    super(`Medusa ${route} is unreachable`, { cause });
    this.name = "MedusaUnavailableError";
  }
}

const errorBodySchema = z.object({
  code: z.string().nullable().catch(null),
  type: z.string().nullable().catch(null),
});

async function requestError(
  route: string,
  response: Response,
): Promise<MedusaRequestError> {
  const body = errorBodySchema.safeParse(
    await response.json().catch(() => null),
  );
  return new MedusaRequestError(
    route,
    response.status,
    body.data?.code ?? null,
    body.data?.type ?? null,
  );
}

function buildUrl(
  backendUrl: string,
  path: string,
  query: GetOptions<z.ZodType>["query"] = {},
): URL {
  const url = new URL(`${backendUrl}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (typeof value === "object") {
      for (const item of value) url.searchParams.append(`${key}[]`, item);
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

/**
 * A client for Medusa's store API, for server code only. Every answer goes
 * through a Zod schema, so a contract change fails here with the route's name
 * instead of rendering bad data.
 */
export function createMedusaClient(
  config: MedusaConfig,
  // Looked up per call: Next.js patches the global `fetch`.
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): MedusaClient {
  async function send<Schema extends z.ZodType>(
    route: string,
    url: URL,
    schema: Schema,
    { headers, ...init }: RequestInit,
    {
      onResponse,
      timeoutMs = TIMEOUT_MS,
    }: Pick<ChangeOptions<Schema>, "onResponse" | "timeoutMs"> = {},
  ): Promise<z.infer<Schema>> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        ...init,
        headers: {
          accept: "application/json",
          "x-publishable-api-key": config.publishableKey,
          ...headers,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new MedusaUnavailableError(route, error);
    }
    if (!response.ok) throw await requestError(route, response);
    onResponse?.(response);

    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new Error(
        `Unexpected answer from Medusa ${route}:\n${z.prettifyError(parsed.error)}`,
      );
    }
    return parsed.data;
  }

  return {
    get: (path, { schema, query, revalidateSeconds, headers }) =>
      send(
        `GET ${path}`,
        buildUrl(config.backendUrl, path, query),
        schema,
        revalidateSeconds === undefined
          ? { headers, cache: "no-store" }
          : { headers, next: { revalidate: revalidateSeconds } },
      ),
    post: (path, { schema, body, headers, ...rest }) =>
      send(
        `POST ${path}`,
        buildUrl(config.backendUrl, path),
        schema,
        {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "content-type": "application/json", ...headers },
          cache: "no-store",
        },
        rest,
      ),
    delete: (path, { schema, headers, ...rest }) =>
      send(
        `DELETE ${path}`,
        buildUrl(config.backendUrl, path),
        schema,
        { method: "DELETE", headers, cache: "no-store" },
        rest,
      ),
  };
}
