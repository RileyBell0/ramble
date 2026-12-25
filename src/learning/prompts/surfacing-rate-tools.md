[
 {
  "name": "rate",
  "description": "Say whether later work would want one surfaced thing to keep coming up.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "item",
    "keep_coming_up",
    "why"
   ],
   "properties": {
    "item": {
     "type": "string",
     "description": "the item's handle, as shown (I1, I2 ...)."
    },
    "keep_coming_up": {
     "type": "string",
     "enum": [
      "definitely",
      "probably",
      "not really",
      "no"
     ],
     "description": "would later work want it to keep coming up?"
    },
    "why": {
     "type": "string",
     "description": "in a few words, why."
    }
   }
  }
 }
]
