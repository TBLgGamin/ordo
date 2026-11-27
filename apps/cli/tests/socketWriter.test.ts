import { describe, expect, test } from "bun:test"
import { SocketWriter } from "../src/daemon/socketWriter"

/** A socket that takes at most `room` bytes in total until more room is granted. */
function fakeSocket(initialRoom: number) {
	let room = initialRoom
	let received = ""
	return {
		write(data: Uint8Array): number {
			const taken = Math.min(room, data.byteLength)
			room -= taken
			received += new TextDecoder().decode(data.subarray(0, taken))
			return taken
		},
		flush() {},
		grant(bytes: number) {
			room += bytes
		},
		get received() {
			return received
		},
	}
}

const bytes = (n: number) => new Uint8Array(n).fill(0x61)
const enc = (s: string) => new TextEncoder().encode(s)

describe("SocketWriter", () => {
	test("sends straight through while the socket keeps up", () => {
		const sock = fakeSocket(100)
		const w = new SocketWriter(sock)
		w.write(enc("hello"))
		expect(sock.received).toBe("hello")
		expect(w.pending).toBe(0)
	})

	test("queues what the socket would not take and sends it on drain, in order", () => {
		const sock = fakeSocket(3)
		const w = new SocketWriter(sock)
		w.write(enc("hello"))
		w.write(enc(" world"))
		expect(sock.received).toBe("hel")
		expect(w.pending).toBe(8)
		sock.grant(100)
		w.drain()
		expect(sock.received).toBe("hello world")
		expect(w.pending).toBe(0)
	})

	test("onEmpty fires at once when idle and after the queue drains otherwise", () => {
		const sock = fakeSocket(0)
		const w = new SocketWriter(sock)
		let idle = 0
		w.onEmpty(() => idle++)
		expect(idle).toBe(1)
		w.write(enc("abc"))
		let drained = 0
		w.onEmpty(() => drained++)
		expect(drained).toBe(0)
		sock.grant(10)
		w.drain()
		expect(drained).toBe(1)
	})

	test("reports an overflow once, and again after reset() empties the backlog", () => {
		const sock = fakeSocket(0)
		let overflows = 0
		const w = new SocketWriter(sock, 10, () => overflows++)
		w.write(bytes(6))
		expect(overflows).toBe(0)
		w.write(bytes(6))
		expect(overflows).toBe(1)
		expect(w.pending).toBe(12)
		w.write(bytes(6))
		expect(overflows).toBe(1) // reported once per overflow

		w.reset()
		expect(w.pending).toBe(0)
		w.write(bytes(6))
		w.write(bytes(6))
		expect(overflows).toBe(2)
	})

	test("after reset() the dropped bytes are never sent", () => {
		const sock = fakeSocket(0)
		const w = new SocketWriter(sock)
		w.write(enc("stale"))
		w.reset()
		sock.grant(100)
		w.drain()
		expect(sock.received).toBe("")
		w.write(enc("fresh"))
		expect(sock.received).toBe("fresh")
	})
})
