import { cleanText } from "../../campaign.js";
import { getTitleLocationsBatch } from "../../db/locations.js";
import { dateNoteOf, latestPerTitle, visibleReleases } from "../../db/visibleReleases.js";
import { cityArg, citySchema } from "./args.js";
import type { AgentTool, AgentToolDeps } from "./types.js";

const LIMIT = 10;

export function titlesShotInTool(deps: AgentToolDeps): AgentTool {
  return {
    spec: {
      type: "function",
      function: {
        name: "titles_shot_in",
        description: "List releases Spotlight knows that are recorded as filmed or set in a launch city, with the kind (filmed or set) and a landmark when one is known. Up to 10.",
        parameters: { type: "object", properties: { city: citySchema() }, required: ["city"], additionalProperties: false },
      },
    },
    async run(args) {
      const c = cityArg(args.city);
      if (!c.ok) return c.error;
      const { city } = c;
      // Only releases the calendar shows, so every row can be briefed. Records
      // with no source are skipped by the read, as everywhere: a claim with no
      // attribution is not shown.
      const releases = latestPerTitle(await visibleReleases(deps.sql));
      const places = await getTitleLocationsBatch(deps.sql, releases, city.slug);
      const titles = releases
        .flatMap((r) => (places.get(`${r.mediaType}:${r.tmdbId}`) ?? []).map((place) => ({ r, place })))
        .sort((a, b) => Number(b.place.landmark !== null) - Number(a.place.landmark !== null)
          || b.r.releaseDate.localeCompare(a.r.releaseDate) || a.r.tmdbId - b.r.tmdbId || a.place.kind.localeCompare(b.place.kind))
        .slice(0, LIMIT)
        .map(({ r, place }) => ({
          tmdbId: r.tmdbId,
          mediaType: r.mediaType,
          title: cleanText(r.title, 100),
          releaseDate: r.releaseDate,
          ...dateNoteOf(r),
          kind: place.kind,
          landmark: place.landmark ? cleanText(place.landmark, 60) : null,
        }));
      return {
        summary: `${titles.length} title(s) recorded as shot or set in ${city.name}.`,
        city: city.slug,
        titles,
        ...(titles.length === 0
          ? { note: `No title in Spotlight's release data is recorded as shot or set in ${city.name}. Coverage is partial (public Wikipedia and Wikidata records, patchy for India), so this does not mean none were.` }
          : {}),
      };
    },
  };
}
