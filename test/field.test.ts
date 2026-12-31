import { describe, expect, test } from "bun:test";
import {
	fieldApplyEdit,
	fieldBackspace,
	fieldDeleteWordBefore,
	fieldInsert,
	fieldMove,
	fieldUndo,
	newField,
} from "../src/field.ts";

describe("field", () => {
	test("inserts at the cursor and moves it", () => {
		const field = newField("");
		fieldInsert(field, "hello");
		fieldMove(field, -1);
		fieldInsert(field, "!");
		expect(field.text).toBe("hell!o");
		expect(field.cursor).toBe(5);
	});

	test("applies a Tern edit event", () => {
		const field = newField("hello world");
		fieldApplyEdit(field, 5, 11, " there", 11);
		expect(field.text).toBe("hello there");
		expect(field.cursor).toBe(11);
	});

	test("backspace keeps surrogate pairs whole", () => {
		const field = newField("a😀");
		fieldBackspace(field);
		expect(field.text).toBe("a");
	});

	test("deletes the previous word", () => {
		const field = newField("one two three");
		fieldDeleteWordBefore(field);
		expect(field.text).toBe("one two ");
	});

	test("undo restores the previous text and cursor", () => {
		const field = newField("base");
		fieldInsert(field, " more");
		fieldUndo(field);
		expect(field.text).toBe("base");
		expect(field.cursor).toBe(4);
	});
});
