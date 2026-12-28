import * as z from "zod";
import type { UbigeoDirectory } from "@/modules/checkout/application/ports";
import { LIMA_METRO_PROVINCIA } from "@/modules/checkout/domain/shipping";
import type {
  ResolvedUbigeo,
  UbigeoTree,
} from "@/modules/checkout/domain/ubigeo";
import type { MedusaClient } from "@/shared/lib/medusa/client";

/** INEI changes the tree every few years. */
const REVALIDATE_SECONDS = 24 * 60 * 60;

const placeSchema = z.object({ code: z.string(), name: z.string() });
const ubigeoSchema = z.object({
  ubigeo: z.array(
    placeSchema.extend({
      iso_3166_2: z.string(),
      provincias: z.array(
        placeSchema.extend({ distritos: z.array(placeSchema) }),
      ),
    }),
  ),
});

async function readUbigeo(client: MedusaClient) {
  const { ubigeo } = await client.get("/store/ubigeo", {
    schema: ubigeoSchema,
    revalidateSeconds: REVALIDATE_SECONDS,
  });
  return ubigeo;
}

/** `DATA_SOURCE=medusa`: the whole tree of the API (`GET /store/ubigeo`). */
export function createMedusaUbigeoDirectory(
  client: MedusaClient,
): UbigeoDirectory {
  return {
    async tree(): Promise<UbigeoTree> {
      const ubigeo = await readUbigeo(client);
      return ubigeo.map(
        ({ iso_3166_2: _iso, ...departamento }) => departamento,
      );
    },
  };
}

export type MedusaPlaces = {
  /** The places of a distrito code (an address `postal_code`), or null. */
  resolve(distritoCode: string): ResolvedUbigeo | null;
  /**
   * The ISO 3166-2 code Medusa needs as an address `province`: it decides the
   * shipping option. Lima Metropolitana has its own, apart from the rest of
   * its departamento. Throws for an unknown distrito.
   */
  subdivisionOf(distritoCode: string): string;
};

/** Translates between Medusa addresses and the domain's ubigeo. */
export async function readMedusaPlaces(
  client: MedusaClient,
): Promise<MedusaPlaces> {
  const ubigeo = await readUbigeo(client);

  function find(distritoCode: string) {
    for (const departamento of ubigeo) {
      if (!distritoCode.startsWith(departamento.code)) continue;
      for (const provincia of departamento.provincias) {
        const distrito = provincia.distritos.find(
          ({ code }) => code === distritoCode,
        );
        if (distrito) return { departamento, provincia, distrito };
      }
    }
    return null;
  }

  return {
    resolve(distritoCode) {
      const found = find(distritoCode);
      return (
        found && {
          departamento: {
            code: found.departamento.code,
            name: found.departamento.name,
          },
          provincia: { code: found.provincia.code, name: found.provincia.name },
          distrito: { ...found.distrito },
        }
      );
    },
    subdivisionOf(distritoCode) {
      const found = find(distritoCode);
      if (!found) throw new RangeError(`Unknown distrito "${distritoCode}"`);
      return found.provincia.code === LIMA_METRO_PROVINCIA
        ? "pe-lma"
        : found.departamento.iso_3166_2;
    },
  };
}
