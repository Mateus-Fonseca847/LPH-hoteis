import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Regra M01: telefone e WhatsApp do hotel não saem em respostas públicas.
// Veja docs/produto/contato-dos-hoteis.md.
const FAKE_PHONE = "(00) 0000-0000";
const FAKE_WHATSAPP = "(00) 00000-0000";
const FAKE_EMAIL = "reservas@hotel-ficticio.example";

const hotelRowWithContacts = {
  id: "hotel-ficticio",
  slug: "hotel-ficticio",
  name: "Hotel Fictício",
  shortDescription: "Hotel de teste",
  fullDescription: "Hotel de teste com contato fictício.",
  city: "Recife",
  state: "PE",
  address: "Rua de Teste, 0",
  phone: FAKE_PHONE,
  email: FAKE_EMAIL,
  whatsapp: FAKE_WHATSAPP,
  coverImageUrl: "/hotel-ficticio.webp",
  checkInTime: "14:00",
  checkOutTime: "12:00",
  latitude: null,
  longitude: null,
  isPublished: true,
  images: [],
  rooms: [],
  amenities: [],
  policies: [],
};

function expectNoDirectContact(value: unknown) {
  const serialized = JSON.stringify(value);

  expect(serialized).not.toContain(FAKE_PHONE);
  expect(serialized).not.toContain(FAKE_WHATSAPP);
  expect(serialized).not.toMatch(/"phone"|"whatsapp"/);
}

function mockDatabaseEnvironment() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PHASE", "");
  vi.stubEnv("DATABASE_URL", "postgresql://teste:teste@127.0.0.1:1/lph_teste");
  vi.doMock("next/cache", () => ({
    unstable_cache: (callback: unknown) => callback,
  }));
  vi.doMock("@/lib/hotel-archive", () => ({
    getPublicHotelWhere: vi.fn(async () => ({ isPublished: true })),
  }));
}

const compatibleHotelColumns = vi.fn(async () =>
  ["slug", "name", "city", "state", "coverImageUrl", "isPublished", "phone"].map((column_name) => ({
    column_name,
  }))
);

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.doUnmock("@/lib/prisma");
  vi.doUnmock("@/lib/hotel-archive");
  vi.doUnmock("next/cache");
  vi.unstubAllEnvs();
});

describe("dado público do hotel (6a)", () => {
  it("não pede telefone e WhatsApp ao banco e não os devolve, mesmo se vierem na linha", async () => {
    mockDatabaseEnvironment();
    const findFirst = vi.fn(async () => hotelRowWithContacts);
    vi.doMock("@/lib/prisma", () => ({
      prisma: { $queryRaw: compatibleHotelColumns, hotel: { findFirst } },
    }));

    const { getHotelPageData } = await import("@/lib/hotel-data");
    const hotel = await getHotelPageData("hotel-ficticio");

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ omit: { phone: true, whatsapp: true } })
    );
    expect(hotel).not.toBeNull();
    expect(hotel).not.toHaveProperty("phone");
    expect(hotel).not.toHaveProperty("whatsapp");
    expect(hotel?.email).toBe(FAKE_EMAIL);
    expectNoDirectContact(hotel);
  });

  it("também remove o contato direto na consulta de reserva sem quartos", async () => {
    mockDatabaseEnvironment();
    const findFirst = vi
      .fn()
      .mockRejectedValueOnce(new Error('relation "public.HotelRoom" does not exist'))
      .mockResolvedValueOnce(hotelRowWithContacts);
    vi.doMock("@/lib/prisma", () => ({
      prisma: { $queryRaw: compatibleHotelColumns, hotel: { findFirst } },
    }));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { getHotelPageData } = await import("@/lib/hotel-data");
    const hotel = await getHotelPageData("hotel-ficticio");

    expect(findFirst).toHaveBeenCalledTimes(2);
    expect(findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ omit: { phone: true, whatsapp: true } })
    );
    expect(hotel?.email).toBe(FAKE_EMAIL);
    expectNoDirectContact(hotel);
  });

  it("não copia o contato dos dados locais de desenvolvimento", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_LOCAL_HOTEL_DATA_FALLBACK", "true");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("DATABASE_URL", "");
    vi.doMock("next/cache", () => ({
      unstable_cache: (callback: unknown) => callback,
    }));
    vi.doMock("@/lib/prisma", () => ({ prisma: {} }));

    const { hotels } = await import("@/data/hotels");
    const { getHotelPageData } = await import("@/lib/hotel-data");
    const source = hotels[0];
    const hotel = await getHotelPageData(source.slug);

    expect(hotel?.slug).toBe(source.slug);
    expect(hotel).not.toHaveProperty("phone");
    expect(hotel).not.toHaveProperty("whatsapp");
    expect(JSON.stringify(hotel)).not.toContain(source.contacts.phone);
    expect(JSON.stringify(hotel)).not.toContain(source.contacts.whatsapp);
  });
});

