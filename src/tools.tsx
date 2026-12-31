/** @jsxImportSource @stencil-hq/tern */
/**
 * Tool presenters: turn a pi tool call's args and result into a Tern `tool`
 * node's semantic head facts and a body of nodes. The look comes from Tern's
 * built-in tool sheets (`omp-tools.css`), so only what is shown is decided here.
 */
import { node, type JSX } from "@stencil-hq/tern";
import { resultText, type ToolState } from "./state.ts";

function str(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

const LANGS: Record<string, string> = {
	ts: "typescript",
	tsx: "tsx",
	js: "javascript",
	jsx: "jsx",
	mjs: "javascript",
	cjs: "javascript",
	json: "json",
	jsonc: "json",
	md: "markdown",
	mdx: "markdown",
	py: "python",
	rs: "rust",
	go: "go",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	ps1: "powershell",
	yml: "yaml",
	yaml: "yaml",
	toml: "toml",
	html: "html",
	htm: "html",
	css: "css",
	scss: "scss",
	xml: "xml",
	sql: "sql",
	c: "c",
	h: "c",
	cpp: "cpp",
	cc: "cpp",
	hpp: "cpp",
	cs: "csharp",
	java: "java",
	kt: "kotlin",
	rb: "ruby",
	php: "php",
	lua: "lua",
};

function langForPath(path: string | undefined): string | undefined {
	if (!path) return undefined;
	const clean = path.split(/[?#]/)[0] ?? path;
	const dot = clean.lastIndexOf(".");
	if (dot === -1) return undefined;
	return LANGS[clean.slice(dot + 1).toLowerCase()];
}

function diffStats(patch: string): { added: number; removed: number } {
	let added = 0;
	let removed = 0;
	for (const line of patch.split("\n")) {
		if (line.startsWith("+++") || line.startsWith("---")) continue;
		if (line.startsWith("+")) added++;
		else if (line.startsWith("-")) removed++;
	}
	return { added, removed };
}

interface Presentation {
	title: string;
	target?: string;
	targetKind?: "command" | "path" | "pattern" | "query" | "text";
	meta?: string[];
	exit?: number;
	note?: string;
	frame?: "card" | "inline";
	preview?: { lines: number } | { tail: number } | "children";
	/** The body grows while the tool runs, so the card stays open until it settles (like omp's edit/write). */
	streamsBody?: boolean;
	children: JSX.Element[];
}

function outputText(tool: ToolState): string {
	const source = tool.result ?? tool.partial;
	return resultText(source).trimEnd();
}

function firstLine(text: string, max = 80): string {
	const line = text.split("\n", 1)[0] ?? "";
	return line.length > max ? `${line.slice(0, max)}…` : line;
}

function outline(text: string, maxLines = 6, maxChars = 400): string {
	const lines = text.split("\n");
	const shown = lines.slice(0, maxLines).join("\n");
	const clipped = shown.length > maxChars ? `${shown.slice(0, maxChars)}…` : shown;
	return lines.length > maxLines || clipped.length < shown.length ? `${clipped}\n…` : clipped;
}

function emptyNote(): JSX.Element {
	return <text key="empty" spans={[{ t: "(no output)", s: "muted" }]} wrap="word" />;
}

function bashLike(tool: ToolState, args: Record<string, any>, output: string, running: boolean): Presentation {
	const command = str(args.command) ?? str(args.cmd) ?? str(args.script);
	const children: JSX.Element[] = [];
	if (output) {
		children.push(
			<ansi key="output" role="omp.tool.bash.output" follow preview={{ lines: 10 }} text={output} />,
		);
	} else if (!running) {
		children.push(emptyNote());
	}
	return {
		title: "Bash",
		target: command,
		targetKind: "command",
		exit: tool.exitCode !== undefined && tool.exitCode !== 0 ? tool.exitCode : undefined,
		note: tool.isError && tool.exitCode === undefined ? firstLine(output) || "failed" : undefined,
		frame: "inline",
		preview: "children",
		children,
	};
}

function readLike(_tool: ToolState, args: Record<string, any>, output: string, running: boolean): Presentation {
	const path = str(args.path) ?? str(args.file_path) ?? str(args.file);
	const lang = langForPath(path);
	const children: JSX.Element[] = [];
	if (output) {
		children.push(
			<code key="content" text={output} lang={lang ?? "text"} path={path} wrap={false} />,
		);
	} else if (!running) {
		children.push(emptyNote());
	}
	const meta: string[] = [];
	if (typeof args.offset === "number" || typeof args.limit === "number") {
		const from = typeof args.offset === "number" ? args.offset : 1;
		const to = typeof args.limit === "number" ? from + args.limit - 1 : undefined;
		meta.push(to !== undefined ? `lines ${from}-${to}` : `from ${from}`);
	}
	return {
		title: "Read",
		target: path,
		targetKind: "path",
		meta: meta.length ? meta : undefined,
		preview: { lines: 12 },
		children,
	};
}

function editLike(tool: ToolState, args: Record<string, any>, output: string, running: boolean): Presentation {
	const path = str(args.path) ?? str(args.file_path) ?? str(args.file);
	const details = tool.result?.details;
	const patch = typeof details?.patch === "string" ? details.patch : undefined;
	const displayDiff = typeof details?.diff === "string" ? details.diff : undefined;
	const children: JSX.Element[] = [];
	const meta: string[] = [];
	if (patch) {
		const stats = diffStats(patch);
		if (stats.added > 0 || stats.removed > 0) meta.push(`+${stats.added}`, `−${stats.removed}`);
		children.push(
			<diff key="diff" text={patch} path={path} lang={langForPath(path)} mode="auto" stream={running || undefined} />,
		);
	} else if (displayDiff) {
		const stats = diffStats(displayDiff);
		if (stats.added > 0 || stats.removed > 0) meta.push(`+${stats.added}`, `−${stats.removed}`);
		children.push(
			<diff key="diff" text={displayDiff} path={path} lang={langForPath(path)} mode="auto" stream={running || undefined} />,
		);
	} else if (output) {
		children.push(<text key="out" spans={[{ t: output, s: tool.isError ? "error" : "muted" }]} wrap="word" />);
	} else if (!running) {
		children.push(emptyNote());
	}
	if (Array.isArray(args.edits) && args.edits.length > 0 && meta.length === 0) meta.push(`${args.edits.length} edits`);
	return {
		title: "Edit",
		target: path,
		targetKind: "path",
		meta: meta.length ? meta : undefined,
		streamsBody: true,
		preview: { lines: 16 },
		children,
	};
}

function writeLike(_tool: ToolState, args: Record<string, any>, output: string, running: boolean): Presentation {
	const path = str(args.path) ?? str(args.file_path) ?? str(args.file);
	const content = str(args.content);
	const children: JSX.Element[] = [];
	const meta: string[] = [];
	if (content) {
		const lines = content.split("\n").length;
		if (lines > 1) meta.push(`${lines} lines`);
		children.push(<code key="content" text={content} lang={langForPath(path) ?? "text"} path={path} wrap={false} />);
	} else if (output) {
		children.push(<text key="out" spans={[{ t: output, s: "muted" }]} wrap="word" />);
	} else if (!running) {
		children.push(emptyNote());
	}
	return {
		title: "Write",
		target: path,
		targetKind: "path",
		meta: meta.length ? meta : undefined,
		streamsBody: true,
		preview: { lines: 10 },
		children,
	};
}

function grepLike(tool: ToolState, args: Record<string, any>, output: string, running: boolean): Presentation {
	const pattern = str(args.pattern) ?? str(args.query);
	const path = str(args.path) ?? str(args.dir);
	const children: JSX.Element[] = [];
	if (output) children.push(<code key="out" text={output} lang="text" wrap={false} />);
	else if (!running) children.push(<text key="empty" spans={[{ t: "(no matches)", s: "muted" }]} wrap="word" />);
	const meta: string[] = [];
	if (path) meta.push(path);
	if (typeof tool.exitCode === "number" && tool.exitCode !== 0 && !output) meta.push(`exit ${tool.exitCode}`);
	return {
		title: "Grep",
		target: pattern ?? path,
		targetKind: pattern ? "pattern" : "path",
		meta: meta.length ? meta : undefined,
		preview: { lines: 12 },
		children,
	};
}

function listLike(title: string, tool: ToolState, args: Record<string, any>, output: string, running: boolean): Presentation {
	const pattern = str(args.pattern) ?? str(args.glob);
	const path = str(args.path) ?? str(args.dir);
	const children: JSX.Element[] = [];
	if (output) children.push(<code key="out" text={output} lang="text" wrap={false} />);
	else if (!running) children.push(emptyNote());
	return {
		title,
		target: pattern ?? path,
		targetKind: pattern ? "pattern" : "path",
		meta: path && pattern ? [path] : undefined,
		note: tool.isError && !output ? "failed" : undefined,
		preview: { lines: 14 },
		children,
	};
}

function clip(text: string, max = 80): string {
	const oneLine = text.replace(/\s+/g, " ").trim();
	return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

/** Whether a tool arg reads as a short, human-sensible target. */
function preferredTarget(args: Record<string, any>): string | undefined {
	for (const key of ["url", "query", "path", "file", "pattern", "command", "question", "prompt", "name", "id", "text"]) {
		const value = args[key];
		if (typeof value === "string" && value.trim() !== "") return clip(value);
	}
	return undefined;
}

function generic(tool: ToolState, args: Record<string, any>, output: string, running: boolean): Presentation {
	let target = preferredTarget(args);
	if (!target) {
		const keys = Object.keys(args);
		if (keys.length > 0) {
			const first = keys[0]!;
			const value = args[first];
			const shown = typeof value === "string" ? value : JSON.stringify(value);
			target = `${first}=${clip(shown ?? "", 64)}`;
		}
	}
	const children: JSX.Element[] = [];
	if (output) {
		children.push(
			<ansi
				key="out"
				text={outline(output, 200, 20000)}
				follow
				preview={{ lines: 10 }}
			/>,
		);
	} else if (!running) {
		children.push(emptyNote());
	}
	return {
		title: tool.name || "Tool",
		target,
		targetKind: "text",
		note: tool.isError ? firstLine(output) || "failed" : undefined,
		preview: { lines: 10 },
		children,
	};
}

function present(tool: ToolState): Presentation {
	const args: Record<string, any> = tool.args ?? {};
	const running = tool.status === "pending" || tool.status === "running";
	const output = outputText(tool);
	switch (tool.name) {
		case "bash":
		case "shell":
		case "exec":
		case "sandbox_exec":
			return bashLike(tool, args, output, running);
		case "read":
			return readLike(tool, args, output, running);
		case "edit":
		case "apply_patch":
			return editLike(tool, args, output, running);
		case "write":
			return writeLike(tool, args, output, running);
		case "grep":
		case "search":
			return grepLike(tool, args, output, running);
		case "glob":
			return listLike("Glob", tool, args, output, running);
		case "find":
			return listLike("Find", tool, args, output, running);
		case "ls":
			return listLike("List", tool, args, output, running);
		default:
			return generic(tool, args, output, running);
	}
}

/** One `tool` node for a pi tool call. */
export function toolNode(tool: ToolState, key: string, motionKey?: string) {
	const presentation = present(tool);
	const running = tool.status === "pending" || tool.status === "running";
	const startedAt = tool.startedAt ?? tool.callAt;
	const props: Record<string, any> = {
		key,
		...(motionKey ? { motionKey } : {}),
		name: tool.name,
		role: `omp.tool.${tool.name}`,
		status: tool.status,
		title: presentation.title,
		at: startedAt,
	};
	if (presentation.target !== undefined) {
		props.target = presentation.target;
		if (presentation.targetKind) props.targetKind = presentation.targetKind;
	}
	if (presentation.meta && presentation.meta.length > 0) props.meta = presentation.meta;
	if (presentation.exit !== undefined) props.exit = presentation.exit;
	if (presentation.note) props.note = presentation.note;
	if (presentation.frame) props.frame = presentation.frame;
	if (running) {
		props.age = Math.max(0, Date.now() - startedAt);
	} else {
		const took =
			tool.durationMs ?? (tool.endedAt !== undefined ? Math.max(0, tool.endedAt - startedAt) : undefined);
		if (took !== undefined) props.took = took;
	}
	if (presentation.children.length > 0) {
		props.collapsible = true;
		// A body that grows while the call runs stays open until the call settles, as omp's does.
		props.collapsed = !(running && presentation.streamsBody === true);
		props.preview = presentation.preview ?? { lines: 10 };
	}
	return node("tool", props, presentation.children);
}
