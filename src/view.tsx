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
import type { CompletionState } from "./complete.ts";
import type { FieldState } from "./field.ts";
import type { AppState, Block, ModelInfo, Reply, Turn } from "./state.ts";
import { toolNode } from "./tools.tsx";

export const COMPOSER_EDITOR_ID = "dock.stage.composer.line.prompt";
/** The dock dialog card and its list / fields, by the keys the dock view uses. */
const DOCK_DIALOG_CARD_ID = "dock.stage.dialog.card";
export const DOCK_SELECT_LIST_ID = `${DOCK_DIALOG_CARD_ID}.list`;
/** The completion popup's list and the id prefix of its item nodes. */
export const COMPLETION_LIST_ID = "layer.complete.select.list";

/** The node id of the focused field of a dock dialog. */
export function dialogEditorId(overlay: OverlayState | undefined): string {
	if (overlay?.kind === "text" && overlay.multiline) return `${DOCK_DIALOG_CARD_ID}.field.input`;
	return `${DOCK_DIALOG_CARD_ID}.field.form.form-field.input`;
}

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

/** A dialog title: its first line is the heading, the rest is a muted detail. */
function splitTitle(title: string): { head: string; detail?: string } {
	const newline = title.indexOf("\n");
	if (newline === -1) return { head: title };
	const head = title.slice(0, newline).trim();
	const detail = title.slice(newline + 1).trim();
	return detail ? { head, detail } : { head };
}

// ── main region ────────────────────────────────────────────────────────────

function welcomeCard(version: string): JSX.Element {
	return (
		<card key="welcome" motionKey="welcome" role="omp.welcome" {...extra({ chatPart: "welcome" })}>
			<row key="lockup" role="omp.welcome.lockup" align="center" gap="md">
				<icon key="logo" name="pi-mark" role="omp.welcome.logo" />
				<col key="mark" role="omp.welcome.mark" gap="none">
					<text
						key="wordmark"
						role="omp.welcome.wordmark"
						spans={[{ t: "pi", s: "strong", fx: "shimmer" }]}
						wrap="none"
					/>
					<text
						key="version"
						role="omp.welcome.version"
						spans={[{ t: `pi-tern v${version}`, s: "dim mono" }]}
						wrap="none"
					/>
				</col>
			</row>
			<row key="tip" role="omp.welcome.tip" align="start" gap="sm">
				<icon key="tip-icon" name="lightbulb" role="omp.welcome.tip-icon" />
				<text
					key="tip-text"
					role="omp.welcome.tip-text"
					spans={[{ t: "Ask pi to build, fix or explain anything in this project.", s: "muted" }]}
					wrap="word"
				/>
			</row>
			<row key="keys" role="omp.welcome.keys" gap="sm" align="center" wrap>
				<kbd key="k-slash" keys={["/"]} />
				<text key="t-slash" spans={[{ t: "commands", s: "muted" }]} />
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

function promptBlock(turn: Turn, generation: number): JSX.Element {
	const prompt = turn.prompt!;
	return (
		<card
			key={prompt.key}
			motionKey={`${generation}:${prompt.key}`}
			role="omp.user"
			tone="user"
			{...extra({ chatPart: "prompt", at: prompt.timestamp })}
		>
			<md key="md" text={prompt.text} />
		</card>
	);
}

function thinkingBlock(block: Extract<Block, { kind: "thinking" }>): JSX.Element {
	const now = Date.now();
	const took = Math.max(0, (block.endedAt ?? (block.streaming ? now : block.startedAt)) - block.startedAt);
	const rate = block.rate !== undefined ? Math.round(block.rate * 10) / 10 : undefined;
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
					{rate !== undefined && rate >= 0.05 ? (
						<rate key="rate" value={rate} unit="tok/s" />
					) : null}
				</row>
			) : (
				<text key="head" spans={[{ t: `Thought for ${formatSeconds(took)}`, s: "muted" }]} />
			)}
			<md key="body" text={block.text} stream={block.streaming || undefined} />
		</section>
	);
}

function blockNode(block: Block, motionKey: string): JSX.Element {
	if (block.kind === "text") {
		return <md key={block.key} motionKey={motionKey} text={block.text} stream={block.streaming || undefined} />;
	}
	if (block.kind === "thinking") return thinkingBlock(block);
	if (block.kind === "tool") return toolNode(block.tool, block.key, motionKey);
	return (
		<card key={block.key} motionKey={motionKey} role="omp.assistant.error" tone="error">
			<text key="msg" spans={[{ t: block.text, s: "error" }]} wrap="word" />
		</card>
	);
}

