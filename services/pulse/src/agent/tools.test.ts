import { describe, expect, it, vi } from "vitest";
import type { EvidenceSection } from "../../../../shared/types/pulse.js";
import { allCities } from "../cities.js";
import type { QlooClient } from "../qloo/client.js";
import { call, collect, toolCallMsg, user, assistant } from "../testing/agent.js";
import { boardSql, newBoardDb, seedEvidence } from "../testing/boardFakes.js";
import { fixtureDeps, newDb } from "../testing/fakes.js";
import { fakeLlm } from "../testing/llm.js";
import { runAgent } from "./loop.js";
import { buildTools, createToolProvider, CHAT_QLOO_TOOLS, QLOO_EXTRA_TOOLS, type AgentTool, type AgentToolDeps } from "./tools.js";

const TODAY = new Date("2026-10-21T06:00:00Z");
const daysAgo = (n: number) => new Date(TODAY.getTime() - n * 86_400_000);

type Rows = Record<string, unknown>[];
function recordingSql(rows: Rows | ((text: string) => Rows)) {
  const calls: { text: string; values: unknown[] }[] = [];
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ").trim();
    calls.push({ text, values });
    return Promise.resolve(typeof rows === "function" ? rows(text) : rows);
  }) as unknown as AgentToolDeps["sql"];
  return { sql, calls };
}

function harnessTools(...names: string[]) {
  return names.map((name) => ({
    name,
    description: `The ${name} tool.`,
    inputSchema: { type: "object", properties: { entity: { type: "string" } }, required: ["entity"], additionalProperties: false },
  }));
}

function toolDeps(over: Partial<AgentToolDeps> = {}): AgentToolDeps & { qlooCalls: Record<string, number> } {
  const f = fixtureDeps();
  return {
    sql: f.sql as unknown as AgentToolDeps["sql"],
    qloo: f.qloo,
    resolve: f.resolve,
    header: f.header,
    isKnown: async () => true,
    enqueueWarm: vi.fn(),
    now: () => TODAY,
    onError: vi.fn(),
    ...over,
    qlooCalls: f.qlooCalls,
  };
}

const find = (tools: AgentTool[], name: string) => tools.find((t) => t.spec.function.name === name)!;
const names = (tools: AgentTool[]) => tools.map((t) => t.spec.function.name);

