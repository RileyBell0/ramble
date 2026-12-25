[
 {
  "name": "holds",
  "description": "A learning the source bears out, kept as it is.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "key",
    "why"
   ],
   "properties": {
    "key": {
     "type": "string",
     "description": "the learning's key, as the first read gave it."
    },
    "why": {
     "type": "string",
     "description": "what in the source bears it out: its words, and briefly how."
    }
   }
  }
 },
 {
  "name": "drop",
  "description": "A learning nothing in the source bears out, set aside.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "key",
    "why"
   ],
   "properties": {
    "key": {
     "type": "string",
     "description": "the learning's key, as the first read gave it."
    },
    "why": {
     "type": "string",
     "description": "what the learning says that the source doesn't bear out, and what you looked at."
    }
   }
  }
 },
 {
  "name": "unclear",
  "description": "A learning you can't settle either way, kept as it is.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "key",
    "note"
   ],
   "properties": {
    "key": {
     "type": "string",
     "description": "the learning's key, as the first read gave it."
    },
    "note": {
     "type": "string",
     "description": "what is unclear, and what in the source pulls each way. Read by those looking after the memory; it never travels with the learning."
    }
   }
  }
 }
]
