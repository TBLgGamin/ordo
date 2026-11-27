import { describe, expect, test } from "bun:test"
import { Orchestrator } from "../src/app/orchestrator"
import type { OrchestratorEvent } from "../src/app/types"

describe("Orchestrator.stop", () => {
	test("is safe to call before start and idempotent", () => {
		const o = new Orchestrator()
		expect(() => {
			o.stop()
			o.stop()
		}).not.toThrow()
	})

	test("a fresh orchestrator tracks no panes", () => {
		const o = new Orchestrator()
		expect(o.list()).toHaveLength(0)
		o.stop()
	})
})

describe("Orchestrator pane controls", () => {
	const controls = {
		killPane: (o: Orchestrator) => o.killPane("ghost"),
		promptPane: (o: Orchestrator) => o.promptPane("ghost", "hello"),
		interruptPane: (o: Orchestrator) => o.interruptPane("ghost"),
	}
	for (const [name, run] of Object.entries(controls)) {
		test(`${name} on an unknown pane warns once and does not throw`, async () => {
			const o = new Orchestrator()
			const events: OrchestratorEvent[] = []
			o.on((e) => events.push(e))
			await run(o)
			expect(events).toEqual([{ type: "log", level: "warn", message: 'no pane "ghost"' }])
			o.stop()
		})
	}

	test("focusPane on an unknown pane warns once", () => {
		const o = new Orchestrator()
		const events: OrchestratorEvent[] = []
		o.on((e) => events.push(e))
		o.focusPane("ghost")
		expect(events).toEqual([{ type: "log", level: "warn", message: 'no pane "ghost"' }])
		o.stop()
	})

	test("activityOf an unknown pane is undefined", () => {
		const o = new Orchestrator()
		expect(o.activityOf("ghost")).toBeUndefined()
		o.stop()
	})
})