describe("buildTools: which tools the model gets", () => {
  it("always has the four Pulse tools", async () => {
    expect(names(await buildTools(toolDeps()))).toEqual(expect.arrayContaining(["pulse_board", "release_brief", "search_releases", "titles_shot_in"]));
  });

  it("only allowlisted harness tools are exposed", async () => {
    const qloo = { ...toolDeps().qloo, listTools: async () => harnessTools("qloo_recommend", "qloo_dangerous_admin", "qloo_capabilities", "qloo_trends", "qloo_entity_tags", "qloo_where_popular", "shell_exec") } as QlooClient;
    const out = names(await buildTools(toolDeps({ qloo })));
    expect(out).toContain("qloo_recommend");
    expect(out).toContain("qloo_where_popular");
    for (const bad of ["qloo_dangerous_admin", "qloo_capabilities", "qloo_trends", "qloo_entity_tags", "shell_exec"]) expect(out).not.toContain(bad);
  });

  it("the chat allowlist is exactly three Qloo tools; the other four are defined but not exposed", () => {
    expect([...CHAT_QLOO_TOOLS].sort()).toEqual(["qloo_audience_demographics", "qloo_recommend", "qloo_where_popular"]);
    expect([...QLOO_EXTRA_TOOLS].sort()).toEqual(["qloo_compare_audiences", "qloo_describe", "qloo_find_tags", "qloo_rank"]);
  });

  it("the chat exposes exactly seven tools (four Pulse + three Qloo), plus the fixture echo in fixtures mode", async () => {
    // The harness lists all seven real tools and the fixture echo; the four extras and (outside fixtures mode) the echo are filtered out.
    const all = harnessTools(...CHAT_QLOO_TOOLS, ...QLOO_EXTRA_TOOLS, "qloo_fixture_echo");
    const qloo = { ...toolDeps().qloo, listTools: async () => all } as QlooClient;
    expect(names(await buildTools(toolDeps({ qloo }))).sort()).toEqual([
      "pulse_board", "qloo_audience_demographics", "qloo_recommend", "qloo_where_popular", "release_brief", "search_releases", "titles_shot_in",
    ]);
    expect(names(await buildTools(toolDeps({ qloo, fixtures: true }))).sort()).toEqual([
      "pulse_board", "qloo_audience_demographics", "qloo_fixture_echo", "qloo_recommend", "qloo_where_popular", "release_brief", "search_releases", "titles_shot_in",
    ]);
  });

  it("does not expose the dropped extras even when the harness lists them", async () => {
    const qloo = { ...toolDeps().qloo, listTools: async () => harnessTools(...QLOO_EXTRA_TOOLS) } as QlooClient;
    expect(names(await buildTools(toolDeps({ qloo })))).toEqual(["pulse_board", "release_brief", "search_releases", "titles_shot_in"]);
  });

  it("offers an allowlisted tool only if the harness actually lists it", async () => {
    const qloo = { ...toolDeps().qloo, listTools: async () => harnessTools("qloo_where_popular") } as QlooClient;
    const out = names(await buildTools(toolDeps({ qloo })));
    expect(out).toContain("qloo_where_popular");
    expect(out).not.toContain("qloo_recommend");
  });

  it("allows the fixture client's echo tool only in fixtures mode", async () => {
    const real = names(await buildTools(toolDeps()));
    expect(real).not.toContain("qloo_fixture_echo");
    const fixtures = names(await buildTools(toolDeps({ fixtures: true })));
    expect(fixtures).toContain("qloo_fixture_echo");
  });

  it("the Pulse tools are not counted against the Qloo budget", async () => {
    const tools = await buildTools(toolDeps());
    for (const n of ["pulse_board", "release_brief", "search_releases", "titles_shot_in"]) expect(find(tools, n).budget).toBeUndefined();
  });

  it("sends the provider a conservative schema: no examples, defaults or uniqueItems, but type and required kept", async () => {
    const inputSchema = {
      $schema: "http://json-schema.org/draft-07/schema#", type: "object", required: ["entity"], additionalProperties: false,
      properties: { entity: { type: "string", minLength: 1, examples: ["x"] }, limit: { type: "integer", default: 10, minimum: 1 }, tags: { type: "array", uniqueItems: true, items: { type: "string" } } },
    };
    const qloo = { ...toolDeps().qloo, listTools: async () => [{ name: "qloo_recommend", description: "d", inputSchema }] } as QlooClient;
    const params = find(await buildTools(toolDeps({ qloo })), "qloo_recommend").spec.function.parameters;
    expect(params).toEqual({
      type: "object", required: ["entity"], additionalProperties: false,
      properties: { entity: { type: "string", minLength: 1 }, limit: { type: "integer", minimum: 1 }, tags: { type: "array", items: { type: "string" } } },
    });
  });

  it("uses the harness's own schema as the tool's parameters", async () => {
    const qloo = { ...toolDeps().qloo, listTools: async () => harnessTools("qloo_recommend") } as QlooClient;
    const tool = find(await buildTools(toolDeps({ qloo })), "qloo_recommend");
    expect(tool.spec.function.parameters).toMatchObject({ type: "object", properties: { entity: { type: "string" } }, additionalProperties: false });
    expect(tool.spec.type).toBe("function");
  });

  it("degrades to the Pulse tools when the harness cannot be listed, and logs why", async () => {
    const onError = vi.fn();
    const qloo = { ...toolDeps().qloo, listTools: async () => { throw new Error("harness down"); } } as QlooClient;
    const out = names(await buildTools(toolDeps({ qloo, onError })));
    expect(out).toEqual(["pulse_board", "release_brief", "search_releases", "titles_shot_in"]);
    expect(onError).toHaveBeenCalledWith("listTools", expect.any(Error));
  });

  it("a harness tool calls the harness with the arguments and hands back a compact result", async () => {
    const callTool = vi.fn(async () => ({
      schema_version: "1.0-preview.1", operation: "describe", status: "ok", summary: "Found it.", result_count: 1,
      results: [{ name: "Fake Place", extra: "y".repeat(2000), list: Array.from({ length: 50 }, (_, i) => i) }],
      execution: { transport: "mcp", correlation_id: "abc", duration_ms: 3 }, provenance: { source: "qloo", endpoint: "/x", documentation: "d" },
      query_intent: { big: "z".repeat(5000) },
    }));
    const qloo = { ...toolDeps().qloo, listTools: async () => harnessTools("qloo_recommend"), callTool } as unknown as QlooClient;
    const tool = find(await buildTools(toolDeps({ qloo })), "qloo_recommend");
    const ac = new AbortController();
    const out = (await tool.run({ entity: "Fake Place" }, { signal: ac.signal })) as Record<string, unknown>;
    // The call's signal travels to the client, so a queued call can be dropped.
    expect(callTool).toHaveBeenCalledWith("qloo_recommend", { entity: "Fake Place" }, { signal: ac.signal });
    expect(tool.budget).toBe("harness");
    expect(out).toMatchObject({ tool: "qloo_recommend", status: "ok", summary: "Found it.", result_count: 1 });
    expect(out).not.toHaveProperty("execution");
    expect(out).not.toHaveProperty("query_intent");
    expect(JSON.stringify(out).length).toBeLessThan(3000);
  });

  it("a harness error envelope reaches the model as data (code and recovery hint), not an exception", async () => {
    const callTool = vi.fn(async () => ({ status: "error", error: { code: "validation", layer: "input", retryable: false, recovery: "Pass an entity." } }));
    const qloo = { ...toolDeps().qloo, listTools: async () => harnessTools("qloo_recommend"), callTool } as unknown as QlooClient;
    const out = await find(await buildTools(toolDeps({ qloo })), "qloo_recommend").run({});
    expect(out).toMatchObject({ tool: "qloo_recommend", status: "error", error: { code: "validation", recovery: "Pass an entity." } });
  });
});

