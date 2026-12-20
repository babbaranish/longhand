"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";

/** Shows a fresh set of codes. They cannot be read again, so leaving needs a confirmation. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // The codes are new and easy to miss, so focus starts at their heading.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(`Longhand recovery codes\n${codes.join("\n")}`);
      setCopied("Copied. Paste them somewhere safe.");
    } catch {
      setCopied("Copying did not work. Print the codes or write them down.");
    }
  }

  return (
    // Printing always uses the light colours, so the codes are dark on white paper.
    <div className="text-ink print:scheme-light">
      <h2 ref={heading} tabIndex={-1} className="font-serif text-xl">
        Your recovery codes
      </h2>
      <p className="mt-3">
        If you lose your passkey, one of these codes lets you back in. Each works once. They are shown only now, so print
        them or keep them in a password manager.
      </p>
      <ol className="mt-6 grid gap-x-8 gap-y-2 border-y border-line py-4 sm:grid-cols-2">
        {codes.map((code) => (
          <li key={code} className="font-mono text-base select-all">
            {code}
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-2 print:hidden">
        <Button variant="quiet" onClick={copy}>
          Copy codes
        </Button>
        <Button variant="quiet" onClick={() => window.print()}>
          Print codes
        </Button>
        <p role="status" className="text-sm text-ink-soft">
          {copied}
        </p>
      </div>
      <div className="mt-6 grid justify-items-start gap-4 print:hidden">
        <label className="flex items-center gap-3 max-md:min-h-11">
          <input type="checkbox" className="size-4" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>I have saved these</span>
        </label>
        <Button disabled={!saved} onClick={onDone}>
          Continue
        </Button>
      </div>
    </div>
  );
}
