#!/usr/bin/env bun
/** @jsxImportSource @stencil-hq/tern */
/**
 * pi-tern: pi in a Tern-native chat surface.
 *
 * Spawns `pi --mode rpc`, renders pi's JSON event stream as Tern Surface
 * Protocol nodes (with omp's chat/composer roles so Tern's own sheets draw
 * it like omp), and sends Tern input back to pi as RPC commands.
 */
import { appendFileSync, existsSync } from "node:fs";
import { connect, type Key, type Session } from "@stencil-hq/tern";
import {
	fieldApplyEdit,
	fieldBackspace,
	fieldClear,
	fieldDelete,
	fieldDeleteToLineEnd,
	fieldDeleteToLineStart,
	fieldDeleteWordBefore,
	fieldInsert,
	fieldLineEnd,
	fieldLineStart,
	fieldMove,
	fieldMoveToLineEnd,
	fieldMoveToLineStart,
	fieldOnFirstLine,
	fieldOnLastLine,
	fieldUndo,
	newField,
	type FieldState,
} from "./field.ts";
import { allCommands, matchCommands, slashContext, type CompletionState } from "./complete.ts";
import { PiRpc } from "./rpc.ts";
import { AppState, messageText } from "./state.ts";
import {
	buildView,
	COMPLETION_LIST_ID,
	COMPOSER_EDITOR_ID,
	dialogEditorId,
	DOCK_SELECT_LIST_ID,
	modelKey,
	visibleModels,
	visibleOptions,
	type OverlayState,
} from "./view.tsx";

const VERSION = "0.1.0";

function help(): void {
	process.stdout.write(
		[
			`pi-tern ${VERSION} — pi in a Tern-native chat surface`,
			"",
			"Usage: pi-tern [PI OPTIONS...]",
			"",
			"Runs `pi --mode rpc` inside the current Tern pane and draws the",
			"conversation natively over the Tern Surface Protocol. All arguments",
			"are passed through to pi (e.g. --continue, --model, --provider).",
			"",
			"Outside Tern (or with TERN_TSP=0) it runs plain `pi` instead.",
			"",
		].join("\n"),
	);
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
	help();
	process.exit(0);
}

const cwd = process.cwd();
let logPath: string | undefined;
if (process.env.PI_TERN_DEBUG) {
	logPath = process.env.PI_TERN_DEBUG === "1" ? `${cwd}/pi-tern.log` : process.env.PI_TERN_DEBUG;
} else if (existsSync(`${cwd}/.debug`)) {
	logPath = `${cwd}/pi-tern.log`;
}
function debug(...parts: unknown[]): void {
	if (!logPath) return;
	try {
		const text = parts
			.map(part => (typeof part === "string" ? part : part instanceof Error ? part.stack ?? part.message : JSON.stringify(part)))
			.join(" ");
		appendFileSync(logPath, `${new Date().toISOString()} ${text}\n`);
	} catch {
		// logging is best effort
	}
}

// ── connect to Tern ────────────────────────────────────────────────────────

let session: Session | null = null;
try {
	session = await connect({ app: "pi", version: VERSION, features: ["edit", "undo", "send"] });
} catch (error) {
	debug("connect failed", error);
	session = null;
}

if (!session) {
	// Not in a Tern pane (or Tern declined TSP): run pi's own TUI.
	const proc = Bun.spawn(["pi", ...args], { cwd, stdio: ["inherit", "inherit", "inherit"] });
	const code = await proc.exited;
	process.exit(code ?? 0);
}

debug("connected", session.caps.term, session.caps.ver, "features", session.caps.features.join(","));

const state = new AppState(cwd);
const surface = session.open({
	mode: "inline",
	title: "pi",
	role: "omp.session",
	chat: true,
	font: "sans",
	closable: false,
});
surface.stylesheet(
	"main",
	// A few composer tweaks where the generic Tern composer differs from omp's chat:
	// keep the welcome's key hints quiet and the error card a little tighter.
	`.sf-region[data-surface='omp.session'] [data-role='omp.assistant.error'] { font-family: var(--sans, inherit); }`,
);

// ── UI state ───────────────────────────────────────────────────────────────