describe("createToolProvider", () => {
  it("builds once and reuses the tools until the ttl passes", async () => {
    const listTools = vi.fn(async () => harnessTools("qloo_recommend"));
    const qloo = { ...toolDeps().qloo, listTools } as QlooClient;
    let now = 0;
    const get = createToolProvider(toolDeps({ qloo }), { ttlMs: 1000, now: () => now });
    await get(); await get();
    expect(listTools).toHaveBeenCalledTimes(1);
    now = 1001;
    await get();
    expect(listTools).toHaveBeenCalledTimes(2);
  });

  it("does not keep a degraded build (a harness outage must not stick for the ttl)", async () => {
    let fail = true;
    const listTools = vi.fn(async () => { if (fail) throw new Error("down"); return harnessTools("qloo_recommend"); });
    const qloo = { ...toolDeps().qloo, listTools } as QlooClient;
    const get = createToolProvider(toolDeps({ qloo }), { ttlMs: 1000, now: () => 0 });
    expect(names(await get())).not.toContain("qloo_recommend");
    fail = false;
    expect(names(await get())).toContain("qloo_recommend");
  });
});

describe("city and business type arguments are checked against the allowlists, and a bad one comes back as data", () => {
  const slugs = allCities().map((c) => c.slug);
  it.each([
    ["pulse_board", { city: "atlantis", business_type: "cafe" }, "unknown_city"],
    ["pulse_board", { city: "delhi", business_type: "bank" }, "unknown_business_type"],
    ["pulse_board", { city: "delhi", business_type: "constructor" }, "unknown_business_type"],
    ["pulse_board", {}, "unknown_city"],
    ["release_brief", { title_or_tmdb_id: "dune", city: "atlantis", business_type: "cafe" }, "unknown_city"],
    ["release_brief", { title_or_tmdb_id: "dune", city: "delhi", business_type: "bank" }, "unknown_business_type"],
    ["titles_shot_in", { city: "atlantis" }, "unknown_city"],
    ["titles_shot_in", { city: 5 }, "unknown_city"],
  ])("%s %j -> %s", async (tool, args, error) => {
    const spy = recordingSql([]);
    const out = (await find(await buildTools(toolDeps({ sql: spy.sql })), tool).run(args)) as { error: string; valid: string[] };
    expect(out.error).toBe(error);
    expect(out.valid).toEqual(error === "unknown_city" ? slugs : ["cafe", "d2c_food"]);
    expect(spy.calls).toHaveLength(0);
  });

  it("accepts a slug in any case and with stray spaces", async () => {
    const spy = recordingSql([]);
    const out = (await find(await buildTools(toolDeps({ sql: spy.sql })), "titles_shot_in").run({ city: "  DELHI " })) as { city: string };
    expect(out.city).toBe("delhi");
  });

  it("declares the allowlists as enums in the tool schemas", async () => {
    const tools = await buildTools(toolDeps());
    const params = find(tools, "pulse_board").spec.function.parameters as { properties: { city: { enum: string[] }; business_type: { enum: string[] } } };
    expect(params.properties.city.enum).toEqual(slugs);
    expect(params.properties.business_type.enum).toEqual(["cafe", "d2c_food"]);
  });
});

