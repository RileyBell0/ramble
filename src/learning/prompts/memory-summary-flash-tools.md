[
  {
    "name": "summarise",
    "description": "This memory's summary, kept beside it for later work, given whole in one call.",
    "parameters": {
      "type": "object",
      "properties": {
        "summary": {
          "type": "string",
          "description": "A brief summary: what stays of what the memory holds."
        },
        "gist": {
          "type": "string",
          "description": "The general gist of that summary."
        },
        "line": {
          "type": "string",
          "description": "That gist in one line."
        },
        "may_help_with": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "What later messages this memory may help with: a few, each as such a message might put it. This part is how the memory gets found."
        }
      },
      "required": [
        "summary",
        "gist",
        "line",
        "may_help_with"
      ]
    }
  }
]