describe("APIs e listagens públicas (6c)", () => {
  it("GET /api/hoteis/sugestoes não pede nem devolve telefone e WhatsApp", async () => {
    mockDatabaseEnvironment();
    const findMany = vi.fn(async () => [hotelRowWithContacts]);
    vi.doMock("@/lib/prisma", () => ({ prisma: { hotel: { findMany } } }));

    const { GET } = await import("@/app/api/hoteis/sugestoes/route");
    const response = await GET(new Request("http://localhost/api/hoteis/sugestoes?q=Recife"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(JSON.stringify(body)).toContain("Hotel Fictício");
    expect(findMany).toHaveBeenCalled();
    for (const [query] of findMany.mock.calls as unknown as Array<
      [{ select: Record<string, unknown> }]
    >) {
      expect(query.select).not.toHaveProperty("phone");
      expect(query.select).not.toHaveProperty("whatsapp");
    }
    expectNoDirectContact(body);
  });

  it("POST /api/viagem/recomendacoes não devolve telefone e WhatsApp", async () => {
    mockDatabaseEnvironment();
    const findMany = vi.fn(async () => [hotelRowWithContacts]);
    vi.doMock("@/lib/prisma", () => ({ prisma: { hotel: { findMany } } }));

    const { POST } = await import("@/app/api/viagem/recomendacoes/route");
    const response = await POST(
      new Request("http://localhost/api/viagem/recomendacoes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ destination: "Recife", tripType: "Lazer" }),
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(JSON.stringify(body)).toContain("Hotel Fictício");
    expectNoDirectContact(body);
  });

  it("a busca pública e o mapa não pedem telefone e WhatsApp ao banco", async () => {
    mockDatabaseEnvironment();
    const findMany = vi.fn(async () => []);
    vi.doMock("@/lib/prisma", () => ({ prisma: { hotel: { findMany } } }));

    const { searchPublishedHotels } = await import("@/lib/hotel-search");
    const { getPublishedMapHotels } = await import("@/lib/hotel-map");
    await searchPublishedHotels("Recife");
    await getPublishedMapHotels();

    expect(findMany).toHaveBeenCalledTimes(2);
    for (const [query] of findMany.mock.calls as unknown as Array<
      [{ select: Record<string, unknown> }]
    >) {
      expect(query.select).toBeDefined();
      expect(query.select).not.toHaveProperty("phone");
      expect(query.select).not.toHaveProperty("whatsapp");
    }
  });

  it("o mapa público descarta o contato direto ao montar os pontos", async () => {
    vi.doMock("next/cache", () => ({
      unstable_cache: (callback: unknown) => callback,
    }));
    vi.doMock("@/lib/prisma", () => ({ prisma: {} }));

    const { mapHotelsForPublicMap } = await import("@/lib/hotel-map");
    const points = mapHotelsForPublicMap([
      { ...hotelRowWithContacts, latitude: "-8.05", longitude: "-34.9" },
    ] as unknown as Parameters<typeof mapHotelsForPublicMap>[0]);

    expect(points.length).toBeGreaterThan(0);
    expectNoDirectContact(points);
  });
});

describe("admin continua com o contato do hotel (6d)", () => {
  it("a consulta de completude do admin seleciona telefone e WhatsApp", async () => {
    const { getHotelCompletenessSelect } = await import("@/lib/admin/hotel-completeness");
    const select = getHotelCompletenessSelect(new Date(Date.UTC(2026, 6, 1)));

    expect(select).toMatchObject({ phone: true, email: true, whatsapp: true });
  });

  it("o admin aponta o contato como pendente quando falta o telefone do hotel", async () => {
    const { calculateHotelCompleteness } = await import("@/lib/admin/hotel-completeness");
    const adminHotel = {
      ...hotelRowWithContacts,
      images: [{ id: "image-1" }],
      amenities: [{ id: "amenity-1" }],
      policies: [{ id: "policy-1" }],
      rooms: [{ units: 1, rates: [{ id: "rate-1" }], availability: [] }],
    };

    expect(calculateHotelCompleteness(adminHotel).pending).not.toContain("Contato");
    expect(calculateHotelCompleteness({ ...adminHotel, phone: "" }).pending).toContain("Contato");
  });
});
