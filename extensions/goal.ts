/**
 * Standing goal for a session: pi keeps working until the goal is reached.
 *
 * Usage:
 *   /goal <description>  -> set the goal and start working on it
 *   /goal                -> show the current goal (same as /goal status)
 *   /goal pause          -> stop continuing automatically; the goal is kept
 *   /goal resume         -> continue automatically again
 *   /goal clear          -> drop the goal
 *
 * How it works:
 * - The model is asked to end its reply with "GOAL STATUS: achieved" once the goal is done and
 *   verified, or with "GOAL STATUS: blocked - <what it needs>" when it cannot go on without you.
 *   These rules travel in the goal's own messages and, while the goal is active, in a short
 *   system prompt section (older pi versions only apply that section to runs you start).
 * - When pi is idle again and neither line is present, a continuation message starts the next
 *   run.
 * - "achieved" clears the goal. "blocked" waits until you reply, then continues.
 * - The loop pauses when you interrupt a run (Esc), when a run fails, or after
 *   PI_GOAL_MAX_CONTINUES automatic continuations in a row (default 10) without a message from
 *   you. Any message you send resets that count.
 * - Status lines are used instead of a tool so the loop keeps working when tools are
 *   restricted, for example in read-only mode.
 * - The goal is saved in the session, so it survives /resume and follows /tree and /fork.
 */
import type { AgentEndEvent, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATE_ENTRY = "goal-state";
const MESSAGE_TYPE = "goal";
const STATUS_KEY = "goal";
const DEFAULT_MAX_CONTINUES = 10;
const MAX_GOAL_CHARS = 2000;
const POLL_MS = 250;
const MAX_WAIT_MS = 30 * 60 * 1000;
const KEYWORDS = ["status", "pause", "resume", "clear"];

type GoalStatus = "active" | "blocked" | "paused";

interface Goal {
	text: string;
	status: GoalStatus;
	/** Why the goal is blocked or paused. */
	note?: string;
}

const STATUS_LINE = /^[\s>*_`]*GOAL STATUS\s*:?[\s*_`]*(achieved|blocked)\b[\s*_`]*(?:[-–—:]+\s*)?(.*)$/i;

function readMaxContinues() {
	const value = Number.parseInt(process.env.PI_GOAL_MAX_CONTINUES ?? "", 10);
	return Number.isInteger(value) && value >= 1 && value <= 100 ? value : DEFAULT_MAX_CONTINUES;
}

function parseGoal(data: unknown) {
	if (typeof data !== "object" || data === null || !("goal" in data)) return undefined;
	const goal = data.goal;
	if (typeof goal !== "object" || goal === null) return undefined;
	if (!("text" in goal) || typeof goal.text !== "string" || goal.text.trim() === "") return undefined;
	const status = "status" in goal ? goal.status : undefined;
	if (status !== "active" && status !== "blocked" && status !== "paused") return undefined;
	const note = "note" in goal && typeof goal.note === "string" ? goal.note : undefined;
	return { text: goal.text, status, note } satisfies Goal;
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

/** Find a GOAL STATUS line among the last few non-empty lines of a reply. */
function findStatusLine(text: string) {
	const lines = text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "")
		.slice(-5);
	for (let i = lines.length - 1; i >= 0; i--) {
		const match = STATUS_LINE.exec(lines[i] ?? "");
		if (!match) continue;
		const status = (match[1] ?? "").toLowerCase() === "achieved" ? "achieved" : "blocked";
		// Drop code ticks and bold markers, but keep underscores (API_KEY, snake_case).
		const note = (match[2] ?? "")
			.replace(/`+/g, "")
			.replace(/\*\*/g, "")
			.trim();
		return { status, note };
	}
	return undefined;
}

function shorten(text: string, maxChars: number) {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > maxChars ? `${flat.slice(0, maxChars - 1).trimEnd()}…` : flat;
}

const STATUS_RULES = [
	"End your reply with exactly one of these lines when it applies:",
	"- `GOAL STATUS: achieved` once the goal is fully done and you have checked the result.",
	"- `GOAL STATUS: blocked - <what you need>` when you cannot make progress without the user (a decision, access, credentials, or missing information).",
	"Otherwise leave the line out. You will be asked to continue, so stopping at a natural checkpoint is fine.",
].join("\n");

