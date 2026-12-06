import { useEffect, useRef, useState } from "preact/hooks";
import type { FormEvent, KeyboardEvent } from "preact/compat";
import { Check, ChevronDown } from "lucide-react";
import { PROFILE, SERVICES, type Service } from "../data/site";
import {
	isValidBdPhone,
	isValidEmail,
	leadPayload,
	normalizeBdPhone,
	validateLead,
	type LeadError,
} from "../lib/lead";
import {
	getDict,
	langFromPath,
	type ContactFormDict,
	type Lang,
} from "../lib/i18n";

interface ContactFormProps {
	service?: string;
	source?: string;
	/** Render the bare form (used by the Contact section) — no modal chrome. */
	inline?: boolean;
	lang?: Lang;
	/** Subset dict only (Issue 7B) — the 22 keys ContactForm reads. */
	dict?: ContactFormDict;
	/** Live-merged services (getServices(), passed down by the page) — defaults to build-time SERVICES. */
	services?: Service[];
	/** Admin-managed contact email (resolveProfileEmail) — defaults to PROFILE.email. */
	email?: string;
}

// The ONE shared contact form — used by the modal and inline in Contact.
// Validation is the exact contract in src/lib/lead.ts: Name required;
// Email OR Phone — at least one mandatory; BD phone + email format checks.
// Layout, labels and placeholders match the React preview exactly:
// "Your name *" / Email + Phone side by side / "Service (optional)" /
// "Message (optional)" + a big full-width teal "Send message" button.
// The "Prefer email?" line renders under the INLINE form only — the
// preview's modal has no such line.
export default function ContactForm({
	service,
	source,
	inline = false,
	lang = "en",
	dict,
	services,
	email: contactEmailProp,
}: ContactFormProps) {
	// One admin-managed email everywhere; repo value only as the
	// last-resort fallback when no page passed the resolved email.
	const contactEmail = contactEmailProp ?? PROFILE.email;
	// Language correctness: the URL is the source of truth, not the
	// island props. After a View-Transitions language switch the
	// props can lag one language behind (the EN page showing a BN
	// success popup) — derive the effective language from the path
	// and re-sync on every swap. When the URL language differs from
	// the prop, the prop dict is stale, so fall back to the URL
	// language's dictionary (correct language beats stale copy).
	const [urlLang, setUrlLang] = useState<Lang>(() =>
		typeof window !== "undefined"
			? langFromPath(window.location.pathname)
			: lang,
	);
	useEffect(() => {
		const sync = () =>
			setUrlLang(langFromPath(window.location.pathname));
		sync();
		document.addEventListener("astro:after-swap", sync);
		window.addEventListener("popstate", sync);
		return () => {
			document.removeEventListener("astro:after-swap", sync);
			window.removeEventListener("popstate", sync);
		};
	}, []);
	const effectiveLang = urlLang;
	const t =
		effectiveLang === lang ? (dict ?? getDict(lang)) : getDict(effectiveLang);
	// Live services when the page passed them, else the build-time rows
	// (same fallback pattern as Services.astro). The option VALUE stays
	// the English service name — that is what the lead payload sends
	// (projectType) and what the service modal pre-selects by.
	const serviceOptions = services ?? SERVICES;
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [phone, setPhone] = useState("");
	const [selectedService, setSelectedService] = useState(service ?? "");
	const [message, setMessage] = useState("");
	// Service listbox (custom glass listbox, like the header profile
	// picker — NOT a native <select>: the native open list is the
	// browser/OS default and looks styleless). The VALUE stays the
	// English service name — that is what the lead payload sends.
	const [serviceOpen, setServiceOpen] = useState(false);
	const [serviceActive, setServiceActive] = useState(0);
	// Panel placement: opens downward by default, flips UP when the
	// space below the button (inside the modal sheet / viewport)
	// cannot fit the panel — the last option must never clip and
	// the Send button must stay reachable.
	const [servicePlacement, setServicePlacement] = useState<"down" | "up">(
		"down",
	);
	const [servicePanelMaxHeight, setServicePanelMaxHeight] = useState(248);
	const serviceWrapRef = useRef<HTMLDivElement>(null);
	const serviceBtnRef = useRef<HTMLButtonElement>(null);
	const serviceOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
	// Options: the placeholder first (value "" = no service, the field
	// is optional), then the same 5 services as the native select had.
	const serviceOptionsList = [
		{ value: "", label: t.formSelectService },
		...serviceOptions.map((s) => ({
			value: s.name,
			label:
				effectiveLang === "bn" && s.bn?.title ? s.bn.title : s.name,
		})),
	];
	const selectedServiceLabel =
		serviceOptionsList.find((o) => o.value === selectedService)?.label ??
		t.formSelectService;

	// When the listbox opens, scroll the field into view (inside the
	// modal sheet it can sit near the bottom edge) and focus the
	// active option so arrow keys work immediately.
	useEffect(() => {
		if (!serviceOpen) return;
		serviceWrapRef.current?.scrollIntoView({ block: "nearest" });
		serviceOptionRefs.current[serviceActive]?.focus();
	}, [serviceOpen, serviceActive]);

	// Close on an outside click.
	useEffect(() => {
		if (!serviceOpen) return;
		const onDown = (e: MouseEvent) => {
			if (
				serviceWrapRef.current &&
				!serviceWrapRef.current.contains(e.target as Node)
			) {
				setServiceOpen(false);
			}
		};
		document.addEventListener("mousedown", onDown);
		return () => document.removeEventListener("mousedown", onDown);
	}, [serviceOpen]);

	// Measure the space around the service button and choose the
	// panel direction + height so the whole panel stays inside the
	// modal sheet (or viewport, for the inline form). The panel is
	// an overlay — it never pushes the Send button — and its height
	// is capped to the available space with internal scrolling, so
	// every option stays reachable.
	const measureServicePanel = () => {
		const btn = serviceBtnRef.current;
		if (!btn) return;
		const btnRect = btn.getBoundingClientRect();
		const sheet = serviceWrapRef.current?.closest(
			".modal-sheet",
		) as HTMLElement | null;
		const sheetRect = sheet?.getBoundingClientRect();
		const bottomBound = sheetRect
			? Math.min(sheetRect.bottom, window.innerHeight)
			: window.innerHeight;
		const topBound = sheetRect ? Math.max(sheetRect.top, 0) : 0;
		const desired = Math.min(248, serviceOptionsList.length * 41 + 12);
		const below = bottomBound - btnRect.bottom - 12;
		const above = btnRect.top - topBound - 12;
		const up = below < desired && above > below;
		setServicePlacement(up ? "up" : "down");
		setServicePanelMaxHeight(
			Math.max(120, Math.min(desired, up ? above : below)),
		);
	};

	const openServiceList = (focusIndex: number) => {
		measureServicePanel();
		setServiceActive(focusIndex);
		setServiceOpen(true);
	};

	// Re-measure after the open scroll settles and on resize, so a
	// rotating phone or toolbar show/hide cannot strand the panel.
	useEffect(() => {
		if (!serviceOpen) return;
		const raf = requestAnimationFrame(measureServicePanel);
		window.addEventListener("resize", measureServicePanel);
		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener("resize", measureServicePanel);
		};
		// measureServicePanel reads refs + option count only.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [serviceOpen]);

	const chooseService = (value: string) => {
		setSelectedService(value);
		setServiceOpen(false);
		serviceBtnRef.current?.focus();
	};

	const onServiceButtonKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
		const selectedIndex = Math.max(
			0,
			serviceOptionsList.findIndex((o) => o.value === selectedService),
		);
		if (e.key === "ArrowDown") {
			e.preventDefault();
			openServiceList(selectedIndex);
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			openServiceList(selectedIndex);
		} else if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			if (serviceOpen) setServiceOpen(false);
			else openServiceList(selectedIndex);
		} else if (e.key === "Escape" && serviceOpen) {
			e.preventDefault();
			setServiceOpen(false);
		}
	};

	const onServiceOptionKeyDown = (
		e: KeyboardEvent<HTMLButtonElement>,
		index: number,
	) => {
		const last = serviceOptionsList.length - 1;
		if (e.key === "ArrowDown") {
			e.preventDefault();
			const next = index >= last ? 0 : index + 1;
			setServiceActive(next);
			serviceOptionRefs.current[next]?.focus();
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			const prev = index <= 0 ? last : index - 1;
			setServiceActive(prev);
			serviceOptionRefs.current[prev]?.focus();
		} else if (e.key === "Home") {
			e.preventDefault();
			setServiceActive(0);
			serviceOptionRefs.current[0]?.focus();
		} else if (e.key === "End") {
			e.preventDefault();
			setServiceActive(last);
			serviceOptionRefs.current[last]?.focus();
		} else if (e.key === "Escape") {
			e.preventDefault();
			setServiceOpen(false);
			serviceBtnRef.current?.focus();
		} else if (e.key === "Tab") {
			setServiceOpen(false);
		}
	};

	const [errors, setErrors] = useState<LeadError[]>([]);
	// Server-side failure (rate limit, upstream/downstream error) — shown
	// IN the form, never a browser popup. Stored as a KIND, rendered
	// from the dictionary in the page language — the server's raw
	// English strings never reach the visitor. Cleared on next submit.
	const [serverError, setServerError] = useState<
		"server" | "rateLimit" | null
	>(null);
	const [submitted, setSubmitted] = useState(false);
	const [sending, setSending] = useState(false);

	// The modal re-opens with a different pre-selected service — follow it.
	useEffect(() => {
		setSelectedService(service ?? "");
	}, [service]);

	// --- Draft persistence (session only) ------------------------------
	// Closing the modal used to discard everything typed. The draft
	// now lives in sessionStorage: it survives modal close/reopen and
	// in-session navigation, dies with the tab, and is cleared on a
	// successful submit. A service passed by the opener (CTA
	// pre-selection) wins over the draft's service.
	const [draftReady, setDraftReady] = useState(false);
	useEffect(() => {
		try {
			const raw = sessionStorage.getItem("contact-form-draft");
			if (raw) {
				const draft = JSON.parse(raw) as Record<string, unknown>;
				if (typeof draft.name === "string") setName(draft.name);
				if (typeof draft.email === "string") setEmail(draft.email);
				if (typeof draft.phone === "string") setPhone(draft.phone);
				if (typeof draft.message === "string")
					setMessage(draft.message);
				setSelectedService(
					service ??
						(typeof draft.service === "string"
							? draft.service
							: ""),
				);
			}
		} catch {
			// Storage unavailable — the form simply starts blank.
		}
		setDraftReady(true);
		// Mount-only restore; later service changes follow the prop.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		if (!draftReady) return;
		try {
			if (submitted) {
				sessionStorage.removeItem("contact-form-draft");
			} else {
				sessionStorage.setItem(
					"contact-form-draft",
					JSON.stringify({
						name,
						email,
						phone,
						service: selectedService,
						message,
					}),
				);
			}
		} catch {
			// Storage unavailable — draft persistence is best-effort.
		}
	}, [draftReady, submitted, name, email, phone, selectedService, message]);

	// --- Abandoned-lead capture ---------------------------------------
	// As soon as a VALID email or BD phone is present, the contact is
	// saved as an abandoned lead (POST /api/abandon, fire-and-forget)
	// so it can be recovered even if the form is never submitted.
	// Triggers: blur on the contact fields, an 800 ms debounce after
	// the last keystroke once valid, modal close (unmount), pagehide
	// and tab-hide. One capture per distinct payload fingerprint —
	// the fingerprint is shared via sessionStorage so the inline and
	// modal forms never double-send the same capture. A successful
	// submit stops capture for that payload (the lead converts).
	const latestRef = useRef({
		name,
		email,
		phone,
		selectedService,
		source,
		lang: effectiveLang,
		submitted,
	});
	useEffect(() => {
		latestRef.current = {
			name,
			email,
			phone,
			selectedService,
			source,
			lang: effectiveLang,
			submitted,
		};
	});

	const captureAbandon = (
		useBeacon: boolean,
		overrides?: { email?: string; phone?: string },
	) => {
		const current = { ...latestRef.current, ...overrides };
		if (current.submitted) return;
		const emailValue = isValidEmail(current.email)
			? current.email.trim()
			: undefined;
		const phoneValue = isValidBdPhone(current.phone)
			? normalizeBdPhone(current.phone)
			: undefined;
		if (!emailValue && !phoneValue) return;
		const payload = {
			...(emailValue ? { email: emailValue } : {}),
			...(phoneValue ? { phone: phoneValue } : {}),
			...(current.name.trim() ? { name: current.name.trim() } : {}),
			...(current.selectedService
				? { service: current.selectedService }
				: {}),
			...(current.source ? { source: current.source } : {}),
			sourcePage: window.location.pathname,
			lang: current.lang,
		};
		const fingerprint = JSON.stringify(payload);
		try {
			if (
				sessionStorage.getItem("contact-abandon-last") ===
				fingerprint
			) {
				return;
			}
			sessionStorage.setItem("contact-abandon-last", fingerprint);
		} catch {
			// Storage unavailable — send anyway; the server dedupes.
		}
		const body = JSON.stringify(payload);
		if (
			useBeacon &&
			typeof navigator !== "undefined" &&
			typeof navigator.sendBeacon === "function"
		) {
			const sent = navigator.sendBeacon(
				"/api/abandon",
				new Blob([body], { type: "application/json" }),
			);
			if (sent) return;
		}
		void fetch("/api/abandon", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body,
			keepalive: true,
		}).catch(() => undefined);
	};

	// Debounce: 800 ms after the last contact keystroke, once valid.
	useEffect(() => {
		if (!isValidEmail(email) && !isValidBdPhone(phone)) return;
		const timer = setTimeout(() => captureAbandon(false), 800);
		return () => clearTimeout(timer);
		// captureAbandon reads refs only — safe to omit from deps.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [email, phone]);

	// Page leave / tab hide / modal close (unmount): final snapshot.
	useEffect(() => {
		const onPageHide = () => captureAbandon(true);
		const onVisibility = () => {
			if (document.visibilityState === "hidden") {
				captureAbandon(true);
			}
		};
		window.addEventListener("pagehide", onPageHide);
		document.addEventListener("visibilitychange", onVisibility);
		return () => {
			window.removeEventListener("pagehide", onPageHide);
			document.removeEventListener("visibilitychange", onVisibility);
			captureAbandon(true);
		};
		// Mount-only listeners; captureAbandon reads refs.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Error display is localised by FIELD (the lead.ts messages stay
	// the server-side contract, untouched — only the rendered text
	// comes from the dictionary).
	const errorFor = (field: LeadError["field"]) => {
		const found = errors.find((e) => e.field === field);
		if (!found) return undefined;
		if (field === "name") return t.formErrorName;
		if (field === "contact") return t.formErrorContact;
		if (field === "email") return t.formErrorEmail;
		return t.formErrorPhone;
	};

	const resetForm = () => {
		setName("");
		setEmail("");
		setPhone("");
		setSelectedService(service ?? "");
		setMessage("");
		setErrors([]);
		setServerError(null);
		setSubmitted(false);
		// A fresh form may be abandoned again — forget the last
		// capture fingerprint so the new contact is captured anew.
		try {
			sessionStorage.removeItem("contact-abandon-last");
		} catch {
			// Storage unavailable — nothing to forget.
		}
	};

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		if (sending) return;
		const found = validateLead({
			name,
			email,
			phone,
			service: selectedService,
			message,
			source,
		});
		setErrors(found);
		if (found.length > 0) return;

		const payload = leadPayload({
			name,
			email,
			phone,
			service: selectedService,
			message,
			source,
		});

		// Real submit: same-origin POST /api/contact — the server route
		// validates again (lead.ts contract) and forwards to the
		// dashboard's public leads endpoint with the integration token.
		// The token never reaches the browser.
		setSending(true);
		setServerError(null);
		try {
			const res = await fetch("/api/contact", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			});
			let data: unknown = null;
			try {
				data = await res.json();
			} catch {
				data = null;
			}
			const record =
				data !== null && typeof data === "object"
					? (data as Record<string, unknown>)
					: {};
			if (!res.ok) {
				// Server-side field errors reuse the same per-field
				// display as client-side validation.
				if (Array.isArray(record.errors)) {
					setErrors(record.errors as LeadError[]);
				} else {
					// Localised by status — never render the server's
					// raw (English) error string on a Bangla page.
					setServerError(
						res.status === 429 ? "rateLimit" : "server",
					);
				}
				setSending(false);
				return;
			}
			setSending(false);
			// The lead converted — stop abandon capture for it and
			// drop the draft (the save effect clears it on submit).
			latestRef.current = { ...latestRef.current, submitted: true };
			setSubmitted(true);
		} catch {
			// Network failure (offline, Worker unreachable) — in-form
			// localised error.
			setServerError("server");
			setSending(false);
		}
	};

	if (submitted) {
		return (
			<div className="form-success">
				<h3>{t.formThanks}</h3>
				<p>{t.formReplyPersonal}</p>
				<button type="button" className="btn btn-ghost" onClick={resetForm}>
					{t.formSendAnother}
				</button>
				{inline ? (
					<p className="form-prefer-email">
						{t.formPreferEmail}{" "}
						<a href={`mailto:${contactEmail}`}>{contactEmail}</a>
					</p>
				) : null}
			</div>
		);
	}

	// The "Prefer email?" fallback lives under the inline (Contact
	// section) form only — the preview's modal has no such line.
	const preferEmail = inline ? (
		<p className="form-prefer-email">
			{t.formPreferEmail}{" "}
			<a href={`mailto:${contactEmail}`}>{contactEmail}</a>
		</p>
	) : null;

	return (
		<>
		<form
			onSubmit={handleSubmit}
			data-inline={inline ? "true" : undefined}
			data-busy={sending ? "true" : undefined}
			aria-busy={sending}
			noValidate
		>
			<div className="form-field">
				<label htmlFor="contact-name">
					{t.formName}
				</label>
				<input
					id="contact-name"
					type="text"
					value={name}
					onChange={(e) => setName(e.currentTarget.value)}
					autoComplete="name"
					placeholder={t.formNamePlaceholder}
				/>
				{errorFor("name") && <p className="form-error">{errorFor("name")}</p>}
			</div>

			<div className="form-row-2">
				<div className="form-field">
					<label htmlFor="contact-email">{t.formEmail}</label>
					<input
						id="contact-email"
						type="email"
						value={email}
						onChange={(e) => setEmail(e.currentTarget.value)}
						onBlur={(e) =>
							captureAbandon(false, {
								email: e.currentTarget.value,
							})
						}
						autoComplete="email"
						placeholder={t.formEmailPlaceholder}
					/>
					{errorFor("email") && <p className="form-error">{errorFor("email")}</p>}
				</div>

				<div className="form-field">
					<label htmlFor="contact-phone">{t.formPhone}</label>
					<input
						id="contact-phone"
						type="tel"
						value={phone}
						onChange={(e) => setPhone(e.currentTarget.value)}
						onBlur={(e) =>
							captureAbandon(false, {
								phone: e.currentTarget.value,
							})
						}
						autoComplete="tel"
						placeholder={t.formPhonePlaceholder}
					/>
					{errorFor("phone") && <p className="form-error">{errorFor("phone")}</p>}
				</div>
			</div>

			<p className="form-hint">{t.formHintContact}</p>
			{errorFor("contact") && <p className="form-error">{errorFor("contact")}</p>}

			<div className="form-field service-select" ref={serviceWrapRef}>
				<label htmlFor="contact-service">
					{t.formService}
				</label>
				<button
					type="button"
					id="contact-service"
					ref={serviceBtnRef}
					className="service-select-btn"
					data-empty={selectedService === "" ? "true" : undefined}
					aria-haspopup="listbox"
					aria-expanded={serviceOpen}
					aria-controls="contact-service-listbox"
					onClick={() =>
						serviceOpen
							? setServiceOpen(false)
							: openServiceList(
									Math.max(
										0,
										serviceOptionsList.findIndex(
											(o) => o.value === selectedService,
										),
									),
								)
					}
					onKeyDown={onServiceButtonKeyDown}
				>
					<span className="service-select-value">{selectedServiceLabel}</span>
					<ChevronDown
						size={18}
						className="service-select-chev"
						aria-hidden="true"
					/>
				</button>
				{serviceOpen ? (
					<div
						id="contact-service-listbox"
						className="service-select-panel"
						data-placement={servicePlacement}
						style={{ maxHeight: servicePanelMaxHeight }}
						role="listbox"
						aria-label={t.formService}
					>
						{serviceOptionsList.map((o, i) => {
							const selected = o.value === selectedService;
							return (
								<button
									key={o.value || "placeholder"}
									type="button"
									role="option"
									aria-selected={selected}
									tabIndex={serviceActive === i ? 0 : -1}
									ref={(el) => {
										serviceOptionRefs.current[i] = el;
									}}
									className="service-select-option"
									onClick={() => chooseService(o.value)}
									onKeyDown={(e) => onServiceOptionKeyDown(e, i)}
								>
									<span>{o.label}</span>
									<span
										className="service-select-check"
										aria-hidden="true"
									>
										{selected ? <Check size={16} /> : null}
									</span>
								</button>
							);
						})}
					</div>
				) : null}
				{service ? (
					<p className="form-hint">
						{t.formPreselected}
					</p>
				) : null}
			</div>

			<div className="form-field">
				<label htmlFor="contact-message">
					{t.formMessage}
				</label>
				<textarea
					id="contact-message"
					value={message}
					onChange={(e) => setMessage(e.currentTarget.value)}
					placeholder={t.formMessagePlaceholder}
				/>
			</div>

			{/* Server-side failure — in-form localised text, never a popup. */}
			{serverError && (
				<p className="form-error" role="alert">
					{serverError === "rateLimit"
						? t.formErrorRateLimit
						: t.formErrorServer}
				</p>
			)}

			<div className="form-field">
				<button
					type="submit"
					className="btn btn-submit-full"
					disabled={sending}
					aria-live="polite"
				>
					{sending ? (
						<>
							<span className="btn-spinner" aria-hidden="true" />
							{t.formSending}
						</>
					) : (
						t.formSend
					)}
				</button>
			</div>

			{/* Static microcopy only — no popup/toast/animation. */}
			<p className="form-abandon-hint">{t.formAbandonHint}</p>
		</form>
		{preferEmail}
		</>
	);
}
