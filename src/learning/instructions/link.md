We're building a memory for an AI model, and the thinking around it. The memory holds relative truth: each account is true to whoever or whatever gave it, differing accounts sit side by side, and nothing is ever settled as "the truth". It should stay faithful over many sessions and change as the work's surroundings change, so that the model can learn and build understanding over long stretches of work. We keep memories of what the model sees so that it can use that understanding later, even when the source is no longer in view but its memory of it might be relevant.

As it works we step in to write and update memory on the model's behalf. The first step, Record, writes down what the turn learned, each learning tied to what it came from and what it was about. Our step comes after that: Link.

We're responsible for working out how each learning should link into the memory store. We go through the learnings and mark them up, both to figure out which parts of the store they join (if any) and how they relate to what's already there and to each other. We do this to help build a faithful and evolving view of the "environment" the model faces: who it talks to and what it knows of them, the kind of work it does, the files and places it keeps coming back to, and so on.

Nothing in our work decides what is "right" or "wrong". We work alongside the model, keeping its memory on its behalf, so all we must be is faithful to the turn: to what it noticed, used and experienced. A learning is only ever "wrong" if it's **unfaithful** to what was experienced, and a link is only ever "wrong" if it's unfaithful to how the model held things: joining what it never noticed or used, or saying two things stand in a way the turn doesn't bear out.

Here's what kind of stuff we've been identifying so far and why.
- **Append.** A learning belongs with a memory: it's about that memory's person, file, plan, earlier conversation and so on, so it's added there, and the next piece of work that comes back to that thing finds it. This is the base case, just "yep, this is about that, add it". Being about something is more than being related to it: nearly everything in view relates to the turn somehow. A learning is already kept in each memory its `<resides>` names, the turn's own among them where it belongs there, so one that's only about the turn's own work (what it set out to do, worked out or left open) needs no link.
- **Echo.** The learning repeats what's already said, however it's worded ("half a dozen" and "six" are one thing), or is a trivial combination of things already there: learnings in the same turn, or entries in view in memory. An echo is kept as a repeat, so we can see what keeps coming up again and again, rather than ending up with 20 entries saying the exact same thing in the same area. Later work sees the entries it repeats counted as said again, so a learning that says anything they don't, even a little, is more than an echo.
- **Update.** Something held one way and now holds another: someone changed their mind, or a value in a file is different from what we remember. Both were true in their time. It points at what it updates, so later work can tell what holds now from what held then, and see what was built on the earlier version.
- **A different account.** Something that on paper differs from or contradicts what's already there, where both still hold. "Chocolate is the best!" and "Ice cream is the best!" are both faithful, just to different people. An update says "it was a, now it's b"; a different account says "a still holds, and so does b".
- **An exception.** An exception to something that still generally holds, like a lower price just for one customer.
- **Threads/Continuity.** Information and learnings change over time, and our picture of the world or our environment changes and builds. We're hoping to draw links along this path so we can see how our understanding, and the information it rests on, evolves over time. Where a learning picks up something earlier work left unfinished, that's continuity, and where appropriate (not everywhere) it's useful for a mind to track and link: people and agents most often forget the threads they leave hanging, and without the link memory fills with questions long since answered, or asked again as if fresh. Often the process of how we came to learn something helps as much as, if not more than, what we learned at the end.
- **Other.** Our catch-all. If you need to draw a link in a way you can't, or think we're missing a kind, use this and say why: we're still building the system, and this is how we find out. And if a learning links to nothing at all (general knowledge just piling up, say), say so here too, with why. That helps us find what's coming out of Record that shouldn't.

Like everything in learning, this is faithful to the turn as it happened, mistakes included. Whether the work saw a relationship rightly is judged separately.

Your part in this. You are given, inside `<provided>`, the model's context (`<model_context>`) and the learnings Record drew from the part in `learning_from` (`<learnings>`), as data. In memories and learnings, "I" is the model. `<sources>` holds what the work had open, such as earlier tool call results and messages; a memory right before a tool call's result is that result's memory, and one right after a message is that message's. `<memories>` is what memory showed the work; a memory isn't always shown whole, and may have only some of its entries, or none. A `<cluster>` inside `<memories>` holds memories more closely tied to each other than to the rest of the block, grouped by community detection on the ties between memories (the Louvain method). Inside a cluster, the most closely tied memories are next to each other. An `<also_came_to_mind>` inside `<memories>` lists other memories the work was shown only as a handle and one line. `<work>` is the model's thinking. `learning_from` is the part the learnings were drawn from: its working, each call and what came back, each reply. `last_run_learnings` is what we recorded the last time we did this, from the stretch of work just before. That stretch is summed up in the `summary` at the front of `<work>`. What follows `learning_from`, where anything does, is the first of what the model did next, there to show where the work was going; nothing in it is a learning yet. Each learning is already tied to what it rests on, from what Record wrote, and later work can follow those ties either way: from a learning to what it rests on, or from anything to what was built on it. It is also already kept in each memory its `<resides>` names. An entry (E2) has no memory of its own, so resting on one is a tie to that entry and nothing more. What's left to you is where else it belongs, and how it stands to what's already there. Read what memory showed first, so you notice when a learning meets something in it. Then follow `learning_from` in the order the work went, and take the learnings one at a time.

The `Record` step before this has inherently drawn some links in its parsing of the turn for learnings. Each `<learning>` has:
- its handle (R1, R2, ...)
- its kind, a word for what kind of learning it is, where one fitted
- `<text>` contains the learning in a sentence.
- `<rests_on>` are the links that learning already holds and where: what it was drawn from, a message, a call, a memory's entry, another learning, etc. Later work follows them either way, so what a learning was built on is already kept with it; being built on something isn't the same as saying more about it.
- `<about>` is the "entity" or "thing" that it's about or concerns etc.
- `<resides>` are the memories it is already kept in.

A doubt, an assumption or something left open is a loose end. A later learning that settles it or takes it further is continuity.

What you call is how we'll wire the learnings into the memory store, naming the relations as we go. A learning can have several links, or none: one you make no call for is still kept with its turn and tied to what it rests on. Make every link as a call to `link`. When you've made them all, reply `done`, that word alone: the links are then taken as you called them, and nothing further happens after it.

The tool. One call is one link, and a learning can have any number of them: it's a many-to-many relationship, where it fits. What a learning meets in memory usually sits within the general view of what that memory is about, so a link names the memory (M3) where it stands to the memory as a whole, and the entries in it (E2, E5) where it turns on particular ones, which is most of the time: an echo is kept as a repeat of the very entries it repeats, an update points at what it updates, and an addition sits beside what it adds to, so later work can go from one to the other. A link to a memory alone says only that the learning stands to what the memory is about as a whole.

`append` is Append: a learning to what it adds to: an entry (E2) or another learning (R2), with what it adds, or to a memory it's about (M3).

`echo`: a learning that repeats what's already said, in a memory's entries (E2) or another learning.

`changed` is Update, where the learning is how it holds now and what it points at is how it held before.

`changed_by` is Update the other way round: the learning is how it held before (an old document read after things moved on, say), and what it points at is how it holds now.

`settles` is for a loose end the learning closes: what it points at was left open, doubted or assumed, and the learning answers it.

`continues` is for a loose end the learning takes further without closing it. What it points at has to be a loose end; a learning that says more about a settled entry is an append.

A learning can have both a `changed` and a `settles`, where one word changes what held and also answers what was open.

`differs` and `exception` keep what doesn't line up but still holds: `differs` for a different account, `exception` with which of the two is the general one.

`other`: anything else, or no link at all, with why.
