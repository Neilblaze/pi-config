/**
 * Keeps a Mac from idle-sleeping while pi is working.
 *
 * Usage:
 *   /keep-awake          -> toggle on/off for this pi process
 *   /keep-awake on|off   -> set explicitly
 *   /keep-awake status   -> show current state
 *
 * Notes:
 * - Runs `caffeinate -i -w <pi's pid>` while pi works and stops it once pi is idle again
 *   (after retries, compaction, and queued follow-ups).
 * - Only idle system sleep is blocked. The display can still sleep, and closing the lid still
 *   sleeps the machine.
 * - caffeinate watches pi's pid, so it exits on its own if pi crashes or is killed.
 * - Set PI_KEEP_AWAKE=off to start disabled. Does nothing on platforms other than macOS.
 */
import { type ChildProcess, spawn } from "node:child_process";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "keep-awake";
const POLL_MS = 250;
const MAX_WAIT_MS = 30 * 60 * 1000;

export default function keepAwakeExtension(pi: ExtensionAPI) {
	const supported = process.platform === "darwin";
	let enabled = supported && !/^(0|off|false|no)$/i.test(process.env.PI_KEEP_AWAKE?.trim() ?? "");
	let unavailable = false;
	let child: ChildProcess | undefined;
	let statusCtx: ExtensionContext | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const setIndicator = (on: boolean) => {
		try {
			if (statusCtx?.hasUI) statusCtx.ui.setStatus(STATUS_KEY, on ? "☕ awake" : undefined);
		} catch {
			// The session that owned this context is gone.
		}
	};

	const start = (ctx: ExtensionContext) => {
		statusCtx = ctx;
		if (!enabled || unavailable || child) return;

		const proc = spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
		// Do not keep pi's event loop alive just for caffeinate (matters for `pi -p`).
		proc.unref();
		proc.on("error", () => {
			unavailable = true;
			if (child === proc) {
				child = undefined;
				setIndicator(false);
			}
		});
		proc.on("exit", () => {
			if (child === proc) {
				child = undefined;
				setIndicator(false);
			}
		});
		child = proc;
		setIndicator(true);
	};

	const stop = () => {
		const proc = child;
		child = undefined;
		if (proc && proc.exitCode === null && proc.signalCode === null) proc.kill("SIGTERM");
		setIndicator(false);
	};

	const cancelWatch = () => {
		if (timer) clearTimeout(timer);
		timer = undefined;
	};

	// Stop only after pi has been idle for two consecutive checks, so caffeinate does not flap
	// between a run and the retry or follow-up that comes right after it.
	const stopWhenIdle = (ctx: ExtensionContext) => {
		cancelWatch();
		const watchStartedAt = Date.now();
		let idleChecks = 0;
		const tick = () => {
			timer = undefined;
			let idle = false;
			try {
				idle = ctx.isIdle() && !ctx.hasPendingMessages();
			} catch {
				// The session was replaced; session_shutdown already stopped caffeinate.
				return;
			}
			idleChecks = idle ? idleChecks + 1 : 0;
			if (idleChecks >= 2 || Date.now() - watchStartedAt >= MAX_WAIT_MS) {
				stop();
				return;
			}
			timer = setTimeout(tick, POLL_MS);
		};
		timer = setTimeout(tick, POLL_MS);
	};

	pi.on("agent_start", async (_event, ctx) => {
		cancelWatch();
		start(ctx);
	});

	pi.on("agent_end", async (_event, ctx) => {
		statusCtx = ctx;
		stopWhenIdle(ctx);
	});

	pi.on("session_shutdown", async () => {
		cancelWatch();
		stop();
		statusCtx = undefined;
	});

	pi.registerCommand("keep-awake", {
		description: "Keep the Mac awake while pi works (on, off, status)",
		getArgumentCompletions: (prefix) => {
			const items = ["on", "off", "status"]
				.filter((value) => value.startsWith(prefix.trim().toLowerCase()))
				.map((value) => ({ value, label: value }));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const action = args.trim().toLowerCase();

			if (!supported) {
				ctx.ui.notify("keep-awake only works on macOS (it uses caffeinate).", "warning");
				return;
			}

			if (action === "status") {
				const state = unavailable
					? "unavailable (caffeinate could not be started)"
					: `${enabled ? "on" : "off"}${child ? ", keeping the Mac awake now" : ""}`;
				ctx.ui.notify(`keep-awake is ${state}.`, unavailable ? "warning" : "info");
				return;
			}

			if (action === "on") enabled = true;
			else if (action === "off") enabled = false;
			else if (action === "") enabled = !enabled;
			else {
				ctx.ui.notify("Usage: /keep-awake [on|off|status]", "warning");
				return;
			}

			if (!enabled) {
				cancelWatch();
				stop();
			} else if (!ctx.isIdle()) {
				start(ctx);
			}
			ctx.ui.notify(`keep-awake ${enabled ? "on" : "off"}.`, "info");
		},
	});
}
