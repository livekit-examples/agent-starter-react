import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Layers3, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/shadcn/utils';
import type { InferenceRates } from './inference-rates';

type ModelSpec = {
  id: string;
  label: string;
  input?: { label: string; placeholder?: string; required?: boolean; default?: string };
};
const states = {
  starting: 'Starting',
  queued: 'Queued',
  active: 'Active',
  stopping: 'Stopping',
  error: 'Failed',
};
type Run = {
  state: keyof typeof states;
  prompt: string;
  error: string;
  fps?: number;
  maxFps?: number;
  fpsLimitSource?: string;
};
type SetFps = (name: string, fps: number) => Promise<unknown>;
type Snapshot = { track: string; catalog: Record<string, ModelSpec>; models: Record<string, Run> };
type Configure = (name: string, enabled: boolean, prompt: string) => Promise<unknown>;

export function readSnapshot(attribute?: string): Snapshot | null {
  if (!attribute) return null;
  try {
    const data = JSON.parse(attribute);
    if (typeof data?.track !== 'string' || !data.catalog || !data.models) return null;
    for (const spec of Object.values(data.catalog) as ModelSpec[]) {
      if (!spec || typeof spec.id !== 'string' || typeof spec.label !== 'string') return null;
    }
    for (const run of Object.values(data.models) as Run[]) {
      if (
        !run ||
        !Object.hasOwn(states, run.state) ||
        typeof run.prompt !== 'string' ||
        typeof run.error !== 'string'
      )
        return null;
    }
    return data;
  } catch {
    return null;
  }
}

function ModelMetrics({ model, rates }: { model: string; rates: InferenceRates }) {
  const [{ fps, latencyMs }, setMetrics] = useState(() => rates.metrics(model));
  useEffect(() => {
    const timer = setInterval(() => setMetrics(rates.metrics(model)), 500);
    return () => clearInterval(timer);
  }, [model, rates]);
  return (
    <span className="text-muted-foreground ml-2 inline-flex gap-2 font-mono text-[10px] tabular-nums">
      <span title="Inference results per second over the last 5 seconds">{fps.toFixed(1)} fps</span>
      <span title="Average time from sending a frame to receiving the model reply over the last 5 seconds">
        {latencyMs === null ? '—' : Math.round(latencyMs)} ms latency
      </span>
    </span>
  );
}

