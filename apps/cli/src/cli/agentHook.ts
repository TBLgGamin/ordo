/**
 * `ordo __agent-session <agent>`: invoked by an agent's SessionStart hook. Reads the
 * hook payload from stdin and tells the daemon which conversation this pane is in, so
 * restore can resume exactly that conversation.
 *
 * Must never write to stdout (Claude Code injects hook stdout into the model's
 * context) and must never delay or fail the agent: every error is swallowed.
 */

import { DaemonClient } from "../daemon/daemonClient"

export async function runAgentSessionHook(agent: string | undefined): Promise<void> {
	const guard = setTimeout(() => process.exit(0), 2000)
	try {
		const session = process.env.ORDO_SESSION
		const pane = process.env.ORDO_PANE
		if (!session || !pane || !agent) return
		const payload: unknown = JSON.parse(await Bun.stdin.text())
		if (!payload || typeof payload !== "object") return
		const { session_id: sessionId, transcript_path: transcript } = payload as {
			session_id?: unknown
			transcript_path?: unknown
		}
		if (typeof sessionId !== "string") return
		const dc = new DaemonClient()
		try {
			if (!(await dc.tryAttach({ connectTimeoutMs: 500 }))) return
			await dc.setAgentSession(
				session,
				pane,
				agent,
				sessionId,
				typeof transcript === "string" ? transcript : undefined,
			)
		} finally {
			dc.stop()
		}
	} catch {
		// Never surface hook failures to the agent.
	} finally {
		clearTimeout(guard)
	}
}
