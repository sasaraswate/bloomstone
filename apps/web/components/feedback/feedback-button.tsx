'use client';

import { MessageSquareIcon } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';

const KINDS = [
  ['problem', 'Something is wrong'],
  ['idea', 'An idea'],
  ['question', 'A question'],
  ['praise', 'Something I like'],
] as const;

/** "Feedback" in the header: sends a short note to the Bloomstone team (docs/launch/FEEDBACK.md). */
export function FeedbackButton() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<string>('problem');
  const [rating, setRating] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  function reset(o: boolean) {
    setOpen(o);
    if (!o) {
      setState('idle');
      setError(null);
      setMessage('');
      setRating(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setState('sending');
    setError(null);
    try {
      await api('/feedback', { method: 'POST', body: { kind, rating, message, page: pathname } });
      setState('sent');
    } catch (err) {
      setError(errorMessage(err));
      setState('idle');
    }
  }

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label="Send feedback">
        <MessageSquareIcon aria-hidden="true" />
        <span className="hidden md:inline">Feedback</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={reset}
        title="Send feedback"
        description="Goes to the Bloomstone team. Please don't include guest names, phone numbers or payment details."
        className="max-w-lg"
      >
        {state === 'sent' ? (
          <div className="flex flex-col gap-3">
            <Alert variant="success">Thank you. We read every message.</Alert>
            <Button onClick={() => reset(false)}>Close</Button>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            {error ? <Alert variant="error">{error}</Alert> : null}
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">What is it about?</legend>
              <div className="flex flex-wrap gap-2">
                {KINDS.map(([value, label]) => (
                  <label
                    key={value}
                    className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-accent"
                  >
                    <input
                      type="radio"
                      name="kind"
                      value={value}
                      checked={kind === value}
                      onChange={() => setKind(value)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">
                How is Bloomstone working for you?{' '}
                <span className="text-muted-foreground">(optional)</span>
              </legend>
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <Button
                    key={n}
                    type="button"
                    size="sm"
                    variant={rating === n ? 'default' : 'outline'}
                    aria-pressed={rating === n}
                    aria-label={`${n} out of 5`}
                    onClick={() => setRating(rating === n ? null : n)}
                  >
                    {n}
                  </Button>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-col gap-2">
              <Label htmlFor="feedback-message">Your message</Label>
              <Textarea
                id="feedback-message"
                required
                maxLength={2000}
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                We also note which page you were on ({pathname}), to find the problem faster.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => reset(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={state === 'sending' || !message.trim()}>
                {state === 'sending' ? 'Sending…' : 'Send'}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}