describe("pulse_board", () => {
  const rel = (id: number, date: string, popularity: number, title: string) => ({ tmdb_id: id, media_type: "movie" as const, title, release_date: date, popularity });

  function boardDeps(n: number, pending = 0, unresolved = 0) {
    const releases = Array.from({ length: n + pending + unresolved }, (_, i) => rel(i + 1, "2026-10-22", 100 - i, `Fake Release ${i + 1}`));
    const db = newBoardDb({ releases });
    for (let i = 0; i < n; i++) {
      db.entities.push({ tmdb_id: i + 1, media_type: "movie", qloo_entity_id: `fx-${i}`, method: "imdb", not_found: false, resolved_at: daysAgo(1) });
      const section: EvidenceSection<unknown> = { status: "ok", data: [{ lat: 28.55, lon: 77.2, geohash: "g", affinity: 0.9 - i * 0.05, popularity: 0.1 }], provenance: [] };
      seedEvidence(db, `fx-${i}`, "delhi", "heatmap", section, daysAgo(1));
      seedEvidence(db, `fx-${i}`, "delhi", "place_tags", { status: "ok", data: [{ tagId: "t", name: "Gym", affinity: 0.5 }], provenance: [] }, daysAgo(1));
    }
    for (let i = 0; i < unresolved; i++) {
      db.entities.push({ tmdb_id: n + pending + i + 1, media_type: "movie", qloo_entity_id: null, method: null, not_found: true, resolved_at: daysAgo(1) });
    }
    return toolDeps({ sql: boardSql(db) });
  }

  it("returns the top 5 ranked releases, compacted, with counts and what pending means", async () => {
    const deps = boardDeps(7, 2, 1);
    const out = (await find(await buildTools(deps), "pulse_board").run({ city: "delhi", business_type: "cafe" })) as Record<string, unknown>;
    const ranked = out.ranked as Record<string, unknown>[];
    expect(ranked).toHaveLength(5);
    expect(Object.keys(ranked[0]).sort()).toEqual(["localRank", "mediaType", "platform", "rankTotal", "releaseDate", "title", "tmdbId", "why"]);
    expect(out).toMatchObject({ city: "delhi", cityName: "Delhi", businessType: "cafe", rankedCount: 0,displayedCount:7, pendingCount: 2, unresolvedCount: 1 });
    expect(out.summary).toBe("0 Qloo-ranked, 7 displayed and 2 pending for Delhi (cafe).");
    expect(String(out.note)).toMatch(/pending means .*still loading/i);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(2800);
    expect(out).not.toHaveProperty("pending");
    expect(out).not.toHaveProperty("posterUrl");
  });

  it("tells the model when a date is not confirmed, on the board, in a search and in a brief", async () => {
    const db = newBoardDb({ calendar: [{ tmdb_id: 9, media_type: "movie", title: "Fake Listed", release_date: "2026-10-23", entry_type: "Movie", origin: "wikipedia" }],
      titleLocations: [{ tmdb_id: 9, media_type: "movie", city_slug: "delhi", kind: "filmed", source: "wikidata", landmark_label: null }] });
    const sql = boardSql(db);
    const header = async () => ({ title: "Fake Listed", posterUrl: null, releaseDate: "2026-10-23", dateNote: "Date to be confirmed" });
    const tools = await buildTools(toolDeps({ sql, header }));
    const dateNote = "Date to be confirmed";
    expect(await find(tools, "search_releases").run({ query: "listed" })).toMatchObject({ results: [{ dateNote }] });
    expect(await find(tools, "titles_shot_in").run({ city: "delhi" })).toMatchObject({ titles: [{ dateNote }] });
    expect(await find(tools, "release_brief").run({ title_or_tmdb_id: "9", media_type: "movie", city: "delhi", business_type: "cafe" })).toMatchObject({ dateNote });
    db.entities.push({ tmdb_id: 9, media_type: "movie", qloo_entity_id: "fx", method: "imdb", not_found: false, resolved_at: daysAgo(1) });
    seedEvidence(db, "fx", "delhi", "heatmap", { status: "ok", data: [{ lat: 28.55, lon: 77.2, geohash: "g", affinity: 0.9, popularity: 0.1 }], provenance: [] }, daysAgo(1));
    expect(await find(tools, "pulse_board").run({ city: "delhi", business_type: "cafe" })).toMatchObject({ ranked: [{ dateNote }] });
  });

  it("stays well inside the 2,800-character model budget even when every title and reason is as long as it can be", async () => {
    const long = "x".repeat(400);
    // 400-character titles and tag names: the tool cuts them, so the whole result still fits.
    const longDb = newBoardDb({ releases: Array.from({ length: 12 + 9 + 4 }, (_, i) => rel(i + 1, "2026-10-22", 100 - i, `${long}${i}`)) });
    for (let i = 0; i < 12; i++) {
      longDb.entities.push({ tmdb_id: i + 1, media_type: "movie", qloo_entity_id: `fx-${i}`, method: "imdb", not_found: false, resolved_at: daysAgo(1) });
      seedEvidence(longDb, `fx-${i}`, "delhi", "heatmap", { status: "ok", data: [{ lat: 28.55, lon: 77.2, geohash: "g", affinity: 0.9 - i * 0.05, popularity: 0.1 }], provenance: [] }, daysAgo(1));
      seedEvidence(longDb, `fx-${i}`, "delhi", "place_tags", { status: "ok", data: [{ tagId: "t", name: long, affinity: 0.5 }], provenance: [] }, daysAgo(1));
    }
    const out = await find(await buildTools(toolDeps({ sql: boardSql(longDb) })), "pulse_board").run({ city: "delhi", business_type: "cafe" });
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(2800);
    expect((out as { ranked: unknown[] }).ranked).toHaveLength(5);
    expect((out as { ranked: { why: string | null }[] }).ranked.some((r) => r.why)).toBe(true); // the reasons are kept
  });

  it("asks for pending titles to be warmed, as the board route does", async () => {
    const deps = boardDeps(0, 2);
    await find(await buildTools(deps), "pulse_board").run({ city: "delhi", business_type: "cafe" });
    expect(deps.enqueueWarm).toHaveBeenCalledTimes(2);
  });

  it("says so plainly when nothing is ranked yet", async () => {
    const out = (await find(await buildTools(boardDeps(0, 2)), "pulse_board").run({ city: "delhi", business_type: "d2c_food" })) as { ranked: unknown[]; note: string };
    expect(out.ranked).toEqual([]);
    expect(out.note).toMatch(/none are ranked yet|no release is ranked/i);
  });
});

