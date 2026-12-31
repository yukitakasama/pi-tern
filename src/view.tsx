/** @jsxImportSource @stencil-hq/tern */
/**
 * Views: the Tern node tree for the app, one region at a time.
 *
 * The surface is a `chat: true` surface with role `omp.session`, and every
 * node carries the same semantic parts and roles omp's Tern UI uses, so
 * Tern's built-in `omp-*.css` sheets (and the user's chat style and theme)
 * give pi the same look without a stylesheet of our own.
 */
import type { JSX, ViewInput } from "@stencil-hq/tern";
import type { FieldState } from "./field.ts";
import type { AppState, Block, ModelInfo, Reply, Turn } from "./state.ts";
import { toolNode } from "./tools.tsx";

export const COMPOSER_EDITOR_ID = "dock.composer.line.prompt";
export const DIALOG_EDITOR_ID = "layer.dialog.body.input";

export type OverlayState =
	| { readonly kind: "models"; readonly query: string; readonly selected: string | undefined }
	| {
			readonly kind: "select";
			readonly title: string;
			readonly options: string[];
			readonly query: string;
			readonly selected: string | undefined;
	  }
	| { readonly kind: "confirm"; readonly title: string; readonly message: string }
	| {
			readonly kind: "text";
			readonly title: string;
			readonly placeholder?: string;
			readonly multiline: boolean;
	  };

export function modelKey(model: ModelInfo): string {
	return `${model.provider}/${model.id}`;
}

export function visibleModels(state: AppState, query: string): ModelInfo[] {
	const q = query.trim().toLowerCase();
	if (!q) return state.models;
	const parts = q.split(/\s+/);
	return state.models.filter(model => {
		const haystack = `${model.provider}/${model.id} ${model.name ?? ""}`.toLowerCase();
		return parts.every(part => haystack.includes(part));
	});
}

export function visibleOptions(options: string[], query: string): { id: string; value: string }[] {
	const q = query.trim().toLowerCase();
	const out: { id: string; value: string }[] = [];
	options.forEach((value, index) => {
		if (!q || value.toLowerCase().includes(q)) out.push({ id: String(index), value });
	});
	return out;
}

function formatSeconds(ms: number): string {
	if (ms < 60_000) return `${Math.max(0.1, ms / 1000).toFixed(1)}s`;
	const total = Math.round(ms / 1000);
	const minutes = Math.floor(total / 60);
	const seconds = total % 60;
	return `${minutes}m ${seconds}s`;
}

function formatTokens(value: number): string {
	if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
	if (value >= 1_000) return `${Math.round(value / 1000)}k`;
	return String(value);
}

function extra(props: Record<string, unknown>): any {
	return props;
}

// ── main region ────────────────────────────────────────────────────────────

function welcomeCard(version: string): JSX.Element {
	return (
		<card key="welcome" role="omp.welcome" {...extra({ chatPart: "welcome" })}>
			<row key="lockup" role="omp.welcome.lockup" align="center" gap="md">
				<icon key="logo" name="pi-mark" role="omp.welcome.logo" />
				<col key="mark" role="omp.welcome.mark" gap="none">
					<text key="wordmark" role="omp.welcome.wordmark" spans={[{ t: "pi", s: "strong" }]} wrap="none" />
					<text
						key="version"
						role="omp.welcome.version"
						spans={[{ t: `pi-tern v${version}`, s: "dim mono" }]}
						wrap="none"
					/>
				</col>
			</row>
			<text
				key="tip"
				spans={[{ t: "Ask pi to build, fix or explain anything in this project.", s: "muted" }]}
				wrap="word"
			/>
			<row key="keys" gap="sm" align="center" wrap>
				<kbd key="k-enter" keys={["enter"]} />
				<text key="t-enter" spans={[{ t: "send", s: "muted" }]} />
				<kbd key="k-esc" keys={["esc"]} />
				<text key="t-esc" spans={[{ t: "stop", s: "muted" }]} />
				<kbd key="k-ctrl-c" keys={["ctrl", "c"]} />
				<text key="t-ctrl-c" spans={[{ t: "quit", s: "muted" }]} />
			</row>
		</card>
	);
}

function promptBlock(turn: Turn): JSX.Element {
	const prompt = turn.prompt!;
	return (
		<card key={prompt.key} role="omp.user" tone="user" {...extra({ chatPart: "prompt" })}>
			<md key="md" text={prompt.text} />
		</card>
	);
}

