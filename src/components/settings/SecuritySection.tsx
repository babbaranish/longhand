"use client";
import { useEffect, useRef, useState } from "react";
import { passkeyForm } from "@/components/auth/schemas";
import { Button, Dialog, Field, Input, useFieldErrors } from "@/components/ui";
import {
  addPasskey,
  deletePasskey,
  hasPassword,
  listPasskeys,
  signOut,
  signOutOtherDevices,
  type PasskeyInfo,
} from "@/lib/auth-client";
import { clearAllCopies, copiesText, hasCopies, browserStorage } from "@/components/details/draft-copies";
import { clearEntryDrafts, hasUnsavedEntries } from "@/lib/entry-draft";
import {
  clearLocalCopies,
  onlyLocalChapters,
  OnlyCopyError,
  type OnlyCopy,
} from "@/lib/manuscript/local";
import { Section } from "./PageFrame";
import { ConfirmItsYou } from "./ConfirmItsYou";
import { PasswordSettings } from "./PasswordSettings";
import { RecoveryCodesDialog } from "./RecoveryCodesDialog";
import { downloadText, errorMessage, onlyCopiesText } from "./actions";
import { focusTargetAfter } from "./focus";
import { announceSignOut } from "./signed-out";

const SIGN_OUT_FALLBACK = "Could not sign out. Try again.";

/** Chapters that exist only in this browser. The download comes from this same list. */
interface OnlyCopies {
  chapters: OnlyCopy[];
  message: string;
  downloaded: boolean;
}

