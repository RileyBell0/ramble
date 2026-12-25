[
 {
  "name": "surface",
  "description": "Surface one thing worth keeping for later work.",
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
     "description": "the handle of what's worth keeping, as shown."
    },
    "why": {
     "type": "string",
     "description": "what makes it worth keeping, quickly, in words someone who never saw the turn could follow."
    }
   }
  }
 }
]
