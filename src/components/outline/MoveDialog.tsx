"use client";

import { useId, useState } from "react";
import { Button, Dialog, Field, Select } from "@/components/ui";
import type { Place } from "@/lib/outline";
import type { PlanRow, Target } from "./rows";

/** Key by row. Moves without dragging: first what it goes into, then its place in there. */
export function MoveDialog({ row, name, targets, onMove, onClose }: {
  row: PlanRow;
  name: string;
  targets: Target[];
  onMove(place: Place): void;
  onClose(): void;
}) {
  const formId = useId();
  const home = row.parentId ?? "";
  const [parentId, setParentId] = useState(home);
  const [index, setIndex] = useState(row.index);
  const target = targets.find((t) => t.parentId === parentId) ?? targets[0];

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Move ${name}`}
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId}>Move</Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onMove({ parentId: target.parentId || null, section: "body", index });
        }}
      >
        {targets.length > 1 && (
          <Field label="Into">
            <Select
              value={parentId}
              onChange={(event) => {
                const next = targets.find((t) => t.parentId === event.target.value)!;
                setParentId(next.parentId);
                setIndex(next.parentId === home ? row.index : next.siblings.length);
              }}
            >
              {targets.map((t) => (
                <option key={t.parentId} value={t.parentId}>{"\u2003".repeat(t.depth) + t.label}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Place">
          <Select value={index} onChange={(event) => setIndex(Number(event.target.value))}>
            <option value={0}>First</option>
            {target.siblings.map((sibling, at) => <option key={sibling.id} value={at + 1}>{`After ${sibling.label}`}</option>)}
          </Select>
        </Field>
      </form>
    </Dialog>
  );
}