/** Holds its own text and messages, so that it starts clean each time it opens. */
function PasskeyForm({ busy, onAdd, onCancel }: { busy: boolean; onAdd(name: string): void; onCancel(): void }) {
  const [name, setName] = useState("");
  const { errors, valid, formProps } = useFieldErrors(passkeyForm, { name });
  return (
    <form {...formProps((data) => onAdd(data.name))} className="grid gap-3">
      <Field
        label="Passkey name"
        required
        hint="Helps you tell your passkeys apart."
        maxLength={100}
        error={errors.name}
        valid={valid.name}
      >
        <Input
          autoFocus
          name="name"
          value={name}
          maxLength={200}
          autoComplete="off"
          placeholder="For example, MacBook"
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" busy={busy}>
          Save passkey
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function SecuritySection() {
  const [passkeys, setPasskeys] = useState<PasskeyInfo[] | null>(null);
  const [passwordSet, setPasswordSet] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [codesOpen, setCodesOpen] = useState(false);
  const [unsaved, setUnsaved] = useState<{ note: string | null } | null>(null);
  const [onlyCopies, setOnlyCopies] = useState<OnlyCopies | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [elsewhere, setElsewhere] = useState<{ busy: boolean; note: string | null }>({ busy: false, note: null });
  const [removing, setRemoving] = useState<{ passkey: PasskeyInfo; row: HTMLElement | null } | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const wasAdding = useRef(false);
  // Unsent book details from this browser, offered before they are deleted at sign-out.
  const [copiesOffer, setCopiesOffer] = useState<{ downloaded: boolean } | null>(null);
  // Kept across the only-copies step, so confirming one offer does not drop the other.
  const copiesConsent = useRef(false);

  // A recovery sign-in lands here with #security, so the heading takes focus for keyboard and screen reader users.
  useEffect(() => {
    if (window.location.hash === "#security") document.getElementById("security-title")?.focus();
  }, []);

  useEffect(() => {
    listPasskeys()
      .then(setPasskeys)
      .catch((caught) => setError(errorMessage(caught, "Could not load your passkeys. Refresh the page to try again.")));
    hasPassword()
      .then(setPasswordSet)
      .catch((caught) => setError(errorMessage(caught, "Could not load your sign-in settings. Refresh the page to try again.")));
  }, []);

  // The form's button is gone while the form is open, so focus returns to the add button when it closes.
  useEffect(() => {
    if (!adding && wasAdding.current) addButton.current?.focus();
    wasAdding.current = adding;
  }, [adding]);

  async function refresh() {
    setPasskeys(await listPasskeys());
  }

  async function add(trimmed: string) {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await addPasskey(trimmed);
      setAdding(false);
      await refresh();
    } catch (caught) {
      // A cancelled prompt leaves the form open with the name kept.
      setError(errorMessage(caught, "Could not add the passkey. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function remove(passkey: PasskeyInfo, row: HTMLElement | null) {
    setError(null);
    const next = focusTargetAfter(row);
    try {
      await deletePasskey(passkey.id);
      await refresh();
      next?.focus();
    } catch (caught) {
      setError(errorMessage(caught, "Could not remove that passkey. Try again."));
    }
  }

  function confirmRemove() {
    const target = removing;
    setRemoving(null);
    if (target) void remove(target.passkey, target.row);
  }

  async function signOutElsewhere() {
    setElsewhere({ busy: true, note: null });
    try {
      await signOutOtherDevices();
      setElsewhere({ busy: false, note: "Signed out everywhere else. Those browsers still keep their copy of your text." });
    } catch (caught) {
      setElsewhere({ busy: false, note: errorMessage(caught, "Could not sign out other devices. Try again.") });
    }
  }

  /**
   * Deletes this browser's copies, then ends the session. If some chapters exist only here, the writer is
   * offered a download first. Nothing is deleted when the first step fails, so the writer stays signed in.
   */
  async function endSession(discard?: OnlyCopy[]) {
    setError(null);
    if (hasCopies(browserStorage()) && !copiesConsent.current) {
      setCopiesOffer({ downloaded: false });
      return;
    }
    setSigningOut(true);
    try {
      await clearLocalCopies(discard);
    } catch (caught) {
      setSigningOut(false);
      if (caught instanceof OnlyCopyError) {
        try {
          setOnlyCopies({ chapters: await onlyLocalChapters(), message: caught.message, downloaded: false });
        } catch (listError) {
          setError(errorMessage(listError, SIGN_OUT_FALLBACK));
        }
        return;
      }
      setError(errorMessage(caught, SIGN_OUT_FALLBACK));
      return;
    }
    setOnlyCopies(null);
    setCopiesOffer(null);
    clearEntryDrafts();
    clearAllCopies(browserStorage());
    try {
      await signOut();
    } catch (caught) {
      setSigningOut(false);
      setError(errorMessage(caught, SIGN_OUT_FALLBACK));
      return;
    }
    announceSignOut();
    // Replaces the page, so Back cannot return to the shelf or a book from memory.
    window.location.replace("/sign-in");
  }

  function confirmCopies() {
    copiesConsent.current = true;
    void endSession();
  }

  function startSignOut() {
    setError(null);
    copiesConsent.current = false;
    if (hasUnsavedEntries()) {
      setUnsaved({ note: null });
      return;
    }
    void endSession();
  }

  function tryAgain() {
    if (hasUnsavedEntries()) {
      setUnsaved({ note: "Some notes or characters are still waiting to reach the server." });
      return;
    }
    setUnsaved(null);
    void endSession();
  }

  function downloadCopies() {
    downloadText("longhand-book-details.txt", copiesText(browserStorage()));
    setCopiesOffer({ downloaded: true });
  }

  function downloadOnlyCopies() {
    if (!onlyCopies) return;
    downloadText("longhand-unsaved-text.txt", onlyCopiesText(onlyCopies.chapters));
    setOnlyCopies({ ...onlyCopies, downloaded: true });
  }

  const onlyPasskey = passkeys !== null && passkeys.length < 2 && !passwordSet;

  return (
    <Section id="security" title="Security">
      <PasswordSettings isSet={passwordSet} onSet={() => setPasswordSet(true)} />

      <div className="grid gap-3">
        <h3 className="text-sm font-medium">Passkeys</h3>
        {passkeys === null ? (
          <p className="text-sm text-ink-soft">Loading passkeys</p>
        ) : passkeys.length === 0 ? (
          <p className="text-sm text-ink-soft">{passwordSet ? "You have no passkeys." : "You have no passkeys. Add one, or set a password, to keep signing in."}</p>
        ) : (
          <ul className="grid">
            {passkeys.map((passkey) => (
              <li key={passkey.id} className="flex items-center justify-between gap-4 border-b border-line py-3">
                <div className="min-w-0">
                  <p className="text-sm break-words">{passkey.name || "Unnamed passkey"}</p>
                  {passkey.createdAt && (
                    <p className="text-sm text-ink-soft">Added {formatDate(passkey.createdAt)}</p>
                  )}
                </div>
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={onlyPasskey}
                  aria-label={`Remove the passkey ${passkey.name || "Unnamed passkey"}`}
                  onClick={(event) => setRemoving({ passkey, row: event.currentTarget.closest("li") })}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        {onlyPasskey && passkeys?.length === 1 && (
          <p className="text-sm text-ink-soft">Set a password or add another passkey before you remove this one.</p>
        )}
        <p className="text-sm text-ink-soft">You may be asked to confirm it is you before you change how you sign in.</p>
        {adding ? (
          <PasskeyForm busy={busy} onAdd={(name) => void add(name)} onCancel={() => setAdding(false)} />
        ) : (
          <div>
            <Button ref={addButton} variant="quiet" onClick={() => setAdding(true)}>
              Add a passkey
            </Button>
          </div>
        )}
      </div>

      <div className="grid items-start gap-3">
        <h3 className="text-sm font-medium">Recovery codes</h3>
        <p className="text-sm text-ink-soft">
          Use a recovery code to sign in if you forget your password or lose your passkeys. If you did not save your codes, make new ones now.
        </p>
        <div>
          <Button variant="quiet" onClick={() => setCodesOpen(true)}>
            Make new recovery codes
          </Button>
        </div>
      </div>

      <div className="grid items-start gap-3">
        <h3 className="text-sm font-medium">Session</h3>
        <div className="flex flex-wrap gap-2">
          <Button variant="quiet" busy={signingOut} onClick={startSignOut}>
            Sign out
          </Button>
          <Button variant="quiet" busy={elsewhere.busy} onClick={() => void signOutElsewhere()}>
            Sign out on other devices
          </Button>
        </div>
        <p role="status" className="text-sm text-ink-soft">
          {elsewhere.note ?? ""}
        </p>
        {copiesOffer && (
          <div className="grid gap-3">
            <p role="alert" className="text-sm text-danger">
              Some book details have not reached the server yet. Open that book to send them, or download them and
              sign out to delete them.
            </p>
            <p className="text-sm text-ink-soft">The download is a plain .txt file. It has no formatting or images.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="quiet" onClick={downloadCopies}>
                Download the details
              </Button>
              {copiesOffer.downloaded && (
                <Button variant="danger" busy={signingOut} onClick={confirmCopies}>
                  Sign out and delete these copies
                </Button>
              )}
              <Button
                variant="quiet"
                onClick={() => {
                  copiesConsent.current = false;
                  setCopiesOffer(null);
                }}
              >
                Stay signed in
              </Button>
            </div>
          </div>
        )}
        {onlyCopies && (
          <div className="grid gap-3">
            <p role="alert" className="text-sm text-danger">
              {onlyCopies.message}
            </p>
            <p className="text-sm text-ink-soft">
              The download is a plain .txt file. It has no formatting or images.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="quiet" onClick={downloadOnlyCopies}>
                Download the text
              </Button>
              {onlyCopies.downloaded && (
                <Button variant="danger" busy={signingOut} onClick={() => void endSession(onlyCopies.chapters)}>
                  Sign out and delete these copies
                </Button>
              )}
              <Button
                variant="quiet"
                onClick={() => {
                  copiesConsent.current = false;
                  setOnlyCopies(null);
                }}
              >
                Stay signed in
              </Button>
            </div>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <ConfirmItsYou />
      <RecoveryCodesDialog open={codesOpen} onClose={() => setCodesOpen(false)} />

      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title="Remove this passkey?"
        footer={
          <>
            <Button variant="quiet" onClick={() => setRemoving(null)}>
              Keep it
            </Button>
            <Button variant="danger" onClick={confirmRemove}>
              Remove passkey
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">
          You will no longer be able to sign in with “{removing?.passkey.name || "Unnamed passkey"}”. Your other devices
          will be signed out. Make sure you can still use your password or another passkey.
        </p>
      </Dialog>

      <Dialog
        open={unsaved !== null}
        onClose={() => setUnsaved(null)}
        title="Some notes have not reached the server"
        footer={
          <>
            <Button variant="quiet" onClick={() => setUnsaved(null)}>
              Stay signed in
            </Button>
            <Button onClick={tryAgain}>Try again</Button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">
          Longhand keeps your newest notes in this browser until the server has them. Try again once they have
          saved.
        </p>
        {unsaved?.note && <p className="text-sm text-danger">{unsaved.note}</p>}
      </Dialog>
    </Section>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
