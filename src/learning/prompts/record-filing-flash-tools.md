[
 {
  "name": "file",
  "description": "The filing of this stretch's jottings, given whole: any offshoots created, each with the jottings that reside in it, then every other jotting.",
  "parameters": {
   "type": "object",
   "additionalProperties": false,
   "required": [
    "offshoots",
    "jottings"
   ],
   "properties": {
    "offshoots": {
     "type": "array",
     "description": "the offshoots or aspects created in this step, each a new memory adjacent and linked to one or more memories; none where none is created.",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "from",
       "name",
       "kind",
       "attributes",
       "jottings"
      ],
      "properties": {
       "from": {
        "type": "array",
        "minItems": 1,
        "description": "the memory it comes from, by its handle as shown in `<provided>`; occasionally more than one.",
        "items": {
         "type": "string"
        }
       },
       "name": {
        "type": "string",
        "description": "what it is called, in a few words."
       },
       "kind": {
        "type": "string",
        "description": "a word or two for what kind of thing it is."
       },
       "attributes": {
        "type": "array",
        "description": "any XML attributes you see fit to add to it, each a name and a value. They are set once, here, and stay as they are for as long as the memory lasts, so not a `status` or anything else that will change.",
        "items": {
         "type": "object",
         "additionalProperties": false,
         "required": [
          "name",
          "value"
         ],
         "properties": {
          "name": {
           "type": "string"
          },
          "value": {
           "type": "string"
          }
         }
        }
       },
       "jottings": {
        "type": "array",
        "description": "the jottings that reside in this offshoot, each given as any jotting is.",
        "items": {
         "type": "object",
         "additionalProperties": false,
         "required": [
          "about",
          "resides",
          "jotting",
          "began",
          "learned",
          "ended",
          "rests_on",
          "kind"
         ],
         "properties": {
          "about": {
           "type": "array",
           "description": "the things this jotting concerns, each named so it still says which thing it is without the stretch; a source the work read, by its handle, where the jotting says something of the source itself.",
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
              "description": "the thing as the stretch has it, filled out from what the stretch says of it until it says which one; for a source the work read, its handle as shown."
             },
             "kind": {
              "type": "string",
              "description": "a word or two for what kind of thing it is: a file, a person, and so on."
             }
            }
           }
          },
          "resides": {
           "type": "array",
           "description": "the memories this jotting resides in, each by its handle: as shown in `<provided>` (M1, S1, T1, C1, and so on), this stretch's own among them where it belongs there; inside an offshoot, any other memories it resides in too.",
           "items": {
            "type": "string"
           }
          },
          "jotting": {
           "type": "string",
           "description": "the jotting, copied exactly from `<jotted>`."
          },
          "began": {
           "type": "string",
           "description": "a few words quoted exactly from wherever the stretch began, enough to find the place again"
          },
          "learned": {
           "type": "string",
           "description": "a few words quoted exactly from the agent's working in `<learning_from>`, where the jotting itself happened, enough to find the place again"
          },
          "ended": {
           "type": "string",
           "description": "a few words quoted exactly from the agent's working in `<learning_from>`, where the stretch ended, enough to find the place again"
          },
          "rests_on": {
           "type": "array",
           "description": "what the jotting came from directly: usually the entry or entries it was derived from, and so on.",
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
              "description": "one thing: a handle as it is shown in `<provided>`, or general knowledge."
             },
             "words": {
              "type": "array",
              "items": {
               "type": "string"
              },
              "description": "the words in that thing the jotting rests on, copied exactly, one span an entry; general knowledge takes none."
             }
            }
           }
          },
          "kind": {
           "type": "string",
           "description": "a word for what kind of jotting it is, if one fits; empty if none does."
          }
         }
        }
       }
      }
     }
    },
    "jottings": {
     "type": "array",
     "description": "every jotting that resides in no offshoot created in this step.",
     "items": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "about",
       "resides",
       "jotting",
       "began",
       "learned",
       "ended",
       "rests_on",
       "kind"
      ],
      "properties": {
       "about": {
        "type": "array",
        "description": "the things this jotting concerns, each named so it still says which thing it is without the stretch; a source the work read, by its handle, where the jotting says something of the source itself.",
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
           "description": "the thing as the stretch has it, filled out from what the stretch says of it until it says which one; for a source the work read, its handle as shown."
          },
          "kind": {
           "type": "string",
           "description": "a word or two for what kind of thing it is: a file, a person, and so on."
          }
         }
        }
       },
       "resides": {
        "type": "array",
        "description": "the memories this jotting resides in, each by its handle: as shown in `<provided>` (M1, S1, T1, C1, and so on), this stretch's own among them where it belongs there; inside an offshoot, any other memories it resides in too.",
        "items": {
         "type": "string"
        }
       },
       "jotting": {
        "type": "string",
        "description": "the jotting, copied exactly from `<jotted>`."
       },
       "began": {
        "type": "string",
        "description": "a few words quoted exactly from wherever the stretch began, enough to find the place again"
       },
       "learned": {
        "type": "string",
        "description": "a few words quoted exactly from the agent's working in `<learning_from>`, where the jotting itself happened, enough to find the place again"
       },
       "ended": {
        "type": "string",
        "description": "a few words quoted exactly from the agent's working in `<learning_from>`, where the stretch ended, enough to find the place again"
       },
       "rests_on": {
        "type": "array",
        "description": "what the jotting came from directly: usually the entry or entries it was derived from, and so on.",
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
           "description": "one thing: a handle as it is shown in `<provided>`, or general knowledge."
          },
          "words": {
           "type": "array",
           "items": {
            "type": "string"
           },
           "description": "the words in that thing the jotting rests on, copied exactly, one span an entry; general knowledge takes none."
          }
         }
        }
       },
       "kind": {
        "type": "string",
        "description": "a word for what kind of jotting it is, if one fits; empty if none does."
       }
      }
     }
    }
   }
  }
 }
]
