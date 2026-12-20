"use client";
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "@/components/settings/actions";
import { api } from "@/lib/api";
import type { Transfer } from "@/lib/types";
import { fileTime, sendToDrive, sendWaiting, type SendRequest } from "./drive";

const POLL = 1_500;

/** The latest copies to Google Drive, kept up to date while one is on its way. */
export function useTransfers() {
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const running = transfers.some((transfer) => transfer.status === "running");

  // A failed look changes nothing on the page. The next one puts it right.
  const load = useCallback(() => api<Transfer[]>("/api/drive/transfers").then(setTransfers, () => {}), []);

  useEffect(() => void load(), [load]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), POLL);
    return () => clearInterval(timer);
  }, [running, load]);

  async function begin(act: () => Promise<Transfer>) {
    setStarting(true);
    setError(null);
    try {
      const started = await act();
      setTransfers((before) => [started, ...before.filter((transfer) => transfer.id !== started.id)]);
    } catch (caught) {
      setError(errorMessage(caught, "Could not start. Try again."));
    } finally {
      setStarting(false);
    }
  }

  const send = (request: SendRequest) =>
    begin(async () => {
      setWarning(await sendWaiting());
      return sendToDrive(request);
    });
  const retry = (id: string) => begin(() => api<Transfer>(`/api/drive/transfers/${id}/retry`, { body: { time: fileTime() } }));

  return { transfers, running, busy: starting || running, error, warning, send, retry };
}
