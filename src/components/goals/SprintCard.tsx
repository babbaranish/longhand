"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { useSprint } from "@/lib/sprint";
import { plural } from "./goal-text";
import { clock, minutesOf, resultText, wordsOf } from "./SprintStatus";

const LENGTHS = [15, 25, 45];

/** A set time to write as much as you can, then what it came to. Shown under the daily goal in the Goals panel. */
export function SprintCard({ projectId, projectWords }: {
  projectId: string;
  /** the book's live word count, as the top bar shows it */
  projectWords: number;
}) {
  const { sprint, start, count, end, clear, remaining } = useSprint(projectId);
  const [minutes, setMinutes] = useState(25);
  const heading = useRef<HTMLHeadingElement>(null);
  const phase = !sprint ? "idle" : sprint.done ? "done" : "running";
  const before = useRef(phase);

  // A button that was pressed goes when the phase changes. Focus goes to the heading, but never when it is in the editor.
  useEffect(() => {
    if (before.current === phase) return;
    before.current = phase;
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [phase]);

  // The result is the count up to now, so the words typed just before the click are counted.
  const stop = () => {
    count(projectWords);
    end();
  };

  return (
    <section aria-labelledby="goals-sprint" className="flex flex-col gap-3 border-t border-line pt-5">
      <h3 ref={heading} id="goals-sprint" tabIndex={-1} className="text-sm font-medium outline-none">Writing sprint</h3>
      {sprint && !sprint.done && (
        <>
          <p className="font-serif text-4xl tabular-nums">{clock(remaining)}</p>
          <p className="text-sm tabular-nums">{`${plural(wordsOf(sprint, projectWords), "word")} so far`}</p>
          <div><Button variant="outline" size="sm" onClick={stop}>End now</Button></div>
        </>
      )}
      {sprint?.done && (
        <>
          <p className="font-serif text-2xl text-balance tabular-nums">{resultText(sprint)}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => start(minutesOf(sprint), projectWords)}>Start another</Button>
            <Button variant="quiet" onClick={clear}>Close</Button>
          </div>
        </>
      )}
      {!sprint && (
        <>
          <div role="group" aria-label="Length" className="flex flex-wrap gap-2">
            {LENGTHS.map((length) => (
              <Button
                key={length}
                variant={length === minutes ? "primary" : "outline"}
                aria-pressed={length === minutes}
                onClick={() => setMinutes(length)}
              >
                {`${length} minutes`}
              </Button>
            ))}
          </div>
          <div><Button onClick={() => start(minutes, projectWords)}>Start</Button></div>
        </>
      )}
    </section>
  );
}
