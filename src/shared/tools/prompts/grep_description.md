Search file contents using ripgrep's regular expression syntax or literal text matching. Use it to locate specific code, symbols, or text patterns, and narrow searches with `path` or `include`. Returns matching file paths, line numbers, and line previews.

pattern: Regular expression or literal text to match in file contents.
path: File or directory to search. Defaults to the current working directory.
include: Glob pattern to filter files (for example, "*.js" or "*.{ts,tsx}")
literal: Treat `pattern` as exact text instead of a regular expression (default: false).
caseSensitive: Use case-sensitive matching (default: true).
limit: Maximum number of matching lines to return (default: {{limit}})
