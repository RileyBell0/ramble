[
 {
  "name": "create_memory",
  "description": "Create a memory, with the listed entries linked to it.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "name",
    "kind",
    "about",
    "why"
   ],
   "properties": {
    "handle_new": {
     "type": "string",
     "description": "a short handle of your own for the memory, to name it by in this look (N1, N2 ...); left out, one is given in the reply"
    },
    "name": {
     "type": "string",
     "description": "what the memory is called, in a few words. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "kind": {
     "type": "string",
     "description": "what kind of memory this is, in a word or two (file, topic, experience, etc.). The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "about": {
     "type": "string",
     "description": "what the memory is of, in a sentence someone who never saw this memory could follow. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "handles": {
     "type": "array",
     "items": {
      "type": "string"
     },
     "description": "the entries to link to it, by handle (E3, E7 ...); may be left out, and entries linked to it later with `link`"
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "merge_memories",
  "description": "Merge several memories into one memory.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handles",
    "name",
    "kind",
    "about",
    "why"
   ],
   "properties": {
    "handles": {
     "type": "array",
     "items": {
      "type": "string"
     },
     "description": "the memories to merge, by handle (M2, M5 ...) or a handle from `create_memory` (N1)"
    },
    "name": {
     "type": "string",
     "description": "what the one memory is called, in a few words. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "kind": {
     "type": "string",
     "description": "what kind of memory this is, in a word or two (file, topic, experience, etc.). The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "about": {
     "type": "string",
     "description": "what the one memory is of, in a sentence someone who never saw these memories could follow. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "rename_memory",
  "description": "Rename a memory.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle",
    "name",
    "why"
   ],
   "properties": {
    "handle": {
     "type": "string",
     "description": "the memory, by its handle (M4) or a handle from `create_memory` (N1)"
    },
    "name": {
     "type": "string",
     "description": "what the memory is called now, in a few words. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "kind": {
     "type": "string",
     "description": "the memory's kind, if it is to change, in a word or two (file, topic, experience, etc.); left out, it keeps its kind. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "about": {
     "type": "string",
     "description": "what the memory is of now, if that is to change, in a sentence someone who never saw this memory could follow; left out, it stays as it is. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "delete_memory",
  "description": "Delete a memory.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle",
    "why"
   ],
   "properties": {
    "handle": {
     "type": "string",
     "description": "the memory, by its handle (M4) or a handle from `create_memory` (N1)"
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "link",
  "description": "Link entries and memories to each other.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle_from",
    "handle_to",
    "why"
   ],
   "properties": {
    "handle_from": {
     "type": "string",
     "description": "what the link runs from: an entry or a memory, by its handle (E3, M2), or a handle from `create_memory` (N1)"
    },
    "handle_to": {
     "type": "string",
     "description": "what it runs to: an entry or a memory, by its handle (E5, M2), or a handle from `create_memory` (N1)"
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "as": {
     "type": "string",
     "enum": [
      "adds_to",
      "changes",
      "settles",
      "continues",
      "differs",
      "exception_to",
      "corrects",
      "links_to"
     ],
     "description": "for a link to another entry: which kind of link it is. `adds_to`: the entry adds to the other; `changes`: it held one way and now holds another, and the entry is how it holds now; `settles`: the entry answers or settles something the other left open, doubted or assumed; `continues`: the entry takes further something the other left open, doubted or assumed, and leaves it open; `differs`: a different account: the two differ, and both still hold; `exception_to`: the entry is an exception to the other, which still generally holds; `corrects`: the entry corrects the other; `links_to`: anything else."
    },
    "how": {
     "type": "string",
     "description": "for `links_to`: how the two stand, in your words. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "unlink",
  "description": "Unlink entries and memories from each other.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle_from",
    "handle_to",
    "why"
   ],
   "properties": {
    "handle_from": {
     "type": "string",
     "description": "what the link runs from: an entry or a memory, by its handle (E3, M2), or a handle from `create_memory` (N1)"
    },
    "handle_to": {
     "type": "string",
     "description": "what it runs to: an entry or a memory, by its handle (E5, M2), or a handle from `create_memory` (N1)"
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence someone who never saw the memory could follow. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "move_entry",
  "description": "Move an entry from one memory to another.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle",
    "handle_from",
    "handle_to",
    "why"
   ],
   "properties": {
    "handle": {
     "type": "string",
     "description": "the entry, by its handle (E3)"
    },
    "handle_from": {
     "type": "string",
     "description": "the memory it moves from, by its handle (M2) or a handle from `create_memory` (N1)"
    },
    "handle_to": {
     "type": "string",
     "description": "the memory it moves to, by its handle (M4) or a handle from `create_memory` (N1)"
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "change_entry",
  "description": "Change an entry's text.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle",
    "text",
    "why"
   ],
   "properties": {
    "handle": {
     "type": "string",
     "description": "the entry, by its handle (E3)"
    },
    "text": {
     "type": "string",
     "description": "the entry's text, as the work would say it of itself, understandable without this turn. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "kind": {
     "type": "string",
     "description": "the entry's kind, if it is to change: one of the kinds entries here carry (noted, worked out, assumed, unsure, decided, left open, etc.); left out, it keeps its kind"
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "split_entry",
  "description": "Split an entry in a memory into several entries that stand for it there, each with its own text.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle_in",
    "handle",
    "parts",
    "why"
   ],
   "properties": {
    "handle_in": {
     "type": "string",
     "description": "the memory it is split in, by its handle (M4); in any other memory that holds it, the entry is as it was"
    },
    "handle": {
     "type": "string",
     "description": "the entry, by its handle (E3)"
    },
    "parts": {
     "type": "array",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "text"
      ],
      "properties": {
       "text": {
        "type": "string",
        "description": "this part's text, as the work would say it of itself, understandable without this turn. The text in this field must not contain any handles (M1, E1, etc.)."
       },
       "kind": {
        "type": "string",
        "description": "this part's kind, if it differs from the entry's"
       }
      }
     },
     "description": "the entries it is split into, as many as there are; each is given a handle in the reply, to link by"
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "collapse_entries",
  "description": "Collapse several entries in a memory into one entry that stands for them there.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle_in",
    "handles",
    "text",
    "why"
   ],
   "properties": {
    "handle_in": {
     "type": "string",
     "description": "the memory they are collapsed in, by its handle (M4); in any other memory that holds them, the entries are as they were"
    },
    "handles": {
     "type": "array",
     "items": {
      "type": "string"
     },
     "description": "the entries, by handle (E3, E7 ...)"
    },
    "text": {
     "type": "string",
     "description": "the one entry's text, as the work would say it of itself, understandable without this turn; it is given a handle in the reply, to link by. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "kind": {
     "type": "string",
     "description": "the one entry's kind; left out, it keeps the kind the entries share"
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "fade_entry",
  "description": "Forget an entry in a memory, or take the forgetting back.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle",
    "handle_in",
    "how_far",
    "why"
   ],
   "properties": {
    "handle": {
     "type": "string",
     "description": "the entry, by its handle (E3)"
    },
    "handle_in": {
     "type": "string",
     "description": "the memory it is forgotten in, by its handle (M4); in any other memory that holds it, the entry is as it was"
    },
    "how_far": {
     "type": "string",
     "enum": [
      "forgotten",
      "none"
     ],
     "description": "\"forgotten\" (still held, and no longer shown with that memory) or \"none\" (no longer forgotten there)."
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "gist_entries",
  "description": "Turn entries, or all a memory holds, into their gist: one lossy entry that stands for them in a memory.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle_in",
    "text",
    "why"
   ],
   "properties": {
    "handle_in": {
     "type": "string",
     "description": "the memory the gist stands in, by its handle (M4)"
    },
    "handles": {
     "type": "array",
     "items": {
      "type": "string"
     },
     "description": "the entries it is the gist of, by handle (E3, E7 ...); left out, every entry that memory holds"
    },
    "text": {
     "type": "string",
     "description": "the gist: what is worth keeping of them, as the work would say it of itself, understandable without this turn. It is lossy: what is inconsequential is left out. The text in this field must not contain any handles (M1, E1, etc.)."
    },
    "kind": {
     "type": "string",
     "description": "the gist's kind; left out, it keeps the kind the entries share"
    },
    "dated": {
     "type": "string",
     "enum": [
      "the entries",
      "now"
     ],
     "description": "when the gist is dated: \"the entries\" (the time the latest of them was learned) or \"now\"; left out, the entries."
    },
    "why": {
     "type": "string",
     "description": "why, in one sentence. The text in this field must not contain any handles (M1, E1, etc.)."
    }
   }
  }
 },
 {
  "name": "explore",
  "description": "Explore around a memory: shows it in full, with all its entries, and the memories linked around it by name and summary.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handle"
   ],
   "properties": {
    "handle": {
     "type": "string",
     "description": "the memory, by its handle (M4)"
    }
   }
  }
 }
]
