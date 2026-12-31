/**
 * The app state: pi's conversation rebuilt from RPC events (or `get_messages`
 * on resume), plus the composer draft and other UI facts.
 */
import type { Key } from "@stencil-hq/tern";

export type ToolStatus = "pending" | "running" | "done" | "error";

export interface ToolState {
	readonly callId: string;
	name: string;
	args: Record<string, any>;
	argsBuf: string;
	status: ToolStatus;
	/** When we first saw the call (epoch ms). */
	callAt: number;
	/** When execution started (epoch ms). */
	startedAt?: number;
	endedAt?: number;
	durationMs?: number;
	partial?: any;
	result?: any;
	isError: boolean;
	exitCode?: number;
}

export type Block =
	| { readonly kind: "text"; readonly key: string; text: string; streaming: boolean }
	| {
			readonly kind: "thinking";
			readonly key: string;
			text: string;
			streaming: boolean;
			startedAt: number;
			endedAt?: number;
			/** Token rate while the thought streams (tokens/s, smoothed). */
			rate?: number;
	  }
	| { readonly kind: "tool"; readonly key: string; readonly tool: ToolState }
	| { readonly kind: "error"; readonly key: string; readonly text: string };

export interface Usage {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	reasoning?: number;
	totalTokens?: number;
	cost?: { total?: number };
}

export interface Reply {
	readonly key: string;
	blocks: Block[];
	streaming: boolean;
	startedAt: number;
	endedAt?: number;
	model?: string;
	provider?: string;
	stopReason?: string;
	errorMessage?: string;
	aborted?: boolean;
	usage?: Usage;
}

export interface Prompt {
	readonly key: string;
	readonly text: string;
	readonly timestamp: number;
}

export interface Turn {
	readonly key: string;
	prompt?: Prompt;
	replies: Reply[];
}

export interface ModelInfo {
	id: string;
	name?: string;
	provider: string;
	contextWindow?: number;
	reasoning?: boolean;
	cost?: { input?: number; output?: number };
}

export interface CommandInfo {
	name: string;
	description?: string;
	source?: string;
}

export interface SessionStats {
	sessionFile?: string;
	tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; total?: number };
	cost?: number;
	contextUsage?: { tokens: number | null; contextWindow: number; percent: number | null };
}

export interface UiState {
	/** What the letter keys typed at the cursor do (for tests and debug). */
	readonly cwd: string;
}

export function contentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part: any) => part && part.type === "text" && typeof part.text === "string")
		.map((part: any) => part.text as string)
		.join("");
}

export function resultText(result: any): string {
	if (!result) return "";
	if (typeof result === "string") return result;
	const content = result.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part: any) => part && part.type === "text" && typeof part.text === "string")
		.map((part: any) => part.text as string)
		.join("\n");
}

export function messageText(message: any): string {
	if (!message) return "";
	if (typeof message === "string") return message;
	if (typeof message.text === "string") return message.text;
	if (typeof message.content === "string") return message.content;
	return contentText(message.content);
}

function queuedText(item: any): string {
	if (typeof item === "string") return item;
	if (item && typeof item === "object") {
		if (typeof item.message === "string") return item.message;
		return messageText(item.message ?? item) || JSON.stringify(item);
	}
	return String(item);
}

