/**
 * Pixel art for the office: the character and its poses, speech-bubble glyphs, station icons, the
 * envelope. Sprites are rows of palette keys for `blit` ('.' is transparent). Colours that follow
 * the theme (the accent) are passed in by the caller; everything else is fixed here.
 */

import { mixInt } from "../pixels"
import type { BubbleKind, Pose } from "./scene"
import type { IconName } from "./stations"

/** Bubbles are 7 wide and 8 tall: a rounded 7 × 7 body around a 5 × 5 glyph, then the tail. */
export const BUBBLE_W = 7
export const BUBBLE_H = 8

type Edit = readonly [x: number, y: number, key: string]

/** A copy of `rows` with single pixels replaced. */
function edit(rows: readonly string[], changes: readonly Edit[]): string[] {
	const out = rows.map((r) => r.split(""))
	for (const [x, y, key] of changes) {
		const row = out[y]
		if (row && x >= 0 && x < row.length) row[x] = key
	}
	return out.map((r) => r.join(""))
}

/** A copy of `rows` with whole rows replaced. */
function withRows(rows: readonly string[], changes: Readonly<Record<number, string>>): string[] {
	return rows.map((r, i) => changes[i] ?? r)
}

/**
 * h hair · s skin · e eye · c shirt (the pane colour) · d shirt shade (sleeves) · p trousers ·
 * b shoes · w cup. Frames are written out whole: easier to read and retouch than pixel patches.
 */
const STAND: readonly string[] = [
	"..hhhh..",
	".hhhhhh.",
	".hhsssh.",
	".sesses.",
	"..ssss..",
	".dccccd.",
	"sdccccds",
	"..cccc..",
	"..pppp..",
	"..b..b..",
]

const CHARACTER: Record<Pose, readonly [readonly string[], readonly string[]]> = {
	// a slow nod: the head dips into the shoulders and comes back up
	idle: [
		STAND,
		withRows(STAND, { 0: "........", 1: "..hhhh..", 2: ".hhhhhh.", 3: ".hhsssh.", 4: ".sesses." }),
	],
	// hands take turns coming up off the keyboard
	type: [
		withRows(STAND, { 5: "sdccccd.", 6: ".dccccds" }),
		withRows(STAND, { 5: ".dccccds", 6: "sdccccd." }),
	],
	// stride and pass, arms swinging against the legs
	walk: [
		withRows(STAND, { 6: "sdccccd.", 7: "..ccccs.", 8: ".pp..pp.", 9: ".b....b." }),
		withRows(STAND, { 6: ".dccccds", 7: ".scccc..", 8: "..pppp..", 9: "...bb..." }),
	],
	// hand up beside the head, waving for attention
	raise: [
		withRows(STAND, { 2: ".hhsssh.", 3: ".sessess", 4: "..ssss.s", 5: ".dccccdd", 6: "sdcccc.." }),
		withRows(STAND, {
			1: ".hhhhhhs",
			2: ".hhssshs",
			3: ".sesses.",
			4: "..ssss.d",
			5: ".dccccdd",
			6: "sdcccc..",
		}),
	],
	// the other hand up high, scribbling on the board
	write: [
		withRows(STAND, {
			1: "shhhhhh.",
			2: "dhhsssh.",
			3: "dsesses.",
			4: "d.ssss..",
			5: "ddccccd.",
			6: "..ccccds",
		}),
		withRows(STAND, { 2: "shhsssh.", 3: "ssesses.", 4: "d.ssss..", 5: "ddccccd.", 6: "..ccccds" }),
	],
	// cup up to the mouth, then down to the chest
	sip: [
		withRows(STAND, { 3: ".sesseww", 4: "..ssssww", 5: ".dccccds", 6: "sdcccc.." }),
		withRows(STAND, { 5: ".dcccww.", 6: "sdcccwws" }),
	],
	// held up by the scruff: arms overhead, legs kicking
	dangle: [
		withRows(STAND, {
			0: "s.hhhh.s",
			1: "shhhhhhs",
			2: "dhhssshd",
			3: "dsessesd",
			4: "d.ssss.d",
			5: "ddccccdd",
			6: ".dccccd.",
			8: ".pp..pp.",
			9: ".b....b.",
		}),
		withRows(STAND, {
			0: ".shhhhs.",
			1: "sdhhhhds",
			2: "dhhssshd",
			3: ".sesses.",
			4: "..ssss..",
			5: "ddccccdd",
			6: ".dccccd.",
			8: "..p..p..",
			9: "..b..b..",
		}),
	],
}