let overlay: OverlayState | undefined;
let focused: "composer" | "dialog" | "overlay" = "composer";
let completion: CompletionState | undefined;
let dismissedCompletionKey: string | undefined;
let dialogField: FieldState = newField();
type DialogRequest = {
	readonly id: string;
	readonly method: "select" | "confirm" | "input" | "editor";
	readonly payload: Record<string, any>;
};
let activeDialog: DialogRequest | undefined;
const dialogQueue: DialogRequest[] = [];

function composerField(): FieldState {
	return {
		get text() {
			return state.draft;
		},
		set text(value: string) {
			state.draft = value;
		},
		get cursor() {
			return state.cursor;
		},
		set cursor(value: number) {
			state.cursor = value;
		},
		get undo() {
			return state.undoStack;
		},
	};
}

// ── rendering ──────────────────────────────────────────────────────────────

let renderTimer: ReturnType<typeof setTimeout> | undefined;
let lastRenderError: string | undefined;

/**
 * Recompute the slash-command popup from the draft and caret. Runs before every
 * render (and before a key is routed) so the list is always current; a prefix
 * that did not change keeps the highlighted row.
 */
function syncCompletion(): void {
	if (overlay) {
		completion = undefined;
		return;
	}
	const ctx = slashContext(state.draft, state.cursor);
	if (!ctx) {
		completion = undefined;
		dismissedCompletionKey = undefined;
		return;
	}
	const key = `${state.cursor}\u0000${state.draft}`;
	if (dismissedCompletionKey === key) {
		completion = undefined;
		return;
	}
	if (dismissedCompletionKey !== undefined) dismissedCompletionKey = undefined;
	const items = matchCommands(allCommands(state.commands), ctx.prefix);
	if (items.length === 0) {
		completion = undefined;
		return;
	}
	const same = completion !== undefined && completion.prefix === ctx.prefix && completion.from === ctx.from;
	completion = {
		items,
		prefix: ctx.prefix,
		from: ctx.from,
		selected: same ? Math.min(completion!.selected, items.length - 1) : 0,
	};
}

function renderNow(): void {
	if (renderTimer) {
		clearTimeout(renderTimer);
		renderTimer = undefined;
	}
	syncCompletion();
	try {
		surface.render(buildView(state, overlay, dialogField, VERSION, completion));
		lastRenderError = undefined;
	} catch (error) {
		const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
		debug("render failed", error);
		if (text !== lastRenderError) {
			lastRenderError = text;
			state.banner = `pi-tern render error: ${text}`;
		}
	}
}

function scheduleRender(immediate = false): void {
	syncCompletion();
	if (immediate) {
		renderNow();
		return;
	}
	if (renderTimer) return;
	renderTimer = setTimeout(() => {
		renderTimer = undefined;
		renderNow();
	}, 30);
}

function focusComposer(): void {
	focused = "composer";
	try {
		surface.focus(COMPOSER_EDITOR_ID);
	} catch (error) {
		debug("focus composer failed", error);
	}
}

function focusDialog(): void {
	focused = "dialog";
	try {
		surface.focus(dialogEditorId(overlay));
	} catch (error) {
		debug("focus dialog failed", error);
	}
}

function blurFields(): void {
	focused = "overlay";
	try {
		surface.focus(null);
	} catch (error) {
		debug("blur failed", error);
	}
}

function openOverlay(next: OverlayState | undefined): void {
	debug("overlay", next ? next.kind : "none");
	overlay = next;
	if (next) completion = undefined;
	renderNow();
	if (!next) {
		focusComposer();
	} else if (next.kind === "text") {
		focusDialog();
	} else {
		blurFields();
	}
}

// ── toasts & status ────────────────────────────────────────────────────────

function toast(text: string, sub?: string, ttl = 4000): void {
	state.showToast(text, sub, ttl);
	const id = state.toast?.id;
	scheduleRender(true);
	setTimeout(() => {
		if (state.toast && state.toast.id === id) {
			state.toast = undefined;
			scheduleRender(true);
		}
	}, ttl + 800);
}

let reportedStatus: string | undefined;
function reportStatus(status: "working" | "done" | "idle" | "error"): void {
	if (reportedStatus === status) return;
	reportedStatus = status;
	try {
		process.stdout.write(`\x1b]7501;state=${status}:app=pi\x1b\\`);
	} catch {
		// not a tty any more
	}
}

// ── pi RPC ─────────────────────────────────────────────────────────────────

let exiting = false;
let statsInFlight = false;

