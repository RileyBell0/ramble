[
 {
  "name": "know",
  "description": "Something we took as so, from the source, from general knowledge, etc.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "key",
    "text",
    "rests_on",
    "about"
   ],
   "properties": {
    "key": {
     "type": "string",
     "description": "a short key of your own, unique within this read, so other learnings can be marked as resting on it. Using a key again replaces the learning made under it."
    },
    "text": {
     "type": "string",
     "description": "the learning, one sentence, in our own voice, understandable without the source."
    },
    "rests_on": {
     "type": "array",
     "description": "a list of what the learning came from directly.",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "on",
       "words"
      ],
      "properties": {
       "on": {
        "type": "string",
        "description": "one of: \"the source\", another learning's key, \"general knowledge\", or \"nothing in view\"."
       },
       "words": {
        "type": "array",
        "items": {
         "type": "string"
        },
        "description": "the words of the source the learning rests on, copied exactly (where appropriate), one span an entry (where we put it in our own words, the source's words we were drawing on). A learning's key, general knowledge and nothing in view take no words."
       }
      }
     }
    },
    "about": {
     "type": "array",
     "description": "the things this learning concerns, each named so it still says which thing it is without the source.",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "name",
       "kind"
      ],
      "properties": {
       "name": {
        "type": "string",
        "description": "the thing as the source has it, filled out from what the source says of it until it says which one."
       },
       "kind": {
        "type": "string",
        "description": "what kind of thing it is: a person, a place, an object, an event, an account, a document, a plan, or whatever it is."
       }
      }
     }
    },
    "corrects": {
     "type": "string",
     "description": "optional, on any learning: the key of an earlier learning of this read that this one put right or replaced, so a changed mind keeps both, joined."
    }
   }
  }
 },
 {
  "name": "doubt",
  "description": "Something we were unsure of, the source itself included.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "key",
    "text",
    "rests_on",
    "about",
    "went_with"
   ],
   "properties": {
    "key": {
     "type": "string",
     "description": "a short key of your own, unique within this read, so other learnings can be marked as resting on it. Using a key again replaces the learning made under it."
    },
    "text": {
     "type": "string",
     "description": "the learning, one sentence, in our own voice, understandable without the source."
    },
    "rests_on": {
     "type": "array",
     "description": "a list of what the learning came from directly.",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "on",
       "words"
      ],
      "properties": {
       "on": {
        "type": "string",
        "description": "one of: \"the source\", another learning's key, \"general knowledge\", or \"nothing in view\"."
       },
       "words": {
        "type": "array",
        "items": {
         "type": "string"
        },
        "description": "the words of the source the learning rests on, copied exactly (where appropriate), one span an entry (where we put it in our own words, the source's words we were drawing on). A learning's key, general knowledge and nothing in view take no words."
       }
      }
     }
    },
    "about": {
     "type": "array",
     "description": "the things this learning concerns, each named so it still says which thing it is without the source.",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "name",
       "kind"
      ],
      "properties": {
       "name": {
        "type": "string",
        "description": "the thing as the source has it, filled out from what the source says of it until it says which one."
       },
       "kind": {
        "type": "string",
        "description": "what kind of thing it is: a person, a place, an object, an event, an account, a document, a plan, or whatever it is."
       }
      }
     }
    },
    "corrects": {
     "type": "string",
     "description": "optional, on any learning: the key of an earlier learning of this read that this one put right or replaced, so a changed mind keeps both, joined."
    },
    "went_with": {
     "type": "string",
     "description": "what we went with, if anything."
    }
   }
  }
 },
 {
  "name": "jotted",
  "description": "A note about the source that we have no lean on either way.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "key",
    "text",
    "rests_on",
    "about"
   ],
   "properties": {
    "key": {
     "type": "string",
     "description": "a short key of your own, unique within this read, so other learnings can be marked as resting on it. Using a key again replaces the learning made under it."
    },
    "text": {
     "type": "string",
     "description": "the learning, one sentence, in our own voice, understandable without the source."
    },
    "rests_on": {
     "type": "array",
     "description": "a list of what the learning came from directly.",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "on",
       "words"
      ],
      "properties": {
       "on": {
        "type": "string",
        "description": "one of: \"the source\", another learning's key, \"general knowledge\", or \"nothing in view\"."
       },
       "words": {
        "type": "array",
        "items": {
         "type": "string"
        },
        "description": "the words of the source the learning rests on, copied exactly (where appropriate), one span an entry (where we put it in our own words, the source's words we were drawing on). A learning's key, general knowledge and nothing in view take no words."
       }
      }
     }
    },
    "about": {
     "type": "array",
     "description": "the things this learning concerns, each named so it still says which thing it is without the source.",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "name",
       "kind"
      ],
      "properties": {
       "name": {
        "type": "string",
        "description": "the thing as the source has it, filled out from what the source says of it until it says which one."
       },
       "kind": {
        "type": "string",
        "description": "what kind of thing it is: a person, a place, an object, an event, an account, a document, a plan, or whatever it is."
       }
      }
     }
    },
    "corrects": {
     "type": "string",
     "description": "optional, on any learning: the key of an earlier learning of this read that this one put right or replaced, so a changed mind keeps both, joined."
    }
   }
  }
 },
 {
  "name": "description",
  "description": "What the source is and what later work it would be good for, kept with it as a description of it.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "what_it_is",
    "good_for"
   ],
   "properties": {
    "what_it_is": {
     "type": "string",
     "description": "What the source is, in a sentence or two."
    },
    "good_for": {
     "type": "string",
     "description": "What later work it would be good for."
    },
    "about": {
     "type": "string",
     "description": "What the source is about, in a few words. A file's is given on it already, as its name: leave this out to keep that."
    },
    "identified_by": {
     "type": "object",
     "additionalProperties": {
      "type": "string"
     },
     "description": "what identifies the source, as names and values, such as a file's path or a web page's url. The names are yours to choose. What is known of the source already is given on it as attributes: leave those as they are, or give one again to change it. They are shown later as attributes on the source's memory, so a name has to be a plain word (letters, digits and underscores, starting with a letter) and cannot be one of these, which every memory carries for its own use: id, ref, handle, shown, day, from, or a name its ties are shown under.\n\n`id`, `ref`, `handle`: how a memory is pointed at while it is in view. They are given afresh each time, so one kept here would be mistaken for them.\n`shown`: how much of the memory is given at the time.\n`day`: when the work a memory is of was done.\n`from`: what an entry came from.\n`continued_by`, `corrects`, and the like: how a memory or an entry is tied to another."
    }
   }
  }
 }
]
