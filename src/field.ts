/**
 * Text-field model shared by the composer and dialog editors: UTF-16 offsets
 * (what Tern's `editor` / `edit` events use), a caret, and an undo stack.
 */

export interface FieldState {
	text: string;
	cursor: number;
	undo: { text: string; cursor: number }[];
}

export function newField(text = ""): FieldState {
	return { text, cursor: text.length, undo: [] };
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function pushUndo(field: FieldState): void {
	field.undo.push({ text: field.text, cursor: field.cursor });
	if (field.undo.length > 200) field.undo.shift();
}

/** Replace UTF-16 `[from, to)` with `text` (a Tern `edit` event). */
export function fieldApplyEdit(field: FieldState, from: number, to: number, text: string, cursor: number): void {
	pushUndo(field);
	const start = clamp(from, 0, field.text.length);
	const end = clamp(to, start, field.text.length);
	field.text = field.text.slice(0, start) + text + field.text.slice(end);
	field.cursor = clamp(cursor, 0, field.text.length);
}

export function fieldInsert(field: FieldState, text: string): void {
	if (text === "") return;
	pushUndo(field);
	field.text = field.text.slice(0, field.cursor) + text + field.text.slice(field.cursor);
	field.cursor += text.length;
}

export function fieldUndo(field: FieldState): void {
	const previous = field.undo.pop();
	if (!previous) return;
	field.text = previous.text;
	field.cursor = clamp(previous.cursor, 0, field.text.length);
}

export function fieldClear(field: FieldState): void {
	if (field.text === "" && field.cursor === 0) return;
	pushUndo(field);
	field.text = "";
	field.cursor = 0;
}

function isLowSurrogate(code: number): boolean {
	return code >= 0xdc00 && code <= 0xdfff;
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

/** Move the caret one code point left or right. */
export function fieldMove(field: FieldState, direction: -1 | 1): void {
	if (direction < 0) {
		if (field.cursor <= 0) return;
		let next = field.cursor - 1;
		if (next > 0 && isLowSurrogate(field.text.charCodeAt(next)) && isHighSurrogate(field.text.charCodeAt(next - 1))) {
			next -= 1;
		}
		field.cursor = next;
	} else {
		if (field.cursor >= field.text.length) return;
		let next = field.cursor + 1;
		if (
			next < field.text.length &&
			isHighSurrogate(field.text.charCodeAt(next - 1)) &&
			isLowSurrogate(field.text.charCodeAt(next))
		) {
			next += 1;
		}
		field.cursor = next;
	}
}

export function fieldBackspace(field: FieldState): void {
	if (field.cursor <= 0) return;
	let from = field.cursor - 1;
	if (from > 0 && isLowSurrogate(field.text.charCodeAt(from)) && isHighSurrogate(field.text.charCodeAt(from - 1))) {
		from -= 1;
	}
	fieldApplyEdit(field, from, field.cursor, "", from);
}

export function fieldDelete(field: FieldState): void {
	if (field.cursor >= field.text.length) return;
	let to = field.cursor + 1;
	if (
		to < field.text.length &&
		isHighSurrogate(field.text.charCodeAt(to - 1)) &&
		isLowSurrogate(field.text.charCodeAt(to))
	) {
		to += 1;
	}
	fieldApplyEdit(field, field.cursor, to, "", field.cursor);
}

export function fieldLineStart(field: FieldState): number {
	const index = field.text.lastIndexOf("\n", field.cursor - 1);
	return index === -1 ? 0 : index + 1;
}

export function fieldLineEnd(field: FieldState): number {
	const index = field.text.indexOf("\n", field.cursor);
	return index === -1 ? field.text.length : index;
}

export function fieldMoveToLineStart(field: FieldState): void {
	field.cursor = fieldLineStart(field);
}

export function fieldMoveToLineEnd(field: FieldState): void {
	field.cursor = fieldLineEnd(field);
}

export function fieldOnFirstLine(field: FieldState): boolean {
	return field.text.lastIndexOf("\n", field.cursor - 1) === -1;
}

export function fieldOnLastLine(field: FieldState): boolean {
	return field.text.indexOf("\n", field.cursor) === -1;
}

export function fieldDeleteToLineStart(field: FieldState): void {
	const start = fieldLineStart(field);
	if (start === field.cursor) return;
	fieldApplyEdit(field, start, field.cursor, "", start);
}

export function fieldDeleteToLineEnd(field: FieldState): void {
	const end = fieldLineEnd(field);
	if (end === field.cursor) return;
	fieldApplyEdit(field, field.cursor, end, "", field.cursor);
}

export function fieldDeleteWordBefore(field: FieldState): void {
	let from = field.cursor;
	while (from > 0 && /\s/.test(field.text[from - 1]!)) from--;
	while (from > 0 && !/\s/.test(field.text[from - 1]!)) from--;
	if (from === field.cursor) return;
	fieldApplyEdit(field, from, field.cursor, "", from);
}