const rpc = new PiRpc({
	args,
	cwd,
	onMessage: message => {
		void onPiMessage(message);
	},
	onStderr: text => {
		debug("[pi stderr]", text);
	},
	onExit: code => {
		debug("pi exited", code);
		if (exiting) return;
		state.banner = `pi exited with status ${code ?? "?"}`;
		scheduleRender(true);
		setTimeout(() => {
			void exitApp(code ?? 1);
		}, 600);
	},
});

async function refreshStats(): Promise<void> {
	if (statsInFlight || rpc.closed) return;
	statsInFlight = true;
	try {
		const response = await rpc.request("get_session_stats", {});
		if (response.success && response.data) {
			state.applyStats(response.data);
			scheduleRender();
		}
	} catch (error) {
		debug("get_session_stats failed", error);
	} finally {
		statsInFlight = false;
	}
}

async function refreshState(): Promise<void> {
	if (rpc.closed) return;
	try {
		const response = await rpc.request("get_state", {});
		if (response.success && response.data) {
			state.applyState(response.data);
			scheduleRender();
		}
	} catch (error) {
		debug("get_state failed", error);
	}
}

async function onPiMessage(message: Record<string, any>): Promise<void> {
	if (message.type === "extension_ui_request") {
		handleExtensionUI(message);
		return;
	}
	if (message.type === "extension_error" || message.type === "error") {
		debug("pi error", message);
		return;
	}
	const changed = state.apply(message);
	if (message.type === "agent_start") {
		reportStatus("working");
	}
	if (message.type === "agent_settled") {
		reportStatus(message.aborted ? "idle" : "done");
		state.compacting = false;
		void refreshStats();
	}
	if (changed) scheduleRender();
	if (message.type === "message_end" || message.type === "tool_execution_end") {
		void refreshStats();
	}
	debug("event", message.type, changed ? "" : "(ignored)");
}

// ── extension UI requests ──────────────────────────────────────────────────

function handleExtensionUI(message: Record<string, any>): void {
	const id = typeof message.id === "string" ? message.id : "";
	const method = message.method;
	if (method === "notify") {
		toast(String(message.message ?? ""), undefined, message.notifyType === "error" ? 6000 : 4000);
		return;
	}
	if (method === "setStatus") {
		const key = String(message.statusKey ?? "");
		if (typeof message.statusText === "string" && message.statusText !== "") state.statuses.set(key, message.statusText);
		else state.statuses.delete(key);
		scheduleRender(true);
		return;
	}
	if (method === "setWidget") {
		const key = String(message.widgetKey ?? "");
		if (Array.isArray(message.widgetLines)) {
			state.widgets.set(key, {
				lines: message.widgetLines.map((line: unknown) => String(line)),
				placement: String(message.widgetPlacement ?? "aboveEditor"),
			});
		} else {
			state.widgets.delete(key);
		}
		scheduleRender(true);
		return;
	}
	if (method === "setTitle") {
		// Tern titles the pane from the `o` title; nothing to do after open.
		return;
	}
	if (method === "set_editor_text") {
		state.draft = typeof message.text === "string" ? message.text : "";
		state.cursor = state.draft.length;
		scheduleRender(true);
		return;
	}
	if (method === "select" || method === "confirm" || method === "input" || method === "editor") {
		dialogQueue.push({ id, method, payload: message });
		showNextDialog();
		return;
	}
	debug("unknown extension UI method", method);
}

function showNextDialog(): void {
	if (overlay) return;
	const next = dialogQueue.shift();
	if (!next) return;
	activeDialog = next;
	const payload = next.payload;
	switch (next.method) {
		case "select": {
			const options: string[] = Array.isArray(payload.options) ? payload.options.map((o: unknown) => String(o)) : [];
			openOverlay({
				kind: "select",
				title: typeof payload.title === "string" && payload.title !== "" ? payload.title : "Select",
				options,
				query: "",
				selected: options.length > 0 ? "0" : undefined,
			});
			break;
		}
		case "confirm":
			openOverlay({
				kind: "confirm",
				title: typeof payload.title === "string" && payload.title !== "" ? payload.title : "Confirm",
				message: typeof payload.message === "string" ? payload.message : "",
			});
			break;
		case "input":
			dialogField = newField("");
			openOverlay({
				kind: "text",
				title: typeof payload.title === "string" && payload.title !== "" ? payload.title : "Input",
				placeholder: typeof payload.placeholder === "string" ? payload.placeholder : undefined,
				multiline: false,
			});
			break;
		case "editor":
			dialogField = newField(typeof payload.prefill === "string" ? payload.prefill : "");
			openOverlay({
				kind: "text",
				title: typeof payload.title === "string" && payload.title !== "" ? payload.title : "Editor",
				multiline: true,
			});
			break;
	}
}

