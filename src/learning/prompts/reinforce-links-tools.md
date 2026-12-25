[
 {
  "name": "link",
  "description": "Write down one link joining two or more things with handles.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "handles",
    "how"
   ],
   "properties": {
    "handles": {
     "type": "array",
     "items": {
      "type": "string"
     },
     "description": "the handles of the things it joins, as shown: two or more."
    },
    "how": {
     "type": "string",
     "description": "why these go together, and what in this turn shows it, each thing named so it still says which thing it is without the turn."
    }
   }
  }
 }
]
