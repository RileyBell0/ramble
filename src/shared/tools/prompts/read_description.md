Read the contents of a file or directory. Each text line is prefixed by its 1-based line number as L<line>| <content>. The prefix is for reference and is not part of the file content. Directory entries are returned one per line. Use offset and limit to read large files or directories in sections. Prefer one larger read over many small slices, and use grep to find specific content in large files.

path: File or directory to read
offset: The line or directory entry to start reading from (1-based)
limit: The maximum number of lines or directory entries to read (defaults to and capped at {{limit}})