function respondDialog(response: Record<string, any>): void {
	const dialog = activeDialog;
	activeDialog = undefined;
	if (dialog) {
		rpc.notify({ type: "extension_ui_response", id: dialog.id, ...response });
	}
	overlay = undefined;
	renderNow();
	focusComposer();
	if (dialogQueue.length > 0) showNextDialog();
}

function closeOverlay(): void {
	overlay = undefined;
	activeDialog = undefined;
	renderNow();
	focusComposer();
	if (dialogQueue.length > 0) showNextDialog();
}

function submitDialogText(): void {
	if (!activeDialog || overlay?.kind !== "text") return;
	respondDialog({ value: dialogField.text });
}

// ── model picker & thinking ────────────────────────────────────────────────

function openModelPicker(): void {
	if (state.models.length === 0) {
		toast("No models available", undefined, 2500);
		return;
	}
	const visible = visibleModels(state, "");
	const current = state.model ? modelKey(state.model) : undefined;
	const selected =
		current && visible.some(model => modelKey(model) === current)
			? current
			: visible[0]
				? modelKey(visible[0])
				: undefined;
	openOverlay({ kind: "models", query: "", selected });
}

function selectedModel(ov: Extract<OverlayState, { kind: "models" }>): string | undefined {
	const visible = visibleModels(state, ov.query).map(modelKey);
	if (ov.selected && visible.includes(ov.selected)) return ov.selected;
	return visible[0];
}

/** The option id of a `list` item node (`…list.o<id>`). */
function optionIdFromItem(itemId: string): string | undefined {
	const match = /\.o(.+)$/.exec(itemId);
	return match ? match[1] : undefined;
}

function selectedOption(ov: Extract<OverlayState, { kind: "select" }>): { id: string; value: string } | undefined {
	const visible = visibleOptions(ov.options, ov.query);
	if (ov.selected) {
		const hit = visible.find(option => option.id === ov.selected);
		if (hit) return hit;
	}
	return visible[0];
}

async function pickModel(id: string): Promise<void> {
	const model = state.models.find(candidate => modelKey(candidate) === id);
	if (!model) return;
	closeOverlay();
	try {
		const response = await rpc.request("set_model", { provider: model.provider, modelId: model.id });
		if (response.success) {
			state.model = (response.data as any) ?? model;
			toast("Model switched", modelKey(model), 2500);
			void refreshState();
			void refreshStats();
			scheduleRender(true);
		} else {
			toast("Model switch failed", String(response.error ?? ""), 5000);
		}
	} catch (error) {
		toast("Model switch failed", String(error), 5000);
	}
}

async function cycleThinking(): Promise<void> {
	try {
		const response = await rpc.request("cycle_thinking_level", {});
		if (response.success) {
			const level = response.data?.level;
			if (typeof level === "string") {
				state.thinkingLevel = level;
				scheduleRender(true);
			} else {
				toast("Thinking not supported", "This model has no reasoning levels", 3000);
			}
		} else {
			toast("Thinking failed", String(response.error ?? ""), 4000);
		}
	} catch (error) {
		debug("cycle_thinking_level failed", error);
	}
}

async function abort(): Promise<void> {
	try {
		await rpc.request("abort", {});
	} catch (error) {
		debug("abort failed", error);
	}
}

async function newSession(): Promise<void> {
	try {
		const response = await rpc.request("new_session", {});
		if (response.success && response.data?.cancelled !== true) {
			state.reset();
			void refreshState();
			void refreshStats();
			scheduleRender(true);
		}
	} catch (error) {
		debug("new_session failed", error);
	}
}

// ── slash completion ───────────────────────────────────────────────────────

/** Whether the insertion point is at the end of `/…` and the command can run on Enter. */
function applyCompletion(run: boolean): void {
	const current = completion;
	if (!current) return;
	const item = current.items[current.selected];
	if (!item) return;
	const value = `${item.name} `;
	const from = current.from;
	const to = Math.min(state.cursor, state.draft.length);
	state.replaceRange(from, to, value, from + value.length);
	completion = undefined;
	dismissedCompletionKey = undefined;
	scheduleRender(true);
	if (run) void submitPrompt(state.draft);
}

