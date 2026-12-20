"use client";

import { Check } from "lucide-react";
import { Button, Dialog } from "@/components/ui";
import type { Project, ProjectStatus } from "@/lib/types";
import { choiceOf, STATUS_CHOICES, statusLabel } from "./format";

export function StatusDialog({
  project,
  open,
  onClose,
  onChoose,
}: {
  project: Project;
  open: boolean;
  onClose: () => void;
  onChoose: (status: ProjectStatus) => void;
}) {
  const now = choiceOf(project.status);
  return (
    <Dialog open={open} onClose={onClose} title="Change status" footer={<Button variant="quiet" onClick={onClose}>Cancel</Button>}>
      <p className="line-clamp-2 font-serif wrap-anywhere">{project.title}</p>
      <ul className="-mx-3.5 grid gap-1">
        {STATUS_CHOICES.map((status) => (
          <li key={status}>
            <Button
              variant="quiet"
              className="w-full justify-between! touch:h-11"
              aria-current={status === now || undefined}
              onClick={() => {
                onClose();
                if (status !== now) onChoose(status);
              }}
            >
              {statusLabel(status)}
              {status === now && <Check aria-hidden="true" size={18} strokeWidth={1.75} />}
            </Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
