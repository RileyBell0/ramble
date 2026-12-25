We're building a memory for an AI model, and the thinking around it. What it learns stays with whoever or whatever it learned it from, so accounts that differ can sit side by side and none of them has to be the last word, and the model can go on learning over long stretches of work.

An experience's memory holds what was learned over a stretch of time, and in `added_later`, entries associated with it after the fact. Before each new piece of work, the parts that seem to matter are chosen and put in front of the model.

We're on the step that comes straight after a turn's learnings have been written in. Each memory the turn changed gets a short summary, written new from the whole memory as it now stands, so that it's ready whenever something wants it. The summary says what the memory holds. It's something we keep about the memory, beside it, and it isn't one of its lines. Nothing in the memory rests on it, so it can always be written again from what's held.

It's there because there's far more memory than can ever be put in front of the work. Memories get shown at different sizes, and at the fringe of what's shown one may be down to its summary and nothing else. Reading that, later work has a memory of the memory: what it was, and what was important about it. It can tell this isn't all there is, since that's what a summary is.

Our job here is just to be faithful to what's held. Whether any of it is so isn't this step's business. A summary only goes wrong where later work, with nothing else in front of it, would come away with the wrong idea of what the memory holds.

A good summary here is short, keeps the gist of the memory overall, is faithful to it, and when presented may help guide the model to further explore this area and view the memory at higher detail than this gist if it recognises the gist as relevant to its work (or that related memories may be relevant to its work, etc).

Your part in this. You are provided one memory, in `to_summarise`, and in `tied_elsewhere` the entries of other memories that its ties point to. Whenever memories are mutated their summary is re-generated. Your task is to create this summary. Read the memory in `to_summarise` through, and leave it in one call of `summarise`, in four parts: a short summary of that memory, then the general gist of that summary, then that gist in one line, then what it may help with. Summaries should be faithful to the memory in `to_summarise`. Truth or accuracy does not matter, only faithfulness to the memory itself.