/** The 8 × 10 rows of one character frame (`frame` 0 or 1). */
export function characterRows(pose: Pose, frame: number): readonly string[] {
	const frames = CHARACTER[pose]
	return frames[frame === 1 ? 1 : 0]
}

const HAIR = [0x2b2118, 0x5a3a22, 0xb08a4f, 0xd9d9d9] as const
const SKIN = [0xf1c9a5, 0xd8a47f, 0xa8744f, 0x6f4a32] as const

/** FNV-1a: a small stable hash so an agent keeps its look. */
function hashId(id: string): number {
	let h = 0x811c9dc5
	for (let i = 0; i < id.length; i++) {
		h = Math.imul(h ^ id.charCodeAt(i), 0x01000193)
	}
	return h >>> 0
}

/** Palette for one character: look from its pane id, shirt (and its shade) from its pane colour. */
export function characterPalette(id: string, shirt: number): Record<string, number> {
	const h = hashId(id)
	return {
		h: HAIR[h % 4] ?? HAIR[0],
		s: SKIN[(h >>> 4) % 4] ?? SKIN[0],
		e: 0x111111,
		c: shirt,
		d: mixInt(shirt, 0x000000, 0.3),
		p: 0x3a3f4b,
		b: 0x4b4b55,
		w: 0xededed,
	}
}

/** A subagent standing at its parent's desk: 4 × 5, same palette keys as the character. */
export const HELPER_ROWS: readonly string[] = [".hh.", ".ss.", "dccd", ".cc.", ".pp."]

/** A message in flight: 5 × 3, `w` paper, `d` the flap. */
export const ENVELOPE_ROWS: readonly string[] = ["dwwwd", "wdwdw", "wwdww"]
export const ENVELOPE_PALETTE: Record<string, number> = { w: 0xededed, d: 0xa1a1a1 }

/** Bubble keys: f light fill · a accent fill (waiting) · k ink · d mid ink · y r u n colours. */

/** 5 × 5 glyphs drawn in dark ink on the light bubble. */
const GLYPHS: Record<Exclude<BubbleKind, "thinking">, readonly string[]> = {
	editing: ["...rr", "..yyr", ".yyy.", "kyy..", "kk..."],
	running: ["k....", ".k...", "..k..", ".k...", "k.kkk"],
	reading: ["uu.uu", "udkdu", "uu.uu", "udkdu", "uuuuu"],
	searching: [".kk..", "k..k.", "k..k.", ".kkk.", "....k"],
	browsing: [".uuu.", "unnuu", "uunnu", "unuuu", ".uuu."],
	planning: ["n.kkk", ".....", "n.kkk", ".....", "d.ddd"],
	delegating: [".k...", "kkk.d", ".k.dd", "k.k.d", "...dd"],
	messaging: ["kkkkk", "kk.kk", "k.k.k", "k...k", "kkkkk"],
	waiting: ["..k..", "..k..", "..k..", ".....", "..k.."],
	sleeping: ["kkk..", "..k..", ".k.dd", "kkk.d", "...dd"],
}

const BLANK: readonly string[] = [".....", ".....", ".....", ".....", "....."]

/**
 * The 7 × 8 rows of a bubble, tail at the bottom left. `tick` animates the ones that move: the
 * thinking dots hop (0, 1, 2) and the waiting bubble pulses between accent and light (odd ticks).
 */
