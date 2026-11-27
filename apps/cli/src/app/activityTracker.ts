import { type AgentActivity, deriveActivity, type ScreenSignals, screenSignals } from "./activity"
import { TranscriptTail } from "./transcript"
import type { ManagedPane } from "./types"

const TICK_MS = 1000

interface PaneState {
	tail?: TranscriptTail
	tailPath?: string
	/** Last screen text read; undefined until the first read (no baseline to diff against). */
	screenText?: string
	screenChanged: boolean
	screen?: ScreenSignals
	activity?: AgentActivity
}

function sameActivity(a: AgentActivity, b: AgentActivity): boolean {
	return (
		a.kind === b.kind &&
		a.detail === b.detail &&
		a.agent === b.agent &&
		a.helpers === b.helpers &&
		JSON.stringify(a.todos) === JSON.stringify(b.todos)
	)
}

/** Polls every pane once a second and emits an activity whenever it changes. */
export class ActivityTracker {
	private timer?: ReturnType<typeof setInterval>
	private ticking = false
	private tickNo = 0
	/** Bumped by stop() so an in-flight tick cannot write into a fresh run. */
	private epoch = 0
	private readonly state = new Map<string, PaneState>()

	constructor(
		private readonly deps: {
			panes: () => ManagedPane[]
			readScreen: (pane: string) => Promise<string>
			emit: (pane: string, activity: AgentActivity) => void
		},
	) {}

	start(): void {
		if (this.timer) return
		this.timer = setInterval(() => void this.tick(), TICK_MS)
	}

	stop(): void {
		clearInterval(this.timer)
		this.timer = undefined
		this.state.clear()
		this.epoch++
		this.tickNo = 0
	}

	get(pane: string): AgentActivity | undefined {
		return this.state.get(pane)?.activity
	}

	private async tick(): Promise<void> {
		if (this.ticking) return
		this.ticking = true
		const epoch = this.epoch
		try {
			const panes = this.deps.panes()
			const live = new Set(panes.map((p) => p.id))
			for (const id of this.state.keys()) if (!live.has(id)) this.state.delete(id)
			const readScreen = this.tickNo % 2 === 0
			this.tickNo++
			await Promise.all(panes.map((pane) => this.tickPane(pane, readScreen, epoch)))
		} finally {
			this.ticking = false
		}
	}

	private async tickPane(pane: ManagedPane, readScreen: boolean, epoch: number): Promise<void> {
		let st = this.state.get(pane.id)
		if (!st) {
			st = { screenChanged: false }
			this.state.set(pane.id, st)
		}
		const path = pane.agentSession?.transcript
		if (path !== st.tailPath) {
			st.tailPath = path
			st.tail = path ? new TranscriptTail(path) : undefined
		}
		if (st.tail) {
			try {
				await st.tail.poll()
			} catch {
				// keep the last known transcript view
			}
		}
		if (readScreen) {
			try {
				const text = await this.deps.readScreen(pane.id)
				st.screenChanged = st.screenText !== undefined && text !== st.screenText
				st.screenText = text
				st.screen = screenSignals(text)
			} catch {
				// keep the previous text and signals
			}
		}
		if (epoch !== this.epoch || this.state.get(pane.id) !== st) return

		const next = deriveActivity({
			pane,
			transcript: st.tail?.view(),
			screen: st.screen,
			screenChanged: st.screenChanged,
			prev: st.activity,
			now: Date.now(),
		})
		const changed = !st.activity || !sameActivity(st.activity, next)
		st.activity = next
		if (changed) this.deps.emit(pane.id, next)
	}
}
