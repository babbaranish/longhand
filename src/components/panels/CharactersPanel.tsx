"use client";

import { EntryPanel, type EntryPanelProps } from "@/components/entries/EntryPanel";

export const CharactersPanel = (props: EntryPanelProps) => <EntryPanel key={props.projectId} kind="character" {...props} />;
