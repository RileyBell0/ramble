# Code style
How this TypeScript project is written.

## Names
- **camelCase** for functions, methods, variables, parameters and the fields of types the code passes around;
  **PascalCase** for classes, interfaces and type aliases; **UPPER_SNAKE** for module-level constants; files and
  folders **kebab-case**.
- **Wire formats keep their spelling**, whatever it is: SQL column names and the row types read from the store, JSON
  records written or read (call-log entries, records on disk), prompt template fields (`{{memory}}`), tool names, tool
  specs and tool-call arguments, config keys (TOML). Where a camelCase object in code becomes one of these, convert it
  in one named place, never ad hoc.

## Shapes
- Data is an `interface` (`readonly` fields where it never changes) and object literals; defaults with spread
  (`{ ...DEFAULTS, ...given }`) or a small `makeX(given)` where defaults are many. A `class` only where there is
  behaviour or state.
- One trailing options object for optional parameters.
- `Map` where keys are data (ids, paths); plain objects where keys are a fixed set of names.
- Errors: classes named for what went wrong (`RefusedError`, `TooLongError`), extending `Error`.
- Equality and order as TypeScript does them: `===`, `Array.prototype.includes`, `.toSorted(compare)` with an explicit
  comparator, `structuredClone`; truthiness as TypeScript tests it (`xs.length > 0`, `s !== ""`, `x != null`).
- Async: model calls are `async`. File reads in tools and fixtures may be sync.
- Comments: TSDoc on what is exported (what it is, what it is for); a line comment where the why is not obvious.
  Present tense: what the code does and why it has to be so, not its history.

## Function bodies
A function reads as a few logical blocks, top to bottom:
- **One blank line between blocks**, none inside one. A block is one step: gather the inputs, make the call, shape the
  result, write it. After a closing `}` of an `if` or loop that ends a step, a blank line.
- **A short label comment on a block** where the function has several steps, or a line saying why where it isn't
  obvious. Not on every block, and never restating the code.
- **Braces on every `if`, `else` and loop body** (biome's `useBlockStatements`); early returns and guard clauses
  first (`if (x === null) { return null; }`), then the main path unindented.
- **A value chosen, not assigned in branches:** a conditional expression rather than `let` and assignment in an
  `if`; optional chaining and `??` rather than a temporary and a test.
- **Destructure what is used.**
- **Names say the role**; no one- or two-letter names except a short lambda's parameter or a loop index.
- **Long calls wrapped one argument or field a line** (biome does this past 120 columns: let it).
- **A function that does several things is split** where a block has a name of its own (a private method or a local
  function), not left as one long body; a function of more than about 40 lines is a sign.

## Types without `as`
No `as` casts in `src/` or `tools/` (`as const` is fine), no `any` and no non-null assertion (`x!`), unless its
line gives the reason in a `// cast:` comment. What a cast hid gets a type:
- **A record read from outside** (a model's JSON, a file, a store row, a record another part wrote) is parsed once at
  the edge: a zod schema (`Schema.parse(x)`, or `safeParse` where a bad value is handled) or a small type guard
  (`function isX(x: unknown): x is X`). Past the edge the code works on the typed value.
- **A `Record<string, unknown>` passed around** becomes an `interface` for the shape it has (its fields keep
  the wire spelling); `Record<string, unknown>` stays only where the keys are truly open.
- **Narrowing** in place of a cast: `typeof`, `in`, `Array.isArray`, `instanceof`, a guard; a test for `undefined` (or a
  default with `??`) in place of `xs[i] as T`.
- **Indexing is checked** (`noUncheckedIndexedAccess`): `xs[i]`, `record[key]` and a match's groups may be `undefined`.
  Test it, destructure it, or default it with `??` where a default is what the code means.
- **`satisfies`** where an object literal must fit a type but keep its own (`{ ... } satisfies Partial<Config>`).
- A cast left on purpose (a library's type that is wrong, a test-only seam) says why on its line: `// cast: ...`.
Tests may cast where they build a deliberately bad input or a partial fixture.

## What prints text the model reads, or the store keeps
JSON is `JSON.stringify`, `sortedJson` (`lib/json.ts`) where the text must be canonical; a value quoted in a text is
quoted as JSON; a model's JSON value is read as its type, an empty one as not given.

## Libraries
Bun's built-ins first (`bun:sqlite`, `Bun.file`, `Bun.Glob`, `bun test` with `mock.module`); then a
well-supported package where it makes code plainly shorter or clearer: commander for CLIs, zod for input that is
parsed (config, records). Nothing else without saying why in the commit.

## Checks
`bun run check` runs the lint and format check (biome), the type checks and every test. `bun run format` formats.