function thinkingBlock(block: Extract<Block, { kind: "thinking" }>): JSX.Element {
	const now = Date.now();
	const took = Math.max(0, (block.endedAt ?? (block.streaming ? now : block.startedAt)) - block.startedAt);
	return (
		<section
			key={block.key}
			role={block.streaming ? "omp.thinking.live" : "omp.thinking"}
			collapsible
			collapsed={!block.streaming}
			{...extra({
				chatPart: "thought",
				live: block.streaming ? true : undefined,
				took: block.streaming ? undefined : took,
			})}
		>
			{block.streaming ? (
				<row key="head" gap="sm" align="center">
					<spinner key="spin" style="starburst" role="omp.thinking.spin" />
					<text key="label" spans={[{ t: "Thinking…", s: "muted" }]} />
					<elapsed key="time" age={Math.max(0, now - block.startedAt)} format="short" />
				</row>
			) : (
				<text key="head" spans={[{ t: `Thought for ${formatSeconds(took)}`, s: "muted" }]} />
			)}
			<md key="body" text={block.text} stream={block.streaming || undefined} />
		</section>
	);
}

function blockNode(block: Block): JSX.Element {
	if (block.kind === "text") {
		return <md key={block.key} text={block.text} stream={block.streaming || undefined} />;
	}
	if (block.kind === "thinking") return thinkingBlock(block);
	if (block.kind === "tool") return toolNode(block.tool, block.key);
	return (
		<card key={block.key} role="omp.assistant.error" tone="error">
			<text key="msg" spans={[{ t: block.text, s: "error" }]} wrap="word" />
		</card>
	);
}

function replyBlock(reply: Reply): JSX.Element {
	const took = !reply.streaming && reply.endedAt !== undefined ? Math.max(0, reply.endedAt - reply.startedAt) : undefined;
	return (
		<col
			key={reply.key}
			role="omp.assistant"
			{...extra({
				chatPart: "reply",
				at: reply.startedAt,
				took,
				interrupted: reply.aborted ? true : undefined,
			})}
		>
			{reply.blocks.map(blockNode)}
		</col>
	);
}

function mainRegion(state: AppState, version: string): JSX.Element {
	const children: JSX.Element[] = [];
	if (state.turns.length === 0 && !state.running) children.push(welcomeCard(version));
	for (const turn of state.turns) {
		if (turn.prompt) children.push(promptBlock(turn));
		for (const reply of turn.replies) children.push(replyBlock(reply));
	}
	if (state.banner) {
		children.push(
			<text key="banner" role="omp.notice.error" spans={[{ t: state.banner, s: "error" }]} wrap="word" />,
		);
	}
	if (state.toast) {
		const current = state.toast;
		children.push(
			<toast
				key={`toast-${current.id}`}
				role="pi.toast"
				text={current.text}
				sub={current.sub}
				ttl={current.ttl}
				{...extra(current.action ? { action: current.action, label: current.label } : {})}
			/>,
		);
	}
	return (
		<col key="main">
			{children}
		</col>
	);
}

// ── dock region ────────────────────────────────────────────────────────────

function workingRow(state: AppState): JSX.Element | null {
	if (!state.running && !state.compacting) return null;
	const age = state.runStartedAt !== undefined ? Math.max(0, Date.now() - state.runStartedAt) : 0;
	const label = state.compacting ? "Compacting context…" : "Working";
	return (
		<row key="working" role="omp.working" {...extra({ chatPart: "working" })} align="center" gap="sm">
			<spinner key="spinner" style="starburst" tone="accent" />
			{!state.compacting ? <elapsed key="elapsed" age={age} format="short" /> : null}
			<text key="sep" text="·" role="omp.working.sep" />
			<shimmer key="label" text={label} mode="classic" role="omp.working.label" />
			<row key="fill" grow={1} />
			{state.compacting ? <progress key="progress" value={undefined} /> : null}
			<row
				key="stop"
				role="omp.working.stop"
				gap="xs"
				align="center"
				title="Stop  esc"
				actions={{ click: "interrupt" }}
			>
				<kbd key="kbd" keys={["esc"]} />
				<text key="text" text="Stop" />
			</row>
		</row>
	);
}

function queueRow(state: AppState): JSX.Element | null {
	if (state.queued.length === 0) return null;
	const summary = state.queued
		.map(item => item.replace(/\s+/g, " ").trim().slice(0, 48))
		.join(" · ");
	return (
		<row key="queue" role="omp.queue" {...extra({ chatPart: "queue" })} align="center" gap="sm">
			<icon key="icon" name="message" tone="muted" />
			<text
				key="text"
				spans={[{ t: `${state.queued.length} queued: ${summary}`, s: "muted" }]}
				wrap="none"
				truncate="end"
			/>
		</row>
	);
}

function widgetLines(widgets: Map<string, { lines: string[]; placement: string }>, placement: string): JSX.Element[] {
	const nodes: JSX.Element[] = [];
	for (const [key, widget] of widgets) {
		if (widget.placement !== placement || widget.lines.length === 0) continue;
		nodes.push(
			<col key={`widget-${key}`} role="omp.widget" gap="none">
				{widget.lines.map((line, index) => (
					<text key={`l${index}`} spans={[{ t: line, s: "dim" }]} wrap="word" />
				))}
			</col>,
		);
	}
	return nodes;
}

