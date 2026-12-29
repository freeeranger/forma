/**
 * In-app replacements for the browser's confirm() and prompt(): they match
 * the editor, work in dark mode and keep focus inside the app.
 * `await confirmDialog({...})` / `await promptDialog({...})`; render <AskHost/> once.
 */
import { useState } from "react";
import { create } from "zustand";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Dialog, DialogActions, Field, FormError } from "./Dialog";

type ConfirmOptions = {
  title: string;
  message?: string;
  /** Label of the button that goes ahead, e.g. "Delete". */
  confirm?: string;
  /** Label of the other button (default "Cancel"). */
  cancel?: string;
  danger?: boolean;
};
type PromptOptions = {
  title: string;
  label: string;
  value?: string;
  placeholder?: string;
  confirm?: string;
  maxLength?: number;
  /** Return an error message to keep the dialog open. */
  validate?: (value: string) => string | null;
};

type Question =
  | ({ kind: "confirm"; resolve: (ok: boolean) => void } & ConfirmOptions)
  | ({ kind: "prompt"; resolve: (value: string | null) => void } & PromptOptions);
type Ask = Question & { id: number };

const useAsk = create<{ queue: Ask[] }>(() => ({ queue: [] }));

let next = 0;
const push = (q: Question) => useAsk.setState((s) => ({ queue: [...s.queue, { ...q, id: next++ }] }));
const pop = () => useAsk.setState((s) => ({ queue: s.queue.slice(1) }));

export const confirmDialog = (o: ConfirmOptions) => new Promise<boolean>((resolve) => push({ kind: "confirm", resolve, ...o }));
/** Resolves to the trimmed value, or null when cancelled. */
export const promptDialog = (o: PromptOptions) => new Promise<string | null>((resolve) => push({ kind: "prompt", resolve, ...o }));

function ConfirmView({ a }: { a: Extract<Ask, { kind: "confirm" }> }) {
  const answer = (ok: boolean) => {
    pop();
    a.resolve(ok);
  };
  return (
    <Dialog title={a.title} description={a.message} onClose={() => answer(false)} alert>
      <DialogActions>
        <Button variant="outline" data-cancel onClick={() => answer(false)}>
          {a.cancel ?? "Cancel"}
        </Button>
        <Button variant={a.danger ? "destructive" : "default"} data-autofocus onClick={() => answer(true)}>
          {a.confirm ?? "OK"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PromptView({ a }: { a: Extract<Ask, { kind: "prompt" }> }) {
  const [value, setValue] = useState(a.value ?? "");
  const [error, setError] = useState<string | null>(null);
  const answer = (v: string | null) => {
    pop();
    a.resolve(v);
  };
  return (
    <Dialog title={a.title} onClose={() => answer(null)}>
      <form
        className="flex flex-col gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          const v = value.trim();
          const problem = !v ? `${a.label} can't be empty.` : (a.validate?.(v) ?? null);
          if (problem) return setError(problem);
          answer(v);
        }}
      >
        <Field label={a.label}>
          <Input
            value={value}
            placeholder={a.placeholder}
            maxLength={a.maxLength}
            data-autofocus
            onFocus={(e) => e.currentTarget.select()}
            aria-invalid={!!error}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
          />
        </Field>
        {error && <FormError>{error}</FormError>}
        <DialogActions>
          <Button type="button" variant="outline" data-cancel onClick={() => answer(null)}>
            Cancel
          </Button>
          <Button type="submit">{a.confirm ?? "OK"}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Shows queued questions one at a time. */
export function AskHost() {
  const a = useAsk((s) => s.queue[0]);
  if (!a) return null;
  // A key per question: a fresh dialog (focus, value) for each one.
  return a.kind === "confirm" ? <ConfirmView key={a.id} a={a} /> : <PromptView key={a.id} a={a} />;
}