function promptSection(goalText: string) {
	return [
		"## Standing goal",
		"The user set this goal for the session. Keep working toward it across replies:",
		"",
		goalText,
		"",
		STATUS_RULES,
	].join("\n");
}

export default function goalExtension(pi: ExtensionAPI) {
	const maxContinues = readMaxContinues();
	let goal: Goal | undefined;
	let continues = 0;
	let lastMessages: AgentEndEvent["messages"] = [];
	let timer: ReturnType<typeof setTimeout> | undefined;

	const notify = (ctx: ExtensionContext, text: string, level: "info" | "warning" = "info") => {
		if (ctx.hasUI) ctx.ui.notify(text, level);
	};

	const updateStatus = (ctx: ExtensionContext) => {
		if (!ctx.hasUI) return;
		if (!goal) {
			ctx.ui.setStatus(STATUS_KEY, undefined);
			return;
		}
		const short = shorten(goal.text, 40);
		const label =
			goal.status === "active"
				? `🎯 ${short}`
				: goal.status === "blocked"
					? `🎯 waiting for you: ${short}`
					: `⏸ goal paused: ${short}`;
		ctx.ui.setStatus(STATUS_KEY, label);
	};

	const saveGoal = (next: Goal | undefined, ctx: ExtensionContext) => {
		goal = next;
		pi.appendEntry(STATE_ENTRY, { goal: next ?? null });
		updateStatus(ctx);
	};

	const restoreGoal = (ctx: ExtensionContext) => {
		goal = undefined;
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === STATE_ENTRY) goal = parseGoal(entry.data);
		}
		continues = 0;
		updateStatus(ctx);
	};

	const sendGoalMessage = (ctx: ExtensionContext, content: string) => {
		// Check before sending: when pi is idle, triggerTurn starts the run right away.
		const busy = !ctx.isIdle();
		// followUp waits for a running agent to finish; triggerTurn starts a run when pi is idle.
		pi.sendMessage({ customType: MESSAGE_TYPE, content, display: true }, { triggerTurn: true, deliverAs: "followUp" });
		if (busy) notify(ctx, "Goal work will start when the current run finishes.");
	};

	const pause = (ctx: ExtensionContext, current: Goal, reason: string) => {
		saveGoal({ text: current.text, status: "paused", note: reason }, ctx);
		notify(ctx, `Goal paused: ${reason}. Use /goal resume to continue.`, "warning");
	};

	const onIdle = (ctx: ExtensionContext) => {
		const current = goal;
		if (!current || current.status !== "active") return;

		const outcome = readOutcome(lastMessages);
		if (outcome.kind === "interrupted") {
			pause(ctx, current, "the last run was interrupted");
			return;
		}
		if (outcome.kind === "error") {
			pause(ctx, current, `the last run failed${outcome.text ? ` (${shorten(outcome.text, 120)})` : ""}`);
			return;
		}

		const statusLine = findStatusLine(outcome.text);
		if (statusLine?.status === "achieved") {
			saveGoal(undefined, ctx);
			notify(ctx, `🎯 Goal achieved: ${shorten(current.text, 80)}`);
			return;
		}
		if (statusLine?.status === "blocked") {
			saveGoal({ text: current.text, status: "blocked", note: statusLine.note || undefined }, ctx);
			notify(ctx, `Goal is waiting for your input${statusLine.note ? `: ${shorten(statusLine.note, 120)}` : "."}`);
			return;
		}

		if (continues >= maxContinues) {
			pause(ctx, current, `reached ${maxContinues} automatic continuations without a message from you`);
			return;
		}
		continues += 1;
		sendGoalMessage(
			ctx,
			[
				`Continue working toward the goal: ${current.text}`,
				"",
				"Pick the most useful next step and do it.",
				STATUS_RULES,
				"",
				`(Automatic continuation ${continues} of ${maxContinues}.)`,
			].join("\n"),
		);
	};

	const cancelWatch = () => {
		if (timer) clearTimeout(timer);
		timer = undefined;
	};

	// Act once pi is idle: retries, compaction, and queued follow-ups keep it busy until then.
	const watchUntilIdle = (ctx: ExtensionContext) => {
		cancelWatch();
		const watchStartedAt = Date.now();
		const tick = () => {
			timer = undefined;
			let idle = false;
			try {
				idle = ctx.isIdle() && !ctx.hasPendingMessages();
			} catch {
				return; // The session was replaced; this context is no longer usable.
			}
			if (idle) {
				onIdle(ctx);
				return;
			}
			if (Date.now() - watchStartedAt < MAX_WAIT_MS) timer = setTimeout(tick, POLL_MS);
		};
		timer = setTimeout(tick, POLL_MS);
	};

	pi.on("session_start", async (_event, ctx) => {
		cancelWatch();
		restoreGoal(ctx);
	});

	pi.on("session_tree", async (_event, ctx) => {
		cancelWatch();
		restoreGoal(ctx);
	});

	pi.on("session_shutdown", async () => {
		cancelWatch();
	});

	pi.on("input", async (event, ctx) => {
		if (event.source === "extension") return;
		// A message from the user resets the budget and answers a blocked goal.
		continues = 0;
		if (goal?.status === "blocked") saveGoal({ text: goal.text, status: "active" }, ctx);
	});

	pi.on("before_agent_start", async (event) => {
		if (!goal || goal.status === "paused") return;
		return { systemPrompt: `${event.systemPrompt}\n\n${promptSection(goal.text)}` };
	});

	pi.on("agent_start", async () => {
		cancelWatch();
	});

	pi.on("agent_end", async (event, ctx) => {
		lastMessages = event.messages;
		if (goal?.status === "active") watchUntilIdle(ctx);
	});

	pi.registerCommand("goal", {
		description: "Set a goal pi keeps working toward (or: status, pause, resume, clear)",
		getArgumentCompletions: (prefix) => {
			const items = KEYWORDS.filter((value) => value.startsWith(prefix.trim().toLowerCase())).map((value) => ({
				value,
				label: value,
			}));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const input = args.trim();
			const keyword = input.toLowerCase();

			if (input === "" || keyword === "status") {
				if (!goal) {
					notify(ctx, "No goal set. Use /goal <description> to set one.");
					return;
				}
				const state =
					goal.status === "active"
						? `active, ${continues}/${maxContinues} automatic continuations used`
						: `${goal.status}${goal.note ? ` (${goal.note})` : ""}`;
				notify(ctx, `Goal (${state}): ${goal.text}`);
				return;
			}

			if (keyword === "pause") {
				if (!goal || goal.status === "paused") {
					notify(ctx, goal ? "The goal is already paused." : "No goal set.");
					return;
				}
				cancelWatch();
				saveGoal({ text: goal.text, status: "paused", note: "paused by you" }, ctx);
				notify(ctx, "Goal paused. Use /goal resume to continue.");
				return;
			}

			if (keyword === "resume") {
				if (!goal) {
					notify(ctx, "No goal set. Use /goal <description> to set one.");
					return;
				}
				if (goal.status === "active") {
					notify(ctx, "The goal is already active.");
					return;
				}
				continues = 0;
				saveGoal({ text: goal.text, status: "active" }, ctx);
				sendGoalMessage(ctx, `Resume work on the goal: ${goal.text}\n\n${STATUS_RULES}`);
				return;
			}

			if (keyword === "clear") {
				cancelWatch();
				if (goal) saveGoal(undefined, ctx);
				notify(ctx, "Goal cleared.");
				return;
			}

			if (input.length > MAX_GOAL_CHARS) {
				notify(
					ctx,
					`Goals are limited to ${MAX_GOAL_CHARS} characters. Put longer requirements in a file and reference it.`,
					"warning",
				);
				return;
			}

			if (goal && ctx.hasUI) {
				const replace = await ctx.ui.confirm("Replace the current goal?", `Current goal: ${goal.text}`);
				if (!replace) return;
			}

			cancelWatch();
			continues = 0;
			saveGoal({ text: input, status: "active" }, ctx);
			sendGoalMessage(ctx, `New goal: ${input}\n\nStart working on it.\n${STATUS_RULES}`);
		},
	});
}
