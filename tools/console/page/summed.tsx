/** The short account at the top of a part of what a model was sent: the one kept, or a button that asks for one. */

import { useMutation, useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Button, Failed, Markdown } from "./bits.tsx";
import { act, queries, useChat } from "./data.ts";

/** A part shorter than this, in characters, is as quickly read. */
const WORTH_IT = 2_000;

export function Summed({ is, text }: { is: string; text: string }) {
  const { chat } = useChat();
  const worthIt = text.length >= WORTH_IT && !chat.standIn;
  const queryKey = ["summary", chat.id, text];
  const kept = useQuery({
    queryKey,
    queryFn: () => act<string | null>("summary", chat.id, { text }),
    enabled: worthIt,
  });
  const make = useMutation({
    mutationFn: () => act<string>("summarise", chat.id, { is, text }),
    onSuccess: (summary) => queries.setQueryData(queryKey, summary),
  });
  if (!worthIt || kept.data === undefined) {
    return kept.error === null ? null : <Failed error={kept.error} />;
  }
  if (kept.data !== null) {
    return (
      <section className="bg-well mb-2 rounded-lg px-3 py-2">
        <h4 className="text-soft mb-1 flex items-center gap-1.5 text-[12px]">
          <Sparkles size={12} /> In short, by Haiku
        </h4>
        <Markdown text={kept.data} />
      </section>
    );
  }
  return (
    <div className="mb-2 space-y-1">
      <Button
        disabled={make.isPending}
        onClick={() => make.mutate()}
        title="Asks Claude Haiku once, and keeps the answer"
      >
        <Sparkles size={13} /> {make.isPending ? "Summarising" : "Summarise"}
      </Button>
      {make.error !== null && <Failed error={make.error} />}
    </div>
  );
}