// ── submitting prompts ─────────────────────────────────────────────────────

async function submitPrompt(raw: string): Promise<void> {
	debug("submit", JSON.stringify(raw.slice(0, 120)));
	if (raw.trim() === "") return;
	const text = raw;
	const trimmed = text.trim();
	const cf = composerField();

	if (trimmed === "/model") {
		fieldClear(cf);
		scheduleRender(true);
		openModelPicker();
		return;
	}
	if (trimmed === "/new") {
		fieldClear(cf);
		scheduleRender(true);
		await newSession();
		return;
	}
	if (trimmed === "/quit" || trimmed === "/exit") {
		await exitApp(0);
		return;
	}
	if (trimmed === "/compact") {
		fieldClear(cf);
		scheduleRender(true);
		try {
			const response = await rpc.request("compact", {});
			if (!response.success) toast("Compaction failed", String(response.error ?? ""), 5000);
		} catch (error) {
			debug("compact failed", error);
		}
		return;
	}
	if (trimmed === "/abort") {
		fieldClear(cf);
		scheduleRender(true);
		await abort();
		return;
	}

	// Consume the draft and remember it in history.
	state.draft = "";
	state.cursor = 0;
	state.undoStack = [];
	state.historyIndex = -1;
	if (state.history[state.history.length - 1] !== text) {
		state.history.push(text);
		if (state.history.length > 200) state.history.shift();
	}
	scheduleRender(true);

	const payload: Record<string, any> = { message: text };
	if (state.running) payload.streamingBehavior = "steer";
	try {
		const response = await rpc.request("prompt", payload);
		if (!response.success) {
			toast("pi rejected the prompt", String(response.error ?? ""), 6000);
			if (state.draft === "") {
				state.draft = text;
				state.cursor = text.length;
				scheduleRender(true);
			}
		}
	} catch (error) {
		toast("Could not reach pi", String(error), 6000);
		if (state.draft === "") {
			state.draft = text;
			state.cursor = text.length;
			scheduleRender(true);
		}
	}
}

// ── key handling ───────────────────────────────────────────────────────────

function moveLine(field: FieldState, direction: -1 | 1): void {
	const start = fieldLineStart(field);
	const column = field.cursor - start;
	if (direction < 0) {
		if (start === 0) return;
		const previousEnd = start - 1;
		const previousStart = field.text.lastIndexOf("\n", previousEnd - 1) + 1;
		field.cursor = Math.min(previousStart + column, previousEnd);
	} else {
		const end = fieldLineEnd(field);
		if (end >= field.text.length) return;
		const nextStart = end + 1;
		const nextEndIndex = field.text.indexOf("\n", nextStart);
		const nextEnd = nextEndIndex === -1 ? field.text.length : nextEndIndex;
		field.cursor = Math.min(nextStart + column, nextEnd);
	}
}

function historyStep(direction: -1 | 1): void {
	if (state.history.length === 0) return;
	const cf = composerField();
	if (direction < 0) {
		if (state.historyIndex === -1) state.historyIndex = state.history.length - 1;
		else state.historyIndex = Math.max(0, state.historyIndex - 1);
	} else {
		if (state.historyIndex === -1) return;
		state.historyIndex += 1;
		if (state.historyIndex >= state.history.length) {
			state.historyIndex = -1;
			cf.text = "";
			cf.cursor = 0;
			scheduleRender(true);
			return;
		}
	}
	const text = state.history[state.historyIndex];
	if (text !== undefined) {
		cf.text = text;
		cf.cursor = text.length;
		scheduleRender(true);
	}
}

