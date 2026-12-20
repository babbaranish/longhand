/** long: the writer may go on without waiting. */
export type Wait = "none" | "short" | "long";

const PATIENCE = 5_000;

/** Leaves for another page once the text is sent. Whoever leaves first decides: a late answer changes nothing. */
export function createDeparture({ send, go, refused, show }: {
  send(): Promise<void>;
  go(): void;
  refused(error: unknown): void;
  show(wait: Wait): void;
}) {
  let current: object | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const end = () => {
    clearTimeout(timer);
    current = null;
  };
  const leave = () => {
    end();
    go();
  };
  const cancel = () => {
    end();
    show("none");
  };
  return {
    ask() {
      if (current) return;
      const mine = (current = {});
      show("short");
      timer = setTimeout(() => show("long"), PATIENCE);
      send().then(
        () => {
          if (current === mine) leave();
        },
        (error: unknown) => {
          if (current !== mine) return;
          cancel();
          refused(error);
        },
      );
    },
    goAnyway: leave,
    cancel,
  };
}
