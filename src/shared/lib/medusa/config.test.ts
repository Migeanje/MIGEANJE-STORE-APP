// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readMedusaConfig } from "./config";

const ENV = {
  MEDUSA_BACKEND_URL: "http://localhost:9000",
  MEDUSA_PUBLISHABLE_KEY: "pk_test",
};

describe("readMedusaConfig", () => {
  it("reads the backend URL and the publishable key", () => {
    expect(readMedusaConfig(ENV)).toEqual({
      backendUrl: "http://localhost:9000",
      publishableKey: "pk_test",
    });
  });

  it("trims values and drops the trailing slash of the URL", () => {
    expect(
      readMedusaConfig({
        MEDUSA_BACKEND_URL: " https://api.example.pe/ ",
        MEDUSA_PUBLISHABLE_KEY: " pk_test ",
      }),
    ).toEqual({
      backendUrl: "https://api.example.pe",
      publishableKey: "pk_test",
    });
  });

  it.each(["MEDUSA_BACKEND_URL", "MEDUSA_PUBLISHABLE_KEY"])(
    "names %s when it is missing or blank",
    (name) => {
      expect(() => readMedusaConfig({ ...ENV, [name]: undefined })).toThrow(
        name,
      );
      expect(() => readMedusaConfig({ ...ENV, [name]: "  " })).toThrow(name);
    },
  );

  it.each(["localhost:9000", "ftp://localhost", "nope"])(
    "refuses the backend URL %s",
    (url) => {
      expect(() =>
        readMedusaConfig({ ...ENV, MEDUSA_BACKEND_URL: url }),
      ).toThrow("MEDUSA_BACKEND_URL must be an http(s) URL");
    },
  );

  it("refuses a key that is not publishable, without printing it", () => {
    const read = () =>
      readMedusaConfig({ ...ENV, MEDUSA_PUBLISHABLE_KEY: "sk_secret" });
    expect(read).toThrow("MEDUSA_PUBLISHABLE_KEY must start with pk_");
    expect(read).not.toThrow("sk_secret");
  });
});
