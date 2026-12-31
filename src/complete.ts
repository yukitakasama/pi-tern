/**
 * Slash-command completion: the candidates for the composer's `/…` token.
 *
 * The popup itself is drawn by Tern (`overlay role="omp.autocomplete"` anchored
 * at the editor caret, like omp's), so this module only holds the matching
 * rules and the list of commands pi-tern can run: its own slash commands plus
 * the extension commands, prompt templates and skills pi reports.
 */
import type { CommandInfo } from "./state.ts";

export interface CompletionItem {
	/** The command with its slash, e.g. `/model`. Inserted on accept. */
	readonly name: string;
	readonly description?: string;
	readonly icon?: string;
	/** Where it comes from (`extension`, `prompt`, `skill`), when pi reported it. */
	readonly source?: string;
}

export interface CompletionState {
	readonly items: readonly CompletionItem[];
	readonly prefix: string;
	/** Offset in the draft where the `/…` token starts. */
	readonly from: number;
	readonly selected: number;
}

/** Slash commands pi-tern handles itself. */
export const BUILTIN_COMMANDS: readonly CompletionItem[] = [
	{ name: "/model", description: "Switch model", icon: "model" },
	{ name: "/new", description: "Start a new session", icon: "plus" },
	{ name: "/compact", description: "Compact the context", icon: "shrink" },
	{ name: "/abort", description: "Stop the current run", icon: "stop" },
	{ name: "/quit", description: "Quit pi-tern", icon: "power" },
];

/** pi's discoverable commands, as completion items. */
export function commandItems(commands: readonly CommandInfo[]): CompletionItem[] {
	return commands.map(command => ({
		name: `/${command.name}`,
		description: command.description,
		icon: command.source === "skill" ? "sparkle" : command.source === "prompt" ? "prompt" : "puzzle",
		source: command.source,
	}));
}

/** What the draft is before the caret, when it is still a lone `/…` token. */
export function slashContext(draft: string, cursor: number): { prefix: string; from: number } | undefined {
	const before = draft.slice(0, cursor);
	const match = /^(\s*)(\/[^\s]*)$/.exec(before);
	if (!match) return undefined;
	return { prefix: match[2]!, from: match[1]!.length };
}

function subsequence(name: string, query: string): boolean {
	let at = 0;
	for (const char of query) {
		at = name.indexOf(char, at);
		if (at === -1) return false;
		at += 1;
	}
	return true;
}

/** Commands whose name (or description) matches the typed prefix, best first. */
export function matchCommands(
	commands: readonly CompletionItem[],
	prefix: string,
): CompletionItem[] {
	const query = prefix.replace(/^\//, "").toLowerCase();
	if (query === "") return [...commands];
	const ranked: { item: CompletionItem; rank: number; order: number }[] = [];
	commands.forEach((item, order) => {
		const name = item.name.slice(1).toLowerCase();
		let rank: number | undefined;
		if (name.startsWith(query)) rank = 0;
		else if (name.includes(query)) rank = 1;
		else if (subsequence(name, query)) rank = 2;
		else if (item.description?.toLowerCase().includes(query)) rank = 3;
		if (rank !== undefined) ranked.push({ item, rank, order });
	});
	ranked.sort((a, b) => a.rank - b.rank || a.order - b.order);
	return ranked.map(entry => entry.item);
}

/** All commands offered in the popup: pi-tern's own, then pi's (deduplicated by name). */
export function allCommands(commands: readonly CommandInfo[]): CompletionItem[] {
	const seen = new Set<string>();
	const out: CompletionItem[] = [];
	for (const item of [...BUILTIN_COMMANDS, ...commandItems(commands)]) {
		if (seen.has(item.name)) continue;
		seen.add(item.name);
		out.push(item);
	}
	return out;
}
