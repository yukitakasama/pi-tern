/**
 * Minimal JSONL client for `pi --mode rpc`.
 *
 * Pi speaks one JSON record per line on stdout and accepts one command per
 * line on stdin (see pi's docs/rpc.md). Commands with an `id` get a
 * `response` record with the same id; everything else (session events,
 * extension UI requests) is passed to {@link PiRpcOptions.onMessage}.
 */

export interface PiRpcOptions {
	/** Extra arguments passed through to `pi` before `--mode rpc` (e.g. `--continue`, `--model`). */
	readonly args?: readonly string[];
	readonly cwd?: string;
	readonly onMessage?: (message: Record<string, any>) => void;
	readonly onStderr?: (text: string) => void;
	readonly onExit?: (code: number | null) => void;
}

export class PiRpc {
	readonly proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
	#encoder = new TextEncoder();
	#nextId = 0;
	#pending = new Map<string, { resolve: (msg: Record<string, any>) => void; reject: (error: Error) => void }>();
	#closed = false;
	#options: PiRpcOptions;
	#outBuffer = "";

	constructor(options: PiRpcOptions = {}) {
		this.#options = options;
		const command = ["pi", "--mode", "rpc", ...(options.args ?? [])];
		this.proc = Bun.spawn(command, {
			cwd: options.cwd ?? process.cwd(),
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
			env: { ...process.env, PI_TERN: "1" },
		}) as Bun.Subprocess<"pipe", "pipe", "pipe">;
		void this.#readStdout();
		void this.#readStderr();
		void this.proc.exited.then(code => {
			this.#closed = true;
			for (const waiter of this.#pending.values()) waiter.reject(new Error("pi exited"));
			this.#pending.clear();
			options.onExit?.(code);
		});
	}

	/** Send a command and resolve with its `response` record (success or not). */
	request(type: string, payload: Record<string, any> = {}, timeoutMs?: number): Promise<Record<string, any>> {
		const id = `r${++this.#nextId}`;
		const message = { id, type, ...payload };
		return new Promise((resolve, reject) => {
			this.#pending.set(id, { resolve, reject });
			if (!this.#write(message)) {
				this.#pending.delete(id);
				reject(new Error("pi stdin is closed"));
				return;
			}
			if (timeoutMs !== undefined) {
				const timer = setTimeout(() => {
					if (this.#pending.delete(id)) reject(new Error(`pi did not answer ${type} within ${timeoutMs}ms`));
				}, timeoutMs);
				timer.unref?.();
			}
		});
	}

	/** Send a record without waiting for a response. */
	notify(record: Record<string, any>): void {
		this.#write(record);
	}

	get closed(): boolean {
		return this.#closed;
	}

	async stop(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		for (const waiter of this.#pending.values()) waiter.reject(new Error("pi stopped"));
		this.#pending.clear();
		try {
			this.proc.stdin.end();
		} catch {
			// already closed
		}
		try {
			this.proc.kill();
		} catch {
			// already gone
		}
	}

	#write(record: Record<string, any>): boolean {
		if (this.proc.exitCode !== null) return false;
		try {
			this.proc.stdin.write(this.#encoder.encode(`${JSON.stringify(record)}\n`));
			return true;
		} catch {
			return false;
		}
	}

	async #readStdout(): Promise<void> {
		const reader = this.proc.stdout.getReader();
		const decoder = new TextDecoder();
		let buffer = "";
		try {
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				let index: number;
				while ((index = buffer.indexOf("\n")) !== -1) {
					let line = buffer.slice(0, index);
					buffer = buffer.slice(index + 1);
					if (line.endsWith("\r")) line = line.slice(0, -1);
					if (!line.trim()) continue;
					let message: Record<string, any>;
					try {
						message = JSON.parse(line);
					} catch {
						continue;
					}
					this.#dispatch(message);
				}
			}
		} catch {
			// the pipe closed
		} finally {
			reader.releaseLock();
		}
	}

	async #readStderr(): Promise<void> {
		const reader = this.proc.stderr.getReader();
		const decoder = new TextDecoder();
		try {
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				const text = decoder.decode(value, { stream: true });
				if (text) this.#options.onStderr?.(text);
			}
		} catch {
			// the pipe closed
		} finally {
			reader.releaseLock();
		}
	}

	#dispatch(message: Record<string, any>): void {
		if (message.type === "response" && typeof message.id === "string") {
			const waiter = this.#pending.get(message.id);
			if (waiter) {
				this.#pending.delete(message.id);
				waiter.resolve(message);
				return;
			}
		}
		this.#options.onMessage?.(message);
	}
}