function parseArgs(buf: string | undefined): Record<string, any> {
	if (!buf) return {};
	try {
		const parsed = JSON.parse(buf);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

let extraKey = 0;

export class AppState {
	turns: Turn[] = [];
	running = false;
	runStartedAt: number | undefined;
	model: ModelInfo | undefined;
	thinkingLevel: string | undefined;
	models: ModelInfo[] = [];
	commands: CommandInfo[] = [];
	stats: SessionStats | undefined;
	sessionName: string | undefined;
	sessionFile: string | undefined;
	sessionId: string | undefined;
	cwd: string;

	// composer
	draft = "";
	cursor = 0;
	history: string[] = [];
	historyIndex = -1;
	undoStack: { text: string; cursor: number }[] = [];
	queued: string[] = [];

	// extension UI
	statuses = new Map<string, string>();
	widgets = new Map<string, { lines: string[]; placement: string }>();

	// notices / toast
	toast: { id: number; text: string; sub?: string; ttl?: number; action?: string; label?: string } | undefined;
	banner: string | undefined;
	compacting = false;

	toolByCall = new Map<string, ToolState>();
	#replySeq = 0;
	#promptSeq = 0;
	#toastSeq = 0;
	#rateEvents: { at: number; chars: number }[] = [];
	/** Bumped by reset() so motion keys of a new session never collide with the old transcript's. */
	generation = 0;

	constructor(cwd: string) {
		this.cwd = cwd;
	}

	// ── lookups ────────────────────────────────────────────────────────────

	currentTurn(): Turn | undefined {
		return this.turns[this.turns.length - 1];
	}

	currentReply(): Reply | undefined {
		const turn = this.currentTurn();
		return turn?.replies[turn.replies.length - 1];
	}

	ensureTurn(): Turn {
		let turn = this.currentTurn();
		if (!turn) {
			turn = { key: `t${this.turns.length}`, replies: [] };
			this.turns.push(turn);
		}
		return turn;
	}

	/** The tool state of a call id, creating one when missing and showing it in `reply` (default: the current reply). */
	ensureTool(callId: string, name: string, args?: Record<string, any>, reply?: Reply): ToolState {
		const existing = this.toolByCall.get(callId);
		if (existing) {
			if (name) existing.name = name;
			if (args) existing.args = args;
			return existing;
		}
		const tool: ToolState = {
			callId,
			name: name ?? "",
			args: args ?? {},
			argsBuf: "",
			status: "pending",
			callAt: Date.now(),
			isError: false,
		};
		this.toolByCall.set(callId, tool);
		if (reply) {
			reply.blocks.push({ kind: "tool", key: `tool-${callId}`, tool });
		}
		return tool;
	}

	// ── RPC state ──────────────────────────────────────────────────────────

	applyState(data: Record<string, any>): void {
		if (data.model) this.model = data.model as ModelInfo;
		if (typeof data.thinkingLevel === "string") this.thinkingLevel = data.thinkingLevel;
		if (typeof data.sessionFile === "string") this.sessionFile = data.sessionFile;
		if (typeof data.sessionId === "string") this.sessionId = data.sessionId;
		if (typeof data.sessionName === "string") this.sessionName = data.sessionName;
		this.running = data.isStreaming === true;
		this.compacting = data.isCompacting === true;
		if (this.running && this.runStartedAt === undefined) this.runStartedAt = Date.now();
	}

	applyStats(data: Record<string, any>): void {
		this.stats = {
			sessionFile: data.sessionFile,
			tokens: data.tokens,
			cost: data.cost,
			contextUsage: data.contextUsage,
		};
	}

	applyModels(models: ModelInfo[]): void {
		this.models = models;
	}

	applyCommands(commands: CommandInfo[]): void {
		this.commands = commands;
	}

	showToast(text: string, sub?: string, ttl = 4000, action?: string, label?: string): void {
		this.toast = { id: ++this.#toastSeq, text, sub, ttl, action, label };
	}

	// ── session events ─────────────────────────────────────────────────────

	/** Apply one RPC record. Returns whether the view needs a redraw. */
	apply(message: Record<string, any>): boolean {
		switch (message.type) {
			case "agent_start":
				this.running = true;
				if (this.runStartedAt === undefined) this.runStartedAt = Date.now();
				return true;
			case "agent_settled":
				this.running = false;
				this.runStartedAt = undefined;
				return true;
			case "message_start":
				return this.#onMessageStart(message.message);
			case "message_update":
				return this.#onMessageUpdate(message);
			case "message_end":
				return this.#onMessageEnd(message.message);
			case "tool_execution_start":
				return this.#onToolStart(message);
			case "tool_execution_update":
				return this.#onToolUpdate(message);
			case "tool_execution_end":
				return this.#onToolEnd(message);
			case "thinking_level_changed":
				if (typeof message.level === "string") this.thinkingLevel = message.level;
				return true;
			case "session_info_changed":
				this.sessionName = typeof message.name === "string" ? message.name : undefined;
				return true;
			case "queue_update": {
				const steering = Array.isArray(message.steering) ? message.steering : [];
				const followUp = Array.isArray(message.followUp) ? message.followUp : [];
				this.queued = [...steering, ...followUp].map((item: any) => queuedText(item));
				return true;
			}
			case "compaction_start":
				this.compacting = true;
				return true;
			case "compaction_end":
				this.compacting = false;
				if (message.error) this.showToast("Compaction failed", String(message.error), 6000);
				return true;
			default:
				return false;
		}
	}

	/** Smoothed token rate over the last two seconds of thinking deltas (~4 chars per token). */
	#thinkingRate(now: number, chars: number): number {
		this.#rateEvents.push({ at: now, chars });
		const cutoff = now - 2000;
		while (this.#rateEvents.length > 0 && this.#rateEvents[0]!.at < cutoff) this.#rateEvents.shift();
		let total = 0;
		for (const entry of this.#rateEvents) total += entry.chars;
		const first = this.#rateEvents[0]!.at;
		const span = Math.max(300, now - first);
		return total / 4 / (span / 1000);
	}

	#onMessageStart(message: any): boolean {
		if (!message || typeof message !== "object") return false;
		if (message.role === "user") {
			const text = contentText(message.content);
			const turn: Turn = {
				key: `t${this.turns.length}`,
				prompt: { key: `p${this.#promptSeq++}`, text, timestamp: message.timestamp ?? Date.now() },
				replies: [],
			};
			this.turns.push(turn);
			return true;
		}
		if (message.role === "assistant") {
			const turn = this.ensureTurn();
			const reply: Reply = {
				key: `r${this.#replySeq++}`,
				blocks: [],
				streaming: true,
				startedAt: message.timestamp ?? Date.now(),
				model: message.model,
				provider: message.provider,
			};
			turn.replies.push(reply);
			if (Array.isArray(message.content) && message.content.length > 0) {
				this.#blocksFromContent(reply, message.content, true);
			}
			return true;
		}
		return false;
	}

	#onMessageUpdate(message: Record<string, any>): boolean {
		const event = message.assistantMessageEvent;
		if (!event || typeof event !== "object") return false;
		const reply = this.currentReply();
		if (!reply) return false;
		if (message.usage) reply.usage = message.usage;
		const key = `b${event.contentIndex ?? 0}`;
		const existing = reply.blocks.find(block => block.key === key);
		switch (event.type) {
			case "text_start":
				if (!existing) reply.blocks.push({ kind: "text", key, text: "", streaming: true });
				else if (existing.kind === "text") existing.streaming = true;
				return true;
			case "text_delta":
				if (existing && existing.kind === "text") existing.text += event.delta ?? "";
				else reply.blocks.push({ kind: "text", key, text: event.delta ?? "", streaming: true });
				return true;
			case "text_end":
				if (existing && existing.kind === "text") {
					if (typeof event.content === "string") existing.text = event.content;
					existing.streaming = false;
				}
				return true;
			case "thinking_start":
				this.#rateEvents = [];
				if (!existing)
					reply.blocks.push({
						kind: "thinking",
						key,
						text: "",
						streaming: true,
						startedAt: Date.now(),
					});
				else if (existing.kind === "thinking") existing.streaming = true;
				return true;
			case "thinking_delta": {
				const delta = typeof event.delta === "string" ? event.delta : "";
				const now = Date.now();
				const block: Extract<Block, { kind: "thinking" }> =
					existing && existing.kind === "thinking"
						? existing
						: (() => {
								const created: Extract<Block, { kind: "thinking" }> = {
									kind: "thinking",
									key,
									text: "",
									streaming: true,
									startedAt: now,
								};
								reply.blocks.push(created);
								return created;
							})();
				block.text += delta;
				if (delta.length > 0) block.rate = this.#thinkingRate(now, delta.length);
				return true;
			}
			case "thinking_end":
				if (existing && existing.kind === "thinking") {
					if (typeof event.content === "string") existing.text = event.content;
					existing.streaming = false;
					existing.endedAt = Date.now();
				}
				return true;
			case "toolcall_start": {
				const callId = event.id ?? event.toolCallId ?? event.toolCall?.id;
				if (!callId) return false;
				const tool = this.ensureTool(callId, event.toolName ?? event.toolCall?.name ?? "", undefined);
				if (!existing) reply.blocks.push({ kind: "tool", key, tool });
				else if (existing.kind === "tool" && existing.tool !== tool) {
					reply.blocks[reply.blocks.indexOf(existing)] = { kind: "tool", key, tool };
				}
				return true;
			}
			case "toolcall_delta":
				if (existing && existing.kind === "tool") {
					existing.tool.argsBuf += event.delta ?? "";
					const parsed = parseArgs(existing.tool.argsBuf);
					if (Object.keys(parsed).length > 0) existing.tool.args = parsed;
				}
				return true;
			case "toolcall_end": {
				const call = event.toolCall;
				if (!call?.id) return false;
				const tool = this.ensureTool(call.id, call.name ?? "", call.arguments);
				if (existing && existing.kind === "tool" && existing.tool !== tool) {
					reply.blocks[reply.blocks.indexOf(existing)] = { kind: "tool", key, tool };
				} else if (!existing) {
					reply.blocks.push({ kind: "tool", key, tool });
				}
				return true;
			}
			default:
				return false;
		}
	}

	#onMessageEnd(message: any): boolean {
		if (!message || typeof message !== "object") return false;
		if (message.role !== "assistant") return false;
		const reply = this.currentReply();
		if (!reply) return false;
		const content: any[] = Array.isArray(message.content) ? message.content : [];
		this.#blocksFromContent(reply, content, false);
		reply.streaming = false;
		reply.endedAt = message.timestamp !== undefined ? Math.max(Date.now(), message.timestamp) : Date.now();
		// Prefer the request's own duration when the provider reported it.
		if (typeof message.durationMs === "number") reply.endedAt = reply.startedAt + message.durationMs;
		for (const block of reply.blocks) {
			if (block.kind === "thinking" && block.endedAt === undefined) block.endedAt = reply.endedAt;
		}
		reply.model = message.model ?? reply.model;
		reply.provider = message.provider ?? reply.provider;
		reply.stopReason = message.stopReason;
		reply.aborted = message.stopReason === "aborted";
		reply.errorMessage = message.errorMessage;
		reply.usage = message.usage ?? reply.usage;
		if (message.stopReason === "error" || message.errorMessage) {
			reply.blocks.push({
				kind: "error",
				key: "error",
				text: message.errorMessage || "The request failed.",
			});
		}
		return true;
	}

	/** Replace a reply's blocks from an assistant message's content array, keeping keys stable by index. */
	#blocksFromContent(reply: Reply, content: any[], streaming: boolean): void {
		const previous = new Map(reply.blocks.map(block => [block.key, block] as const));
		const blocks: Block[] = [];
		for (let index = 0; index < content.length; index++) {
			const part = content[index];
			if (!part || typeof part !== "object") continue;
			const key = `b${index}`;
			if (part.type === "text") {
				const text = typeof part.text === "string" ? part.text : "";
				if (text === "" && streaming) continue;
				if (text === "") continue;
				blocks.push({ kind: "text", key, text, streaming });
			} else if (part.type === "thinking") {
				const text = typeof part.thinking === "string" ? part.thinking : typeof part.text === "string" ? part.text : "";
				const old = previous.get(key);
				const startedAt = old && old.kind === "thinking" ? old.startedAt : Date.now();
				blocks.push({ kind: "thinking", key, text, streaming, startedAt });
			} else if (part.type === "toolCall") {
				blocks.push({ kind: "tool", key, tool: this.ensureTool(part.id, part.name ?? "", part.arguments) });
			}
		}
		// Keep an already shown error block (streaming start) at the end.
		for (const block of previous.values()) {
			if (block.kind === "error" && !blocks.some(b => b.key === block.key)) blocks.push(block);
		}
		reply.blocks = blocks;
	}

	#onToolStart(message: Record<string, any>): boolean {
		let tool = this.toolByCall.get(message.toolCallId);
		if (!tool) {
			const reply = this.currentReply();
			if (reply) {
				tool = this.ensureTool(message.toolCallId, message.toolName ?? "", message.args, reply);
			} else {
				const turn = this.ensureTurn();
				const created: Reply = { key: `r${this.#replySeq++}`, blocks: [], streaming: true, startedAt: Date.now() };
				turn.replies.push(created);
				tool = this.ensureTool(message.toolCallId, message.toolName ?? "", message.args, created);
			}
		}
		if (message.toolName) tool.name = message.toolName;
		tool.status = "running";
		tool.startedAt = Date.now();
		if (message.args) tool.args = message.args;
		return true;
	}

	#onToolUpdate(message: Record<string, any>): boolean {
		const tool = this.toolByCall.get(message.toolCallId);
		if (!tool) return false;
		tool.partial = message.partialResult;
		if (message.args) tool.args = message.args;
		return true;
	}

	#onToolEnd(message: Record<string, any>): boolean {
		let tool = this.toolByCall.get(message.toolCallId);
		if (!tool) {
			const reply = this.currentReply();
			if (reply) tool = this.ensureTool(message.toolCallId, message.toolName ?? "", message.args, reply);
		}
		if (!tool) return false;
		tool.status = message.isError ? "error" : "done";
		tool.endedAt = Date.now();
		if (typeof message.durationMs === "number") tool.durationMs = message.durationMs;
		tool.result = message.result;
		tool.isError = message.isError === true;
		tool.partial = undefined;
		if (message.args) tool.args = message.args;
		const structured = message.result?.structuredContent;
		const exit = structured?.exit_code ?? structured?.exitCode ?? message.result?.details?.exitCode;
		if (typeof exit === "number") tool.exitCode = exit;
		return true;
	}

	// ── history restore ────────────────────────────────────────────────────

	applyMessages(messages: any[]): void {
		for (const message of messages) {
			if (!message || typeof message !== "object") continue;
			if (message.role === "user") {
				const text = contentText(message.content);
				this.turns.push({
					key: `t${this.turns.length}`,
					prompt: { key: `p${this.#promptSeq++}`, text, timestamp: message.timestamp ?? Date.now() },
					replies: [],
				});
			} else if (message.role === "assistant") {
				const turn = this.ensureTurn();
				const startedAt = message.timestamp ?? Date.now();
				const reply: Reply = {
					key: `r${this.#replySeq++}`,
					blocks: [],
					streaming: false,
					startedAt,
					model: message.model,
					provider: message.provider,
					stopReason: message.stopReason,
					aborted: message.stopReason === "aborted",
					errorMessage: message.errorMessage,
					usage: message.usage,
				};
				const content: any[] = Array.isArray(message.content) ? message.content : [];
				if (typeof message.durationMs === "number") reply.endedAt = startedAt + message.durationMs;
				turn.replies.push(reply);
				this.#blocksFromContent(reply, content, false);
				for (const block of reply.blocks) {
					if (block.kind === "thinking" && block.endedAt === undefined) block.endedAt = reply.endedAt;
				}
				if (message.stopReason === "error" || message.errorMessage) {
					reply.blocks.push({
						kind: "error",
						key: "error",
						text: message.errorMessage || "The request failed.",
					});
				}
			} else if (message.role === "toolResult") {
				const tool = this.toolByCall.get(message.toolCallId);
				if (!tool) continue;
				tool.result = { content: message.content, details: message.details };
				tool.isError = message.isError === true;
				tool.status = tool.isError ? "error" : "done";
				if (typeof message.durationMs === "number") tool.durationMs = message.durationMs;
				if (message.timestamp !== undefined) tool.endedAt = message.timestamp;
				if (tool.startedAt === undefined) tool.startedAt = tool.callAt;
			}
		}
	}

	// ── composer helpers ───────────────────────────────────────────────────

	pushUndo(): void {
		this.undoStack.push({ text: this.draft, cursor: this.cursor });
		if (this.undoStack.length > 200) this.undoStack.shift();
	}

	undo(): void {
		const previous = this.undoStack.pop();
		if (!previous) return;
		this.draft = previous.text;
		this.cursor = Math.min(previous.cursor, previous.text.length);
	}

	insertText(text: string): void {
		if (text === "") return;
		this.pushUndo();
		this.draft = this.draft.slice(0, this.cursor) + text + this.draft.slice(this.cursor);
		this.cursor += text.length;
	}

	replaceRange(from: number, to: number, text: string, cursor: number): void {
		this.pushUndo();
		this.draft = this.draft.slice(0, from) + text + this.draft.slice(to);
		this.cursor = Math.max(0, Math.min(cursor, this.draft.length));
	}

	clearDraft(): void {
		if (this.draft === "" && this.cursor === 0) return;
		this.pushUndo();
		this.draft = "";
		this.cursor = 0;
	}

	reset(): void {
		this.turns = [];
		this.toolByCall.clear();
		this.running = false;
		this.runStartedAt = undefined;
		this.stats = undefined;
		this.queued = [];
		this.sessionName = undefined;
		this.#replySeq = 0;
		this.#promptSeq = 0;
		this.#rateEvents = [];
		this.generation += 1;
	}
}

export function isPrintable(key: Key): boolean {
	if (key.ctrl || key.meta) return false;
	return typeof key.text === "string" && key.text.length > 0;
}