function contextMeter(state: AppState): JSX.Element | null {
	const usage = state.stats?.contextUsage;
	if (!usage || typeof usage.percent !== "number") return null;
	const fraction = Math.max(0, Math.min(1, usage.percent / 100));
	const tokens = usage.tokens;
	return (
		<meter
			key="context"
			role="omp.composer.context"
			style="bar"
			size="sm"
			value={fraction}
			thresholds={{ warn: 0.7, bad: 0.9 }}
			label={`${Math.round(usage.percent)}%`}
			total={usage.contextWindow ? formatTokens(usage.contextWindow) : undefined}
			title={
				tokens !== null && tokens !== undefined
					? `Context ${formatTokens(tokens)} / ${formatTokens(usage.contextWindow)}`
					: "Context usage"
			}
			actions={{ click: "status.refresh" }}
		/>
	);
}

function usageLabel(state: AppState): string | undefined {
	const cost = state.stats?.cost;
	if (typeof cost !== "number") return undefined;
	if (cost <= 0) return undefined;
	const digits = cost < 0.01 ? 4 : cost < 1 ? 3 : 2;
	return `$${cost.toFixed(digits)}`;
}

function extrasStatus(state: AppState): JSX.Element | null {
	if (state.statuses.size === 0) return null;
	const segs: JSX.Element[] = [];
	let index = 0;
	for (const [key, text] of state.statuses) {
		segs.push(<seg key={`seg-${key}`} text={text} tone="muted" priority={10 - Math.min(9, index)} title={key} />);
		index++;
	}
	return (
		<status key="extras" role="omp.composer.extras" {...extra({ composerPart: "extras" })} transparent grow={1}>
			{segs}
		</status>
	);
}

function composerRegion(state: AppState): JSX.Element {
	const model = state.model;
	const modelLabel = model ? (model.name ?? model.id) : "no model";
	const level = state.thinkingLevel;
	const usage = usageLabel(state);
	const extras = extrasStatus(state);
	const barChildren: JSX.Element[] = [
		<row
			key="model"
			role="omp.composer.model"
			{...extra({ composerPart: "model" })}
			align="center"
			gap="xs"
			title="Switch model"
			actions={{ click: "model.pick" }}
		>
			<icon key="icon" name="model" />
			<text key="name" spans={[{ t: modelLabel, s: "strong" }]} wrap="none" />
			<icon key="chev" name="chev" />
		</row>,
	];
	if (level) {
		barChildren.push(
			<row
				key="effort"
				role="omp.composer.effort"
				{...extra({ composerPart: "effort" })}
				align="center"
				gap="xs"
				title="Thinking effort"
				actions={{ click: "thinking.cycle" }}
			>
				<effort key="glyph" level={level as any} />
				<text key="level" text={level} wrap="none" />
			</row>,
		);
	}
	if (extras) barChildren.push(extras);
	else barChildren.push(<row key="gap" grow={1} />);
	if (usage) {
		barChildren.push(
			<text
				key="usage"
				role="omp.composer.usage"
				{...extra({ composerPart: "usage" })}
				text={usage}
				wrap="none"
				title="Session cost"
				actions={{ click: "status.refresh" }}
			/>,
		);
	}
	return (
		<col key="composer" role="omp.editor" {...extra({ composerPart: "composer" })}>
			{contextMeter(state)}
			<row key="line" role="omp.composer.line" align="start" gap="sm">
				<editor
					key="prompt"
					text={state.draft}
					cursor={state.cursor}
					sendable
					placeholder="Message pi…"
					maxLines={10}
				/>
			</row>
			<row key="bar" role="omp.composer.bar" align="center" gap="sm">
				{barChildren}
			</row>
		</col>
	);
}

function dockRegion(state: AppState): JSX.Element {
	const children: JSX.Element[] = [];
	const working = workingRow(state);
	if (working) children.push(working);
	const queue = queueRow(state);
	if (queue) children.push(queue);
	children.push(...widgetLines(state.widgets, "aboveEditor"));
	children.push(composerRegion(state));
	children.push(...widgetLines(state.widgets, "belowEditor"));
	return (
		<col key="dock">
			{children}
		</col>
	);
}

// ── layer region (overlays) ────────────────────────────────────────────────

