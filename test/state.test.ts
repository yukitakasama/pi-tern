import { describe, expect, test } from "bun:test";
import { AppState } from "../src/state.ts";

function assistant(content: any[], extra: Record<string, any> = {}) {
	return {
		role: "assistant",
		content,
		api: "test",
		provider: "test",
		model: "test-model",
		usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { total: 0 } },
		stopReason: content.some(part => part.type === "toolCall") ? "toolUse" : "stop",
		timestamp: 1000,
		...extra,
	};
}

describe("AppState", () => {
	test("streams a text block, thinking and a tool call", () => {
		const state = new AppState("/tmp");
		state.apply({ type: "message_start", message: { role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 } });
		state.apply({ type: "message_start", message: assistant([]) });
		state.apply({ type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } });
		state.apply({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "hmm" } });
		state.apply({ type: "message_update", assistantMessageEvent: { type: "text_start", contentIndex: 1 } });
		state.apply({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "Hi " } });
		state.apply({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 1, delta: "there" } });
		state.apply({
			type: "message_update",
			assistantMessageEvent: { type: "toolcall_start", contentIndex: 2, id: "call_1", toolName: "bash" },
		});
		state.apply({
			type: "message_update",
			assistantMessageEvent: { type: "toolcall_delta", contentIndex: 2, delta: '{"command":"ls"}' },
		});

		const reply = state.currentReply()!;
		expect(reply.blocks.map(block => block.kind)).toEqual(["thinking", "text", "tool"]);
		expect(reply.streaming).toBe(true);
		const tool = reply.blocks[2]!;
		expect(tool.kind === "tool" && tool.tool.name).toBe("bash");
		expect(tool.kind === "tool" && tool.tool.args.command).toBe("ls");

		state.apply({ type: "tool_execution_start", toolCallId: "call_1", toolName: "bash", args: { command: "ls" } });
		state.apply({ type: "tool_execution_end", toolCallId: "call_1", toolName: "bash", result: { content: [{ type: "text", text: "a\n" }] }, isError: false, durationMs: 5 });
		expect(tool.kind === "tool" && tool.tool.status).toBe("done");
		expect(tool.kind === "tool" && tool.tool.durationMs).toBe(5);
	});

	test("rebuilds a session from get_messages without duplicating blocks", () => {
		const state = new AppState("/tmp");
		state.applyMessages([
			{ role: "user", content: [{ type: "text", text: "read it" }], timestamp: 1 },
			assistant([{ type: "toolCall", id: "call_1", name: "read", arguments: { path: "a.ts" } }]),
			{ role: "toolResult", toolCallId: "call_1", toolName: "read", content: [{ type: "text", text: "x" }], isError: false, durationMs: 2 },
			assistant([{ type: "text", text: "done" }]),
		]);
		expect(state.turns).toHaveLength(1);
		expect(state.turns[0]!.replies).toHaveLength(2);
		expect(state.turns[0]!.replies[0]!.blocks).toHaveLength(1);
		const tool = state.turns[0]!.replies[0]!.blocks[0]!;
		expect(tool.kind === "tool" && tool.tool.status).toBe("done");
		expect(state.turns[0]!.replies[1]!.blocks[0]!.kind).toBe("text");
	});

	test("keeps queued messages and thinking level", () => {
		const state = new AppState("/tmp");
		state.apply({ type: "queue_update", steering: [{ message: "a" }], followUp: [{ message: "b" }] });
		expect(state.queued).toEqual(["a", "b"]);
		state.apply({ type: "thinking_level_changed", level: "low" });
		expect(state.thinkingLevel).toBe("low");
	});
});