describe("release_brief", () => {
  const base = { city: "delhi", business_type: "cafe" };
  const args = { title_or_tmdb_id: 550, media_type: "movie", ...base };

  it("collects the brief into a bounded summary: statuses, a few names, and the Qloo call names", async () => {
    const deps = toolDeps();
    const out = (await find(await buildTools(deps), "release_brief").run(args)) as { title: string; sections: Record<string, { status: string; calls: string[]; [k: string]: unknown }> };
    expect(out.title).toBe("Fixture Film");
    expect((out as unknown as { summary: string }).summary).toMatch(/^Brief for "Fixture Film" in Delhi: 7 sections \(.*6 ok.*1 empty.*\)\.$/);
    expect(Object.keys(out.sections).sort()).toEqual(["artists", "hook", "themes", "trend", "venues", "where", "who"].sort());
    expect(out.sections.who).toMatchObject({ status: "ok", calls: ["fixture:audience_demographics"] });
    expect((out.sections.who.topAge as unknown[])).toHaveLength(3);
    expect(out.sections.where.calls).toEqual(["fixture:where_popular"]);
    expect((out.sections.venues.names as string[]).length).toBeLessThanOrEqual(4);
    expect((out.sections.themes.names as string[]).length).toBeLessThanOrEqual(5);
    expect((out.sections.artists.names as string[]).length).toBeLessThanOrEqual(4);
    expect(out.sections.trend).toMatchObject({ status: "ok", present: true });
    expect(out.sections.hook).toMatchObject({ status: "empty" });
    expect(out.sections).not.toHaveProperty("campaign");
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(1800);
  });

  it("d2c_food includes brands, not venues", async () => {
    const out = (await find(await buildTools(toolDeps()), "release_brief").run({ ...args, business_type: "d2c_food" })) as { sections: Record<string, unknown> };
    expect(out.sections).toHaveProperty("brands");
    expect(out.sections).not.toHaveProperty("venues");
  });

  it("draws the top four labelled neighbourhoods with relative affinity, once each, and counts the unlabelled cells", async () => {
    const at = (i: number) => ({ lat: 28 + i * 0.1, lon: 77, geohash: `g${i}`, affinity: 0.9 - i * 0.05, popularity: 0.1 });
    const cells = [...Array.from({ length: 8 }, (_, i) => at(i)), { ...at(0), affinity: 0.1 }, { lat: 10, lon: 10, geohash: "far1", affinity: 0.5, popularity: 0 }, { lat: 11, lon: 11, geohash: "far2", affinity: 0.5, popularity: 0 }];
    const db = newDb();
    db.neighbourhoods.push(...Array.from({ length: 8 }, (_, i) => ({ name: `Fake Hood ${i}`, lat: at(i).lat, lon: at(i).lon })));
    const f = fixtureDeps({ db, heatmap: async () => ({ status: "ok", data: cells, provenance: [{ source: "qloo", call: "where_popular", params: {}, limits: "" }] }) });
    const deps = toolDeps({ sql: f.sql as unknown as AgentToolDeps["sql"], qloo: f.qloo });
    const out = (await find(await buildTools(deps), "release_brief").run(args)) as { sections: { where: { top: { name: string; affinity: number }[]; unlabelledCells: number; cells: number } } };
    expect(out.sections.where.top.length).toBeGreaterThanOrEqual(2);
    expect(out.sections.where.top.map((t) => t.name)).toEqual(["Fake Hood 0", "Fake Hood 1", "Fake Hood 2", "Fake Hood 3"].slice(0,out.sections.where.top.length));
    expect(out.sections.where.scope).toBe('city_heatmap');
    expect(out.sections.where.top[0].affinity).toBe(0.9);
    expect(out.sections.where).toMatchObject({ unlabelledCells: 2, cells: 11 });
  });

  it("makes no LLM call inside the tool: the campaign drafter is a no-op and the model is called only by the agent loop", async () => {
    const deps = toolDeps();
    const tools = await buildTools(deps);
    const llm = fakeLlm([toolCallMsg(call("release_brief", args)), assistant("Advice from the evidence.")]);
    const ev = await collect(runAgent(llm, tools, [user("brief me")]));
    expect(llm.calls).toHaveLength(2); // one per agent round, none from the tool
    expect(ev.map((e) => e.type)).toEqual(["tool", "tool_result", "message", "done"]);
    // The tool never reaches for a model: its deps have no client for one.
    expect(Object.keys(deps)).not.toContain("llm");
  });

  it("returns unknown_title as data when Spotlight does not know the title, and spends no Qloo call", async () => {
    const deps = toolDeps({ isKnown: async () => false });
    const out = await find(await buildTools(deps), "release_brief").run(args);
    expect(out).toEqual({ error: "unknown_title" });
    expect(Object.keys(deps.qlooCalls)).toEqual(["listTools"]); // listing the harness tools, nothing about the title
  });

  it("treats a numeric string as a tmdb id, and checks the media type it defaults to", async () => {
    const isKnown = vi.fn(async (k: { tmdbId: number; mediaType: string }) => k.mediaType === "tv");
    const out = (await find(await buildTools(toolDeps({ isKnown })), "release_brief").run({ ...base, title_or_tmdb_id: "1399" })) as { header?: unknown; mediaType: string; tmdbId: number };
    expect(isKnown).toHaveBeenCalledWith({ tmdbId: 1399, mediaType: "movie" });
    expect(isKnown).toHaveBeenCalledWith({ tmdbId: 1399, mediaType: "tv" });
    expect(out).toMatchObject({ tmdbId: 1399, mediaType: "tv" });
  });

  it("asks for the media type when a bare id is known as both", async () => {
    const out = await find(await buildTools(toolDeps({ isKnown: async () => true })), "release_brief").run({ ...base, title_or_tmdb_id: 12 });
    expect(out).toMatchObject({ error: "ambiguous_media_type" });
  });

  it("an explicit media_type is used as given", async () => {
    const isKnown = vi.fn(async () => true);
    await find(await buildTools(toolDeps({ isKnown })), "release_brief").run({ ...args, title_or_tmdb_id: 12, media_type: "tv" });
    expect(isKnown).toHaveBeenCalledTimes(1);
    expect(isKnown).toHaveBeenCalledWith({ tmdbId: 12, mediaType: "tv" });
  });

  it("resolves a title by the same search as search_releases, first match, media type from the match", async () => {
    const sql = boardSql(newBoardDb({
      releases: [{ tmdb_id: 777, media_type: "tv", title: "Fake Show", release_date: "2026-10-25" }, { tmdb_id: 778, media_type: "movie", title: "Fake Show Movie", release_date: "2026-10-26" }],
    }));
    const f = fixtureDeps();
    const header = vi.fn(f.header);
    const out = (await find(await buildTools(toolDeps({ sql, header })), "release_brief").run({ ...base, title_or_tmdb_id: "Fake Show" })) as { tmdbId: number; mediaType: string };
    expect(out).toMatchObject({ tmdbId: 777, mediaType: "tv" });
    expect(header).toHaveBeenCalledWith({ tmdbId: 777, mediaType: "tv" });
  });

  it("with a media_type given, the first match of that type", async () => {
    const sql = boardSql(newBoardDb({
      releases: [{ tmdb_id: 777, media_type: "tv", title: "Fake Show", release_date: "2026-10-25" }, { tmdb_id: 778, media_type: "movie", title: "Fake Show Movie", release_date: "2026-10-26" }],
    }));
    const out = (await find(await buildTools(toolDeps({ sql })), "release_brief").run({ ...args, title_or_tmdb_id: "Fake Show", media_type: "movie" })) as { tmdbId: number };
    expect(out.tmdbId).toBe(778);
  });

  it("answers unknown_title for a name nothing matches", async () => {
    const spy = recordingSql([]);
    const out = await find(await buildTools(toolDeps({ sql: spy.sql })), "release_brief").run({ ...base, title_or_tmdb_id: "No Such Film" });
    expect(out).toEqual({ error: "unknown_title" });
  });

  it("passes an error section's note through without the upstream text (the brief already sanitises it)", async () => {
    const deps = toolDeps({ resolve: async () => ({ entityId: null, reason: "not_in_qloo" as const }) });
    const out = (await find(await buildTools(deps), "release_brief").run(args)) as { hasQlooEntity: boolean; sections: Record<string, { status: string; note?: string; calls: string[] }> };
    expect(out.hasQlooEntity).toBe(false);
    expect(out.sections.who).toMatchObject({ status: "empty", calls: [] });
    expect(out.sections.who.note).toMatch(/no entity/i);
  });

  it("is bounded however much the sections hold, and cleans third-party text", async () => {
    const big = (n: number, label: string) => Array.from({ length: n }, (_, i) => ({ entityId: `e${i}`, name: `${label} <b>${i}</b> ${"long ".repeat(60)}`, affinity: 0.5, tagId: `t${i}`, address: "x", lat: 1, lon: 1, priceLevel: 1, tags: [] }));
    const qloo = {
      ...toolDeps().qloo,
      places: async () => ({ status: "ok", data: big(200, "Venue"), provenance: [{ source: "qloo", call: "recommend_places", params: {}, limits: "" }] }),
      artists: async () => ({ status: "ok", data: big(200, "Artist"), provenance: [] }),
    } as unknown as QlooClient;
    const out = (await find(await buildTools(toolDeps({ qloo })), "release_brief").run(args)) as { sections: { venues: { names: string[] } } };
    const text = JSON.stringify(out);
    expect(text.length).toBeLessThanOrEqual(1800);
    expect(text).not.toMatch(/[<>]/);
    expect(out.sections.venues.names.length).toBeGreaterThanOrEqual(1);
    expect(out.sections.venues.names.length).toBeLessThanOrEqual(4);
    expect(out.sections.venues.scope).toBe('city_venues');
  });
});