function modelPicker(overlay: Extract<OverlayState, { kind: "models" }>, state: AppState): JSX.Element {
	const visible = visibleModels(state, overlay.query);
	const current = state.model ? [modelKey(state.model)] : [];
	const items = visible.map(model => ({
		id: modelKey(model),
		label: [
			{ t: `${model.provider}/`, s: "dim" },
			{ t: model.id, s: "strong" },
		],
		mono: true,
		icon: "model",
		...(model.contextWindow ? { facts: { ctx: model.contextWindow } } : {}),
		...(model.reasoning === false ? { badges: [{ text: "no thinking", tone: "muted" as const }] } : {}),
	}));
	const order = items.map(item => item.id);
	const selected = overlay.selected && items.some(item => item.id === overlay.selected)
		? overlay.selected
		: (items[0]?.id ?? undefined);
	return (
		<picker
			key="dialog"
			size="md"
			title="Model"
			noun="models"
			icon="model"
			query={overlay.query}
			placeholder="Search models…"
			items={items}
			order={order}
			selected={selected}
			current={current}
			columns={[{ id: "ctx", head: "Context", format: "num" }]}
			empty="No matching models"
			actions={[
				{ id: "close", label: "Cancel", keys: ["esc"] },
				{ id: "use", label: "Use", keys: ["enter"], primary: true },
			]}
		/>
	);
}

function selectPicker(overlay: Extract<OverlayState, { kind: "select" }>): JSX.Element {
	const visible = visibleOptions(overlay.options, overlay.query);
	const items = visible.map(option => ({ id: option.id, label: option.value }));
	const order = items.map(item => item.id);
	const selected = overlay.selected && items.some(item => item.id === overlay.selected)
		? overlay.selected
		: (items[0]?.id ?? undefined);
	return (
		<picker
			key="dialog"
			size="md"
			title={overlay.title}
			noun="options"
			query={overlay.query}
			placeholder="Search…"
			items={items}
			order={order}
			selected={selected}
			empty="No matching options"
			actions={[
				{ id: "close", label: "Cancel", keys: ["esc"] },
				{ id: "use", label: "Select", keys: ["enter"], primary: true },
			]}
		/>
	);
}

function confirmOverlay(overlay: Extract<OverlayState, { kind: "confirm" }>): JSX.Element {
	return (
		<overlay key="dialog" role="omp.overlay.confirm" modal size="sm" head={overlay.title} icon="help">
			<col key="body" gap="md">
				{overlay.message ? <text key="message" text={overlay.message} wrap="word" /> : null}
				<row key="buttons" gap="sm" justify="end">
					<button key="no" variant="default" keys={["esc"]} actions={{ click: "dialog.no" }}>
						{"No"}
					</button>
					<button key="yes" variant="primary" keys={["enter"]} actions={{ click: "dialog.yes" }}>
						{"Yes"}
					</button>
				</row>
			</col>
		</overlay>
	);
}

function textOverlay(overlay: Extract<OverlayState, { kind: "text" }>, dialog: FieldState | undefined): JSX.Element {
	const field = dialog ?? { text: "", cursor: 0, undo: [] };
	const body = overlay.multiline ? (
		<editor
			key="input"
			text={field.text}
			cursor={field.cursor}
			placeholder={overlay.placeholder}
			sendable
			maxLines={10}
		/>
	) : (
		<input key="input" text={field.text} cursor={field.cursor} placeholder={overlay.placeholder} sendable />
	);
	return (
		<overlay key="dialog" role="omp.overlay.dialog" modal size="md" head={overlay.title} icon="help">
			<col key="body" gap="md">
				{body}
				<row key="buttons" gap="sm" justify="end">
					<button key="cancel" variant="default" keys={["esc"]} actions={{ click: "dialog.cancel" }}>
						{"Cancel"}
					</button>
					<button key="submit" variant="primary" keys={["enter"]} actions={{ click: "dialog.submit" }}>
						{"Submit"}
					</button>
				</row>
			</col>
		</overlay>
	);
}

function layerRegion(
	overlay: OverlayState | undefined,
	state: AppState,
	dialog: FieldState | undefined,
): JSX.Element | undefined {
	if (!overlay) return undefined;
	let child: JSX.Element;
	switch (overlay.kind) {
		case "models":
			child = modelPicker(overlay, state);
			break;
		case "select":
			child = selectPicker(overlay);
			break;
		case "confirm":
			child = confirmOverlay(overlay);
			break;
		case "text":
			child = textOverlay(overlay, dialog);
			break;
	}
	return (
		<col key="layer">
			{child}
		</col>
	);
}

// ── surface view ───────────────────────────────────────────────────────────

export function buildView(
	state: AppState,
	overlay: OverlayState | undefined,
	dialog: FieldState | undefined,
	version: string,
): ViewInput {
	const layer = layerRegion(overlay, state, dialog);
	return {
		main: mainRegion(state, version),
		dock: dockRegion(state),
		...(layer ? { layer } : {}),
	};
}
