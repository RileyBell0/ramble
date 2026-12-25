[
  {
    "name": "link",
    "description": "One link: how a learning stands to something already there.",
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "learning",
        "to",
        "why",
        "as"
      ],
      "properties": {
        "learning": {
          "type": "string",
          "description": "the learning this is for, by its handle (R1, R2 ...)"
        },
        "to": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "what the learning stands to, by handle: an entry (E2), a memory as a whole (M3) or another of this turn's learnings (R2); several where it stands to several; name the entries whenever the link turns on particular ones; an empty list only for no link at all"
        },
        "why": {
          "type": "string",
          "description": "why, in one sentence someone who never saw the turn could follow"
        },
        "as": {
          "type": "string",
          "enum": [
            "append",
            "echo",
            "changed",
            "changed_by",
            "settles",
            "continues",
            "differs",
            "exception",
            "other"
          ],
          "description": "which kind of link this is. `append`: Append: the learning belongs with a memory it's about, or adds to particular entries or another learning; `echo`: The learning repeats what's already said, however it's worded; `changed`: Update: it held one way and now holds another, and the learning is how it holds now; `changed_by`: Update the other way round: the learning is how it held before, and what it stands to is how it holds now; `settles`: the learning answers or settles something that was left open, doubted or assumed; `continues`: the learning takes further something that was left open, doubted or assumed, and leaves it open; `differs`: A different account: the two differ, and both still hold; `exception`: An exception to something that still generally holds; `other`: Anything else: a link no other kind can say, a kind we're missing, or no link at all."
        },
        "adds": {
          "type": "string",
          "description": "for `append`: what the learning says that the entries or learning it's appended to don't (leave out for a memory as a whole)"
        },
        "general": {
          "type": "string",
          "enum": [
            "the learning",
            "the other side"
          ],
          "description": "for `exception`: which of the two is the general one"
        },
        "how": {
          "type": "string",
          "description": "for `other`: how they stand, or why the learning links to nothing, in your words"
        }
      }
    }
  }
]
