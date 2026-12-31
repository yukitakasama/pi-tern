import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	pi.registerCommand("test-select", {
		description: "Test select dialog",
		handler: async (_args, ctx) => {
			const value = await ctx.ui.select("Pick a color", ["red", "green", "blue"]);
			ctx.ui.notify(`Selected: ${value ?? "(cancelled)"}`);
		},
	});
	pi.registerCommand("test-confirm", {
		description: "Test confirm dialog",
		handler: async (_args, ctx) => {
			const ok = await ctx.ui.confirm("Delete everything?", "This cannot be undone.");
			ctx.ui.notify(`Confirmed: ${String(ok)}`);
		},
	});
	pi.registerCommand("test-input", {
		description: "Test input dialog",
		handler: async (_args, ctx) => {
			const value = await ctx.ui.input("Your name", "type here");
			ctx.ui.notify(`Input: ${value ?? "(cancelled)"}`);
		},
	});
	pi.registerCommand("test-editor", {
		description: "Test editor dialog",
		handler: async (_args, ctx) => {
			const value = await ctx.ui.editor("Edit some text", "line 1\nline 2");
			ctx.ui.notify(`Edited: ${value ?? "(cancelled)"}`);
		},
	});
	pi.registerCommand("test-widget", {
		description: "Test widget and status",
		handler: async (_args, ctx) => {
			ctx.ui.setStatus("demo", "demo status");
			ctx.ui.setWidget("demo", ["widget line 1", "widget line 2"]);
			ctx.ui.notify("widget set");
		},
	});
}