describe("release_brief size bound (free-tier token budget)", () => {
  it("stays within 1,800 serialised characters with every section full, long names, long notes and long call names", async () => {
    const long = (label: string, i: number) => `${label} ${i} ${"verylongname ".repeat(20)}`;
    const prov = [1, 2, 3, 4, 5, 6].map((i) => ({ source: "qloo", call: `a_very_long_qloo_call_name_number_${i}_${"z".repeat(60)}`, params: {}, limits: "" }));
    const sec = (data: unknown) => ({ status: "degraded", data, provenance: prov, note: "n".repeat(500) });
    const cellAt = (i: number) => ({ lat: 28 + i * 0.1, lon: 77, geohash: `g${i}`, affinity: 0.9 - i * 0.01, popularity: 0.1 });
    const db = newDb();
    db.neighbourhoods.push(...Array.from({ length: 30 }, (_, i) => ({ name: long("Hood", i), lat: cellAt(i).lat, lon: cellAt(i).lon })));
    db.locations.push(...Array.from({ length: 12 }, (_, i) => ({ place_name: long("Place", i), kind: i % 2 ? "set" : "filmed", landmark_label: long("Landmark", i), source: "both" })));
    const f = fixtureDeps({
      db,
      demographics: async () => sec({ age: { "18-24": 0.9, "25-29": 0.8, "30-34": 0.7, "35-44": 0.6, "45-54": 0.5, "55+": 0.4 }, gender: { male: 0.4, female: 0.6 } }),
      heatmap: async () => sec(Array.from({ length: 30 }, (_, i) => cellAt(i))),
      places: async () => sec(Array.from({ length: 30 }, (_, i) => ({ entityId: `v${i}`, name: long("Venue", i), address: null, lat: 1, lon: 1, priceLevel: 1, tags: [], affinity: 0.5 }))),
      placeTags: async () => sec(Array.from({ length: 30 }, (_, i) => ({ tagId: `t${i}`, name: long("Theme", i), affinity: 0.5 }))),
      artists: async () => sec(Array.from({ length: 30 }, (_, i) => ({ entityId: `a${i}`, name: long("Artist", i), affinity: 0.5 }))),
      brands: async () => sec(Array.from({ length: 30 }, (_, i) => ({ entityId: `b${i}`, name: long("Brand", i), affinity: 0.5 }))),
      trends: async () => sec(Array.from({ length: 30 }, (_, i) => ({ date: "2026-01-01", percentile: i / 30 }))),
    });
    const deps = toolDeps({ sql: f.sql as unknown as AgentToolDeps["sql"], qloo: f.qloo });
    for (const business_type of ["cafe", "d2c_food"]) {
      const out = await find(await buildTools(deps), "release_brief").run({ title_or_tmdb_id: 550, media_type: "movie", city: "delhi", business_type });
      const text = JSON.stringify(out);
      expect(text.length).toBeLessThanOrEqual(1800);
      expect(text).toContain("sections");
      // every section survived with its status, and the Qloo-backed ones with at least one call name
      const sections = (out as { sections: Record<string, { status: string; calls: string[] }> }).sections;
      expect(Object.keys(sections).length).toBe(7);
      for (const [k, sct] of Object.entries(sections)) {
        expect(typeof sct.status).toBe("string");
        if (k !== "hook") { expect(sct.status).toBe("degraded"); expect(sct.calls.length).toBeGreaterThanOrEqual(1); }
      }
    }
  });

  it("a typical brief keeps the roomy profile: up to 3 age buckets, 4 neighbourhoods, 4 venues, 5 themes, 4 artists", async () => {
    const out = (await find(await buildTools(toolDeps()), "release_brief").run({ title_or_tmdb_id: 550, media_type: "movie", city: "delhi", business_type: "cafe" })) as { sections: Record<string, Record<string, unknown[]>> };
    expect(out.sections.who.topAge).toHaveLength(3);
    expect(out.sections.venues.names).toHaveLength(4);
    expect(out.sections.themes.names).toHaveLength(4); // the fixture holds four tags
    expect(out.sections.artists.names).toHaveLength(4);
    expect(out.sections.trend).toMatchObject({ present: true });
    expect(out.sections.trend).not.toHaveProperty("points");
  });
});

