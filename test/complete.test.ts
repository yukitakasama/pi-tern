import { describe, expect, test } from "bun:test";
import { allCommands, matchCommands, slashContext } from "../src/complete.ts";

describe("slash completion", () => {
	test("only a lone /token before the caret starts completion", () => {
		expect(slashContext("/", 1)).toEqual({ prefix: "/", from: 0 });
		expect(slashContext("/mo", 3)).toEqual({ prefix: "/mo", from: 0 });
		expect(slashContext("  /mod", 6)).toEqual({ prefix: "/mod", from: 2 });
		expect(slashContext("hello /mo", 9)).toBeUndefined();
		expect(slashContext("/model x", 8)).toBeUndefined();
		expect(slashContext("", 0)).toBeUndefined();
	});

	test("prefix, substring, subsequence and description matches are ranked", () => {
		const commands = allCommands([]);
		expect(matchCommands(commands, "/mo")[0]?.name).toBe("/model");
		expect(matchCommands(commands, "/cmpt").map(c => c.name)).toContain("/compact");
		expect(matchCommands(commands, "/stop").map(c => c.name)).toContain("/abort");
		expect(matchCommands(commands, "/zzzz")).toEqual([]);
	});

	test("pi commands are deduplicated against pi-tern's own", () => {
		const commands = allCommands([
			{ name: "model", description: "pi's model command" },
			{ name: "fix-tests", description: "Fix failing tests", source: "prompt" },
		]);
		expect(commands.filter(c => c.name === "/model")).toHaveLength(1);
		expect(commands.find(c => c.name === "/model")?.description).toBe("Switch model");
		expect(commands.find(c => c.name === "/fix-tests")?.icon).toBe("prompt");
	});
});
