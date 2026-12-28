// Test-only: a small answer of the API's `GET /store/ubigeo`.
export const MEDUSA_UBIGEO = [
  {
    code: "04",
    name: "Arequipa",
    iso_3166_2: "pe-are",
    provincias: [
      {
        code: "0401",
        name: "Arequipa",
        distritos: [{ code: "040103", name: "Cayma" }],
      },
    ],
  },
  {
    code: "15",
    name: "Lima",
    iso_3166_2: "pe-lim",
    provincias: [
      {
        code: "1501",
        name: "Lima",
        distritos: [{ code: "150122", name: "Miraflores" }],
      },
      {
        code: "1505",
        name: "Cañete",
        distritos: [{ code: "150501", name: "San Vicente de Cañete" }],
      },
    ],
  },
];