export function bubbleRows(kind: BubbleKind, tick: number): readonly string[] {
	let glyph: readonly string[]
	if (kind === "thinking") {
		const hop = ((tick % 3) + 3) % 3
		glyph = edit(
			BLANK,
			[0, 1, 2].map((i): Edit => [i * 2, i === hop ? 1 : 2, i === hop ? "k" : "d"]),
		)
	} else {
		glyph = GLYPHS[kind]
	}
	const fill = kind === "waiting" && tick % 2 === 0 ? "a" : "f"
	const edge = `.${fill.repeat(5)}.`
	return [
		edge,
		...glyph.map((g) => `${fill}${g.replaceAll(".", fill)}${fill}`),
		edge,
		`.${fill}.....`,
	]
}

/**
 * Palette for bubbles and furniture: fixed inks plus the theme accent (`a`) and its bright form
 * (`A`). Bubbles use the bright inks (k d r y u n); furniture keeps to a few muted materials so a
 * station reads as one object at a glance.
 */
export function artPalette(accent: number, accentBright: number): Record<string, number> {
	return {
		f: 0xe8e8e8,
		w: 0xe8e8e8,
		d: 0x6b6b6b,
		r: 0xf87171,
		y: 0xfbbf24,
		n: 0x4ade80,
		u: 0x60a5fa,
		k: 0x111111,
		a: accent,
		A: accentBright,
		// furniture materials
		K: 0x303030, // dark plastic / metal
		G: 0x4a4a4a, // mid grey
		L: 0x8c8c8c, // light grey
		b: 0x8a6f4d, // wood
		B: 0x5e4a33, // dark wood
		o: 0xb08454, // cardboard
		O: 0x86623a, // cardboard shade
		T: 0xd8c095, // packing tape
		R: 0xc65454, // red, shaded
		Y: 0xc99318, // gold, shaded
		U: 0x4a6f9e, // upholstery, floppy disk
		v: 0xbfdcf5, // lens glass
	}
}

/**
 * 12 × 12 station art standing on its bottom row: on the floor in the side columns, against the
 * wall in the wall slots. Each one is the everyday symbol for what the station does (a mug for a
 * break, a ticked clipboard for checking, a floppy disk for saving, a magnifier for review, a
 * phone for asking), drawn as an object in the room. Few colours, solid silhouettes: at two
 * pixels per terminal cell anything finer turns to noise.
 */