describe("search_releases", () => {
  const tool = async (sql: AgentToolDeps["sql"]) => find(await buildTools(toolDeps({ sql })), "search_releases");

  const rel = (id: number, title: string, over = {}) => ({ tmdb_id: id, media_type: "movie" as const, title, release_date: "2026-10-22", ...over });
  const search = async (db: Parameters<typeof newBoardDb>[0], query: string) =>
    (await (await tool(boardSql(newBoardDb(db)))).run({ query })) as { results: { tmdbId: number; date: string }[]; query: string };

  it("matches any part of a title, whatever its case, and treats the query as plain text", async () => {
    const releases = [rel(1, "Wxyz 100% Pure"), rel(2, "Wxyz 100 Percent"), rel(3, "Wxyz a_b"), rel(4, "Wxyz axb"), rel(5, "Wxyz back\\slash")];
    const found = async (q: string) => (await search({ releases }, q)).results.map((r) => r.tmdbId);
    expect(await found("wXYZ 100%")).toEqual([1]);
    expect(await found("a_b")).toEqual([3]);
    expect(await found("back\\slash")).toEqual([5]);
    expect(await found(".*")).toEqual([]);
  });

  it("gives one row per title, the latest, with an exact title first", async () => {
    const out = await search({
      releases: [rel(1, "Qwvk"), rel(2, "Qwvk Part Two", { release_date: "2026-12-01" })],
      calendar: [{ ...rel(1, "Qwvk", { release_date: "2026-11-30" }), entry_type: "Movie" }],
    }, "QWVK");
    expect(out.results.map((r) => [r.tmdbId, r.date])).toEqual([[1, "2026-11-30"], [2, "2026-12-01"]]);
  });

  it("does not offer a title the calendar leaves out", async () => {
    expect((await search({ releases: [rel(1, "Hidden Film", { evidence: null })], calendar: [{ ...rel(2, "Hidden Film"), entry_type: "Movie", origin: "tmdb_upcoming" }] }, "hidden")).results).toEqual([]);
  });

  it("bounds the query at 80 characters and the results at 6", async () => {
    const out = await search({ releases: Array.from({ length: 30 }, (_, i) => rel(i + 1, `${"q".repeat(80)} ${i}`)) }, "q".repeat(300));
    expect(out.query.length).toBe(80);
    expect(out.results).toHaveLength(6);
  });

  it("maps rows to tmdbId/mediaType/title/date/platform", async () => {
    const out = await search({ releases: [rel(123, "Fake Show", { media_type: "tv" })] }, "fake");
    expect(out).toMatchObject({ results: [{ tmdbId: 123, mediaType: "tv", title: "Fake Show", date: "2026-10-22", platform: "Netflix" }] });
  });

  it("says plainly when nothing matches", async () => {
    const out = (await (await tool(recordingSql([]).sql)).run({ query: "zzz" })) as { results: unknown[]; note: string };
    expect(out.results).toEqual([]);
    expect(out.note).toMatch(/no release/i);
  });

  it.each([[{}], [{ query: "" }], [{ query: "   " }], [{ query: 5 }], [{ query: ["a"] }]])("%j -> an error result and no query", async (args) => {
    const spy = recordingSql([]);
    const out = (await (await tool(spy.sql)).run(args)) as { error: string };
    expect(out.error).toBe("empty_query");
    expect(spy.calls).toHaveLength(0);
  });
});

