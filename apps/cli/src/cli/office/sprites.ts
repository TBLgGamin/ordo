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
 * b shoes · w cup or paper · t handset. Frames are written out whole: easier to read and retouch
 * than pixel patches.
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
	// handset to the ear; the mouth moves while it talks
	phone: [
		withRows(STAND, {
			1: ".hhhhhht",
			2: ".hhsssht",
			3: ".sessest",
			4: "..ssssds",
			5: ".dccccd.",
			6: "sdcccc..",
		}),
		withRows(STAND, {
			1: ".hhhhhht",
			2: ".hhsssht",
			3: ".sessest",
			4: "..sessds",
			5: ".dccccd.",
			6: "sdcccc..",
		}),
	],
	// a page (book, map, printout) held open at the chest; the page turns
	read: [
		withRows(STAND, { 5: ".dwwwwd.", 6: "swwwwwws" }),
		withRows(STAND, { 5: ".dwwdwd.", 6: "swwwdwws" }),
	],
	// both hands on a broom or a tool, working it side to side
	sweep: [
		withRows(STAND, { 6: "sdccccd.", 7: "s.cccc..", 8: ".pp..pp.", 9: ".b....b." }),
		withRows(STAND, { 6: ".dccccds", 7: "..cccc.s", 8: ".pp..pp.", 9: ".b....b." }),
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
		t: 0xc65454,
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

/** Station tiles are 8 × 8 logical pixels. */
export const STATION_SIZE = 8
/** A station in use alternates its two `active` frames this often. */
export const STATION_ANIM_MS = 300

/** One station's art: at rest, the two frames while an agent uses it, and the agent's pose then. */
export interface StationArt {
	idle: readonly string[]
	active: readonly [readonly string[], readonly string[]]
	pose: Pose
}

function art(
	idle: readonly string[],
	a: Record<number, string>,
	b: Record<number, string>,
	pose: Pose,
): StationArt {
	return { idle, active: [withRows(idle, a), withRows(idle, b)], pose }
}

/**
 * 8 × 8 station art standing on its bottom row, keys as in `artPalette`. Each station is the
 * everyday object for what it does, and reacts while an agent uses it: the agent picks the mug up
 * (`sip`), lifts the handset (`phone`), ticks the clipboard, the floppy's bar fills, the
 * magnifier moves over the page, the bulb lights up. Few colours, solid shapes: at two pixels per
 * terminal cell anything finer turns to noise.
 */
export const STATION_ART: Record<IconName, StationArt> = {
	door: art(
		[
			".GGGGGG.",
			".GBBBBG.",
			".GBBBBG.",
			".GBBBBG.",
			".GBBBaG.",
			".GBBBBG.",
			".GBBBBG.",
			".GBBBBG.",
		],
		{
			1: ".GKBBBG.",
			2: ".GKBBBG.",
			3: ".GKBBBG.",
			4: ".GKBBaG.",
			5: ".GKBBBG.",
			6: ".GKBBBG.",
			7: ".GKBBBG.",
		},
		{
			1: ".GKKBBG.",
			2: ".GKKBBG.",
			3: ".GKKBBG.",
			4: ".GKKBaG.",
			5: ".GKKBBG.",
			6: ".GKKBBG.",
			7: ".GKKBBG.",
		},
		"idle",
	),
	// pause: a steaming mug; the agent picks it up and drinks
	coffee: art(
		[
			"..L.L...",
			".L.L....",
			".wBBBw..",
			".wwwwwL.",
			".wwwww.L",
			".wwwwwL.",
			"bbbbbbbb",
			".B....B.",
		],
		{ 0: "........", 1: "........", 2: "........", 3: "........", 4: "........", 5: "..ddd..." },
		{ 0: "........", 1: "........", 2: "........", 3: "........", 4: "........", 5: "..ddd..." },
		"sip",
	),
	// ask: a red telephone; the agent lifts the handset and the dial turns
	megaphone: art(
		[
			"........",
			"........",
			".RRRRRR.",
			"RR....RR",
			".rrrrrr.",
			"rrrwwrrr",
			"bbbbbbbb",
			".B....B.",
		],
		{ 2: "........", 3: "..K..K.." },
		{ 2: "........", 3: "..K..K..", 5: "rrwrwrrr" },
		"phone",
	),
	// a small whiteboard; scribbles appear
	board: art(
		[
			"GGGGGGGG",
			"GwwwwwwG",
			"GwwwwwwG",
			"GwwwwwwG",
			"GGGGGGGG",
			".G....G.",
			".G....G.",
			"G......G",
		],
		{ 2: "GwkkwwwG" },
		{ 2: "GwkkwkkG", 3: "GwkwwwwG" },
		"write",
	),
	// run tests: a clipboard; the items get ticked green
	tests: art(
		[
			"..LLLL..",
			".bbLLbb.",
			".bwwwwb.",
			".bwdddb.",
			".bwwwwb.",
			".bwdddb.",
			".bwwwwb.",
			".bbbbbb.",
		],
		{ 3: ".bndddb." },
		{ 3: ".bndddb.", 5: ".bndddb." },
		"write",
	),
	// review: a magnifying glass over a page; it moves along the lines
	review: art(
		[
			"wwwww...",
			"wdddw...",
			"wwwwLL..",
			"wddLvvL.",
			"wwwLvvL.",
			"wddwLLb.",
			"wwwww..b",
			"........",
		],
		{ 1: "wdLLw...", 2: "wLvvL...", 3: "wLvvL...", 4: "wdLLwb..", 5: "wdddw.b.", 6: "wwwww..." },
		{},
		"read",
	),
	// save work: a floppy disk; its progress bar fills
	ship: art(
		[
			"UULLLUU.",
			"UULKLUUU",
			"UULLLUUU",
			"UUUUUUUU",
			"UwwwwwwU",
			"UwddddwU",
			"UwwwwwwU",
			"UUUUUUUU",
		],
		{ 5: "UwnnddwU" },
		{ 5: "UwnnnnwU" },
		"type",
	),
	// a sticky-note pad; a line is written
	note: art(
		[
			"........",
			".yyyyyy.",
			".ydddyy.",
			".yyyyyy.",
			".yyyyyy.",
			".yyyyyy.",
			".yyyyYY.",
			"........",
		],
		{ 4: ".yddkyy." },
		{ 4: ".ydddky." },
		"write",
	),
	// docs: a book on a stand; the agent takes it to read
	book: art(
		[
			"........",
			"........",
			".UUUUU..",
			".UwwwU..",
			".UUUUU..",
			".UUUUUw.",
			"bbbbbbbb",
			".B....B.",
		],
		{ 2: "........", 3: "........", 4: "........", 5: "........" },
		{ 2: "........", 3: "........", 4: "........", 5: "........" },
		"read",
	),
	// fix: a fire extinguisher; it sprays
	bug: art(
		[
			"...KK...",
			"..KKKKK.",
			"...RR..K",
			"..RRRR..",
			"..RwwR..",
			"..RRRR..",
			"..RRRR..",
			"..KKKK..",
		],
		{ 0: "...KK.w.", 1: "..KKKKKw" },
		{ 0: "...KK..w", 1: "..KKKKK.", 2: "...RR.wK" },
		"sweep",
	),
	// a big red button; it goes down and lights up
	rocket: art(
		[
			"........",
			"..rrrr..",
			".RRRRRR.",
			"LLLLLLLL",
			".GGGGGG.",
			".GGGGGG.",
			".GGGGGG.",
			"LLLLLLLL",
		],
		{ 1: "........", 2: ".RrrrrR." },
		{ 0: ".y....y.", 1: "........", 2: ".RrrrrR." },
		"type",
	),
	// refactor: a toolbox; the wrench comes out
	wrench: art(
		[
			"........",
			"........",
			"...KK...",
			"..K..K..",
			"RRRRRRRR",
			"KKKKKKKK",
			"RRRKKRRR",
			"RRRRRRRR",
		],
		{ 1: "..L.L...", 2: "..LLL...", 3: "...L....", 4: "RRRLRRRR" },
		{ 2: "........", 3: "........", 4: "RKKKKKKR" },
		"sweep",
	),
	// a sofa; the talk shows as dots above it
	chat: art(
		[
			"........",
			"........",
			".UUUUUU.",
			".UUUUUU.",
			"UuuuuuuU",
			"UUUUUUUU",
			".K....K.",
			"........",
		],
		{ 0: "..w.w..." },
		{ 0: ".w.w.w.." },
		"idle",
	),
	// a trophy; it glints
	star: art(
		[
			".YYYYYY.",
			"YyyyyyyY",
			"Y.yyyy.Y",
			"..yyyy..",
			"...yy...",
			"...yy...",
			"..YYYY..",
			".BBBBBB.",
		],
		{ 1: "YywyyyyY" },
		{ 1: "YyyyywyY" },
		"raise",
	),
	// lint: a broom; the agent takes it and sweeps up dust
	broom: art(
		[
			"......b.",
			".....b..",
			"....b...",
			"...b....",
			"..b.....",
			".YYY....",
			"YYYYY...",
			"YYYYY...",
		],
		{
			0: "........",
			1: "........",
			2: "........",
			3: "........",
			4: "........",
			5: "........",
			6: ".L..L...",
			7: "..L....L",
		},
		{
			0: "........",
			1: "........",
			2: "........",
			3: "........",
			4: "........",
			5: "........",
			6: ".L....L.",
			7: "....L...",
		},
		"sweep",
	),
	// explain: a light bulb; it lights up
	bulb: art(
		[
			"..LLL...",
			".L...L..",
			".L...L..",
			"..L.L...",
			"..GGG...",
			"...G....",
			"...G....",
			".GGGGG..",
		],
		{ 0: "..yyy...", 1: ".yyyyy..", 2: ".yyyyy..", 3: "..yYy..." },
		{ 0: "Y.yyy.Y.", 1: ".yyyyy..", 2: ".yyyyy..", 3: "..yYy..." },
		"raise",
	),
	// plan: a map; the route gets drawn on it
	map: art(
		[
			"........",
			"TTTTTTT.",
			"TnnTTuT.",
			"TnTTuuT.",
			"TTTuTTT.",
			"TTuTTnT.",
			"TTTTTnT.",
			"........",
		],
		{ 3: "TnTrTuT." },
		{ 3: "TnTrTuT.", 4: "TTrTrTT." },
		"write",
	),
	// open PR: a mailbox; the letter goes in and the flag goes up
	mail: art(
		[
			"........",
			".UUUU...",
			"UUUUUUR.",
			"UKKKKUR.",
			"UUUUUU..",
			"...b....",
			"...b....",
			"..bbb...",
		],
		{ 0: "......RR", 1: ".UUUU.R.", 2: "UUUUUU..", 3: "UKwwKU.." },
		{ 0: "......RR", 1: ".UUUU.R.", 2: "UUUUUU..", 3: "UKKKKU.." },
		"raise",
	),
	// deps: a cardboard box; it opens and something comes out
	box: art(
		[
			"........",
			"........",
			"OOOOOOOO",
			"oooTTooo",
			"oooTTooo",
			"oooTTooo",
			"oooTTooo",
			"OOOOOOOO",
		],
		{ 0: "...uu...", 1: "O..uu..O", 2: "OOKKKKOO", 3: "oooooooo" },
		{ 1: "O......O", 2: "OOKuuKOO", 3: "oooooooo" },
		"sweep",
	),
	// summary: a scroll; it unrolls and fills with lines
	scroll: art(
		[
			"........",
			"........",
			".BTTTTB.",
			"BTTTTTTB",
			".BTTTTB.",
			"........",
			"bbbbbbbb",
			".B....B.",
		],
		{ 1: ".TTTTTT.", 2: ".TddddT.", 3: ".TTTTTT.", 4: ".TdddTT.", 5: ".TTTTTT." },
		{ 1: ".TTTTTT.", 2: ".TddddT.", 3: ".TTTTTT.", 4: ".TddddT.", 5: ".TTTTTT." },
		"write",
	),
}
