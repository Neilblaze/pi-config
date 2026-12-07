/**
 * Desktop notification when pi finishes working.
 *
 * Usage:
 *   /notify          -> toggle on/off for this pi process
 *   /notify on|off   -> set explicitly
 *   /notify test     -> send a test notification
 *   /notify status   -> show current state
 *
 * Notes:
 * - Waits until pi is idle again, so automatic retries, compaction, and queued follow-ups do not
 *   trigger an early "finished" notification.
 * - Only notifies when the work took at least PI_NOTIFY_MIN_SECONDS (default 15).
 * - Runs you interrupt yourself (Esc) are skipped: you are already at the terminal.
 * - Set PI_NOTIFY=off to start with notifications disabled.
 * - macOS delivers through osascript. The first notification may need permission for
 *   "Script Editor" in System Settings > Notifications. Linux uses notify-send when installed.
 *   Other platforms do nothing.
 */
import { basename } from "node:path";
import type { AgentEndEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const DEFAULT_MIN_SECONDS = 15;
const POLL_MS = 250;
const MAX_WAIT_MS = 30 * 60 * 1000;
const MAX_BODY_CHARS = 180;

function readMinSeconds() {
	const raw = process.env.PI_NOTIFY_MIN_SECONDS;
	if (raw === undefined || raw.trim() === "") return DEFAULT_MIN_SECONDS;
	const value = Number(raw);
	return Number.isFinite(value) && value >= 0 ? value : DEFAULT_MIN_SECONDS;
}

/** Classify a run from the messages of its last low-level agent loop. */
function readOutcome(messages: AgentEndEvent["messages"]) {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message?.role !== "assistant") continue;
		if (message.stopReason === "error") return { kind: "error" as const, text: message.errorMessage ?? "" };
		// "toolUse" means the loop stopped between a tool call and the next reply, which happens when
		// a run is aborted while tools execute.
		if (message.stopReason !== "stop" && message.stopReason !== "length") return { kind: "interrupted" as const };
		const text = message.content
			.filter((part) => part.type === "text")
			.map((part) => part.text)
			.join("\n");
		return { kind: "done" as const, text };
	}
	return { kind: "interrupted" as const };
}