describe("titles_shot_in", () => {
  const tool = async (sql: AgentToolDeps["sql"]) => find(await buildTools(toolDeps({ sql })), "titles_shot_in");
  const rel = (id: number, over = {}) => ({ tmdb_id: id, media_type: "movie" as const, title: `Fake Title ${id}`, release_date: "2026-10-22", ...over });
  const at = (id: number, kind: "filmed" | "set" = "filmed", landmark: string | null = null, over = {}) =>
    ({ tmdb_id: id, media_type: "movie", city_slug: "delhi", kind, source: "wikidata", landmark_label: landmark, ...over });
  const shot = async (db: Parameters<typeof newBoardDb>[0]) => (await (await tool(boardSql(newBoardDb(db)))).run({ city: "delhi" })) as { titles: Record<string, unknown>[] };

  it("lists titles with kind and landmark, landmarks first, at most 10", async () => {
    const n = Array.from({ length: 30 }, (_, i) => i + 1);
    const out = await shot({ releases: n.map((i) => rel(i)), titleLocations: n.map((i) => at(i, i % 2 ? "filmed" : "set", i === 5 ? "Chandni Chowk" : null)) });
    expect(out.titles).toHaveLength(10);
    expect(out.titles[0]).toEqual({ tmdbId: 5, mediaType: "movie", title: "Fake Title 5", releaseDate: "2026-10-22", kind: "filmed", landmark: "Chandni Chowk" });
  });

  it("leaves out titles the calendar leaves out, another city's, the other media type's, and records with no source", async () => {
    const out = await shot({
      releases: [rel(1), rel(2, { evidence: null }), rel(3), rel(4), rel(5)],
      titleLocations: [at(1), at(2), at(3, "filmed", null, { city_slug: "mumbai" }), at(4, "filmed", null, { media_type: "tv" }), at(5, "filmed", null, { source: null }), at(6)],
    });
    expect(out.titles.map((t) => t.tmdbId)).toEqual([1]);
  });

  it("says honestly that the list is empty, and that this is not proof a title was not shot there", async () => {
    const out = (await (await tool(recordingSql([]).sql)).run({ city: "mumbai" })) as { titles: unknown[]; note: string };
    expect(out.titles).toEqual([]);
    expect(out.note).toMatch(/no title/i);
    expect(out.note).toMatch(/Mumbai/);
    expect(out.note).toMatch(/partial|not (proof|evidence)|does not mean/i);
  });
});
