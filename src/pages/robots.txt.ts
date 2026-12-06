import type { APIRoute } from "astro";
import { getSiteSettings } from "../lib/settings";
import { resolveHostBase } from "../lib/detail";

// GET /robots.txt — on-demand (prerender = false), same pattern as
// sitemap.xml.ts, so it reads the live admin setting instead of a
// static file. This REPLACES public/robots.txt (deleted with this
// change): a static file can never honor the toggle, and its
// Sitemap URL pointed at a stale workers.dev subdomain.
//
// Base URL is REQUEST-HOST-AWARE (resolveHostBase): the Sitemap line
// must point at the host the crawler actually fetched robots.txt
// from — a Sitemap on another host is rejected as cross-host. So the
// request host wins; the admin site_url only fills in when there is
// no request host (never in the Worker), and SITE_URL is the last
// resort. A stale deploy can still serve an old robots.txt — that is
// a deploy problem, not a code problem: this file contains no
// hardcoded domain at all, so any fresh deploy is self-consistent
// on every domain it is served on.
//
// Search-indexing gate (admin toggle "search_indexing_enabled"):
//   OFF (default) → ONE wildcard group, `Disallow: /` — every
//     crawler stays out, AI bots included, and no Sitemap line is
//     emitted. Airtight by owner decision: indexing is off while
//     content is not ready / under maintenance, so nothing may be
//     indexed or surfaced by AI search in that state. (The meta
//     noindex,nofollow in Layout + the empty sitemap say the same.)
//   ON → wildcard `Allow: /` + Sitemap line, plus explicit AI
//     groups: AI *search* bots allowed (they cite pages in
//     answers), AI *training* bots blocked. Specific groups win
//     over the wildcard in robots semantics, so the training
//     blocks hold even though the wildcard allows.
export const prerender = false;

/** AI search/answer crawlers — allowed when indexing is ON. */
const AI_SEARCH_BOTS = [
	"OAI-SearchBot",
	"PerplexityBot",
	"ClaudeBot",
	"ChatGPT-User",
] as const;

/** AI training crawlers — blocked even when indexing is ON. */
const AI_TRAINING_BOTS = [
	"GPTBot",
	"CCBot",
	"Google-Extended",
	"Bytespider",
	"meta-externalagent",
	"Amazonbot",
] as const;

export const GET: APIRoute = async ({ request }) => {
	const settings = await getSiteSettings();
	const siteUrl = resolveHostBase(settings.siteUrl, request);
	const body = settings.searchIndexingEnabled
		? [
				"User-agent: *",
				"Allow: /",
				"",
				...AI_SEARCH_BOTS.flatMap((bot) => [
					`User-agent: ${bot}`,
					"Allow: /",
					"",
				]),
				...AI_TRAINING_BOTS.flatMap((bot) => [
					`User-agent: ${bot}`,
					"Disallow: /",
					"",
				]),
				`Sitemap: ${siteUrl}/sitemap.xml`,
				"",
			].join("\n")
		: ["User-agent: *", "Disallow: /", ""].join("\n");
	return new Response(body, {
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			// Fresh enough to pick up a toggle flip quickly, but
			// cached at the edge so crawlers don't hammer the API.
			"Cache-Control": "public, max-age=3600",
		},
	});
};