/** First line of prose in a markdown reply (outside code blocks), without markdown punctuation. */
function headline(markdown: string) {
	let inCodeBlock = false;
	for (const raw of markdown.split("\n")) {
		if (/^\s*(```|~~~)/.test(raw)) {
			inCodeBlock = !inCodeBlock;
			continue;
		}
		if (inCodeBlock) continue;
		// Strip list, heading, and quote prefixes, code ticks, and bold markers. Underscores stay,
		// since they are usually part of identifiers.
		const line = raw
			.replace(/^[\s#>*+\-|]+/, "")
			.replace(/`+/g, "")
			.replace(/\*\*/g, "")
			.trim();
		if (line) return line;
	}
	return "";
}

function clean(text: string, maxChars: number) {
	const flat = text
		.replace(/[\u0000-\u001f\u007f]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return flat.length > maxChars ? `${flat.slice(0, maxChars - 1).trimEnd()}…` : flat;
}

async function deliver(pi: ExtensionAPI, title: string, body: string) {
	const safeTitle = clean(title, 80) || "pi";
	const safeBody = clean(body, MAX_BODY_CHARS) || "Finished";
	try {
		if (process.platform === "darwin") {
			// Title and body travel as argv items, never as AppleScript source, so no quoting issues.
			const result = await pi.exec(
				"osascript",
				[
					"-e",
					"on run argv",
					"-e",
					"display notification (item 2 of argv) with title (item 1 of argv)",
					"-e",
					"end run",
					safeTitle,
					safeBody,
				],
				{ timeout: 5000 },
			);
			return result.code === 0;
		}
		if (process.platform === "linux") {
			const result = await pi.exec("notify-send", ["--app-name=pi", "--", safeTitle, safeBody], { timeout: 5000 });
			return result.code === 0;
		}
	} catch {
		// Notifications are best effort.
	}
	return false;
}

export default function notifyExtension(pi: ExtensionAPI) {
	let enabled = !/^(0|off|false|no)$/i.test(process.env.PI_NOTIFY?.trim() ?? "");
	const minSeconds = readMinSeconds();

	let workStartedAt: number | undefined;
	let lastMessages: AgentEndEvent["messages"] = [];
	let timer: ReturnType<typeof setTimeout> | undefined;

	const cancelWatch = () => {
		if (timer) clearTimeout(timer);
		timer = undefined;
	};

	const onIdle = (ctx: ExtensionContext) => {
		const startedAt = workStartedAt;
		workStartedAt = undefined;
		if (!enabled || !ctx.hasUI || startedAt === undefined) return;
		if ((Date.now() - startedAt) / 1000 < minSeconds) return;

		const outcome = readOutcome(lastMessages);
		if (outcome.kind === "interrupted") return;

		const title = `pi · ${basename(ctx.cwd) || ctx.cwd}`;
		const body =
			outcome.kind === "error"
				? `Stopped with an error${outcome.text ? `: ${headline(outcome.text)}` : ""}`
				: headline(outcome.text) || "Finished";
		void deliver(pi, title, body);
	};

	// Wait until pi has been idle for two consecutive checks. Retries, compaction, queued
	// follow-ups, and continuations started by other extensions all keep pi busy meanwhile.
	const watchUntilIdle = (ctx: ExtensionContext) => {
		cancelWatch();
		const watchStartedAt = Date.now();
		let idleChecks = 0;
		const tick = () => {
			timer = undefined;
			let idle = false;
			try {
				idle = ctx.isIdle() && !ctx.hasPendingMessages();
			} catch {
				return; // The session was replaced; this context is no longer usable.
			}
			idleChecks = idle ? idleChecks + 1 : 0;
			if (idleChecks >= 2) {
				onIdle(ctx);
				return;
			}
			if (Date.now() - watchStartedAt < MAX_WAIT_MS) timer = setTimeout(tick, POLL_MS);
		};
		timer = setTimeout(tick, POLL_MS);
	};

	pi.on("agent_start", async () => {
		cancelWatch();
		workStartedAt ??= Date.now();
	});

	pi.on("agent_end", async (event, ctx) => {
		lastMessages = event.messages;
		watchUntilIdle(ctx);
	});

	pi.on("session_start", async () => {
		cancelWatch();
		workStartedAt = undefined;
	});

	pi.on("session_shutdown", async () => {
		cancelWatch();
	});

	pi.registerCommand("notify", {
		description: "Toggle desktop notifications when pi finishes (on, off, test, status)",
		getArgumentCompletions: (prefix) => {
			const items = ["on", "off", "test", "status"]
				.filter((value) => value.startsWith(prefix.trim().toLowerCase()))
				.map((value) => ({ value, label: value }));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const action = args.trim().toLowerCase();

			if (action === "test") {
				const sent = await deliver(pi, "pi", "Test notification: notifications are working.");
				ctx.ui.notify(
					sent
						? "Sent a test notification. If nothing appeared, check your system notification settings."
						: `Could not send a notification on ${process.platform}.`,
					sent ? "info" : "warning",
				);
				return;
			}

			if (action === "status") {
				ctx.ui.notify(
					`Notifications are ${enabled ? "on" : "off"} (minimum run time ${minSeconds}s).`,
					"info",
				);
				return;
			}

			if (action === "on") enabled = true;
			else if (action === "off") enabled = false;
			else if (action === "") enabled = !enabled;
			else {
				ctx.ui.notify("Usage: /notify [on|off|test|status]", "warning");
				return;
			}
			ctx.ui.notify(`Notifications ${enabled ? "on" : "off"}.`, "info");
		},
	});
}