export const ICONS: Record<IconName, readonly string[]> = {
	door: [
		"..GGGGGGGG..",
		"..GBBBBBBG..",
		"..GBBBBBBG..",
		"..GBBBBBBG..",
		"..GBBBBBBG..",
		"..GBBBBBaG..",
		"..GBBBBBBG..",
		"..GBBBBBBG..",
		"..GBBBBBBG..",
		"..GBBBBBBG..",
		"..GBBBBBBG..",
		"..GBBBBBBG..",
	],
	// pause: a steaming mug on a side table
	coffee: [
		"...L..L.....",
		"....L..L....",
		"...L..L.....",
		"..wwwwww....",
		"..wBBBBwww..",
		"..wwwwww.w..",
		"..wwwwwwww..",
		"...wwwww....",
		"bbbbbbbbbbbb",
		".B........B.",
		".B........B.",
		".B........B.",
	],
	// ask: an old red telephone on a side table
	megaphone: [
		"............",
		"............",
		"..RRRRRRRR..",
		".RRRrrrrRRR.",
		".RR.rrrr.RR.",
		"...rrrrrr...",
		"..rrrwwrrr..",
		"..rrrwwrrr..",
		"bbbbbbbbbbbb",
		".B........B.",
		".B........B.",
		".B........B.",
	],
	// whiteboard on an easel
	board: [
		"............",
		".GGGGGGGGGG.",
		".GwwwwwwwwG.",
		".GwwwwwwwwG.",
		".GwwwwwwwwG.",
		".GwwwwwwwwG.",
		".GGGGGGGGGG.",
		"..G......G..",
		"..G......G..",
		"..G......G..",
		".G........G.",
		".G........G.",
	],
	// run tests: a clipboard with every item ticked
	tests: [
		"....LLLL....",
		"..bbLLLLbb..",
		"..bwwwwwwb..",
		"..bwwnwwwb..",
		"..bnnwdddb..",
		"..bwwwwwwb..",
		"..bwwnwwwb..",
		"..bnnwdddb..",
		"..bwwwwwwb..",
		"..bwwnwwwb..",
		"..bnnwdddb..",
		"..bbbbbbbb..",
	],
	// review: a magnifying glass over a page
	review: [
		"wwwwwwww....",
		"wddddddw....",
		"wwwwwwww....",
		"wddwwLLLL...",
		"wdddLvvvvL..",
		"wwwwLvvvvL..",
		"wdddLvvvvL..",
		"wwwwLvvvvL..",
		"wdddwLLLLb..",
		"wwwwwwww.bb.",
		"..........bb",
		"............",
	],
	// save work (commit): the floppy disk everyone knows as "save"
	ship: [
		"............",
		".UULLLLLUU..",
		".UULLKLLUUU.",
		".UULLLLLUUU.",
		".UUUUUUUUUU.",
		".UwwwwwwwwU.",
		".UwddddddwU.",
		".UwwwwwwwwU.",
		".UwddddddwU.",
		".UwwwwwwwwU.",
		".UUUUUUUUUU.",
		"............",
	],
	// filing cabinet
	note: [
		"..LLLLLLLL..",
		"..LGGGGGGL..",
		"..LGGKKGGL..",
		"..LGGGGGGL..",
		"..LLLLLLLL..",
		"..LGGGGGGL..",
		"..LGGKKGGL..",
		"..LGGGGGGL..",
		"..LLLLLLLL..",
		"..LGGGGGGL..",
		"..LGGKKGGL..",
		"..LLLLLLLL..",
	],
	// bookshelf
	book: [
		"BBBBBBBBBBBB",
		"BUUoKRRUoKKB",
		"BUUoKRRUoKKB",
		"BBBBBBBBBBBB",
		"BKoRRUUKoUUB",
		"BKoRRUUKoUUB",
		"BBBBBBBBBBBB",
		"BRRUoKKRRoKB",
		"BRRUoKKRRoKB",
		"BBBBBBBBBBBB",
		"B..........B",
		"B..........B",
	],
	// fire extinguisher: for putting out bugs
	bug: [
		"............",
		".....KK.....",
		"....KKKKK...",
		".....RR..K..",
		"....RRRR.K..",
		"....RRRR....",
		"....RwwR....",
		"....RwwR....",
		"....RRRR....",
		"....RRRR....",
		"....RRRR....",
		"....KKKK....",
	],
	// the big red launch button on its pedestal
	rocket: [
		"............",
		"............",
		"............",
		"....rrrr....",
		"...RRRRRR...",
		"..LLLLLLLL..",
		"...GGGGGG...",
		"...GGGGGG...",
		"...GGGGGG...",
		"...GGGGGG...",
		"...GGGGGG...",
		"..LLLLLLLL..",
	],
	// toolbox
	wrench: [
		"............",
		"............",
		"............",
		"............",
		"....KKKK....",
		"....K..K....",
		".RRRRRRRRRR.",
		".RRRRRRRRRR.",
		".KKKKKKKKKK.",
		".RRRRKKRRRR.",
		".RRRRRRRRRR.",
		".RRRRRRRRRR.",
	],
	// sofa
	chat: [
		"............",
		"............",
		"............",
		"............",
		"..UUUUUUUU..",
		"..UUUUUUUU..",
		"..UUUUUUUU..",
		"UUuuuuuuuuUU",
		"UUuuuuuuuuUU",
		"UUUUUUUUUUUU",
		".K........K.",
		"............",
	],
	// trophy on a plinth
	star: [
		"............",
		"...YYYYYY...",
		".YYyyyyyyYY.",
		".Y.yyyyyy.Y.",
		"..YyyyyyyY..",
		"....yyyy....",
		".....yy.....",
		".....yy.....",
		"....YYYY....",
		"...BBBBBB...",
		"...BBBBBB...",
		"...BBBBBB...",
	],
}
