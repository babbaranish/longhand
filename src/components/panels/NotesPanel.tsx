"use client";

import { EntryPanel, type EntryPanelProps } from "@/components/entries/EntryPanel";

export const NotesPanel = (props: EntryPanelProps) => <EntryPanel key={props.projectId} kind="note" {...props} />;