/** Editing keys shared by the composer and dialog text fields. */
function applyEditingKey(field: FieldState, key: Key): boolean {
	switch (key.name) {
		case "backspace":
			fieldBackspace(field);
			scheduleRender(true);
			return true;
		case "delete":
			fieldDelete(field);
			scheduleRender(true);
			return true;
		case "left":
			fieldMove(field, -1);
			scheduleRender(true);
			return true;
		case "right":
			fieldMove(field, 1);
			scheduleRender(true);
			return true;
		case "home":
			fieldMoveToLineStart(field);
			scheduleRender(true);
			return true;
		case "end":
			fieldMoveToLineEnd(field);
			scheduleRender(true);
			return true;
		case "a":
			if (!key.ctrl) break;
			fieldMoveToLineStart(field);
			scheduleRender(true);
			return true;
		case "e":
			if (!key.ctrl) break;
			fieldMoveToLineEnd(field);
			scheduleRender(true);
			return true;
		case "u":
			if (!key.ctrl) break;
			fieldDeleteToLineStart(field);
			scheduleRender(true);
			return true;
		case "k":
			if (!key.ctrl) break;
			fieldDeleteToLineEnd(field);
			scheduleRender(true);
			return true;
		case "w":
			if (!key.ctrl) break;
			fieldDeleteWordBefore(field);
			scheduleRender(true);
			return true;
		case "paste":
			if (key.text) {
				fieldInsert(field, key.text);
				scheduleRender(true);
			}
			return true;
	}
	if (typeof key.text === "string" && key.text.length > 0 && !key.ctrl && !key.meta) {
		fieldInsert(field, key.text);
		scheduleRender(true);
		return true;
	}
	return false;
}

function handleDialogTextKey(key: Key): void {
	if (key.name === "escape") {
		respondDialog({ cancelled: true });
		return;
	}
	if (key.name === "enter") {
		if (key.shift && overlay?.kind === "text" && overlay.multiline) {
			fieldInsert(dialogField, "\n");
			scheduleRender(true);
			return;
		}
		submitDialogText();
		return;
	}
	if (key.name === "up" || key.name === "down") {
		moveLine(dialogField, key.name === "up" ? -1 : 1);
		scheduleRender(true);
		return;
	}
	applyEditingKey(dialogField, key);
}

function handlePickerKey(ov: OverlayState, key: Key): void {
	const name = key.name;
	if (ov.kind === "models") {
		if (name === "escape") {
			closeOverlay();
			return;
		}
		const ids = visibleModels(state, ov.query).map(modelKey);
		const current = selectedModel(ov);
		if (name === "up" || name === "down") {
			if (ids.length === 0) return;
			const index = current ? ids.indexOf(current) : 0;
			const next = name === "up" ? Math.max(0, index - 1) : Math.min(ids.length - 1, index + 1);
			openOverlay({ ...ov, selected: ids[next] });
			return;
		}
		if (name === "enter") {
			if (current) void pickModel(current);
			return;
		}
		let query = ov.query;
		if (name === "backspace") query = query.slice(0, -1);
		else if (name === "paste" && key.text) query += key.text;
		else if (typeof key.text === "string" && key.text.length > 0 && !key.ctrl && !key.meta) query += key.text;
		else if (key.ctrl && name === "u") query = "";
		else return;
		const nextIds = visibleModels(state, query).map(modelKey);
		openOverlay({ ...ov, query, selected: nextIds[0] });
		return;
	}
	if (ov.kind === "select") {
		if (name === "escape") {
			respondDialog({ cancelled: true });
			return;
		}
		const visible = visibleOptions(ov.options, ov.query);
		const ids = visible.map(option => option.id);
		const current = selectedOption(ov);
		const currentId = current?.id;
		if (name === "up" || name === "down") {
			if (ids.length === 0) return;
			const index = currentId ? ids.indexOf(currentId) : 0;
			const next = name === "up" ? Math.max(0, index - 1) : Math.min(ids.length - 1, index + 1);
			openOverlay({ ...ov, selected: ids[next] });
			return;
		}
		if (name === "enter") {
			if (current) respondDialog({ value: current.value });
			return;
		}
		let query = ov.query;
		if (name === "backspace") query = query.slice(0, -1);
		else if (name === "paste" && key.text) query += key.text;
		else if (typeof key.text === "string" && key.text.length > 0 && !key.ctrl && !key.meta) query += key.text;
		else if (key.ctrl && name === "u") query = "";
		else return;
		const nextIds = visibleOptions(ov.options, query).map(option => option.id);
		openOverlay({ ...ov, query, selected: nextIds[0] });
		return;
	}
	if (ov.kind === "confirm") {
		if (name === "escape" || name === "n") {
			respondDialog(name === "escape" ? { cancelled: true } : { confirmed: false });
			return;
		}
		if (name === "enter" || name === "y") {
			respondDialog({ confirmed: true });
			return;
		}
	}
}

