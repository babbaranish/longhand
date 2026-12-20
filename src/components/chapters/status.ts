import { CircleCheck, CircleDashed, PencilLine, RotateCw, type LucideIcon } from "lucide-react";
import type { NodeStatus } from "@/lib/types";

export const STATUS: Record<NodeStatus, { label: string; Icon: LucideIcon }> = {
  planned: { label: "Planned", Icon: CircleDashed },
  drafting: { label: "Drafting", Icon: PencilLine },
  revising: { label: "Revising", Icon: RotateCw },
  done: { label: "Done", Icon: CircleCheck },
};