function FpsControl({
  label,
  value,
  maximum,
  source,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  maximum: number;
  source?: string;
  disabled: boolean;
  onCommit: (value: number) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const shown = Math.min(draft ?? value, maximum);
  const minimum = maximum >= 2 ? 1 : Math.min(0.1, maximum);
  const dragging = useRef(false);
  const locked = disabled || pending || maximum <= minimum;
  const inputId = useId();
  const limit = source === 'measured' ? 'estimated max' : 'max';

  async function commit(fps: number) {
    if (sending.current || disabled) return;
    setDraft(null);
    if (fps === value) return;
    sending.current = true;
    setPending(true);
    setDraft(fps);
    setError('');
    try {
      await onCommit(fps);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the inference rate.');
    } finally {
      sending.current = false;
      setPending(false);
      setDraft(null);
    }
  }

  return (
    <div>
      <div className="bg-muted/60 rounded-lg px-3 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={inputId} className="text-xs font-medium">
            Target FPS
          </label>
          <output htmlFor={inputId} className="font-mono text-sm font-semibold tabular-nums">
            {shown} FPS
          </output>
        </div>
        <div className="mt-1 flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="size-9"
            aria-label={`Decrease ${label} target FPS`}
            disabled={locked || shown <= minimum}
            onClick={() => void commit(Math.max(minimum, Number((shown - minimum).toFixed(2))))}
          >
            <Minus aria-hidden />
          </Button>
          <input
            id={inputId}
            type="range"
            min={minimum}
            max={maximum}
            step={minimum}
            value={shown}
            aria-label={`${label} target FPS`}
            aria-valuetext={`${shown} frames per second`}
            className="accent-primary focus-visible:outline-ring h-10 min-w-0 flex-1 cursor-pointer focus-visible:outline-2 disabled:cursor-default"
            disabled={locked}
            onPointerDown={(event) => {
              dragging.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onChange={(event) => {
              const next = event.currentTarget.valueAsNumber;
              if (dragging.current) setDraft(next);
              else void commit(next);
            }}
            onPointerUp={(event) => {
              dragging.current = false;
              void commit(event.currentTarget.valueAsNumber);
            }}
            onPointerCancel={() => {
              dragging.current = false;
              setDraft(null);
            }}
            onBlur={(event) => {
              dragging.current = false;
              if (draft !== null) void commit(event.currentTarget.valueAsNumber);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="size-9"
            aria-label={`Increase ${label} target FPS`}
            disabled={locked || shown >= maximum}
            onClick={() => void commit(Math.min(maximum, Number((shown + minimum).toFixed(2))))}
          >
            <Plus aria-hidden />
          </Button>
        </div>
        <div className="text-muted-foreground flex justify-between text-[10px] tabular-nums">
          <span>{minimum} FPS min</span>
          <span>
            {source === 'estimating' ? `${maximum} max · calibrating…` : `${maximum} ${limit}`}
          </span>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive mt-1 text-xs">
          {error}
        </p>
      )}
    </div>
  );
}

function ModelRow({
  name,
  spec,
  run,
  ready,
  configure,
  setFps,
  rates,
}: {
  name: string;
  spec: ModelSpec;
  run?: Run;
  ready: boolean;
  configure: Configure;
  setFps: SetFps;
  rates: InferenceRates;
}) {
  const promptId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const running = !!run && run.state !== 'error';
  const applied = run?.prompt || spec.input?.default || '';
  const value = draft ?? applied;
  const prompt = value.trim() || spec.input?.default || '';
  const valid = !spec.input?.required || !!prompt;
  const disabled = !ready || pending || run?.state === 'stopping';
  async function change(enabled: boolean) {
    setError('');
    setPending(true);
    try {
      await configure(name, enabled, enabled ? prompt : '');
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the model.');
    } finally {
      setPending(false);
    }
  }
  const action = run?.state === 'error' ? 'Retry' : 'Start';
  return (
    <li className="space-y-2 py-3.5 first:pt-1 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">{spec.label}</p>
          <p className="text-muted-foreground truncate font-mono text-[10px]" title={spec.id}>
            {spec.id}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {run && (
            <Button
              size="xs"
              variant={running ? 'destructive' : 'secondary'}
              className="rounded-full"
              aria-label={(run.state === 'stopping' ? 'Stopping ' : 'Stop ') + spec.label}
              disabled={disabled}
              onClick={() => change(false)}
            >
              {run.state === 'stopping' ? 'Stopping…' : 'Stop'}
            </Button>
          )}
          {!running && (
            <Button
              size="xs"
              variant="outline"
              className="rounded-full"
              aria-label={action + ' ' + spec.label}
              disabled={disabled || !valid}
              onClick={() => change(true)}
            >
              {action}
            </Button>
          )}
        </div>
      </div>
      {run && (
        <span
          role="status"
          className={cn(
            'inline-flex items-center gap-1.5 font-mono text-[10px] uppercase',
            run.state === 'active' ? 'text-primary' : 'text-muted-foreground',
            run.state === 'error' && 'text-destructive'
          )}
        >
          <span className="size-1.5 rounded-full bg-current" />
          {states[run.state]}
        </span>
      )}
      {run?.state === 'active' && <ModelMetrics model={name} rates={rates} />}
      {run?.state === 'active' && typeof run.fps === 'number' && typeof run.maxFps === 'number' && (
        <FpsControl
          label={spec.label}
          value={run.fps}
          maximum={run.maxFps}
          source={run.fpsLimitSource}
          disabled={disabled}
          onCommit={(fps) => setFps(name, fps)}
        />
      )}
      {spec.input && (
        <div className="text-muted-foreground text-xs">
          <label htmlFor={promptId}>{spec.input.label}</label>
          <div className="mt-1 flex gap-2">
            <input
              id={promptId}
              className="border-input text-foreground focus-visible:ring-ring min-w-0 flex-1 rounded-md border bg-transparent px-2 py-1.5 text-xs focus-visible:ring-2"
              value={value}
              disabled={disabled}
              placeholder={spec.input.placeholder}
              required={spec.input.required}
              maxLength={1000}
              onChange={(e) => setDraft(e.target.value)}
            />
            {running && prompt !== applied && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled || !valid}
                onClick={() => change(true)}
              >
                Apply
              </Button>
            )}
          </div>
          {running && prompt !== applied && <p className="mt-1">Current prompt · {applied}</p>}
        </div>
      )}
      {(error || run?.error) && (
        <p className="text-destructive text-xs" role="alert">
          {error || run?.error}
        </p>
      )}
    </li>
  );
}

export function ModelPanel({
  expanded,
  onExpandedChange,
  snapshot,
  track,
  configure,
  setFps,
  connected,
  canConfigure,
  rates,
}: {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  snapshot: Snapshot | null;
  track?: string;
  configure: Configure;
  setFps: SetFps;
  connected: boolean;
  canConfigure: boolean;
  rates: InferenceRates;
}) {
  const listId = useId();
  const ready = connected && !!track && snapshot?.track === track;
  const [stopping, setStopping] = useState<string[]>([]);
  const reported = ready ? snapshot.models : undefined;
  // The RPC reply and the model snapshot may arrive in either order.
  // Keep Stopping visible until the agent removes the run or the request fails.
  useEffect(() => {
    setStopping((previous) =>
      previous.some((name) => !reported?.[name])
        ? previous.filter((name) => reported?.[name])
        : previous
    );
  }, [reported]);

  async function change(name: string, enabled: boolean, prompt: string) {
    if (enabled) return configure(name, true, prompt);
    setStopping((previous) => [...previous, name]);
    try {
      return await configure(name, false, prompt);
    } catch (error) {
      setStopping((previous) => previous.filter((model) => model !== name));
      throw error;
    }
  }

  const models = { ...reported };
  for (const name of stopping) {
    if (models[name]) models[name] = { ...models[name], state: 'stopping' };
  }
  const catalog = Object.entries(snapshot?.catalog ?? {});
  const active = catalog.filter(([name]) => models[name]?.state === 'active');
  const remaining = catalog.filter(([name]) => models[name]?.state !== 'active');
  return (
    <aside
      aria-label="Video models"
      className="bg-card flex min-w-0 shrink-0 flex-col rounded-2xl border md:min-h-0"
    >
      <div
        className={cn(
          'border-border relative px-3 py-3 md:border-b md:p-4',
          expanded && 'border-b'
        )}
      >
        <div className="flex items-center gap-2">
          <Layers3 aria-hidden className="size-4" />
          <h2 className="font-semibold">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={() => onExpandedChange(!expanded)}
              className="after:absolute after:inset-0 after:rounded-2xl md:hidden"
            >
              Video models
            </button>
            <span className="hidden md:inline">Video models</span>
          </h2>
          <span
            role="status"
            className={cn(
              'bg-muted text-muted-foreground ml-auto rounded-full px-2.5 py-1 font-mono text-[10px] uppercase',
              active.length > 0 && 'bg-primary/10 text-primary'
            )}
          >
            {track && !ready ? 'Waiting' : active.length + ' active'}
          </span>
          <ChevronDown aria-hidden className={cn('size-4 md:hidden', expanded && 'rotate-180')} />
        </div>
        {active.length > 0 && (
          <p className="text-muted-foreground mt-2 text-xs">
            {active.map(([, spec]) => spec.label).join(' · ')}
          </p>
        )}
      </div>
      <div
        id={listId}
        className={cn('p-4 md:block md:min-h-0 md:overflow-y-auto', !expanded && 'hidden')}
      >
        {(!track || !ready) && (
          <p className="text-muted-foreground mb-3 text-xs">
            {!snapshot || (track && !ready)
              ? 'Waiting for the agent…'
              : canConfigure
                ? 'Start a video source to enable models.'
                : 'Waiting for shared video.'}
          </p>
        )}
        <ul className="divide-border divide-y">
          {[...active, ...remaining].map(([name, spec]) => (
            <ModelRow
              key={name}
              name={name}
              spec={spec}
              run={models[name]}
              ready={ready && canConfigure}
              configure={change}
              setFps={setFps}
              rates={rates}
            />
          ))}
        </ul>
      </div>
    </aside>
  );
}