function handleComposerKey(key: Key): void {
	const cf = composerField();
	const name = key.name;
	syncCompletion();
	if (completion) {
		const count = completion.items.length;
		if (name === "up" || name === "down") {
			const delta = name === "up" ? -1 : 1;
			completion = { ...completion, selected: (completion.selected + delta + count) % count };
			scheduleRender(true);
			return;
		}
		if (name === "tab") {
			applyCompletion(false);
			return;
		}
		if (name === "enter" && !key.shift) {
			applyCompletion(true);
			return;
		}
		if (name === "escape") {
			dismissedCompletionKey = `${state.cursor}\u0000${state.draft}`;
			completion = undefined;
			scheduleRender(true);
			return;
		}
	}
	if (name === "escape") {
		if (state.running) void abort();
		else if (state.draft !== "") {
			fieldClear(cf);
			scheduleRender(true);
		} else void exitApp(0);
		return;
	}
	if (name === "enter") {
		if (key.shift) {
			fieldInsert(cf, "\n");
			scheduleRender(true);
			return;
		}
		void submitPrompt(state.draft);
		return;
	}
	if (name === "up") {
		if (fieldOnFirstLine(cf) || state.draft === "") historyStep(-1);
		else {
			moveLine(cf, -1);
			scheduleRender(true);
		}
		return;
	}
	if (name === "down") {
		if (fieldOnLastLine(cf) || state.draft === "") historyStep(1);
		else {
			moveLine(cf, 1);
			scheduleRender(true);
		}
		return;
	}
	if (name === "p" && key.ctrl) {
		historyStep(-1);
		return;
	}
	if (name === "n" && key.ctrl) {
		historyStep(1);
		return;
	}
	applyEditingKey(cf, key);
}

function handleKey(key: Key): void {
	const name = key.name;
	if (!key.text) debug("key", name, key.ctrl ? "ctrl" : "", key.shift ? "shift" : "");
	if (name === "c" && key.ctrl) {
		if (state.running) void abort();
		else void exitApp(0);
		return;
	}
	if (name === "d" && key.ctrl && !overlay && state.draft === "" && !state.running) {
		void exitApp(0);
		return;
	}
	if (overlay) {
		if (overlay.kind === "text") handleDialogTextKey(key);
		else handlePickerKey(overlay, key);
		return;
	}
	handleComposerKey(key);
}

// ── Tern node events ───────────────────────────────────────────────────────

function handleAction(event: Record<string, any>): void {
	const act = String(event.act ?? "");
	debug("action", act, event.id);
	switch (act) {
		case "model.pick":
			openModelPicker();
			break;
		case "thinking.cycle":
			void cycleThinking();
			break;
		case "interrupt":
			void abort();
			break;
		case "submit":
			void submitPrompt(state.draft);
			break;
		case "status.refresh":
			void refreshStats();
			break;
		case "dialog.yes":
			if (activeDialog?.method === "confirm") respondDialog({ confirmed: true });
			break;
		case "dialog.no":
			if (activeDialog?.method === "confirm") respondDialog({ confirmed: false });
			break;
		case "dialog.cancel":
			respondDialog({ cancelled: true });
			break;
		case "dialog.submit":
			submitDialogText();
			break;
		case "close": {
			if (overlay?.kind === "select") respondDialog({ cancelled: true });
			else if (overlay?.kind === "text") respondDialog({ cancelled: true });
			else closeOverlay();
			break;
		}
		case "use": {
			if (overlay?.kind === "models") {
				const id = selectedModel(overlay);
				if (id) void pickModel(id);
				else closeOverlay();
			} else if (overlay?.kind === "select") {
				const option = selectedOption(overlay);
				if (option) respondDialog({ value: option.value });
			}
			break;
		}
		default:
			debug("unhandled action", act, event.id);
	}
}