function replyBlock(reply: Reply, generation: number): JSX.Element {
	const took = !reply.streaming && reply.endedAt !== undefined ? Math.max(0, reply.endedAt - reply.startedAt) : undefined;
	return (
		<col
			key={reply.key}
			motionKey={`${generation}:${reply.key}`}
			role="omp.assistant"
			{...extra({
				chatPart: "reply",
				at: reply.startedAt,
				took,
				interrupted: reply.aborted ? true : undefined,
			})}
		>
			{reply.blocks.map(block => blockNode(block, `${generation}:${reply.key}:${block.key}`))}
		</col>
	);
}

function mainRegion(state: AppState, version: string): JSX.Element {
	const children: JSX.Element[] = [];
	if (state.turns.length === 0 && !state.running) children.push(welcomeCard(version));
	for (const turn of state.turns) {
		if (turn.prompt) children.push(promptBlock(turn, state.generation));
		for (const reply of turn.replies) children.push(replyBlock(reply, state.generation));
	}
	if (state.banner) {
		children.push(
			<text
				key="banner"
				motionKey="banner"
				role="omp.notice.error"
				spans={[{ t: state.banner, s: "error" }]}
				wrap="word"
			/>,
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
	// A real container (the region root draws no element of its own) so the layout transition applies:
	// new messages and blocks fade in, and content pushed by a fold or a growing block glides.
	return (
		<col key="main">
			<col key="body" transition="layout">
				{children}
			</col>
		</col>
	);
}

// ── dock region ────────────────────────────────────────────────────────────

function workingRow(state: AppState): JSX.Element | null {
	if (!state.running && !state.compacting) return null;
	const age = state.runStartedAt !== undefined ? Math.max(0, Date.now() - state.runStartedAt) : 0;
	const label = state.compacting ? "Compacting context…" : "Working";
	const verb = state.compacting ? "Cancel" : "Stop";
	return (
		<row key="working" role="omp.working" {...extra({ chatPart: "working" })} align="center" gap="sm">
			<spinner key="spinner" style="starburst" tone="accent" />
			{!state.compacting ? <elapsed key="elapsed" age={age} format="short" /> : null}
			<text key="sep" text="·" role="omp.working.sep" />
			<shimmer
				key="label"
				spans={[{ t: label, s: "muted" }]}
				mode="classic"
				palette={{ low: "dim", mid: "muted", high: "accent" }}
				role="omp.working.label"
			/>
			<row key="fill" grow={1} />
			{state.compacting ? <progress key="progress" value={undefined} /> : null}
			<row
				key="stop"
				role="omp.working.stop"
				gap="xs"
				align="center"
				title={`${verb}  esc`}
				actions={{ click: "interrupt" }}
			>
				<kbd key="kbd" keys={["esc"]} />
				<text key="text" text={verb} />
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

function composerRegion(state: AppState, dialogOpen: boolean): JSX.Element {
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
	barChildren.push(
		state.running ? (
			<text
				key="stop"
				role="omp.composer.stop"
				text="Stop"
				tone="error"
				title="Stop  esc"
				actions={{ click: "interrupt" }}
			/>
		) : (
			<kbd key="send" role="omp.composer.send" keys={["enter"]} title="Send  ⏎" actions={{ click: "submit" }} />
		),
	);
	return (
		<col
			key="composer"
			motionKey="composer"
			role="omp.editor"
			tone={state.running ? "pending" : undefined}
			{...extra({ composerPart: "composer", folded: dialogOpen ? true : undefined })}
		>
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

// ── dock dialogs (select / confirm / input / editor) ───────────────────────

function selectDialog(overlay: Extract<OverlayState, { kind: "select" }>): JSX.Element {
	const visible = visibleOptions(overlay.options, overlay.query);
	const { head, detail } = splitTitle(overlay.title);
	const selected =
		overlay.selected && visible.some(option => option.id === overlay.selected)
			? overlay.selected
			: visible[0]?.id;
	return (
		<col key="card" role="omp.overlay.hook-select">
			<col key="head" role="omp.hook-select.head" gap="xs">
				<row key="line" align="baseline" gap="md">
					<text key="title" role="omp.hook-select.title" grow={1} wrap="word" spans={[{ t: head }]} />
				</row>
				{detail ? (
					<text key="detail" role="omp.hook-select.detail" wrap="word" spans={[{ t: detail }]} />
				) : null}
			</col>
			<list
				key="list"
				role="omp.hook-select.options"
				selected={selected !== undefined ? `${DOCK_SELECT_LIST_ID}.o${selected}` : undefined}
				empty="No matching options"
				max={{ lines: 8 }}
			>
				{visible.map(option => (
					<item key={`o${option.id}`} label={option.value} />
				))}
			</list>
			{overlay.query ? (
				<text key="search" spans={[{ t: "Search: ", s: "dim" }, { t: overlay.query }]} wrap="none" />
			) : null}
		</col>
	);
}

function confirmDialog(overlay: Extract<OverlayState, { kind: "confirm" }>): JSX.Element {
	const { head, detail } = splitTitle(overlay.title);
	const detailText = [detail, overlay.message].filter(Boolean).join("\n");
	return (
		<col key="card" role="omp.overlay.hook-confirm">
			<col key="head" role="omp.hook-select.head" gap="xs">
				<text key="title" role="omp.hook-select.title" grow={1} wrap="word" spans={[{ t: head }]} />
				{detailText ? (
					<text key="detail" role="omp.hook-select.detail" wrap="word" spans={[{ t: detailText }]} />
				) : null}
			</col>
			<row key="actions" role="omp.actions" align="center" gap="sm">
				<spacer key="spacer" grow={1} />
				<button key="no" role="omp.btn" text="No" keys={["escape"]} actions={{ click: "dialog.no" }} />
				<button
					key="yes"
					role="omp.btn"
					text="Yes"
					variant="primary"
					keys={["enter"]}
					actions={{ click: "dialog.yes" }}
				/>
			</row>
		</col>
	);
}

function inputDialog(
	overlay: Extract<OverlayState, { kind: "text" }>,
	field: FieldState,
): JSX.Element {
	const { head, detail } = splitTitle(overlay.title);
	return (
		<col key="card" role="omp.overlay.hook-input">
			<col key="head" role="omp.hook-input.head" gap="xs">
				<row key="line" align="baseline" gap="md">
					<text key="title" role="omp.hook-input.title" grow={1} wrap="word" spans={[{ t: head }]} />
				</row>
				{detail ? (
					<text key="detail" role="omp.hook-input.detail" wrap="word" spans={[{ t: detail }]} />
				) : null}
			</col>
			<col key="field" role="omp.hook-input.field">
				<col key="form" role="omp.form" gap="md">
					<col key="form-field" role="omp.form.field" gap="sm">
						<input
							key="input"
							prompt="> "
							placeholder={overlay.placeholder}
							sendable={false}
							text={field.text}
							cursor={field.cursor}
						/>
					</col>
				</col>
			</col>
			<row key="actions" role="omp.actions" align="center" gap="sm">
				<spacer key="spacer" grow={1} />
				<button key="cancel" role="omp.btn" text="Cancel" keys={["escape"]} actions={{ click: "dialog.cancel" }} />
				<button
					key="submit"
					role="omp.btn"
					text="Submit"
					variant="primary"
					keys={["enter"]}
					actions={{ click: "dialog.submit" }}
				/>
			</row>
		</col>
	);
}

function editorDialog(
	overlay: Extract<OverlayState, { kind: "text" }>,
	field: FieldState,
): JSX.Element {
	const { head, detail } = splitTitle(overlay.title);
	return (
		<col key="card" role="omp.overlay.hook-editor">
			<col key="head" role="omp.hook-editor.head" gap="xs">
				<text key="title" role="omp.hook-editor.title" wrap="word" spans={[{ t: head }]} />
				{detail ? (
					<text key="detail" role="omp.hook-editor.detail" wrap="word" spans={[{ t: detail }]} />
				) : null}
			</col>
			<col key="field" role="omp.hook-editor.field">
				<editor
					key="input"
					text={field.text}
					cursor={field.cursor}
					placeholder={overlay.placeholder ?? "Type your answer"}
					sendable={false}
					maxLines={10}
				/>
			</col>
			<row key="actions" role="omp.actions" align="center" gap="sm">
				<spacer key="spacer" grow={1} />
				<button key="cancel" role="omp.btn" text="Cancel" keys={["escape"]} actions={{ click: "dialog.cancel" }} />
				<button
					key="submit"
					role="omp.btn"
					text="Submit"
					variant="primary"
					keys={["enter"]}
					actions={{ click: "dialog.submit" }}
				/>
			</row>
		</col>
	);
}

/** The dialog shown in the dock over the composer, when the overlay is one of the non-sheet dialogs. */
function dockDialog(
	overlay: OverlayState | undefined,
	dialog: FieldState | undefined,
): JSX.Element | null {
	if (!overlay) return null;
	switch (overlay.kind) {
		case "select":
			return selectDialog(overlay);
		case "confirm":
			return confirmDialog(overlay);
		case "text":
			return overlay.multiline
				? editorDialog(overlay, dialog ?? { text: "", cursor: 0, undo: [] })
				: inputDialog(overlay, dialog ?? { text: "", cursor: 0, undo: [] });
		default:
			return null;
	}
}

function dockRegion(state: AppState, overlay: OverlayState | undefined, dialog: FieldState | undefined): JSX.Element {
	const children: JSX.Element[] = [];
	const working = workingRow(state);
	if (working) children.push(working);
	const queue = queueRow(state);
	if (queue) children.push(queue);
	children.push(...widgetLines(state.widgets, "aboveEditor"));

	const dialogNode = dockDialog(overlay, dialog);
	const stage: JSX.Element[] = [];
	if (dialogNode) {
		stage.push(
			<col key="dialog" role="omp.dock.dialog" motionKey="dialog">
				{dialogNode}
			</col>,
		);
	}
	stage.push(composerRegion(state, dialogNode !== null));
	children.push(
		<col key="stage" transition="layout">
			{stage}
		</col>,
	);
	children.push(...widgetLines(state.widgets, "belowEditor"));
	return (
		<col key="dock">
			{children}
		</col>
	);
}

// ── layer region (sheets and the completion popup) ─────────────────────────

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

/** The `/command` popup: Tern's omp autocomplete overlay anchored at the editor caret. */
function completionPopup(completion: CompletionState): JSX.Element {
	const mark = completion.prefix.slice(1).toLowerCase();
	const items = completion.items.map((item, index) => {
		const name = item.name;
		const at = mark === "" ? -1 : name.toLowerCase().indexOf(mark, 1);
		const spans =
			at > 0
				? [
						...(at > 0 ? [{ t: name.slice(0, at) }] : []),
						{ s: "mark", t: name.slice(at, at + mark.length) },
						...(at + mark.length < name.length ? [{ t: name.slice(at + mark.length) }] : []),
					]
				: [{ t: name }];
		return (
			<item
				key={`c${index}`}
				icon={item.icon}
				label={spans as any}
				detail={item.description ? [{ t: item.description, s: "muted" }] : undefined}
			/>
		);
	});
	const selected =
		completion.items[completion.selected] !== undefined
			? `${COMPLETION_LIST_ID}.c${completion.selected}`
			: undefined;
	return (
		<overlay key="complete" role="omp.autocomplete" anchor={{ caret: COMPOSER_EDITOR_ID }}>
			<col key="select" role="omp.select">
				<list key="list" selected={selected} empty="No matching commands" max={{ lines: 9 }}>
					{items}
				</list>
			</col>
		</overlay>
	);
}

function layerRegion(
	overlay: OverlayState | undefined,
	completion: CompletionState | undefined,
	state: AppState,
): JSX.Element | undefined {
	const nodes: JSX.Element[] = [];
	if (overlay?.kind === "models") nodes.push(modelPicker(overlay, state));
	if (completion && !overlay) nodes.push(completionPopup(completion));
	if (nodes.length === 0) return undefined;
	return (
		<col key="layer">
			{nodes}
		</col>
	);
}

// ── surface view ───────────────────────────────────────────────────────────

export function buildView(
	state: AppState,
	overlay: OverlayState | undefined,
	dialog: FieldState | undefined,
	version: string,
	completion?: CompletionState,
): ViewInput {
	const layer = layerRegion(overlay, completion, state);
	return {
		main: mainRegion(state, version),
		dock: dockRegion(state, overlay, dialog),
		...(layer ? { layer } : {}),
	};
}
