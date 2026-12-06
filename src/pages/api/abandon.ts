import type { APIRoute } from "astro";
import { resolvePublicContentToken } from "../../loaders/public-content";
import { isValidBdPhone, isValidEmail, normalizeBdPhone } from "../../lib/lead";

// POST /api/abandon — same-origin proxy for abandoned-lead capture.
//
// The contact form fires this (fire-and-forget) as soon as a VALID
// email or Bangladeshi phone number has been typed, even if the
// visitor never submits. The dashboard endpoint
// POST {PUBLIC_CONTENT_API_URL}/api/public/abandoned stores the
// capture for the CRM Recovery queue; the integration token is
// attached server-side exactly like /api/contact and never reaches
// the browser.
//
// Semantics are deliberately silent: every outcome returns 204 —
// invalid payload, disallowed origin, missing config, upstream
// failure. The visitor must never see an error for a background
// capture, and a 204-everything surface gives spammers no oracle
// about what was accepted. Only a well-formed email OR a valid BD
// phone is forwarded; anything else is dropped here, and the
// dashboard validates again (server never trusts the browser).
export const prerender = false;

/** Same lookup as /api/contact (Worker runtime env, then build-time env). */
async function resolveApiBase(): Promise<string | undefined> {
	try {
		const { env } = await import("cloudflare:workers");
		const runtime = (env as Record<string, unknown>)
			.PUBLIC_CONTENT_API_URL;
		if (typeof runtime === "string" && runtime) {
			return runtime.replace(/\/$/, "");
		}
	} catch {
		// Not running in a Worker (local dev / build) — fall through.
	}
	const fromEnv = import.meta.env.PUBLIC_CONTENT_API_URL as
		| string
		| undefined;
	return (fromEnv ?? "").replace(/\/$/, "") || undefined;
}

function asField(value: unknown, max: number): string {
	return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Per-visitor rate-limit key for the dashboard (see /api/contact). */
function visitorIp(request: Request): string | undefined {
	const cf = request.headers.get("cf-connecting-ip")?.trim();
	if (cf) return cf;
	const forwarded = request.headers
		.get("x-forwarded-for")
		?.split(",")[0]
		?.trim();
	if (forwarded) return forwarded;
	return request.headers.get("x-real-ip")?.trim() || undefined;
}

/**
 * Own origins only: the Origin header must match the origin this
 * Worker was reached on (the same host that served the form —
 * apex, www, or workers.dev alike). sendBeacon/fetch POSTs always
 * carry Origin; a missing Origin is accepted only with a
 * same-origin fetch-metadata or Referer signal.
 */
function isOwnOrigin(request: Request): boolean {
	let own: string;
	try {
		own = new URL(request.url).origin;
	} catch {
		return false;
	}
	const origin = request.headers.get("origin");
	if (origin) return origin === own;
	if (request.headers.get("sec-fetch-site") === "same-origin") {
		return true;
	}
	const referer = request.headers.get("referer");
	if (referer) {
		try {
			return new URL(referer).origin === own;
		} catch {
			return false;
		}
	}
	return false;
}

const noContent = () => new Response(null, { status: 204 });

export const POST: APIRoute = async ({ request }) => {
	try {
		if (!isOwnOrigin(request)) return noContent();

		let body: unknown;
		try {
			body = await request.json();
		} catch {
			return noContent();
		}
		const input =
			body !== null && typeof body === "object"
				? (body as Record<string, unknown>)
				: {};

		// Forward only contact values that are actually usable —
		// a valid email and/or a valid BD phone (owner rule).
		const emailRaw = asField(input.email, 255);
		const phoneRaw = asField(input.phone, 50);
		const email = isValidEmail(emailRaw) ? emailRaw : undefined;
		const phone = isValidBdPhone(phoneRaw)
			? normalizeBdPhone(phoneRaw)
			: undefined;
		if (!email && !phone) return noContent();

		const name = asField(input.name, 200);
		const service = asField(input.service, 200);
		const source = asField(input.source, 100);
		const sourcePage = asField(input.sourcePage, 500);
		const lang = input.lang === "bn" ? "bn" : "en";

		const [apiBase, token] = await Promise.all([
			resolveApiBase(),
			resolvePublicContentToken(),
		]);
		if (!apiBase || !token) return noContent();

		const ip = visitorIp(request);
		await fetch(`${apiBase}/api/public/abandoned`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${token}`,
				...(ip ? { "x-visitor-ip": ip } : {}),
			},
			body: JSON.stringify({
				...(email ? { email } : {}),
				...(phone ? { phone } : {}),
				...(name ? { name } : {}),
				...(service ? { service } : {}),
				...(source ? { source } : {}),
				...(sourcePage ? { sourcePage } : {}),
				lang,
				// The CRM capture shape keeps free-form fields in
				// metadata (Recovery reads metadata.name); mirror the
				// same fields there so both endpoint shapes work.
				metadata: {
					...(name ? { name } : {}),
					...(service ? { service } : {}),
					...(source ? { source } : {}),
					lang,
				},
			}),
			signal: AbortSignal.timeout(5000),
		}).catch(() => undefined);
	} catch {
		// Fire-and-forget: capture failures are invisible by design.
	}
	return noContent();
};
