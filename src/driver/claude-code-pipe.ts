/** Run by Claude Code as its tool server: passes what each says to the other, between its own pipes and the harness's
 * socket (its one argument), where the tools are (`claude-code.ts`). */

const socket = await Bun.connect({
  unix: process.argv[2] ?? "",
  socket: {
    data: (_, bytes) => void process.stdout.write(bytes),
    close: () => process.exit(0),
  },
});
for await (const bytes of Bun.stdin.stream()) {
  socket.write(bytes);
}
process.exit(0);

export {};