function handleEvent(event: Record<string, any>): void {
	switch (event.ev) {
		case "edit": {
			const field = focused === "dialog" && overlay?.kind === "text" ? dialogField : composerField();
			const from = typeof event.from === "number" ? event.from : 0;
			const to = typeof event.to === "number" ? event.to : from;
			const text = typeof event.text === "string" ? event.text : "";
			const cursor = typeof event.cursor === "number" ? event.cursor : from + text.length;
			fieldApplyEdit(field, from, to, text, cursor);
			scheduleRender(true);
			break;
		}
		case "undo": {
			const field = focused === "dialog" && overlay?.kind === "text" ? dialogField : composerField();
			fieldUndo(field);
			scheduleRender(true);
			break;
		}
		case "send": {
			const text = typeof event.text === "string" ? event.text : "";
			void submitPrompt(text);
			break;
		}
		case "focus": {
			if (typeof event.id === "string") {
				if (event.id === dialogEditorId(overlay) && overlay?.kind === "text") {
					try {
						surface.focus(dialogEditorId(overlay));
					} catch {}
					focused = "dialog";
				} else if (event.id === COMPOSER_EDITOR_ID) {
					try {
						surface.focus(COMPOSER_EDITOR_ID);
					} catch {}
					focused = "composer";
				}
			}
			break;
		}
		case "select": {
			if (completion && event.id === COMPLETION_LIST_ID && typeof event.item === "string") {
				const match = /\.c(\d+)$/.exec(event.item);
				const index = match ? Number(match[1]) : -1;
				if (index >= 0 && index < completion.items.length) {
					completion = { ...completion, selected: index };
					scheduleRender(true);
				}
				break;
			}
			const ov = overlay;
			if (!ov || typeof event.item !== "string") break;
			if (ov.kind === "models") openOverlay({ ...ov, selected: event.item });
			else if (ov.kind === "select" && event.id === DOCK_SELECT_LIST_ID) {
				const id = optionIdFromItem(event.item);
				if (id !== undefined) openOverlay({ ...ov, selected: id });
			}
			break;
		}
		case "activate": {
			if (completion && event.id === COMPLETION_LIST_ID && typeof event.item === "string") {
				const match = /\.c(\d+)$/.exec(event.item);
				const index = match ? Number(match[1]) : -1;
				if (index >= 0 && index < completion.items.length) {
					completion = { ...completion, selected: index };
					applyCompletion(true);
				}
				break;
			}
			const ov = overlay;
			if (!ov || typeof event.item !== "string") break;
			if (ov.kind === "models") void pickModel(event.item);
			else if (ov.kind === "select") {
				const id = event.id === DOCK_SELECT_LIST_ID ? optionIdFromItem(event.item) : event.item;
				const option = visibleOptions(ov.options, ov.query).find(o => o.id === id);
				if (option) respondDialog({ value: option.value });
			}
			break;
		}
		case "action":
			handleAction(event);
			break;
		case "change":
		case "toggle":
			break;
		default:
			debug("event", JSON.stringify(event).slice(0, 400));
	}
}

// ── exit ───────────────────────────────────────────────────────────────────

async function exitApp(code = 0): Promise<void> {
	if (exiting) return;
	exiting = true;
	debug("exiting", code);
	try {
		surface.close({ keep: true });
	} catch (error) {
		debug("surface close failed", error);
	}
	try {
		await rpc.stop();
	} catch {
		// already gone
	}
	await new Promise(resolve => setTimeout(resolve, 60));
	try {
		await session?.close();
	} catch {
		// session already closed
	}
	process.exit(code);
}

process.on("SIGTERM", () => void exitApp(0));
process.on("SIGHUP", () => void exitApp(0));

// ── boot ───────────────────────────────────────────────────────────────────

reportStatus("idle");
renderNow();
focusComposer();

async function bootstrap(): Promise<void> {
	try {
		const stateResponse = await rpc.request("get_state", {});
		if (stateResponse.success && stateResponse.data) state.applyState(stateResponse.data);
		const messagesResponse = await rpc.request("get_messages", {});
		if (messagesResponse.success) state.applyMessages(messagesResponse.data?.messages ?? []);
		const modelsResponse = await rpc.request("get_available_models", {});
		if (modelsResponse.success) state.applyModels(modelsResponse.data?.models ?? []);
		const commandsResponse = await rpc.request("get_commands", {});
		if (commandsResponse.success) state.applyCommands(commandsResponse.data?.commands ?? []);
		const statsResponse = await rpc.request("get_session_stats", {});
		if (statsResponse.success && statsResponse.data) state.applyStats(statsResponse.data);
	} catch (error) {
		debug("bootstrap failed", error);
	}
	scheduleRender(true);
}

void bootstrap();

try {
	for await (const input of session) {
		if (exiting) break;
		if (input.type === "key") {
			handleKey(input.key);
		} else if (input.type === "event") {
			handleEvent(input.event as any);
		}
	}
} catch (error) {
	debug("input loop failed", error);
}

if (!exiting) await exitApp(0);
